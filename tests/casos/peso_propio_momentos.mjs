/**
 * PESO PROPIO en los ESFUERZOS de barra (.heks con `selfweight 1`) — 1-dic-2026.
 *   Bug: el peso propio entraba solo como fuerzas nodales (reacciones y desplazamientos bien) y analyze() no sumaba su
 *   empotramiento: biempotrada con M = 0 en los extremos, voladizo 15.89 en vez de wL²/2 = 19.06.
 *   1) tests/peso_propio/viga_pp.heks: w = ρ·g·A; biempotrada (−wL²/12, +wL²/24, wL/2), voladizo (−wL²/2, wL),
 *      apuntalada con release (Timoshenko: M_i = −wL²/(2(4+φ)); φ = 0 → −wL²/8). Fórmula exacta y, si existe, ETABS 22 (tests/datos/peso_propio_etabs.json).
 *      Combinaciones (1.4D, 1.2D+1.6L, Live sola) y caso secuencial: el empotramiento va con el factor de Dead.
 *   2) Pórtico 15 pisos CON peso propio (tests/secuencia/edificio15_secuencia_pp.heks): de una vez, secuencia constructiva
 *      (el peso de cada piso en su etapa) y U1 = 1.2·SC + 1.6·Live vs juez propio (modelo_secuencia.py --pp) y ETABS 22.
 */
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { resolverHeks } from "../lib/heks.mjs";
import { RAIZ } from "../lib/wasm.mjs";
import { empaquetar, R } from "../lib/bundle.mjs";
import { extraer, comparar } from "./secuencia_constructiva.mjs";

export const nombre = "peso-propio-momentos";
export const descripcion = "Peso propio (selfweight) en M y V de barras: wL²/12, wL²/24, wL²/2, wL²/(2(4+φ)) vs fórmula y ETABS; combos y secuencia constructiva";

const W = 2.4 * 9.80665 * 0.18;   // kN/m
// Timoshenko de la V30x60 (As2 = 5/6·A, G = E/2.4): φ = 12·E·I33/(G·As2·L²) con L = 6. La apuntalada (release en j) depende
// de φ: M_i = wL²/(2(4+φ)) (Euler–Bernoulli, φ = 0: wL²/8). ETABS 22 da 18.9278 = la de Timoshenko.
const PHI = 12 * 2.5e7 * 0.0054 / ((2.5e7 / 2.4) * 0.15 * 36);
const G = (f) => globalThis.__hekatanFactoresPatron = f;

async function correr1(fLin, fSC, ruta) {
  globalThis.__hekatanFactoresPatron = fLin ?? undefined;
  globalThis.__hekatanFactoresSecuencia = fSC ?? undefined;
  try { return await resolverHeks(ruta); }
  finally { globalThis.__hekatanFactoresPatron = undefined; globalThis.__hekatanFactoresSecuencia = undefined; }
}

export async function correr() {
  const D = await empaquetar(`export * from "${R}/hekatan-ui/src/viewer/objects/utils/diagramaCSI";\n`, "diagramaCSI_pp");
  const filas = [];
  const fila = (que, med, ref, lim = 1e-4) => {
    const d = Math.abs(med - ref);
    filas.push({ que, medido: d, limite: lim, ok: d <= lim, detalle: `Struct ${med.toFixed(4)} / ref ${ref.toFixed(4)}` });
  };
  const HK = join(RAIZ, "tests/peso_propio/viga_pp.heks");
  // diagrama con el signo de ETABS en x (valorEnX: extremos + parábola de la carga de vano)
  const diag = (r, e, clave, x) => {
    const el = r.elements[e], a = r.nodes[el[0]], b = r.nodes[el[1]];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    return D.valorEnX(clave, r.analyzeOutputs[clave].get(e), r.analyzeOutputs.cargaVano?.get(e), L, x * L);
  };
  const idx = (r, ids) => {   // id de barra del .heks → índice (orden de aparición)
    const orden = [1, 3, 5, 6, 7];
    return orden.indexOf(ids);
  };
  for (const [fac, k, nom] of [[null, 1, "Dead"], [{ Dead: 1.4 }, 1.4, "1.4D"], [{ Dead: 1.2, Live: 1.6 }, 1.2, "1.2D+1.6L"], [{ Live: 1 }, 0, "Live"]]) {
    const r = await correr1(fac, null, HK);
    const w = k * W, L6 = 6, L3 = 3;
    fila(`${nom}: biempotrada M3 extremo i = −wL²/12`, diag(r, idx(r, 1), "bendingsZ", 0), -w * L6 * L6 / 12);
    fila(`${nom}: biempotrada M3 centro = +wL²/24 (parábola)`, diag(r, idx(r, 1), "bendingsZ", 0.5), w * L6 * L6 / 24);
    fila(`${nom}: biempotrada M3 extremo j = −wL²/12`, diag(r, idx(r, 1), "bendingsZ", 1), -w * L6 * L6 / 12);
    fila(`${nom}: biempotrada V2 extremo j = +wL/2`, diag(r, idx(r, 1), "shearsY", 1), w * L6 / 2);
    fila(`${nom}: voladizo M3 empotramiento = −wL²/2`, diag(r, idx(r, 3), "bendingsZ", 0), -w * L3 * L3 / 2);
    fila(`${nom}: voladizo M3 punta = 0`, diag(r, idx(r, 3), "bendingsZ", 1), 0);
    fila(`${nom}: partida al centro, M3 en el nudo central = +wL²/24`, diag(r, idx(r, 5), "bendingsZ", 1), w * L6 * L6 / 24);
    const Mi = w * L6 * L6 / (2 * (4 + PHI));
    fila(`${nom}: apuntalada (release j) M_i = −wL²/(2(4+φ))`, diag(r, idx(r, 7), "bendingsZ", 0), -Mi);
    fila(`${nom}: apuntalada M(L/2) = wL²/8 − M_i/2`, diag(r, idx(r, 7), "bendingsZ", 0.5), w * L6 * L6 / 8 - Mi / 2);
    fila(`${nom}: apuntalada M_j = 0 (release)`, diag(r, idx(r, 7), "bendingsZ", 1), 0);
    fila(`${nom}: reacción Rz biempotrada = wL/2`, r.deformOutputs.reactions.get(0)[2], w * L6 / 2);
    fila(`${nom}: reacción Rz apuntalada (i) = wL/2 + M_i/L`, r.deformOutputs.reactions.get(7)[2], w * L6 / 2 + Mi / L6);
  }
  // secuencia constructiva sobre el mismo modelo (una sola cota: una etapa) = de una vez
  {
    const r = await correr1(null, { Dead: 1 }, HK);
    fila("secuencial Dead: biempotrada M3 extremo = −wL²/12", diag(r, 0, "bendingsZ", 0), -W * 36 / 12);
    fila("secuencial Dead: biempotrada M3 centro = +wL²/24", diag(r, 0, "bendingsZ", 0.5), W * 36 / 24);
  }
  // signo del diagrama en los DOS planos (frameload −10 en z → M3, +5 en y → M2): −wL²/12 extremos, +wL²/24 centro
  {
    const r = await correr1(null, null, join(RAIZ, "tests/peso_propio/viga_planos.heks"));
    for (const [c, w] of [["bendingsZ", 10], ["bendingsY", 5]]) {
      fila(`frameload, ${c === "bendingsZ" ? "M3 (plano 1-2)" : "M2 (plano 1-3)"} extremo = −wL²/12`, diag(r, 0, c, 0), -w * 36 / 12);
      fila(`frameload, ${c === "bendingsZ" ? "M3" : "M2"} centro (parábola) = +wL²/24`, diag(r, 0, c, 0.5), w * 36 / 24);
      fila(`frameload, ${c === "bendingsZ" ? "M3" : "M2"} centro = nudo de la barra partida`, diag(r, 0, c, 0.5), diag(r, 1, c, 1));
    }
  }
  // ETABS 22 del modelo mínimo
  const fE = join(RAIZ, "tests/datos/peso_propio_etabs.json");
  if (existsSync(fE)) {
    const E = JSON.parse(readFileSync(fE, "utf8"));
    const r = await correr1(null, null, HK);
    for (const [id, est] of Object.entries(E.barras)) {
      const e = idx(r, +id);
      for (const s of est) {   // { x (0..1), M3, V2 } con el signo de ETABS
        fila(`ETABS barra ${id} x/L = ${s.x.toFixed(3)}: M3`, diag(r, e, "bendingsZ", s.x), s.M3, 1e-3);
        fila(`ETABS barra ${id} x/L = ${s.x.toFixed(3)}: V2`, diag(r, e, "shearsY", s.x), s.V2, 1e-3);
      }
    }
    for (const [n, rz] of Object.entries(E.reacciones)) {
      const k = r.nodes.findIndex((p) => Math.abs(p[0] - rz.xyz[0]) < 1e-9 && Math.abs(p[1] - rz.xyz[1]) < 1e-9);
      fila(`ETABS reacción nudo ${n}: Fz`, r.deformOutputs.reactions.get(k)[2], rz.F3, 1e-3);
      fila(`ETABS reacción nudo ${n}: My/Mx`, r.deformOutputs.reactions.get(k)[3] + r.deformOutputs.reactions.get(k)[4], rz.M1 + rz.M2, 1e-3);
    }
  }
  // pórtico de 15 pisos CON peso propio
  const H15 = join(RAIZ, "tests/secuencia/edificio15_secuencia_pp.heks");
  const O = JSON.parse(readFileSync(join(RAIZ, "tests/secuencia/oraculo_secuencia_pp.json"), "utf8"));
  const rUna = await correr1({ Dead: 1, SDL: 1 }, null, H15), rSC = await correr1({}, { Dead: 1, SDL: 1 }, H15);
  const una = extraer(rUna, O);
  comparar(filas, "15 pisos PP de una vez (Dead+SDL) vs juez", una, O.casos.DEAD_SDL_unavez);
  const sc = extraer(rSC, O);
  comparar(filas, "15 pisos PP SECUENCIAL vs juez", sc, O.casos.SECCONS);
  const u1 = extraer(await correr1({ Live: 1.6 }, { Dead: 1.2, SDL: 1.2 }, H15), O);
  const refU1 = { F: {}, U: {} };
  for (const id of Object.keys(O.casos.SECCONS.F)) refU1.F[id] = O.casos.SECCONS.F[id].map((v, k) => 1.2 * v + 1.6 * O.casos.Live.F[id][k]);
  for (const id of Object.keys(O.casos.SECCONS.U)) refU1.U[id] = O.casos.SECCONS.U[id].map((v, k) => 1.2 * v + 1.6 * O.casos.Live.U[id][k]);
  comparar(filas, "15 pisos PP combo U1 = 1.2·SECCONS + 1.6·Live", u1, refU1);
  const fE15 = join(RAIZ, "tests/datos/secuencia_etabs_pp.json");
  if (existsSync(fE15)) {
    const E = JSON.parse(readFileSync(fE15, "utf8"));
    for (const [caso, S] of [["DEAD_SDL_unavez", una], ["SECCONS", sc]]) if (E.casos?.[caso]) comparar(filas, `15 pisos PP ${caso} vs ETABS 22`, S, E.casos[caso], E.limite ?? 1e-3);
    // A LO LARGO de las 30 vigas (13 estaciones de ETABS cada una): M3 y V2 del diagrama, parábola del peso propio + vano
    for (const [caso, r] of [["DEAD_SDL_unavez", rUna], ["SECCONS", rSC]]) {
      let dM = 0, dV = 0, wM = "", wV = "";
      for (const b of O.barras) {
        if (b.tipo !== "viga") continue;
        const est = E.crudo?.[caso]?.[b.id]?.estaciones;
        if (!est) continue;
        const ia = r.nodes.findIndex((p) => O.nodos[b.ni].every((c, k) => Math.abs(c - p[k]) < 1e-9));
        const ib = r.nodes.findIndex((p) => O.nodos[b.nj].every((c, k) => Math.abs(c - p[k]) < 1e-9));
        const e = r.elements.findIndex((el) => el.length === 2 && el[0] === ia && el[1] === ib);
        est.sta.forEach((x, q) => {
          const m = diag(r, e, "bendingsZ", x / 6), v = diag(r, e, "shearsY", x / 6);
          if (Math.abs(m - est.M3[q]) > dM) { dM = Math.abs(m - est.M3[q]); wM = `viga ${b.id} x = ${x.toFixed(2)}: ${m.toFixed(4)} / ${est.M3[q].toFixed(4)}`; }
          if (Math.abs(v - est.V2[q]) > dV) { dV = Math.abs(v - est.V2[q]); wV = `viga ${b.id} x = ${x.toFixed(2)}: ${v.toFixed(4)} / ${est.V2[q].toFixed(4)}`; }
        });
      }
      filas.push({ que: `15 pisos PP ${caso}: M3 a lo largo de las vigas vs ETABS (kN·m, abs)`, medido: dM, limite: 1e-3, ok: dM <= 1e-3, detalle: wM });
      filas.push({ que: `15 pisos PP ${caso}: V2 a lo largo de las vigas vs ETABS (kN, abs)`, medido: dV, limite: 1e-3, ok: dV <= 1e-3, detalle: wV });
    }
  }
  void G;
  return filas;
}
