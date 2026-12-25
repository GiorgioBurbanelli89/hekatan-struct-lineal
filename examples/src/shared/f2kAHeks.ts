/**
 * 📥 Un `.f2k` de SAFE (cualquiera, no solo la zapata aislada) → un `.heks` de Hekatan Struct que se CALCULA.
 *
 * POR QUÉ EXISTE (25-dic-2026). Jorge: «un e2k s2k f2k se debe poder abrir en el móvil para ver sus resultados».
 * «Importar F2K…» solo rellenaba los sliders de UNA zapata aislada (y solo existía en esos ejemplos): una cimentación
 * de SAFE no se podía abrir ni en la web ni en el APK. Aquí, la misma idea que `e2kAHeks`:
 *
 *   1. Se leen las TABLAS del f2k (filas `clave=valor`, con continuación ` _`): puntos, losas (polígonos sin mallar,
 *      como los guarda SAFE), vigas, materiales, secciones, muelles de área y de punto, apoyos, cargas por patrón.
 *   2. Cada losa se MALLA como lo hace SAFE al analizar: `pavimentar` con «Maximum Mesh Size» y con los puntos que
 *      caen dentro (columnas, cargas, extremos de vigas) como nudos obligatorios. Las vigas se parten en los nudos que
 *      caen sobre ellas (así quedan unidas a la losa).
 *   3. Se escribe el `.heks` explícito con `comportamiento safe` (J×0.1 de SAFE y muelle de área nodal, ambos medidos:
 *      ver CLAUDE.md «Los TRES ficheros de CSI»).
 *
 * Lo que NO se importa avisa (no se inventa): muros, tendones, cargas de área de SAFE con otros nombres de tabla,
 * secciones que no sean rectangulares de hormigón, General o I. «Compression Only» se avisa: el solver es lineal.
 */
import { pavimentar } from "../cli-modeler/pavimentador";

type Fila = Record<string, string>;
export interface ResultadoF2kHeks { heks: string; avisos: string[]; resumen: string; nudos: number; barras: number; cascaras: number }

/** Tablas del f2k: nombre → filas. Une las líneas que acaban en ` _` (continuación de CSI). */
export function tablasF2k(texto: string): Map<string, Fila[]> {
  const out = new Map<string, Fila[]>();
  const lineas = texto.replace(/\r/g, "").split("\n");
  let actual: Fila[] | null = null, buf = "";
  const re = /(?:"([^"]+)"|([^\s="]+))=(?:"([^"]*)"|(\S+))/g;
  const cerrarFila = () => {
    if (!actual || !buf.trim()) { buf = ""; return; }
    const f: Fila = {}; let m: RegExpExecArray | null; re.lastIndex = 0;
    while ((m = re.exec(buf))) f[m[1] ?? m[2]] = m[3] ?? m[4];
    if (Object.keys(f).length) actual.push(f);
    buf = "";
  };
  for (const l of lineas) {
    const t = l.match(/^TABLE:\s+"([^"]+)"/);
    if (t) { cerrarFila(); actual = out.get(t[1]) ?? out.set(t[1], []).get(t[1])!; continue; }
    if (!actual) continue;
    if (/^\s*$/.test(l)) { cerrarFila(); continue; }
    const s = l.replace(/\s+_\s*$/, "");
    buf += " " + s;
    if (s === l) cerrarFila();    // sin « _»: la fila acabó
  }
  cerrarFila();
  return out;
}

const FUERZA: Record<string, number> = { kn: 1, n: 1e-3, tonf: 9.80665, ton: 9.80665, kgf: 9.80665e-3, kg: 9.80665e-3, lb: 4.44822e-3, kip: 4.44822 };
const LONG: Record<string, number> = { m: 1, mm: 1e-3, cm: 1e-2, in: 0.0254, ft: 0.3048 };
const num = (s: string | undefined, d = 0): number => { if (s == null) return d; const v = parseFloat(s.replace(/,(?=\d)/g, ".")); return isFinite(v) ? v : d; };
const N = (v: number): string => String(Number((isFinite(v) ? v : 0).toPrecision(7)));
const si = (s: string | undefined) => /^(yes|si|sí|true)$/i.test(s ?? "");

type V3 = [number, number, number];

/** J de Saint-Venant de un rectángulo (Roark): a ≥ b. */
function jRect(d: number, b: number): number {
  const a = Math.max(d, b), c = Math.min(d, b); if (!(c > 0)) return 0;
  return a * c ** 3 * (1 / 3 - 0.21 * (c / a) * (1 - (c / a) ** 4 / 12));
}

export function f2kAHeks(texto: string, nombre = "modelo.f2k"): ResultadoF2kHeks {
  const T = tablasF2k(texto);
  const tab = (n: string) => T.get(n) ?? [];
  const avisos: string[] = [];

  // ── unidades del fichero → kN, m ──
  const cu = (tab("PROGRAM CONTROL")[0]?.CurrUnits ?? "kN, m, C").toLowerCase().split(",").map((s) => s.trim());
  const Ff = FUERZA[cu[0]] ?? 1, Lf = LONG[cu[1]] ?? 1;
  if (!(cu[0] in FUERZA) || !(cu[1] in LONG)) avisos.push(`unidades «${cu.join(", ")}» no reconocidas: se toman kN, m`);
  const tens = Ff / (Lf * Lf), pesoV = Ff / (Lf ** 3), fl = Ff / Lf;

  // ── materiales ──
  const mat = new Map<string, { E: number; nu: number; rho: number }>();
  for (const r of tab("MATERIAL PROPERTIES - BASIC MECHANICAL PROPERTIES"))
    mat.set(r.Material, { E: num(r.E1) * tens, nu: num(r.U12, 0.2), rho: num(r.UnitWeight) * pesoV / 9.80665 });
  const matDe = (n: string | undefined) => mat.get(n ?? "") ?? (avisos.push(`material «${n}» no está en el fichero: hormigón 25 GPa`), { E: 25e6, nu: 0.2, rho: 2.4 });

  // ── secciones de barra: A, I22, I33, J, As2, As3 (m) ──
  type Sec = { mat: string; A: number; I22: number; I33: number; J: number; As2: number; As3: number; D: number; B: number };
  const sec = new Map<string, Sec>();
  const mods = (r: Fila, s: Sec): Sec => ({ ...s, A: s.A * num(r["Area Modifier"], 1), I22: s.I22 * num(r["I22 Modifier"], 1),
    I33: s.I33 * num(r["I33 Modifier"], 1), J: s.J * num(r["J Modifier"], 1), As2: s.As2 * num(r["As2 Modifier"], 1), As3: s.As3 * num(r["As3 Modifier"], 1) });
  for (const r of tab("FRAME SECTION PROPERTY DEFINITIONS - CONCRETE RECTANGULAR")) {
    const d = num(r.Depth) * Lf, b = num(r.Width) * Lf, A = b * d;
    sec.set(r.Name, mods(r, { mat: r.Material, A, I33: b * d ** 3 / 12, I22: d * b ** 3 / 12, J: jRect(d, b), As2: 5 / 6 * A, As3: 5 / 6 * A, D: d, B: b }));
  }
  const resumenSec = new Map(tab("FRAME SECTION PROPERTY DEFINITIONS - SUMMARY").map((r) => [r.Name, r]));
  for (const r of tab("FRAME SECTION PROPERTY DEFINITIONS - GENERAL")) {
    const L2 = Lf * Lf, L4 = L2 * L2, A = num(r.Area) * L2;
    sec.set(r.Name, mods(resumenSec.get(r.Name) ?? r, { mat: r.Material, A, I33: num(r.I33) * L4, I22: num(r.I22) * L4, J: num(r.J) * L4,
      As2: num(r.As2, 5 / 6 * num(r.Area)) * L2, As3: num(r.As3, 5 / 6 * num(r.Area)) * L2, D: num(r.Depth) * Lf, B: num(r.Width) * Lf }));
  }
  for (const r of tab("FRAME SECTION PROPERTY DEFINITIONS - STEEL I/WIDE FLANGE")) {
    const d = num(r["Total Depth"] ?? r.t3) * Lf, bf = num(r["Top Flange Width"] ?? r.t2) * Lf, tf = num(r["Top Flange Thickness"] ?? r.tf) * Lf;
    const tw = num(r["Web Thickness"] ?? r.tw) * Lf, hw = d - 2 * tf, A = 2 * bf * tf + hw * tw;
    sec.set(r.Name, mods(r, { mat: r.Material, A, I33: (bf * d ** 3 - (bf - tw) * hw ** 3) / 12, I22: 2 * tf * bf ** 3 / 12 + hw * tw ** 3 / 12,
      J: (2 * bf * tf ** 3 + hw * tw ** 3) / 3, As2: tw * d, As3: 5 / 6 * 2 * bf * tf, D: d, B: bf }));
  }

  // ── losas ──
  const losa = new Map<string, { t: number; mat: string; tipo: string; mods: number[] }>();
  for (const r of tab("SLAB PROPERTY DEFINITIONS")) {
    const m8 = ["f11", "f22", "f12", "m11", "m22", "m12", "v13", "v23"].map((k) => num(r[`${k} Modifier`], 1));
    losa.set(r.Name, { t: num(r["Slab Thickness"]) * Lf, mat: r.Material, tipo: r["Modeling Type"] ?? "Shell-Thick", mods: m8 });
  }

  // ── muelles ──
  const ksArea = new Map<string, { ks: number; comp: boolean }>();
  for (const r of tab("SPRING PROPERTY DEFINITIONS - AREA SPRINGS")) {
    const k = r["Subgrade Modulus"] ?? r["Stiffnes U3"] ?? r["Stiffness U3"];
    const comp = /compression/i.test(r["Nonlinear Option"] ?? r["Nonlinear Option for U3"] ?? "");
    ksArea.set(r.Name, { ks: num(k) * pesoV, comp });
  }
  const kPunto = new Map<string, number[]>();
  for (const r of tab("SPRING PROPERTY DEFINITIONS - POINT SPRINGS")) {
    const k = ["UX", "UY", "UZ", "RX", "RY", "RZ"].map((c, i) => num(r[`Stiffness ${c}`]) * (i < 3 ? fl : Ff * Lf));
    kPunto.set(r.Name, k);
  }

  // ── puntos ──
  const P = new Map<string, V3>();
  for (const r of tab("POINT OBJECT CONNECTIVITY")) P.set(r.UniqueName, [num(r.X) * Lf, num(r.Y) * Lf, num(r.Z) * Lf]);

  // nudos del modelo (fundidos por coordenada, 0.1 mm)
  const nudos: V3[] = [], idx = new Map<string, number>();
  const clave = (p: V3) => p.map((v) => Math.round(v * 1e4)).join("|");
  const nudo = (p: V3): number => { const k = clave(p); let i = idx.get(k); if (i === undefined) { i = nudos.length; nudos.push([...p] as V3); idx.set(k, i); } return i; };
  for (const p of P.values()) nudo(p);     // todos los puntos son nudos (columnas, cargas, extremos)

  // ── losas → malla ──
  const asigLosa = new Map(tab("AREA ASSIGNMENTS - SECTION PROPERTIES").map((r) => [r.UniqueName, r["Section Property"]]));
  const asigKs = new Map(tab("AREA ASSIGNMENTS - AREA SPRINGS").map((r) => [r.UniqueName, r["Spring Property"]]));
  const tam = num(tab("ANALYSIS OPTIONS - AUTOMATIC MESH SETTINGS FOR FLOORS")[0]?.["Maximum Mesh Size"], 0.5 / Lf) * Lf;
  const celdas: { n: number[]; losa: string; ks?: { ks: number; comp: boolean } }[] = [];
  let compSolo = false;
  for (const r of tab("FLOOR OBJECT CONNECTIVITY")) {
    const nom = r["Unique Name"] ?? r.UniqueName;
    const pts: V3[] = [];
    for (let k = 1; r[`UniquePt${k}`] !== undefined; k++) { const p = P.get(r[`UniquePt${k}`]); if (p) pts.push(p); }
    if (pts.length < 3) { avisos.push(`losa «${nom}» con menos de 3 puntos: no se importa`); continue; }
    const ls = asigLosa.get(nom) ?? [...losa.keys()][0];
    if (!losa.has(ls)) { avisos.push(`losa «${nom}»: propiedad «${ls}» no encontrada`); continue; }
    const ks = asigKs.has(nom) ? ksArea.get(asigKs.get(nom)!) : undefined;
    if (ks?.comp) compSolo = true;
    // puntos del modelo que caen DENTRO de esta losa (mismo plano): nudos obligatorios de la malla
    const z0 = pts[0][2], plano = pts.every((p) => Math.abs(p[2] - z0) < 1e-6);
    const dentro = (q: V3) => {
      if (!plano || Math.abs(q[2] - z0) > 1e-6) return false;
      let c = false; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const a = pts[i], b = pts[j];
        if ((a[1] > q[1]) !== (b[1] > q[1]) && q[0] < (b[0] - a[0]) * (q[1] - a[1]) / (b[1] - a[1]) + a[0]) c = !c;
      } return c;
    };
    const extras = [...P.values()].filter(dentro);
    let malla: { nudos: V3[]; celdas: number[][] };
    try {
      const pv = pavimentar({ contorno: pts as any, huecos: [], extras: extras as any }, tam > 0 ? tam : 0.5);
      malla = { nudos: pv.nudos as unknown as V3[], celdas: pv.celdas };
    } catch (e: any) {
      if (pts.length !== 4) { avisos.push(`losa «${nom}»: no se pudo mallar (${e?.message ?? e})`); continue; }
      malla = { nudos: pts, celdas: [[0, 1, 2, 3]] };
    }
    const mapa = malla.nudos.map((p) => nudo(p as V3));
    for (const c of malla.celdas) celdas.push({ n: c.map((i) => mapa[i]), losa: ls, ks });
  }
  if (compSolo) avisos.push("muelles de área «Compression Only»: el cálculo es LINEAL (el suelo también tira); revisa que todo el suelo quede comprimido");

  // ── vigas: partidas en los nudos que caen sobre ellas ──
  const asigSec = new Map(tab("FRAME ASSIGNMENTS - SECTION PROPERTIES").map((r) => [r.UniqueName, r["Section Property"]]));
  const cargaDist = new Map<string, { pat: string; w: V3 }[]>();
  for (const r of tab("FRAME LOADS ASSIGNMENTS - DISTRIBUTED")) {
    if (!/force/i.test(r["Load Type"] ?? "Force")) { avisos.push(`carga de viga «${r.UniqueName}» de tipo ${r["Load Type"]}: no se importa`); continue; }
    const fa = num(r["Force A"]), fb = num(r["Force B"]);
    const ra = num(r["Relative Distance A"], 0), rb = num(r["Relative Distance B"], 1);
    if (Math.abs(fa - fb) > 1e-9 * Math.max(1, Math.abs(fa)) || ra > 1e-6 || rb < 1 - 1e-6)
      avisos.push(`carga de viga «${r.UniqueName}» parcial o trapecial: se toma uniforme ${N((fa + fb) / 2)} en toda la luz`);
    const w = (fa + fb) / 2 * fl, d = (r.Direction ?? "Gravity").toLowerCase();
    const v: V3 = d === "gravity" ? [0, 0, -w] : d === "x" ? [w, 0, 0] : d === "y" ? [0, w, 0] : d === "z" ? [0, 0, w] : [0, 0, -w];
    (cargaDist.get(r.UniqueName) ?? cargaDist.set(r.UniqueName, []).get(r.UniqueName)!).push({ pat: r["Load Pattern"] ?? "Dead", w: v });
  }
  const barras: { i: number; j: number; s: Sec; nombre: string; cargas: { pat: string; w: V3 }[] }[] = [];
  for (const r of tab("BEAM OBJECT CONNECTIVITY").concat(tab("COLUMN OBJECT CONNECTIVITY"))) {
    const nom = r["Unique Name"] ?? r.UniqueName;
    const a = P.get(r.UniquePtI), b = P.get(r.UniquePtJ);
    if (!a || !b) { avisos.push(`viga «${nom}»: puntos no encontrados`); continue; }
    const sn = asigSec.get(nom); const s = sec.get(sn ?? "");
    if (!s) { avisos.push(`viga «${nom}»: sección «${sn}» no soportada (rectangular de hormigón, General o I): no se importa`); continue; }
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], L2 = d[0] ** 2 + d[1] ** 2 + d[2] ** 2;
    const sobre: [number, number][] = [];
    nudos.forEach((q, k) => {
      const t = ((q[0] - a[0]) * d[0] + (q[1] - a[1]) * d[1] + (q[2] - a[2]) * d[2]) / L2;
      if (t <= 1e-6 || t >= 1 - 1e-6) return;
      if (Math.hypot(a[0] + t * d[0] - q[0], a[1] + t * d[1] - q[1], a[2] + t * d[2] - q[2]) < 1e-4) sobre.push([t, k]);
    });
    const cadena = [nudo(a), ...sobre.sort((x, y) => x[0] - y[0]).map((x) => x[1]), nudo(b)];
    for (let k = 0; k + 1 < cadena.length; k++) barras.push({ i: cadena[k], j: cadena[k + 1], s, nombre: nom, cargas: cargaDist.get(nom) ?? [] });
  }

  // ── apoyos, muelles de punto, cargas ──
  const apoyos = new Map<number, number[]>();
  for (const r of tab("JOINT ASSIGNMENTS - RESTRAINTS")) {
    const p = P.get(r.UniqueName); if (!p) continue;
    apoyos.set(nudo(p), ["UX", "UY", "UZ", "RX", "RY", "RZ"].map((c) => (si(r[c]) ? 1 : 0)));
  }
  const muelles: { n: number; dof: number; k: number }[] = [];
  for (const r of tab("JOINT ASSIGNMENTS - SPRINGS")) {
    const p = P.get(r.UniqueName), k = kPunto.get(r.SpringProp ?? r["Spring Property"]); if (!p || !k) continue;
    k.forEach((v, dof) => { if (v > 0) muelles.push({ n: nudo(p), dof, k: v }); });
  }
  const pats = new Map<string, number>();   // patrón → multiplicador de peso propio
  for (const r of tab("LOAD PATTERN DEFINITIONS")) pats.set(r.Name, num(r["Self Weight Multiplier"]));
  const cargas = new Map<string, Map<number, number[]>>();   // patrón → nudo → 6 (SUMADAS: dos `load` al mismo nudo se reemplazan)
  for (const r of tab("JOINT LOADS ASSIGNMENTS - FORCE")) {
    const p = P.get(r.UniqueName); if (!p) continue;
    const pat = r["Load Pattern"] ?? "Dead", n = nudo(p);
    const mp = cargas.get(pat) ?? cargas.set(pat, new Map()).get(pat)!;
    const v = mp.get(n) ?? [0, 0, 0, 0, 0, 0];
    ["FX", "FY", "FZ"].forEach((c, k) => (v[k] += num(r[c]) * Ff));
    ["MX", "MY", "MZ"].forEach((c, k) => (v[3 + k] += num(r[c]) * Ff * Lf));
    mp.set(n, v);
  }
  const otrasCargas = [...T.keys()].filter((t) => /LOAD/i.test(t) && /ASSIGN/i.test(t) && !/JOINT LOADS ASSIGNMENTS - FORCE|FRAME LOADS ASSIGNMENTS - DISTRIBUTED/.test(t) && tab(t).length);
  if (otrasCargas.length) avisos.push(`tablas de carga que aún no se importan: ${otrasCargas.join(", ")}`);
  for (const t of ["WALL OBJECT CONNECTIVITY", "TENDON OBJECT CONNECTIVITY"]) if (tab(t).length) avisos.push(`${tab(t).length} objetos de «${t}»: no se importan`);

  // ── el .heks ──
  const L: string[] = [];
  const nB = barras.length, nC = celdas.length;
  L.push(`# ${nombre} — importado de SAFE (.f2k) por Hekatan Struct`);
  L.push(`# ${nudos.length} nudos · ${nB} barras · ${nC} cáscaras (malla de ${N(tam)} m, como «Maximum Mesh Size» de SAFE)`);
  L.push("comportamiento safe");
  const dia = tab("ANALYSIS MODELING OPTIONS")[0];
  L.push("");
  L.push("# nudos: node id x y z");
  nudos.forEach((p, i) => L.push(`node ${i + 1} ${N(p[0])} ${N(p[1])} ${N(p[2])}`));
  L.push("");
  if (nB) {
    L.push("# barras: frame id nI nJ E A I22 I33 J nu rho D B   (6.º token = I22, 7.º = I33)");
    barras.forEach((b, k) => { const m = matDe(b.s.mat);
      L.push(`frame ${k + 1} ${b.i + 1} ${b.j + 1} ${N(m.E)} ${N(b.s.A)} ${N(b.s.I22)} ${N(b.s.I33)} ${N(b.s.J)} ${N(m.nu)} ${N(m.rho)}` + (b.s.D > 0 ? ` ${N(b.s.D)} ${N(b.s.B > 0 ? b.s.B : b.s.D)}` : "") + `   # ${b.nombre}`); });
    barras.forEach((b, k) => L.push(`as ${k + 1} ${N(b.s.As2)} ${N(b.s.As3)}`));
    barras.forEach((b, k) => { for (const c of b.cargas) L.push(`frameload ${k + 1} ${N(c.w[0])} ${N(c.w[1])} ${N(c.w[2])} ${c.pat.replace(/\s+/g, "_")}`); });
    L.push("");
  }
  if (nC) {
    L.push("# cáscaras: shell id n1 n2 n3 n4 t E q rho");
    const tipos: string[] = [];
    celdas.forEach((c, k) => { const l = losa.get(c.losa)!, m = matDe(l.mat), id = nB + k + 1;
      const n4 = c.n.length === 3 ? [...c.n, c.n[2]] : c.n;
      L.push(`shell ${id} ${n4.map((n) => n + 1).join(" ")} ${N(l.t)} ${N(m.E)} 0 ${N(m.rho)}`);
      const tp = /thin/i.test(l.tipo) ? "thin" : /membrane/i.test(l.tipo) ? "" : "thick";
      if (tp) tipos.push(`shelltype ${id} ${tp}`);
      if (/membrane/i.test(l.tipo)) L.push(`shellmod ${id} 1 1 1 0 0 0 0 0`);
      else if (l.mods.some((v) => v !== 1)) L.push(`shellmod ${id} ${l.mods.map(N).join(" ")}`);
      if (c.ks && c.ks.ks > 0) L.push(`areaspring ${id} ${N(c.ks.ks)} nodal${c.ks.comp ? " compresion" : ""}`);
    });
    L.push(...tipos);
    L.push("");
  }
  if (apoyos.size) { L.push("# apoyos"); for (const [n, a] of apoyos) L.push(`support ${n + 1} ${a.join(" ")}`); L.push(""); }
  if (muelles.length) { L.push("# muelles de punto"); for (const s of muelles) L.push(`spring ${s.n + 1} ${["ux", "uy", "uz", "rx", "ry", "rz"][s.dof]} ${N(s.k)}`); L.push(""); }
  // peso propio: el .heks tiene UNO global (va al patrón Dead)
  const conPP = [...pats].filter(([, f]) => f > 0);
  if (conPP.length) {
    L.push(`selfweight ${N(conPP[0][1])}`);
    if (conPP.length > 1 || !/^dead$/i.test(conPP[0][0])) avisos.push(`peso propio en ${conPP.map(([p, f]) => `${p}×${f}`).join(", ")}: el .heks lo aplica una vez, en Dead`);
  }
  for (const [pat, mp] of cargas) {
    const nom = pat.replace(/\s+/g, "_");
    L.push(`# patrón ${nom}`);
    for (const [n, v] of mp) if (v.some((x) => Math.abs(x) > 1e-12)) L.push(`load ${n + 1} ${v.map(N).join(" ")} ${nom}`);
  }
  if (si(dia?.["Rigid Diaphragm At Top"])) avisos.push("SAFE: «Rigid Diaphragm At Top» = Yes (los topes de columna se mueven juntos en planta); aún no se importa");
  L.push("");
  L.push("solve");
  const resumen = `${nudos.length} nudos, ${nB} barras, ${nC} cáscaras, ${apoyos.size} apoyos, ${muelles.length} muelles de punto, ${celdas.filter((c) => c.ks).length} cáscaras sobre suelo`;
  return { heks: L.join("\n"), avisos, resumen, nudos: nudos.length, barras: nB, cascaras: nC };
}
