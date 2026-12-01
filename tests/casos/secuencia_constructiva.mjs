/**
 * SECUENCIA CONSTRUCTIVA (caso «Construction Sequence», lineal, automática por niveles) — 1-dic-2026.
 *   Pórtico 15 pisos × 2 vanos (tests/secuencia/edificio15_secuencia.heks): muro A, columna B chica, columna C.
 *   Juez 1: rigidez directa 2D independiente por etapas (tests/secuencia/modelo_secuencia.py → oraculo_secuencia.json).
 *   Juez 2 (si existe tests/datos/secuencia_etabs.json): ETABS 22, misma geometría nudo a nudo, caso «de una vez» y
 *   staged construction por pisos (= Auto Construction Sequence, sin no linealidad geométrica).
 *   Además: la combinación U1 = 1.2·SECCONS + 1.6·Live = 1.2·(secuencial) + 1.6·(Live), y la carga de vano por caso.
 */
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { resolverHeks } from "../lib/heks.mjs";
import { RAIZ } from "../lib/wasm.mjs";

export const nombre = "secuencia-constructiva";
export const descripcion = "Secuencia constructiva (auto por niveles, lineal): M de vigas, N de columnas y Uz vs rigidez directa por etapas (y ETABS)";

const HEKS = join(RAIZ, "tests/secuencia/edificio15_secuencia.heks");

async function correrCaso(fLin, fSC) {
  globalThis.__hekatanFactoresPatron = fLin;
  globalThis.__hekatanFactoresSecuencia = fSC;
  try { return await resolverHeks(HEKS); }
  finally { globalThis.__hekatanFactoresPatron = undefined; globalThis.__hekatanFactoresSecuencia = undefined; }
}

/** extrae de Struct, por id de barra/nudo del .heks: M (convención del juez: −Mz), N, Uz */
export function extraer(r, O) {
  const idx = new Map();   // id de nudo -> índice
  for (const [id, p] of Object.entries(O.nodos)) {
    const k = r.nodes.findIndex((q) => Math.abs(q[0] - p[0]) < 1e-9 && Math.abs(q[1] - p[1]) < 1e-9 && Math.abs(q[2] - p[2]) < 1e-9);
    idx.set(+id, k);
  }
  const barras = new Map();
  for (const b of O.barras) {
    const e = r.elements.findIndex((el) => el.length === 2 && el[0] === idx.get(b.ni) && el[1] === idx.get(b.nj));
    const N = r.analyzeOutputs.normals.get(e), Mz = r.analyzeOutputs.bendingsZ.get(e);
    // el juez gira el eje local v a +z en vigas y a −x en columnas; CSI pone el eje 2 a +z (vigas) y +X (columnas)
    const sg = b.tipo === "viga" ? -1 : 1;
    barras.set(b.id, { N: [N[0], N[1]], M: [sg * Mz[0], sg * Mz[1]] });
  }
  const U = new Map();
  for (const [id, k] of idx) U.set(id, r.deformOutputs.deformations?.get(k) ?? [0, 0, 0, 0, 0, 0]);
  return { barras, U };
}

export function comparar(filas, que, S, ref, lim = 1e-4) {
  // ref = { F: {id: [N_i,V_i,M_i,N_j,V_j,M_j]}, U: {id: [ux,uz,θ]} } ; diferencias ABSOLUTAS (kN·m, kN, mm)
  let dM = 0, dN = 0, dU = 0, wM = "", wN = "", wU = "";
  for (const [id, f] of Object.entries(ref.F)) {
    const s = S.barras.get(+id);
    for (const [k, c] of [[0, 2], [1, 5]]) { const d = Math.abs(s.M[k] - f[c]); if (d > dM) { dM = d; wM = `barra ${id}: ${s.M[k].toFixed(4)} / ${f[c].toFixed(4)}`; } }
    for (const [k, c] of [[0, 0], [1, 3]]) { const d = Math.abs(s.N[k] - f[c]); if (d > dN) { dN = d; wN = `barra ${id}: ${s.N[k].toFixed(4)} / ${f[c].toFixed(4)}`; } }
  }
  for (const [id, u] of Object.entries(ref.U)) {
    const d = Math.abs(S.U.get(+id)[2] - u[1]) * 1000; if (d > dU) { dU = d; wU = `nudo ${id}: ${(S.U.get(+id)[2] * 1000).toFixed(4)} / ${(u[1] * 1000).toFixed(4)} mm`; }
  }
  filas.push({ que: `${que}: M vigas y columnas (kN·m, abs)`, medido: dM, limite: lim, ok: dM <= lim, detalle: wM });
  filas.push({ que: `${que}: N (kN, abs)`, medido: dN, limite: lim, ok: dN <= lim, detalle: wN });
  filas.push({ que: `${que}: Uz (mm, abs)`, medido: dU, limite: lim, ok: dU <= lim, detalle: wU });
}

export async function correr() {
  const O = JSON.parse(readFileSync(join(RAIZ, "tests/secuencia/oraculo_secuencia.json"), "utf8"));
  const filas = [];
  const una = extraer(await correrCaso({ Dead: 1, SDL: 1 }, null), O);
  comparar(filas, "de una vez (Dead+SDL) vs juez", una, O.casos.DEAD_SDL_unavez);
  const liv = extraer(await correrCaso({ Live: 1 }, null), O);
  comparar(filas, "Live (carga de vano del caso) vs juez", liv, O.casos.Live);
  const sc = extraer(await correrCaso({}, { Dead: 1, SDL: 1 }), O);
  comparar(filas, "SECUENCIAL vs juez", sc, O.casos.SECCONS);
  // combinación: 1.2·SECCONS + 1.6·Live
  const u1 = extraer(await correrCaso({ Live: 1.6 }, { Dead: 1.2, SDL: 1.2 }), O);
  const refU1 = { F: {}, U: {} };
  for (const id of Object.keys(O.casos.SECCONS.F)) refU1.F[id] = O.casos.SECCONS.F[id].map((v, k) => 1.2 * v + 1.6 * O.casos.Live.F[id][k]);
  for (const id of Object.keys(O.casos.SECCONS.U)) refU1.U[id] = O.casos.SECCONS.U[id].map((v, k) => 1.2 * v + 1.6 * O.casos.Live.U[id][k]);
  comparar(filas, "combo U1 = 1.2·SECCONS + 1.6·Live", u1, refU1);
  // el fenómeno: piso 15, momento en B (extremo j de la viga A-B): de una vez invierte, secuencial no
  const mU = una.barras.get(2150).M[1], mS = sc.barras.get(2150).M[1];
  filas.push({ que: "piso 15, M en B de la viga A-B: de una vez < 0 (invierte) y secuencial > 0 (hogging)", medido: mU < 0 && mS > 0 ? 0 : 1,
               limite: 0, ok: mU < 0 && mS > 0, detalle: `una vez ${mU.toFixed(3)} · secuencial ${mS.toFixed(3)} kN·m` });
  // juez ETABS (si se corrió)
  const fE = join(RAIZ, "tests/datos/secuencia_etabs.json");
  if (existsSync(fE)) {
    const E = JSON.parse(readFileSync(fE, "utf8"));
    for (const [caso, S] of [["DEAD_SDL_unavez", una], ["SECCONS", sc]]) if (E.casos?.[caso]) comparar(filas, `${caso} vs ETABS 22`, S, E.casos[caso], E.limite ?? 1e-3);
  }
  return filas;
}
