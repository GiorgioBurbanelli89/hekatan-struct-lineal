/**
 * CARGA DE BARRA sobre barras con RELEASE (frameload del .heks, carga de barra del lienzo, LINELOAD del e2k) — 1-dic-2026.
 *   Bug: la carga iba a los nudos como barra EMPOTRADA (wL/2, ±wL²/12) aunque la barra estuviera articulada, y analyze()
 *   restaba ese mismo empotramiento: empotrada-articulada L = 6 con 10 kN/m daba M = −30/−30 en vez de −wL²/(2(4+φ)) / 0.
 *   Arreglo: cargaUniformeBarraCondensada (hekatan-fem/src/utils/condensarCargaPorLiberaciones.ts), viga de Timoshenko.
 *   1) tests/carga_barra_release/viga_fl_release.heks: fórmulas exactas (empotrada-articulada, articulada-empotrada,
 *      biarticulada = simplemente apoyada, release solo de M2 vs solo de M3, plano 1-3), combos, Live, secuencial.
 *   2) ETABS 22 (tests/datos/carga_barra_release_etabs.json, tests/carga_barra_release/etabs_carga_release.py): estación a estación.
 *   3) El MISMO modelo por el importador e2k (el $et de ETABS: LINELOAD TRAPF + RELEASE, y una trapecial parcial).
 *   4) Releases de 6 banderas (lienzo / newBlank) = de 12.
 */
import { readFileSync, writeFileSync, existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolverHeks } from "../lib/heks.mjs";
import { RAIZ } from "../lib/wasm.mjs";
import { empaquetar, R } from "../lib/bundle.mjs";

export const nombre = "carga-barra-release";
export const descripcion = "frameload / carga de barra / LINELOAD sobre barras articuladas: wL²/(2(4+φ)), wL²/8, release M2 vs M3, combos, secuencial; vs fórmula y ETABS 22";

const E = 2.5e7, G = E / 2.4, A = 0.18, As = (5 / 6) * A, L = 6;
const PHI12 = 12 * E * 0.0054 / (G * As * L * L), PHI13 = 12 * E * 0.00135 / (G * As * L * L);
const Mp = (w, phi) => w * L * L / (2 * (4 + phi));      // empotrada-articulada, Timoshenko

async function correr1(fLin, fSC, ruta) {
  globalThis.__hekatanFactoresPatron = fLin ?? undefined;
  globalThis.__hekatanFactoresSecuencia = fSC ?? undefined;
  const l = console.log; console.log = () => {};
  try { return await resolverHeks(ruta); }
  finally { console.log = l; globalThis.__hekatanFactoresPatron = undefined; globalThis.__hekatanFactoresSecuencia = undefined; }
}

export async function correr() {
  const D = await empaquetar(`export * from "${R}/hekatan-ui/src/viewer/objects/utils/diagramaCSI";\n`, "diagramaCSI_cbr");
  const F = await empaquetar(`export { cargaUniformeBarraCondensada } from "${R}/hekatan-fem/src/utils/condensarCargaPorLiberaciones";\n`, "cbr_fem");
  const filas = [];
  const fila = (que, med, ref, lim = 1e-4) => {
    const d = Math.abs(med - ref);
    filas.push({ que, medido: d, limite: lim, ok: d <= lim, detalle: `Struct ${med.toFixed(4)} / ref ${ref.toFixed(4)}` });
  };
  const diag = (r, e, clave, x) => {
    const el = r.elements[e], a = r.nodes[el[0]], b = r.nodes[el[1]];
    const Lb = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    return D.valorEnX(clave, r.analyzeOutputs[clave].get(e), r.analyzeOutputs.cargaVano?.get(e), Lb, x * Lb);
  };
  const HK = join(RAIZ, "tests/carga_barra_release/viga_fl_release.heks");
  // 1) fórmula, por caso / combinación (Dead = barras 1..6, Live = barra 7)
  for (const [fac, kD, kL, nom] of [[{ Dead: 1 }, 1, 0, "Dead"], [{ Dead: 1.4 }, 1.4, 0, "1.4D"], [{ Dead: 1.2, Live: 1.6 }, 1.2, 1.6, "1.2D+1.6L"], [{ Live: 1 }, 0, 1, "Live"]]) {
    const r = await correr1(fac, null, HK);
    const w = 10 * kD, wy = 5 * kD, wl = 8 * kL;
    fila(`${nom}: empotrada-articulada M3_i = −wL²/(2(4+φ))`, diag(r, 0, "bendingsZ", 0), -Mp(w, PHI12));
    fila(`${nom}: empotrada-articulada M3_j = 0`, diag(r, 0, "bendingsZ", 1), 0);
    fila(`${nom}: empotrada-articulada M3(L/2) = wL²/8 − M_i/2`, diag(r, 0, "bendingsZ", 0.5), w * L * L / 8 - Mp(w, PHI12) / 2);
    fila(`${nom}: empotrada-articulada V2_j = wL/2 − M_i/L`, diag(r, 0, "shearsY", 1), w * L / 2 - Mp(w, PHI12) / L);
    fila(`${nom}: articulada-empotrada M3_i = 0`, diag(r, 1, "bendingsZ", 0), 0);
    fila(`${nom}: articulada-empotrada M3_j = −wL²/(2(4+φ))`, diag(r, 1, "bendingsZ", 1), -Mp(w, PHI12));
    fila(`${nom}: biarticulada M3 extremos = 0`, Math.abs(diag(r, 2, "bendingsZ", 0)) + Math.abs(diag(r, 2, "bendingsZ", 1)), 0);
    fila(`${nom}: biarticulada M3 centro = wL²/8`, diag(r, 2, "bendingsZ", 0.5), w * L * L / 8);
    fila(`${nom}: biarticulada V2 extremo = wL/2`, Math.abs(diag(r, 2, "shearsY", 0)), w * L / 2);
    fila(`${nom}: release SOLO M2 (carga en 1-2) M3 = −wL²/12 en i`, diag(r, 3, "bendingsZ", 0), -w * L * L / 12);
    fila(`${nom}: release SOLO M2 (carga en 1-2) M3 = −wL²/12 en j`, diag(r, 3, "bendingsZ", 1), -w * L * L / 12);
    fila(`${nom}: release SOLO M3 M3_i = −wL²/(2(4+φ12))`, diag(r, 4, "bendingsZ", 0), -Mp(w, PHI12));
    fila(`${nom}: release SOLO M3 M3_j = 0`, diag(r, 4, "bendingsZ", 1), 0);
    fila(`${nom}: release SOLO M2, carga +Y (plano 1-3) M2_i = −wL²/(2(4+φ13))`, diag(r, 5, "bendingsY", 0), -Mp(wy, PHI13));
    fila(`${nom}: release SOLO M2, carga +Y M2_j = 0`, diag(r, 5, "bendingsY", 1), 0);
    fila(`${nom}: Live empotrada-articulada M3_i`, diag(r, 6, "bendingsZ", 0), -Mp(wl, PHI12));
    fila(`${nom}: Live empotrada-articulada M3_j = 0`, diag(r, 6, "bendingsZ", 1), 0);
    fila(`${nom}: reacción Rz empotrada-articulada (i) = wL/2 + M_i/L`, r.deformOutputs.reactions.get(0)[2], w * L / 2 + Mp(w, PHI12) / L);
    fila(`${nom}: reacción My en el nudo articulado (j) = 0`, r.deformOutputs.reactions.get(1)[4], 0);
  }
  // secuencia constructiva (una cota: una etapa) = de una vez
  {
    const r = await correr1({}, { Dead: 1, Live: 1 }, HK);
    fila("secuencial: empotrada-articulada M3_i", diag(r, 0, "bendingsZ", 0), -Mp(10, PHI12));
    fila("secuencial: empotrada-articulada M3_j = 0", diag(r, 0, "bendingsZ", 1), 0);
    fila("secuencial: biarticulada M3 centro = wL²/8", diag(r, 2, "bendingsZ", 0.5), 45);
    fila("secuencial: Live empotrada-articulada M3_i", diag(r, 6, "bendingsZ", 0), -Mp(8, PHI12));
  }
  // 2) ETABS 22, estación a estación (8 por barra), casos Dead y Live
  const fE = join(RAIZ, "tests/datos/carga_barra_release_etabs.json");
  const Et = existsSync(fE) ? JSON.parse(readFileSync(fE, "utf8")) : null;
  const contraETABS = (r, caso, etiqueta, barras) => {
    for (const b of barras) {
      const est = Et.casos[caso].barras[String(b)];
      let dM = 0, dV = 0, peor = "";
      for (const s of est) {
        const m3 = diag(r, b - 1, "bendingsZ", s.x), m2 = diag(r, b - 1, "bendingsY", s.x);
        const v2 = diag(r, b - 1, "shearsY", s.x), v3 = diag(r, b - 1, "shearsZ", s.x);
        const dm = Math.max(Math.abs(m3 - s.M3), Math.abs(m2 - s.M2)), dv = Math.max(Math.abs(v2 - s.V2), Math.abs(v3 - s.V3));
        if (dm > dM) { dM = dm; peor = `x/L ${s.x.toFixed(3)}: M3 ${m3.toFixed(4)} / ${s.M3.toFixed(4)}, M2 ${m2.toFixed(4)} / ${s.M2.toFixed(4)}`; }
        dV = Math.max(dV, dv);
      }
      filas.push({ que: `${etiqueta} ${caso} barra ${b}: M2/M3 a lo largo vs ETABS 22 (kN·m)`, medido: dM, limite: 1e-4, ok: dM <= 1e-4, detalle: peor });
      filas.push({ que: `${etiqueta} ${caso} barra ${b}: V2/V3 a lo largo vs ETABS 22 (kN)`, medido: dV, limite: 1e-4, ok: dV <= 1e-4 });
    }
  };
  if (Et) {
    for (const caso of ["Dead", "Live"]) contraETABS(await correr1({ [caso]: 1 }, null, HK), caso, ".heks", [1, 2, 3, 4, 5, 6, 7]);
  }
  // 3) el MISMO modelo por el importador e2k ($et de ETABS: LINELOAD TRAPF + RELEASE; barra 8 trapecial parcial 0→12 en 0.2L–0.8L)
  const fK = join(RAIZ, "tests/datos/carga_barra_release.e2k");
  if (Et && existsSync(fK)) {
    const mod = await empaquetar(`export { e2kAHeks } from "${R}/examples/src/shared/e2kAHeks";\n`, "e2k-cbr");
    const l = console.log, w = console.warn, i = console.info; console.log = console.warn = console.info = () => {};
    let res; try { res = mod.e2kAHeks(readFileSync(fK, "latin1"), "carga_barra_release.e2k", {}); } finally { console.log = l; console.warn = w; console.info = i; }
    const fh = join(mkdtempSync(join(tmpdir(), "cbr-")), "cbr.heks"); writeFileSync(fh, res.heks);
    for (const caso of ["Dead", "Live"]) {
      const r = await correr1({ [caso]: 1 }, null, fh);
      contraETABS(r, caso, "e2k", [1, 2, 3, 4, 5, 6, 7]);
      // trapecial parcial: extremos exactos (Timoshenko + condensación); el diagrama interior es el de carga uniforme equivalente
      const e8 = Et.casos[caso].barras["8"];
      fila(`e2k ${caso} barra 8 (trapecial parcial, empotrada-articulada) M3_i vs ETABS`, diag(r, 7, "bendingsZ", 0), e8[0].M3);
      fila(`e2k ${caso} barra 8 M3_j = 0 vs ETABS`, diag(r, 7, "bendingsZ", 1), e8[e8.length - 1].M3);
      fila(`e2k ${caso} barra 8 V2_i vs ETABS`, diag(r, 7, "shearsY", 0), e8[0].V2);
      fila(`e2k ${caso} barra 8 V2_j vs ETABS`, diag(r, 7, "shearsY", 1), e8[e8.length - 1].V2);
    }
  }
  // 4) releases de 6 banderas (lienzo) = 12 banderas
  {
    const ei = (rel) => ({ elasticities: new Map([[0, E]]), shearModuli: new Map([[0, G]]), areas: new Map([[0, A]]),
      momentsOfInertiaY: new Map([[0, 0.00135]]), momentsOfInertiaZ: new Map([[0, 0.0054]]), momentReleases: new Map([[0, rel]]) });
    const a = F.cargaUniformeBarraCondensada([0, 0, 0], [6, 0, 0], [0, 0, -10], ei([false, false, false, false, true, true]), 0);
    const b = F.cargaUniformeBarraCondensada([0, 0, 0], [6, 0, 0], [0, 0, -10], ei([false, false, false, false, false, false, false, false, false, false, true, true]), 0);
    fila("6 banderas (lienzo) = 12 banderas: vector condensado", Math.max(...a.map((v, k) => Math.abs(v - b[k]))), 0, 1e-12);
    fila("lienzo, empotrada-articulada: momento nodal i = wL²/(2(4+φ))", a[4], Mp(10, PHI12));
    fila("lienzo, empotrada-articulada: momento nodal j = 0", a[10], 0, 1e-12);
  }
  return filas;
}
