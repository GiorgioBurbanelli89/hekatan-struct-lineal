/**
 * Cúpula geodésica de doble capa (cara de cubo sobre esfera), aluminio 6061-T6, E.030 + AA-LRFD.
 * Reconstrucción paramétrica de la publicación «Cúpula geodésica de 145 m en SAP2000» del
 * Ing. Ruben J. Gonzalez P. (a partir de su descripción; NO es su modelo). Núcleo: cupulaCore.ts.
 *
 *  ?t=cupula-geodesica
 *
 * Rendimiento (~9 000 barras): el cálculo es un solver de cercha propio (3 GDL, K en banda,
 * LDLᵀ), Ritz en TS y CQC por barra; se CACHEA por los parámetros de cálculo, así que cambiar
 * el color o el apoyo mostrado no recalcula. Las barras coloreadas son UN LineSegments2.
 */
import * as THREE from "three";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import type { ExampleDef, BuildStates, ModalPanelApi } from "../workspace/exampleRegistry";
import {
  generarCupula, analizar, dimensionar, tubo, CATALOGO, ALU, G, COMBOS, GRUPOS, e030, resistencia, constantesPandeo,
  type Geo, type Resultado, type Tubo, type ParamsAnalisis,
} from "./cupulaCore";
import { exportS2k } from "../shared/s2kExporter";
import { DISENO_DEFECTO } from "./disenoDefecto";

const P = (folder: string, label: string, def: number, min: number, max: number, step: number, extra: Record<string, unknown> = {}) =>
  ({ default: def, min, max, step, label, folder, ...extra });

interface Calculo {
  clave: string; geo: Geo; sec: Tubo[]; res: Resultado; otro: Resultado; iter: number; ms: number;
  apoyoMostrado: number;   // 1 = bloque de 6, 0 = 1 nudo
}
let cache: Calculo | null = null;

function paramsAnalisis(p: Record<string, number>): ParamsAnalisis {
  return { zona: Math.round(p.zona), suelo: Math.round(p.suelo), U: p.U, R: p.Rcoef, qD: p.qD, qL: p.qL, nModos: Math.round(p.nModos), escala: p.escala };
}

export function claveCalculo(p: Record<string, number>) {
  const pg = { R: p.Resf, f: p.flecha, n: Math.round(p.n), h: p.h, patron: Math.round(p.patron), mapeo: Math.round(p.mapeo) };
  const pa = paramsAnalisis(p);
  return { pg, pa, clave: JSON.stringify([pg, pa, p.dimensionar, p.objetivo, p.Dmin, p.Dmax, p.D0, p.t0, p.D1, p.t1, p.D2, p.t2, p.D3, p.t3]) };
}

/** Secciones: dimensionadas por barra con el catálogo (con el bloque de 6 nudos) o por grupo (manual).
 *  Con los parámetros por defecto se usa el dimensionado GUARDADO (disenoDefecto.ts, generado por
 *  tests/casos/cupula_geodesica.mjs --guardar): la página abre en ~1 s en vez de ~6 s. */
function calcular(p: Record<string, number>): Calculo {
  const { pg, pa, clave } = claveCalculo(p);
  const apoyo = Math.round(p.apoyo);
  if (cache && cache.clave === clave) {
    if (cache.apoyoMostrado !== apoyo) { const t = cache.res; cache.res = cache.otro; cache.otro = t; cache.apoyoMostrado = apoyo; }
    return cache;
  }
  const t0 = performance.now();
  const geo = generarCupula(pg);
  let sec: Tubo[], bloque: Resultado, iter = 1;
  if (p.dimensionar && clave === DISENO_DEFECTO.clave) {
    const bin = atob(DISENO_DEFECTO.idx);
    const cat = CATALOGO.filter(([D]) => D >= p.Dmin - 0.05 && D <= p.Dmax + 0.05).map(([D, t]) => tubo(D, t));
    sec = Array.from(bin, (ch) => cat[ch.charCodeAt(0)]);
    bloque = analizar(geo, sec, geo.apoyos6, pa); iter = DISENO_DEFECTO.iter;
  } else if (p.dimensionar) {
    const d = dimensionar(geo, geo.apoyos6, pa, p.objetivo, p.Dmin, p.Dmax);
    sec = Array.from(d.idx, (k) => d.cat[k]); bloque = d.res; iter = d.iter;
  } else {
    const porGrupo = [tubo(p.D0, p.t0), tubo(p.D1, p.t1), tubo(p.D2, p.t2), tubo(p.D3, p.t3), tubo(p.D3, p.t3)];
    sec = Array.from(geo.grupo, (g) => porGrupo[g]);
    bloque = analizar(geo, sec, geo.apoyos6, pa);
  }
  // las MISMAS secciones con 1 nudo por esquina: lo que cuenta la publicación (19.8 → < 1.0)
  const uno = analizar(geo, sec, geo.apoyos1, pa);
  cache = { clave, geo, sec, res: apoyo ? bloque : uno, otro: apoyo ? uno : bloque, iter, ms: performance.now() - t0, apoyoMostrado: apoyo };
  return cache;
}

// ── colores ──────────────────────────────────────────────────────────────
function colorRatio(r: number, c: THREE.Color) {
  if (!(r >= 0)) return c.setRGB(0.5, 0.5, 0.5);
  if (r > 1) return c.setRGB(0.95, 0.1, 0.85);              // magenta: no cumple
  const s = Math.min(1, r);                                   // azul → verde → amarillo → rojo
  const stops: Array<[number, number, number, number]> = [[0, 0.15, 0.35, 0.95], [0.5, 0.1, 0.8, 0.35], [0.8, 1, 0.85, 0.1], [1, 0.95, 0.15, 0.1]];
  for (let k = 0; k < stops.length - 1; k++) {
    const [a, ...ca] = stops[k], [b, ...cb] = stops[k + 1];
    if (s <= b) { const t = (s - a) / (b - a); return c.setRGB(ca[0] + t * (cb[0] - ca[0]), ca[1] + t * (cb[1] - ca[1]), ca[2] + t * (cb[2] - ca[2])); }
  }
  return c.setRGB(0.95, 0.15, 0.1);
}
function colorDiverge(v: number, vmax: number, c: THREE.Color) {
  const t = Math.max(-1, Math.min(1, v / (vmax || 1)));
  // compresión (−) azul, tracción (+) rojo, ~0 gris claro
  return t < 0 ? c.setRGB(0.85 + 0.75 * t, 0.85 + 0.55 * t, 0.9 + 0.05 * t) : c.setRGB(0.9 + 0.05 * t, 0.85 - 0.7 * t, 0.85 - 0.75 * t);
}
const PALETA_D = [88.9, 114.3, 168.3, 219.1, 273.1, 323.9, 457];
function colorSeccion(D: number, c: THREE.Color) {
  const t = Math.log(D / 88.9) / Math.log(457 / 88.9);
  return c.setHSL(0.66 - 0.66 * Math.max(0, Math.min(1, t)), 0.85, 0.5);
}

let lineas: LineSegments2 | null = null;
function barrasColoreadas(cal: Calculo, modo: number): THREE.Object3D[] {
  if (modo === 4) return [];
  const { geo, res } = cal;
  const ne = geo.elements.length;
  const pos = new Float32Array(ne * 6), col = new Float32Array(ne * 6);
  const c = new THREE.Color();
  let vmax = 0;
  const campo = modo === 1 ? res.Nu : res.ND;
  if (modo === 1 || modo === 2) for (let e = 0; e < ne; e++) vmax = Math.max(vmax, Math.abs(campo[e]));
  geo.elements.forEach(([i, j], e) => {
    const A = geo.nodes[i], B = geo.nodes[j];
    pos.set([A[0], A[1], A[2], B[0], B[1], B[2]], 6 * e);
    if (modo === 0) colorRatio(res.ratio[e], c);
    else if (modo === 3) colorSeccion(cal.sec[e].D, c);
    else colorDiverge(campo[e], vmax, c);
    col.set([c.r, c.g, c.b, c.r, c.g, c.b], 6 * e);
  });
  const g = new LineSegmentsGeometry();
  g.setPositions(pos); g.setColors(col);
  const m = new LineMaterial({ vertexColors: true, linewidth: 2.2, worldUnits: false });
  m.resolution.set(window.innerWidth, window.innerHeight);
  window.addEventListener("resize", () => m.resolution.set(window.innerWidth, window.innerHeight));
  lineas = new LineSegments2(g, m);
  lineas.name = "cupula-barras-coloreadas";
  lineas.renderOrder = 5;
  return [lineas];
}

// ── panel de resultados (abajo a la izquierda, plegable) ─────────────────
const f1 = (x: number, d = 1) => (Number.isFinite(x) ? x.toFixed(d) : "—");
const kgf = (kN: number) => (kN / G * 1000);   // kN → kgf (la publicación da los cortantes en kg)

function panelResultados(cal: Calculo, p: Record<string, number>) {
  const id = "cupula-panel";
  let div = document.getElementById(id) as HTMLDivElement | null;
  if (!div) {
    div = document.createElement("div");
    div.id = id;
    const movil = window.innerWidth < 700;
    Object.assign(div.style, {
      // a la DERECHA (a la izquierda está «Acceso rápido»), DEBAJO del panel «Plantas» (hasta y ≈ 322) y por encima de «Explícame» (y ≈ 740)
      position: "fixed", ...(movil ? { left: "8px", bottom: "96px" } : { right: "48px", top: "336px" }), zIndex: "40",
      // en el celular deja libre la columna de botones de la derecha
      boxSizing: "border-box", width: movil ? "calc(100vw - 72px)" : "430px", maxHeight: movil ? "34vh" : "calc(100vh - 500px)", overflow: "auto",
      background: "rgba(18,22,30,0.92)", color: "#e8edf5", font: "12px/1.35 system-ui, sans-serif",
      border: "1px solid #3a4558", borderRadius: "8px", padding: "6px 10px", boxShadow: "0 4px 18px rgba(0,0,0,.35)",
    } as CSSStyleDeclaration);
    div.dataset.abierto = movil ? "0" : "1";
    // en escritorio lo coloca el gestor de espacio (hekatan-ui/src/cad/espacioUI.ts): arriba a la derecha, sin pisar nada
    div.dataset.hkFlotante = "arriba-der"; div.dataset.hkEncoger = "1";
    document.body.appendChild(div);
    // si se cambia de ejemplo (el visor deja de tener NUESTRAS barras), el panel se va
    const vigilar = window.setInterval(() => {
      const st = (window as any).__hekatanStates, mio = (window as any).__cupula?.elementos;
      if (st && mio && st.elements?.rawVal !== mio) { div?.remove(); window.clearInterval(vigilar); }
    }, 800);
  }
  const { res, otro, geo } = cal;
  const r = res, bloque = cal.apoyoMostrado ? res : otro, uno = cal.apoyoMostrado ? otro : res;
  const abierto = div.dataset.abierto !== "0";
  const ne = geo.elements.length;
  // top 12 ratios
  const orden = Array.from({ length: ne }, (_, e) => e).sort((a, b) => r.ratio[b] - r.ratio[a]).slice(0, 12);
  const filas = orden.map((e, k) => {
    const s = cal.sec[e], R = resistencia(s, r.L[e]);
    const st = k === 0 ? "background:#7a1f5c;font-weight:600" : "";
    return `<tr style="${st}"><td>${e + 1}</td><td>${GRUPOS[geo.grupo[e]]}</td><td>Ø${s.D}×${s.t}</td><td>${f1(r.L[e], 2)}</td>` +
      `<td>${f1(r.Nu[e], 1)}</td><td>${COMBOS[r.combo[e]]}</td><td>${f1(r.Nu[e] >= 0 ? R.Pt : R.Pc, 1)}</td><td><b>${r.ratio[e].toFixed(3)}</b></td></tr>`;
  }).join("");
  const T = r.modos.T;
  const hist = new Map<number, number>(); cal.sec.forEach((s) => hist.set(s.D, (hist.get(s.D) ?? 0) + 1));
  const secs = [...hist.entries()].sort((a, b) => a[0] - b[0]).map(([D, k]) => `Ø${D}: ${k}`).join(" · ");
  const modoColor = Math.round(p.colorPor);
  const leyenda = modoColor === 0
    ? `<div style="height:8px;border-radius:3px;background:linear-gradient(90deg,#2659f2,#1acc59 50%,#ffd91a 80%,#f2261a);margin:3px 0"></div><div style="display:flex;justify-content:space-between"><span>0</span><span>0.5</span><span>0.8</span><span>1.0</span><span style="color:#f21ad9">&gt;1 magenta</span></div>`
    : modoColor === 1 || modoColor === 2
      ? `<div style="height:8px;border-radius:3px;background:linear-gradient(90deg,#1a40e6,#d9d9e6 50%,#f2261a);margin:3px 0"></div><div style="display:flex;justify-content:space-between"><span>compresión</span><span>0</span><span>tracción</span></div>`
      : modoColor === 3 ? `<div style="height:8px;border-radius:3px;background:linear-gradient(90deg,hsl(238,85%,50%),hsl(120,85%,50%),hsl(0,85%,50%));margin:3px 0"></div><div style="display:flex;justify-content:space-between"><span>Ø89</span><span>Ø457</span></div>` : "";
  const nomColor = ["ratio AA-LRFD", "axil último Nu", "axil por D (servicio)", "Ø del tubo", "—"][modoColor];
  div.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;cursor:pointer" data-plegar>
      <b>Cúpula ${f1(geo.luzDiag, 0)} m · ${ne} barras · ratio máx <span style="color:${r.ratioMax > 1 ? "#f25ac8" : "#7ee08a"}">${f1(r.ratioMax, 3)}</span></b>
      <span>${abierto ? "▾" : "▸"}</span></div>
    <div style="display:${abierto ? "block" : "none"}">
    <div style="opacity:.75;margin:2px 0 4px">Reconstrucción a partir de la descripción publicada (no es el modelo original). Color: ${nomColor}.</div>
    ${leyenda}
    <table style="width:100%;border-collapse:collapse;margin-top:4px">
      <tr><td>Nudos / barras</td><td>${geo.nodes.length} / ${ne}</td></tr>
      <tr><td>Luz diagonal / lado · flecha</td><td>${f1(geo.luzDiag, 2)} / ${f1(geo.luzLado, 2)} m · ${f1(p.flecha, 2)} m</td></tr>
      <tr><td>Peso de aluminio</td><td><b>${f1(r.peso * 1000, 0)} kg</b> (${f1(r.peso / (geo.luzLado ** 2) * 1000, 1)} kg/m² en planta)</td></tr>
      <tr><td>P sísmico (D + 0.25L)</td><td>${f1(r.pesoSismico, 0)} kN</td></tr>
      <tr><td>T1 · T2 · T3 (Ritz, ${T.length} vectores)</td><td>${T.slice(0, 3).map((x) => x.toFixed(4)).join(" · ")} s</td></tr>
      <tr><td>Masa participante X / Y / Z</td><td>${r.masaPart.map((x) => (100 * x).toFixed(1) + " %").join(" / ")}</td></tr>
      <tr><td>V dinámico → escalado (X)</td><td>${f1(kgf(r.Vdin[0]), 0)} → ${f1(kgf(r.Vdin[0] * r.fEsc[0]), 0)} kgf (est. ${f1(kgf(r.Vest[0]), 0)}, ×${f1(r.fEsc[0], 3)})</td></tr>
      <tr><td>Uz máx por D</td><td>${f1(-Math.min(...Array.from({ length: geo.nodes.length }, (_, k) => r.uD[3 * k + 2])) * 1000, 1)} mm</td></tr>
      <tr><td>Secciones (${cal.iter} vueltas, ${f1(cal.ms / 1000, 1)} s)</td><td style="font-size:11px">${secs}</td></tr>
    </table>
    <div style="margin-top:6px;padding:4px 6px;border:1px solid #556;border-radius:6px">
      <b>Mismas secciones, distinto apoyo</b> (lo que cuenta la publicación: 19.8 → &lt; 1.0)<br>
      1 nudo por esquina: ratio máx <b style="color:#f25ac8">${f1(uno.ratioMax, 2)}</b> (barra ${uno.barraMax + 1}, ${COMBOS[uno.combo[uno.barraMax]] ?? ""}) ·
      bloque de 6 nudos: <b style="color:#7ee08a">${f1(bloque.ratioMax, 3)}</b><br>
      <span style="opacity:.75">Con 1 nudo, toda la reacción de la esquina entra por 3 barras (2 cordones + 1 diagonal) dimensionadas para el bloque.</span>
    </div>
    <div style="margin-top:6px"><b>12 barras con mayor ratio</b> (máximo resaltado; Nu kN, tracción +)</div>
    <table style="width:100%;border-collapse:collapse;font-size:11px">
      <tr style="opacity:.7"><td>#</td><td>grupo</td><td>tubo</td><td>L m</td><td>Nu</td><td>combo</td><td>φPn</td><td>ratio</td></tr>${filas}</table>
    <div style="margin-top:6px;opacity:.8;font-size:11px">
      AA-LRFD 2000: tracción min(0.95·Fty, 0.85·Ftu)·Ag (Ft = 0.85·Ftu, como la corrección de la publicación);
      compresión K = 1, S = KL/r, λ = (S/π)√(Fcy/E), φcc = 1 − 0.21λ ≤ 0.95 (λ ≤ 1.2) ó 0.14λ + 0.58;
      Fn = Fcy (S ≤ S1 = ${f1(constantesPandeo().S1, 1)}), Bc − Dc·S (S ≤ Cc = ${f1(constantesPandeo().Cc, 1)}), π²E/S² (Tabla 3.3-4, T6).
      E.030: Z ${e030(paramsAnalisis(p)).Z}, U ${p.U}, S ${e030(paramsAnalisis(p)).S}, Tp ${e030(paramsAnalisis(p)).Tp} s, TL ${e030(paramsAnalisis(p)).TL} s, R ${p.Rcoef}; CQC 5 %; V ≥ ${Math.round(100 * p.escala)} % del estático (Art. 29.4.3).
    </div>
    <div style="margin-top:6px;display:flex;gap:6px;flex-wrap:wrap">
      <button data-s2k style="padding:3px 8px">⬇ .s2k (SAP2000)</button>
      <button data-heks style="padding:3px 8px">⬇ .heks</button>
      <button data-csv style="padding:3px 8px">⬇ ratios .csv</button>
    </div></div>`;
  div.querySelector("[data-plegar]")!.addEventListener("click", () => { div!.dataset.abierto = abierto ? "0" : "1"; panelResultados(cal, p); });
  const bajar = (nombre: string, texto: string) => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([texto], { type: "text/plain" }));
    a.download = nombre; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
  div.querySelector("[data-s2k]")?.addEventListener("click", () => bajar("cupula_geodesica.s2k", cupulaS2k(cal, p)));
  div.querySelector("[data-heks]")?.addEventListener("click", () => bajar("cupula_geodesica.heks", cupulaHeks(cal, p)));
  div.querySelector("[data-csv]")?.addEventListener("click", () => {
    const L = ["barra,ni,nj,grupo,D_mm,t_mm,L_m,ND_kN,NL_kN,NEx_kN,NEy_kN,Nu_kN,combo,ratio"];
    geo.elements.forEach(([i, j], e) => L.push([e + 1, i + 1, j + 1, GRUPOS[geo.grupo[e]], cal.sec[e].D, cal.sec[e].t, r.L[e].toFixed(4), r.ND[e].toFixed(3), r.NL[e].toFixed(3),
      r.NE[0][e].toFixed(3), r.NE[1][e].toFixed(3), r.Nu[e].toFixed(3), COMBOS[r.combo[e]], r.ratio[e].toFixed(4)].join(",")));
    bajar("cupula_ratios.csv", L.join("\n"));
  });
}

// ── exportadores (el mismo modelo nudo a nudo) ──────────────────────────
/** Cargas por nudo de cada patrón: Dead = peso propio a los nudos; SCM = qD; Live = qL (kN). */
function cargasNodales(cal: Calculo, p: Record<string, number>) {
  const { geo, sec } = cal;
  const Dead = new Map<number, number[]>(), SCM = new Map<number, number[]>(), Live = new Map<number, number[]>(), masas = new Map<number, number>();
  const sum = (m: Map<number, number[]>, k: number, fz: number) => { const v = m.get(k) ?? [0, 0, 0, 0, 0, 0]; v[2] += fz; m.set(k, v); };
  geo.elements.forEach(([i, j], e) => {
    const A = geo.nodes[i], B = geo.nodes[j];
    const w = ALU.rho * sec[e].A * Math.hypot(B[0] - A[0], B[1] - A[1], B[2] - A[2]) * G;
    sum(Dead, i, -w / 2); sum(Dead, j, -w / 2);
  });
  for (let k = 0; k < geo.nExt; k++) {
    const A = geo.areaTrib[k];
    if (p.qD) sum(SCM, k, -p.qD * A);
    if (p.qL) sum(Live, k, -p.qL * A);
    const m = (p.qD + 0.25 * p.qL) * A / G;
    if (m > 0) masas.set(k, m);
  }
  return { Dead, SCM, Live, masas };
}

/** .s2k de SAP2000 24: cercha espacial (M2, M3 liberados en I y J, T en I; GDL activos UX UY UZ),
 *  tubos como secciones General con sus A, I, J; peso propio a los nudos (Dead, SelfWtMult 0),
 *  SCM y Live por nudo; masa = elementos + (qD + 0.25 qL)/g en los nudos; caso modal de N modos. */
export function cupulaS2k(cal: Calculo, p: Record<string, number>): string {
  const { geo, sec, res } = cal;
  const ei = entradasElemento(geo, sec);
  const c = cargasNodales(cal, p);
  const supports = new Map<number, boolean[]>();
  for (const k of res.apoyos) supports.set(k, [true, true, true, false, false, false]);
  const ni: any = { supports, loads: new Map(), masses: c.masas, cargasPorPatron: { Dead: c.Dead, SCM: c.SCM, Live: c.Live } };
  (ei as any).selfWeight = 0;
  (ei as any).combos = [
    { name: "U1_14D", items: [["Dead", 1.4], ["SCM", 1.4]] },
    { name: "U2_12D16L", items: [["Dead", 1.2], ["SCM", 1.2], ["Live", 1.6]] },
  ];
  let txt = exportS2k({ nodes: geo.nodes as any, elements: geo.elements as any, nodeInputs: ni, elementInputs: ei as any, title: "cupula_geodesica", patrones: true, ...({ modalModes: Math.round(p.nModos) } as any) });
  txt = txt.replace(/UX=Yes\s+UY=Yes\s+UZ=Yes\s+RX=Yes\s+RY=Yes\s+RZ=Yes/, "UX=Yes   UY=Yes   UZ=Yes   RX=No   RY=No   RZ=No");
  return txt;
}

/** .heks del mismo modelo (frames articulados, peso propio a los nudos, masas, apoyos). */
export function cupulaHeks(cal: Calculo, p: Record<string, number>): string {
  const { geo, sec, res } = cal;
  const c = cargasNodales(cal, p);
  const L: string[] = [
    `# Cupula geodesica de doble capa (cara de cubo sobre esfera) - Hekatan Struct, ?t=cupula-geodesica`,
    `# Reconstruccion a partir de la descripcion publicada por R. Gonzalez (no es su modelo).`,
    `# R=${p.Resf} f=${p.flecha} n=${p.n} h=${p.h}  ${geo.nodes.length} nudos, ${geo.elements.length} barras, aluminio 6061-T6`,
    `# Barras ARTICULADAS (M2 M3 sueltos en I y J, T en I). Peso propio a los nudos (Dead). Unidades kN, m, t.`,
    `selfweight 0`,
    `# node ID X Y Z`,
  ];
  geo.nodes.forEach((n, k) => L.push(`node ${k + 1} ${n[0].toFixed(6)} ${n[1].toFixed(6)} ${n[2].toFixed(6)}`));
  L.push(`# frame ID nI nJ E A I22 I33 J nu rho`);
  geo.elements.forEach(([i, j], e) => { const s = sec[e]; L.push(`frame ${e + 1} ${i + 1} ${j + 1} ${ALU.E} ${s.A.toPrecision(8)} ${s.I.toPrecision(8)} ${s.I.toPrecision(8)} ${s.J.toPrecision(8)} ${ALU.nu} ${ALU.rho}   # D${s.D}x${s.t}`); });
  geo.elements.forEach((_, e) => L.push(`release ${e + 1} 0 0 0 1 1 1 0 0 0 0 1 1`));
  for (const k of res.apoyos) L.push(`support ${k + 1} 1 1 1 0 0 0`);
  for (const [nombre, m] of [["Dead", c.Dead], ["SCM", c.SCM], ["Live", c.Live]] as const)
    for (const [k, f] of m) L.push(`load ${k + 1} 0 0 ${f[2].toPrecision(10)} 0 0 0 ${nombre}`);
  for (const [k, m] of c.masas) L.push(`mass ${k + 1} ${m.toPrecision(10)}`);
  L.push(`combo U1 Dead 1.4 SCM 1.4`, `combo U2 Dead 1.2 SCM 1.2 Live 1.6`, `solve`);
  return L.join("\n") + "\n";
}

/** `visor`: sin releases (el visor dibuja un punto blanco por extremo liberado: 18 496 puntos) y con I = J = 0, que es
 *  la MISMA cercha para el WASM (los giros quedan sin rigidez y `getZerosIndices` los saca). Los ficheros (.s2k, .heks)
 *  llevan las I reales del tubo y los releases M2/M3 (+T en I), como se modela en SAP2000. */
function entradasElemento(geo: Geo, sec: Tubo[], visor = false) {
  const m = () => new Map<number, number>();
  const ei = { elasticities: m(), shearModuli: m(), areas: m(), momentsOfInertiaY: m(), momentsOfInertiaZ: m(), torsionalConstants: m(), densities: m(), poissonsRatios: m(),
    momentReleases: new Map<number, boolean[]>(), sectionLabels: new Map<number, string>() };
  const rel = [false, false, false, true, true, true, false, false, false, false, true, true];
  const Gs = ALU.E / (2 * (1 + ALU.nu));
  sec.forEach((s, e) => {
    const I = visor ? 0 : s.I;
    ei.elasticities.set(e, ALU.E); ei.shearModuli.set(e, Gs); ei.areas.set(e, s.A); ei.momentsOfInertiaY.set(e, I); ei.momentsOfInertiaZ.set(e, I);
    ei.torsionalConstants.set(e, visor ? 0 : s.J); ei.densities.set(e, ALU.rho); ei.poissonsRatios.set(e, ALU.nu);
    if (!visor) ei.momentReleases.set(e, rel);
  });
  return ei;
}

// ── el ejemplo ───────────────────────────────────────────────────────────
export const cupulaGeodesica: ExampleDef = {
  id: "cupula-geodesica",
  name: "Cúpula geodésica 145 m (aluminio, E.030)",
  category: "1️⃣ Frames · 🎯 6 GDL Espacial",
  defaultShellResult: "none",
  availableShellResults: [],
  hasModal: true,
  expandedFolders: ["Geometría", "Apoyos"],
  // cercha toda articulada: sin marcadores de nudo (eran cientos de cuadros blancos), sin la leyenda de pórtico ni PLANTAS
  vista: { nudos: false, leyendaTipos: false, plantas: false },
  guide: [
    "Cara de cubo proyectada sobre la esfera R; la flecha fija la apertura (f = R(1 − 1/√3) es el cubo exacto)",
    "n = 34 con el patrón desplazado da 8n² = 9 248 barras (la publicación: 9 216)",
    "Apoyos: «1 nudo» vs «bloque de 6 nudos» con las MISMAS secciones → mira el ratio en el panel",
    "Color de barras: ratio / axial / Ø; pasa el cursor por una barra: tubo, Nu, combinación y ratio",
    "Modal (Ritz) + espectro E.030 con CQC y cortante escalado al 90 % del estático",
  ],
  params: {
    Resf:   P("Geometría", "Radio esfera R (m)", 88.79, 20, 200, 0.01),
    flecha: P("Geometría", "Flecha f (m)", 38, 5, 80, 0.5),
    n:      P("Geometría", "Divisiones por lado n", 34, 4, 48, 1, { description: "patrón desplazado: barras = 8n²" }),
    h:      P("Geometría", "Peralte entre capas h (m)", 1.5, 0.5, 5, 0.1),
    patron: { default: 0, label: "Patrón doble capa", folder: "Geometría", options: { "Desplazado (semi-pirámides) 8n²": 0, "Cuadrado sobre cuadrado + montantes": 1 } },
    mapeo:  { default: 0, label: "Proyección de la cara", folder: "Geometría", options: { "Gnomónica (partes iguales)": 0, "Equiangular": 1 } },
    apoyo:  { default: 1, label: "Apoyo por esquina", folder: "Apoyos", options: { "Bloque de 6 nudos": 1, "1 nudo": 0 } },
    dimensionar: { default: 1, boolean: true, label: "Dimensionar por barra (catálogo)", folder: "Secciones" },
    objetivo: P("Secciones", "Ratio objetivo", 0.95, 0.5, 1, 0.01, { hiddenIf: (p: any) => !p.dimensionar }),
    Dmin:   { default: 88.9, label: "Ø mínimo (mm)", folder: "Secciones", options: Object.fromEntries(CATALOGO.map(([D]) => [`Ø${D}`, D])), hiddenIf: (p: any) => !p.dimensionar },
    Dmax:   { default: 457, label: "Ø máximo (mm)", folder: "Secciones", options: Object.fromEntries(CATALOGO.map(([D]) => [`Ø${D}`, D])), hiddenIf: (p: any) => !p.dimensionar },
    D0: P("Secciones", "Cordón ext. Ø (mm)", 168.3, 88.9, 457, 0.1, { hiddenIf: (p: any) => !!p.dimensionar }),
    t0: P("Secciones", "Cordón ext. t (mm)", 5.6, 2, 20, 0.1, { hiddenIf: (p: any) => !!p.dimensionar }),
    D1: P("Secciones", "Cordón int. Ø (mm)", 141.3, 88.9, 457, 0.1, { hiddenIf: (p: any) => !!p.dimensionar }),
    t1: P("Secciones", "Cordón int. t (mm)", 4.5, 2, 20, 0.1, { hiddenIf: (p: any) => !!p.dimensionar }),
    D2: P("Secciones", "Diagonal Ø (mm)", 114.3, 88.9, 457, 0.1, { hiddenIf: (p: any) => !!p.dimensionar }),
    t2: P("Secciones", "Diagonal t (mm)", 4.0, 2, 20, 0.1, { hiddenIf: (p: any) => !!p.dimensionar }),
    D3: P("Secciones", "Montante Ø (mm)", 114.3, 88.9, 457, 0.1, { hiddenIf: (p: any) => !!p.dimensionar }),
    t3: P("Secciones", "Montante t (mm)", 4.0, 2, 20, 0.1, { hiddenIf: (p: any) => !!p.dimensionar }),
    qD: P("Cargas", "Cubierta + correas qD (kN/m²)", 0.15, 0, 2, 0.05),
    qL: P("Cargas", "Viva de techo qL (kN/m²)", 0.30, 0, 2, 0.05),
    zona:  { default: 4, label: "E.030 zona", folder: "Sismo E.030", options: { "Z4 (0.45)": 4, "Z3 (0.35)": 3, "Z2 (0.25)": 2, "Z1 (0.10)": 1 } },
    suelo: { default: 1, label: "Perfil de suelo", folder: "Sismo E.030", options: { "S0 roca dura": 0, "S1 roca/suelo rígido": 1, "S2 intermedio": 2, "S3 blando": 3 } },
    U:     { default: 1.3, label: "Categoría U", folder: "Sismo E.030", options: { "A esencial 1.5": 1.5, "B importante 1.3": 1.3, "C común 1.0": 1.0 } },
    Rcoef: P("Sismo E.030", "R (reducción)", 4, 1, 8, 0.5, { description: "supuesto (la norma no trae cerchas de aluminio): como arriostrado concéntrico ordinario" }),
    escala: { default: 0.9, label: "V dinámico ≥ % del estático", folder: "Sismo E.030", options: { "90 % (irregular)": 0.9, "80 % (regular)": 0.8 } },
    nModos: P("Sismo E.030", "Vectores de Ritz", 60, 6, 120, 1),
    colorPor: { default: 0, label: "Barras coloreadas por", folder: "Vista", options: { "Ratio AA-LRFD": 0, "Axial último Nu": 1, "Axial D (servicio)": 2, "Ø del tubo": 3, "Ninguno": 4 } },
  },
  computedLabels: (p) => {
    const c = cache; if (!c) return {};
    const r = c.res;
    return {
      "Barras / nudos": `${c.geo.elements.length} / ${c.geo.nodes.length}`,
      "Luz diagonal": `${f1(c.geo.luzDiag, 2)} m`,
      "Peso aluminio": `${f1(r.peso * 1000, 0)} kg`,
      "T1 (Ritz)": `${f1(r.modos.T[0], 4)} s`,
      "Ratio máx": `${f1(r.ratioMax, 3)}`,
      "Ratio con el otro apoyo": `${f1(c.otro.ratioMax, 2)}`,
    };
  },
  build(p, states: BuildStates) {
    const cal = calcular(p);
    const { geo, sec, res } = cal;
    const nn = geo.nodes.length;
    const supports = new Map<number, [boolean, boolean, boolean, boolean, boolean, boolean]>();
    for (const k of res.apoyos) supports.set(k, [true, true, true, false, false, false]);
    const ei = entradasElemento(geo, sec, true);
    geo.elements.forEach((_, e) => {
      const s = sec[e];
      ei.sectionLabels.set(e, `${GRUPOS[geo.grupo[e]]} · tubo Ø${s.D}×${s.t} mm (6061-T6)\n` +
        `ratio ${res.ratio[e].toFixed(3)} (${COMBOS[res.combo[e]]}), Nu = ${res.Nu[e].toFixed(1)} kN\n` +
        `N: D ${res.ND[e].toFixed(1)} · L ${res.NL[e].toFixed(1)} · Ex ±${(res.NE[0]?.[e] ?? 0).toFixed(1)} · Ey ±${(res.NE[1]?.[e] ?? 0).toFixed(1)} kN`);
    });
    const deformations = new Map<number, number[]>(), reactions = new Map<number, number[]>();
    for (let k = 0; k < nn; k++) deformations.set(k, [res.uD[3 * k], res.uD[3 * k + 1], res.uD[3 * k + 2], 0, 0, 0]);
    for (const [k, v] of res.reacD) reactions.set(k, [v[0], v[1], v[2], 0, 0, 0]);
    const normals = new Map<number, [number, number]>();
    geo.elements.forEach((_, e) => normals.set(e, [-res.ND[e], res.ND[e]]));
    states.nodes.val = geo.nodes as any;
    states.elements.val = geo.elements as any;
    states.nodeInputs.val = { supports, loads: new Map() } as any;
    states.elementInputs.val = ei as any;
    states.deformOutputs.val = { deformations, reactions } as any;
    states.analyzeOutputs.val = { normals } as any;
    states.objects3D.val = barrasColoreadas(cal, Math.round(p.colorPor));
    try { panelResultados(cal, p); } catch (e) { console.warn("[cupula] panel:", e); }
    (window as any).__cupula = { cal, p: { ...p }, elementos: states.elements.rawVal };
  },
  runModal(p, states, modalPanel: ModalPanelApi) {
    const cal = calcular(p);
    const m = cal.res.modos;
    const nn = cal.geo.nodes.length;
    // el modo animado se ve sobre las barras del visor: las coloreadas (estáticas) se apagan
    if (lineas) lineas.visible = false;
    const modeShapes = m.phi.map((ph) => { const a = new Array(6 * nn).fill(0); for (let k = 0; k < nn; k++) { a[6 * k] = ph[3 * k]; a[6 * k + 1] = ph[3 * k + 1]; a[6 * k + 2] = ph[3 * k + 2]; } return a; });
    const out: any = {
      frequencies: m.T.map((t) => 1 / t), modeShapes,
      massParticipation: m.masaEf.map((x) => [x[0], x[1], x[2], 0, 0, 0]),
      totalMass: m.masaLibre,
    };
    modalPanel.render(out, {
      title: `Cúpula geodésica — ${m.T.length} vectores de Ritz (dependientes de la carga, X e Y)`,
      properties: [`Aluminio 6061-T6 E = 68.9 GPa, ρ = 2.7 t/m³ · masa libre ${f1(m.masaLibre, 1)} t · ΣUx ${f1(100 * cal.res.masaPart[0], 1)} % ΣUy ${f1(100 * cal.res.masaPart[1], 1)} %`],
    } as any);
  },
};
