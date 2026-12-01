/**
 * SECUENCIA CONSTRUCTIVA (lineal, automática por niveles) — el «Auto Construction Sequence» de ETABS sin no
 * linealidad geométrica (1-dic-2026).
 *
 * Qué se sabe:  K·u = F es lineal; la viga del piso k se construye cuando los pisos de abajo YA se acortaron.
 * Qué se quiere: los esfuerzos que tiene el edificio construido piso a piso.
 * Qué se exige:  lo que se agrega nace SIN esfuerzo (la viga se cuela nivelada sobre columnas ya acortadas).
 * Qué sale:
 *
 *     etapa k (k = 1..n):  K_k = rigidez de los elementos de los niveles 1..k        (lo que existe)
 *                          F_k = cargas de los elementos que NACEN en el nivel k     (y las nodales de su nivel)
 *                          K_k·Δu_k = F_k
 *     resultado:           u = Σ_k Δu_k        f_e = Σ_{k ≥ k_e} (k_e·T·Δu_k) + f_empotramiento,e   (en la etapa k_e)
 *
 * Un elemento que nace en k_e no ve los Δu de las etapas anteriores (no existía): por eso nace sin esfuerzo, y con
 * esta suma incremental eso sale solo, sin «nivelar» nada a mano. Un nudo que aún no existe tiene Δu = 0 (se lo fija
 * en la etapa). «De una vez» = una sola etapa con todo: la diferencia es el término de asentamiento 6EIδ/L² de cada
 * viga, con δ = el acortamiento diferencial de sus apoyos que ocurrió ANTES de que la viga existiera.
 *
 * Nivel de un elemento = la cota más alta de sus nudos, redondeada al nivel de piso que la contiene (columna del
 * piso k y viga/losa del nivel k → etapa k). Niveles: los `pisosZ` dados o las cotas de los elementos horizontales.
 *
 * Camino a NO LINEAL GEOMÉTRICO (P-Δ, «Geometric Nonlinearity: P-Delta» de ETABS): en la etapa k usar
 * K_k + K_G(N_{k−1}) con los axiles acumulados de las etapas anteriores (pandeo.h ya arma K_G de barras y cáscaras),
 * iterar Newton en la etapa y actualizar la geometría (nudos nuevos a la cota deformada = «nivelados»). Material no
 * lineal / fluencia y retracción (time-dependent) = módulo Pro.
 */
import type { Node, Element, NodeInputs, ElementInputs, DeformOutputs, AnalyzeOutputs } from "./data-model";
import { deformCpp as deform } from "./deformCpp";
import { analyze } from "./analyze";
import { cargaUniformeBarraCondensada } from "./utils/condensarCargaPorLiberaciones";

type V6 = [number, number, number, number, number, number];

export interface EtapaSC { k: number; z: number; elementosNuevos: number; elementos: number; nudos: number; carga: number }

export interface OpcionesSC {
  /** Vector de cargas nodales COMPLETO del caso (patrones × factor, cargas de barra y peso propio incluidos). */
  cargas: Map<number, number[]>;
  /** Factor de cada patrón del caso (para repartir las cargas de barra y el peso propio por elemento). */
  factores?: Record<string, number> | null;
  /** Carga de vano por elemento del caso (globales, kN/m) — para el empotramiento en analyze. */
  frameLoads?: Map<number, [number, number, number]>;
  /** Empotramiento general (12, globales) por elemento del caso. */
  frameFixedEnd?: Map<number, number[]>;
  /** Muelles (nudo ≥ 0, o −(elemento+1) para muelles de área). */
  springs?: Array<{ node: number; dof: number; k: number }>;
  /** Cotas de piso (m). Si no vienen, se detectan. */
  pisosZ?: number[];
  tolZ?: number;
}

export interface ResultadoSC extends DeformOutputs {
  analyze: AnalyzeOutputs;
  etapas: EtapaSC[];
  niveles: number[];
  /** etapa en que nace cada elemento (1..n) */
  etapaElemento: number[];
}

const G0 = 9.80665;
const ceros = (): V6 => [0, 0, 0, 0, 0, 0];

/** Cotas de los niveles: las dadas, o las de los elementos «horizontales» (vigas y losas), o todas las de los nudos. */
export function nivelesDelModelo(nodes: Node[], elements: Element[], pisosZ?: number[], tol = 1e-3): number[] {
  const unicas = (zs: number[]) => {
    const s = [...zs].sort((a, b) => a - b), out: number[] = [];
    for (const z of s) if (!out.length || z - out[out.length - 1] > tol) out.push(z);
    return out;
  };
  if (pisosZ && pisosZ.length >= 1) return unicas(pisosZ);
  const zs: number[] = [];
  elements.forEach((e) => {
    const z = e.map((n) => nodes[n][2]);
    if (e.length >= 2 && Math.max(...z) - Math.min(...z) <= tol) zs.push(z[0]);
  });
  const zMin = Math.min(...nodes.map((p) => p[2]));
  return unicas(zs.length ? [zMin, ...zs] : nodes.map((p) => p[2]));
}

/** Etapa (1..n) de una cota: el primer nivel por encima (o igual) de z; lo de la base va a la 1. */
function etapaDeCota(z: number, niveles: number[], tol: number): number {
  for (let k = 1; k < niveles.length; k++) if (z <= niveles[k] + tol) return k;
  return Math.max(1, niveles.length - 1);
}

/**
 * Cargas nodales equivalentes que trae cada ELEMENTO (barras: cargas de vano por patrón y peso propio; cáscaras:
 * peso propio y carga de superficie). Mismas fórmulas que `cliModeler` al armar el vector de cargas.
 */
export function cargasDeLosElementos(nodes: Node[], elements: Element[], ei: ElementInputs, factores?: Record<string, number> | null) {
  const out = new Map<number, Array<[number, number[]]>>();
  const add = (e: number, n: number, v: number[]) => {
    const l = out.get(e) ?? (out.set(e, []), out.get(e)!);
    l.push([n, v]);
  };
  const x: any = ei as any;
  const fct = (p: string) => (factores ? (factores[p] ?? 0) : 1);
  // cargas de vano por patrón
  const porPat: Record<string, Map<number, [number, number, number]>> = x.frameLoadsPorPatron ?? (x.frameLoads ? { Dead: x.frameLoads } : {});
  for (const [pat, mp] of Object.entries(porPat)) {
    const f = fct(pat);
    if (!f || !mp) continue;
    for (const [e, w] of mp) {
      const el = elements[e];
      if (!el || el.length !== 2) continue;
      const eq = cargaUniformeBarraCondensada(nodes[el[0]], nodes[el[1]], w, x, e);   // condensada por releases, como cliModeler
      if (!eq) continue;
      add(e, el[0], eq.slice(0, 6).map((v) => f * v));
      add(e, el[1], eq.slice(6, 12).map((v) => f * v));
    }
  }
  // peso propio (patrón Dead), como cliModeler
  const sw = Number(x.selfWeight ?? 0) * fct("Dead");
  if (sw) {
    elements.forEach((e, i) => {
      const rho = x.densities?.get(i) ?? 0;
      if (!rho) return;
      if (e.length === 2) {
        // el MISMO vector que cliModeler puso en el Dead (condensado por releases); su opuesto va en frameFixedEnd
        const eqPP = (x.pesoPropioEq as Map<number, number[]> | undefined)?.get(i);
        if (eqPP) {
          const k = Number(fct("Dead"));
          add(i, e[0], eqPP.slice(0, 6).map((v) => k * v));
          add(i, e[1], eqPP.slice(6, 12).map((v) => k * v));
          return;
        }
        const A = x.areas?.get(i) ?? 0;
        const p0 = nodes[e[0]], p1 = nodes[e[1]];
        const d = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]];
        let L = Math.hypot(d[0], d[1], d[2]);
        const Lfull = L;
        const eo = x.endOffsets?.get(i);
        if (eo) {
          const dh = Math.hypot(d[0], d[1]);
          if (dh > 1e-9 && Math.abs(Math.atan2(Math.abs(d[2]), dh)) * 180 / Math.PI < 20) L = Math.max(L - eo[0] - eo[1], 0);
        }
        const wz = -A * rho * G0 * sw;
        const t = [d[0] / Lfull, d[1] / Lfull, d[2] / Lfull];
        const c = L * L / 12, txw = [t[1] * wz, -t[0] * wz, 0];
        add(i, e[0], [0, 0, wz * L / 2, c * txw[0], c * txw[1], 0]);
        add(i, e[1], [0, 0, wz * L / 2, -c * txw[0], -c * txw[1], 0]);
      } else if (e.length === 3 || e.length === 4) {
        const t = x.thicknesses?.get(i) ?? 0;
        const P = e.map((n) => nodes[n]);
        let a2 = 0;
        for (let k = 1; k < e.length - 1; k++) {
          const u = [0, 1, 2].map((c) => P[k][c] - P[0][c]), v = [0, 1, 2].map((c) => P[k + 1][c] - P[0][c]);
          a2 += Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
        }
        const W = a2 * t * rho * G0 * sw;
        for (const n of e) add(i, n, [0, 0, -W / e.length, 0, 0, 0]);
      }
    });
  }
  // carga de superficie (Dead), vector consistente (Gauss 2×2 con el jacobiano real; triángulo q·A/3)
  const fD = fct("Dead");
  if (fD && x.shellSurfaceLoads) {
    const g = 1 / Math.sqrt(3), GP = [[-g, -g], [g, -g], [g, g], [-g, g]];
    for (const [i, q] of x.shellSurfaceLoads as Map<number, number>) {
      const e = elements[i];
      if (!e || !q) continue;
      const P = e.map((n) => nodes[n]);
      if (e.length === 3) {
        const u = [0, 1, 2].map((c) => P[1][c] - P[0][c]), v = [0, 1, 2].map((c) => P[2][c] - P[0][c]);
        const A = Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
        for (const n of e) add(i, n, [0, 0, fD * q * A / 3, 0, 0, 0]);
      } else if (e.length === 4) {
        const f = [0, 0, 0, 0];
        for (const [xi, et] of GP) {
          const N = [0.25 * (1 - xi) * (1 - et), 0.25 * (1 + xi) * (1 - et), 0.25 * (1 + xi) * (1 + et), 0.25 * (1 - xi) * (1 + et)];
          const dNx = [-0.25 * (1 - et), 0.25 * (1 - et), 0.25 * (1 + et), -0.25 * (1 + et)];
          const dNe = [-0.25 * (1 - xi), -0.25 * (1 + xi), 0.25 * (1 + xi), 0.25 * (1 - xi)];
          const a = [0, 1, 2].map((c) => dNx.reduce((s, d, k) => s + d * P[k][c], 0));
          const b = [0, 1, 2].map((c) => dNe.reduce((s, d, k) => s + d * P[k][c], 0));
          const det = Math.hypot(a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]);
          for (let k = 0; k < 4; k++) f[k] += N[k] * q * det;
        }
        e.forEach((n, k) => add(i, n, [0, 0, fD * f[k], 0, 0, 0]));
      }
    }
  }
  return out;
}

/** Copia de elementInputs con SOLO los elementos `ids` (renumerados 0..m−1). Los Map por elemento se reindexan. */
const POR_NUDO = new Set(["cargaDeArea"]);
function subElementInputs(ei: ElementInputs, viejoANuevo: Map<number, number>): ElementInputs {
  const out: any = {};
  for (const [k, v] of Object.entries(ei as any)) {
    if (v instanceof Map && !POR_NUDO.has(k)) {
      const m = new Map();
      for (const [e, val] of v as Map<number, any>) { const n = viejoANuevo.get(e); if (n !== undefined) m.set(n, val); }
      out[k] = m;
    } else if (v instanceof Map || (v && typeof v === "object" && !Array.isArray(v) && Object.values(v).some((x) => x instanceof Map))) {
      // por nudo, o Record de Maps (por patrón, para exportar): fuera de la etapa
      continue;
    } else out[k] = v;
  }
  return out as ElementInputs;
}

function sumarEn(dst: Map<number, any>, key: number, v: any) {
  const a = dst.get(key);
  if (a === undefined) { dst.set(key, Array.isArray(v) ? v.map((x: any) => (Array.isArray(x) ? [...x] : x)) : v); return; }
  if (typeof v === "number") { dst.set(key, a + v); return; }
  if (Array.isArray(v)) for (let i = 0; i < v.length; i++) {
    if (Array.isArray(v[i])) for (let j = 0; j < v[i].length; j++) a[i][j] += v[i][j];
    else a[i] += v[i];
  }
}

/**
 * Análisis por etapas (secuencia constructiva automática por niveles), lineal. Ver la cabecera.
 */
export function secuenciaConstructiva(
  nodes: Node[], elements: Element[], nodeInputs: NodeInputs, elementInputs: ElementInputs, op: OpcionesSC,
): ResultadoSC {
  const tol = op.tolZ ?? 1e-3;
  const niveles = nivelesDelModelo(nodes, elements, op.pisosZ, tol);
  const nE = Math.max(1, niveles.length - 1);
  // etapa de cada elemento = la del nudo más alto
  const etapaElemento = elements.map((e) => etapaDeCota(Math.max(...e.map((n) => nodes[n][2])), niveles, tol));
  // etapa en que «aparece» cada nudo = la menor de sus elementos
  const etapaNudo = new Array(nodes.length).fill(Infinity);
  elements.forEach((e, i) => { for (const n of e) etapaNudo[n] = Math.min(etapaNudo[n], etapaElemento[i]); });
  // cargas por etapa: las de cada elemento en su etapa; el RESTO del vector (nodales del usuario, lo que no se reparte
  // por elemento) en la etapa en que aparece su nudo. Σ etapas = vector completo, por construcción.
  const Fk: Array<Map<number, number[]>> = Array.from({ length: nE + 1 }, () => new Map());
  const acum = (m: Map<number, number[]>, n: number, v: number[]) => {
    const a = m.get(n) ?? ceros();
    for (let c = 0; c < 6; c++) a[c] += v[c] ?? 0;
    m.set(n, a);
  };
  const resto = new Map<number, number[]>();
  for (const [n, v] of op.cargas) acum(resto, n, v);
  const porElem = cargasDeLosElementos(nodes, elements, elementInputs, op.factores);
  for (const [e, lista] of porElem) for (const [n, v] of lista) {
    acum(Fk[etapaElemento[e]], n, v);
    acum(resto, n, v.map((x) => -x));
  }
  for (const [n, v] of resto) {
    if (v.every((x) => Math.abs(x) < 1e-12)) continue;
    const k = Number.isFinite(etapaNudo[n]) ? etapaNudo[n] : 1;
    acum(Fk[k], n, v);
  }

  const deformations = new Map<number, V6>(), reactions = new Map<number, V6>();
  const A: any = {};
  const etapas: EtapaSC[] = [];
  const sup0 = nodeInputs.supports ?? new Map();
  const diaf0: Map<number, number> | undefined = (nodeInputs as any).diaphragms;
  for (let k = 1; k <= nE; k++) {
    const ids: number[] = [];
    elements.forEach((_, i) => { if (etapaElemento[i] <= k) ids.push(i); });
    const nuevos = ids.filter((i) => etapaElemento[i] === k).length;
    if (!ids.length) continue;
    const v2n = new Map<number, number>(); ids.forEach((e, j) => v2n.set(e, j));
    const activo = new Uint8Array(nodes.length);
    for (const e of ids) for (const n of elements[e]) activo[n] = 1;
    // nudos que aún no existen: fijos (Δu = 0)
    const supports = new Map(sup0);
    nodes.forEach((_, n) => { if (!activo[n]) supports.set(n, [true, true, true, true, true, true]); });
    const diaphragms = diaf0 ? new Map([...diaf0].filter(([n]) => activo[n])) : undefined;
    const loads = new Map<number, V6>();
    let cargaZ = 0;
    for (const [n, v] of Fk[k]) if (activo[n]) { loads.set(n, v as V6); cargaZ += v[2]; }
    const ni: any = { ...nodeInputs, supports, loads, ...(diaphragms ? { diaphragms } : {}) };
    const subEls = ids.map((e) => elements[e]);
    const ei: any = subElementInputs(elementInputs, v2n);
    const sel = <T,>(m?: Map<number, T>) => { if (!m) return undefined; const o = new Map<number, T>(); for (const e of ids) if (etapaElemento[e] === k && m.has(e)) o.set(v2n.get(e)!, m.get(e)!); return o; };
    ei.frameLoads = sel(op.frameLoads);          // empotramiento: solo los que NACEN ahora (su carga entra ahora)
    ei.frameFixedEnd = sel(op.frameFixedEnd);
    const sp = (op.springs ?? []).flatMap((s) => {
      if (s.node >= 0) return activo[s.node] ? [s] : [];
      const e = v2n.get(-s.node - 1);
      return e === undefined ? [] : [{ ...s, node: -(e + 1) }];
    });
    const d = deform(nodes, subEls, ni, ei, sp.length ? sp : undefined);
    const a = analyze(nodes, subEls, ei, d);
    d.deformations?.forEach((v, n) => { if (activo[n]) sumarEn(deformations as any, n, v); });
    d.reactions?.forEach((v, n) => { if (sup0.has(n)) sumarEn(reactions as any, n, v); });
    for (const [key, m] of Object.entries(a as any)) {
      if (!(m instanceof Map)) continue;
      const dst: Map<number, any> = A[key] ?? (A[key] = new Map());
      (m as Map<number, any>).forEach((v, j) => sumarEn(dst, ids[j], v));
    }
    etapas.push({ k, z: niveles[k], elementosNuevos: nuevos, elementos: ids.length, nudos: activo.reduce((s, x) => s + x, 0), carga: cargaZ });
  }
  // von Mises no es lineal: la suma de etapas no vale; se quita (los campos lineales sí se suman)
  delete A.vonMises;
  return { deformations, reactions, analyze: A as AnalyzeOutputs, etapas, niveles, etapaElemento };
}

/** Suma dos resultados (parte lineal + parte secuencial de una combinación). */
export function sumarResultados(a: { d: DeformOutputs; an: AnalyzeOutputs }, b: { d: DeformOutputs; an: AnalyzeOutputs }) {
  const d: any = { deformations: new Map(), reactions: new Map() };
  for (const src of [a.d, b.d]) {
    src.deformations?.forEach((v, n) => sumarEn(d.deformations, n, v));
    src.reactions?.forEach((v, n) => sumarEn(d.reactions, n, v));
  }
  const an: any = {};
  for (const src of [a.an, b.an]) for (const [k, m] of Object.entries(src as any)) {
    if (!(m instanceof Map)) { if (an[k] === undefined) an[k] = m; continue; }
    if (k === "vonMises") continue;
    const dst = an[k] ?? (an[k] = new Map());
    (m as Map<number, any>).forEach((v, e) => sumarEn(dst, e, v));
  }
  return { d: d as DeformOutputs, an: an as AnalyzeOutputs };
}
