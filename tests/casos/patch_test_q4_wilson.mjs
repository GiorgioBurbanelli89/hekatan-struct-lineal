/**
 * Patch test de 4 elementos DISTORSIONADOS (nudo interior en (2.3, 1.7)) para el
 * Q4 con modos incompatibles de Wilson — Taylor, Beresford & Wilson (1976).
 *
 * TBW 1976 son DOS cosas: derivar los modos con el jacobiano del CENTRO **y**
 * escalarlos por detJ0/detJ. Sin la segunda, ∫ B_α dA ≠ 0 y el elemento no
 * reproduce un campo de deformación constante. Hasta el 1-dic-2026 faltaba en
 * la membrana (`getMembraneK` del C++ = drillingTypes 0/1/2, `_k_membrana` de
 * Python): 0.78 % aquí (|R5| = 5.61 en el residuo). `planeQ4Solve` además
 * cruzaba J01/J10 en la inversa del jacobiano (5.7 % aun sin modos).
 * En rectángulo detJ = detJ0 y nada de esto se ve.
 *
 * Borde: campo exacto con muelle rígido k·u (como patch_test_sap2000.mjs).
 * Límite 1e-6 %: es exacto o está mal.
 */
import { cargarFem } from "../lib/bundle.mjs";

const E = 30000, NU = 0.25;
const P = [[0, 0], [2, 0], [4, 0], [0, 1.4], [2.3, 1.7], [4, 1.6], [0, 3], [2, 3], [4, 3]];
const EL = [[0, 1, 4, 3], [1, 2, 5, 4], [3, 4, 7, 6], [4, 5, 8, 7]];
const BORDE = [0, 1, 2, 3, 5, 6, 7, 8], INT = 4;
// [ux, uy, uz, rx, ry, rz]; rx = +dw/dy, ry = -dw/dx
const campo = (x, y) => [1e-3 * (2 * x + y), 1e-3 * (x + 3 * y), 1e-3 * (x * x + x * y + y * y) / 2,
  1e-3 * (x + 2 * y) / 2, -1e-3 * (2 * x + y) / 2, 0];

export const nombre = "patch-test-q4-wilson";
export const descripcion = "Q4 + modos incompatibles (TBW 1976 con detJ0/detJ): parche de 4 elementos distorsionados";

export async function correr() {
  const { deform, planeQ4Solve } = await cargarFem();
  function resolver(T, pf, dt, gdls, quietos) {
    const nodes = P.map(([x, y]) => [x, y, 0]);
    const m = (v) => new Map(EL.map((_, k) => [k, v]));
    const K = E * T * 1e8, supports = new Map(), loads = new Map(), springs = [];
    for (let n = 0; n < nodes.length; n++) {
      const f = [false, false, false, false, false, false]; for (const g of quietos) f[g] = true; supports.set(n, f);
    }
    for (const n of BORDE) {
      const u = campo(...P[n]); const f = [0, 0, 0, 0, 0, 0];
      for (const g of gdls) { springs.push({ node: n, dof: g, k: K }); f[g] = K * u[g]; }
      loads.set(n, f);
    }
    const ei = { thicknesses: m(T), elasticities: m(E), poissonsRatios: m(NU), densities: m(0), plateFormulations: m(pf) };
    if (dt !== null) ei.drillingTypes = m(dt);
    const u = deform(nodes, EL, { supports, loads }, ei, springs).deformations.get(INT);
    let peor = 0;
    for (const g of gdls) {
      const ref = Math.max(...P.map(([x, y]) => Math.abs(campo(x, y)[g])));
      peor = Math.max(peor, Math.abs(u[g] - campo(...P[INT])[g]) / ref * 100);
    }
    return peor;
  }
  const filas = [];
  const fila = (que, medido) => filas.push({ que, medido, limite: 1e-6, ok: medido <= 1e-6, detalle: "" });
  for (const dt of [2, 1, 0, null]) fila(`WASM membrana drillingTypes ${dt ?? "defecto"}`, resolver(1, 0, dt, [0, 1], [2, 3, 4]));
  for (const T of [0.05, 1]) for (const pf of [0, 1])
    fila(`WASM flexión pf ${pf} (${pf ? "DKQ" : "MITC4 + Wilson"}) t=${T}`, resolver(T, pf, null, [2, 3, 4], [0, 1]));
  for (const inc of [true, false]) {
    const bcs = [];
    for (const n of BORDE) { const u = campo(...P[n]); bcs.push({ node: n, dof: 0, value: u[0] }, { node: n, dof: 1, value: u[1] }); }
    const r = planeQ4Solve({ E, nu: NU, thickness: 1, incompatibleModes: inc, nodes: P, elements: EL, bcs, pointLoads: [] });
    const u5 = r.nodeResults[INT], ex = campo(...P[INT]);
    fila(`planeQ4Solve (TS) incompatibles=${inc}`, Math.max(Math.abs(u5.ux - ex[0]), Math.abs(u5.uy - ex[1])) / 12e-3 * 100);
  }
  return filas;
}
