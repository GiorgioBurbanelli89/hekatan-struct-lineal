/**
 * ENLACE RIGIDO DE ALABEO de la cascara Q4 (2-dic-2026): viga torcida de MacNeal-Harder y
 * modos rigidos de un Q4 alabeado.
 *
 * Las placas Q4 proyectan los nudos al plano medio (normal d02 x d13) y tiraban la altura h
 * de cada nudo. En la viga torcida 12x2 (|h|/t = 0.056) eso daba −72 % (Z) y −64 % (Y): un giro
 * de solido rigido movia los nudos dentro del plano y el elemento lo veia como deformacion.
 * Arreglo publicado (MacNeal 1978; Taylor 1987): u' = u − h·θy, v' = v + h·θx, K ← WᵀKW
 * (shellQ4.cpp `applyShellWarp`, hekatan-fem/src/utils/alabeoShell.ts, shell.py `shell_q4_alabeo`).
 *
 * Arbitros: MacNeal & Harder (1985) Tabla 3 (5.424e-3 Z, 1.754e-3 Y) y ASDShellQ4 de OpenSees
 * con la MISMA malla (validation/benchmarks_shell_sap2000/resultados/res_opensees.json:
 * 12x2 Z 5.4113e-3, Y 1.7576e-3). `alabeo off` (shellWarp = false) = el motor de antes.
 */
import { cargarFem } from "../lib/bundle.mjs";

export const nombre = "alabeo-viga-torcida";
export const descripcion = "enlace rigido de alabeo: viga torcida MacNeal-Harder 12x2/24x4 (≤ 1 %) y 6 modos rigidos de un Q4 alabeado";

function torcida(nl, nw, carga) {
  const L = 12, w = 1.1, t = 0.32, E = 29e6, nu = 0.22;
  const idx = (i, j) => i * (nw + 1) + j;
  const nodes = [];
  for (let i = 0; i <= nl; i++) {
    const x = L * i / nl, ph = Math.PI / 2 * x / L;
    for (let j = 0; j <= nw; j++) { const s = -w / 2 + w * j / nw; nodes.push([x, s * Math.cos(ph), s * Math.sin(ph)]); }
  }
  const quads = [];
  for (let i = 0; i < nl; i++) for (let j = 0; j < nw; j++) quads.push([idx(i, j), idx(i + 1, j), idx(i + 1, j + 1), idx(i, j + 1)]);
  const supports = new Map(), loads = new Map();
  for (let j = 0; j <= nw; j++) supports.set(idx(0, j), [true, true, true, true, true, true]);
  const k = carga === "z" ? 2 : 1;
  for (let j = 0; j <= nw; j++) { const f = [0, 0, 0, 0, 0, 0]; f[k] = (1 / nw) * (j === 0 || j === nw ? 0.5 : 1); loads.set(idx(nl, j), f); }
  return { nodes, quads, ni: { supports, loads }, E, nu, t, lee: idx(nl, nw / 2), k };
}

export async function correr() {
  const { deform, analyze } = await cargarFem();
  const filas = [];
  const REF = { z: 5.424e-3, y: 1.754e-3 }, ASD = { z: 5.4113e-3, y: 1.7576e-3 };
  for (const carga of ["z", "y"]) for (const [nl, nw] of [[12, 2], [24, 4]]) for (const pf of [1, 0]) {
    const m = torcida(nl, nw, carga);
    const M = (v) => new Map(m.quads.map((_, i) => [i, v]));
    const ei = (warp) => ({ elasticities: M(m.E), poissonsRatios: M(m.nu), thicknesses: M(m.t),
      shearModuli: M(m.E / (2 * (1 + m.nu))), plateFormulations: M(pf), shellWarp: warp });
    const u = deform(m.nodes, m.quads, m.ni, ei(true)).deformations.get(m.lee)[m.k];
    const u0 = deform(m.nodes, m.quads, m.ni, ei(false)).deformations.get(m.lee)[m.k];
    const e = Math.abs(u / REF[carga] - 1) * 100;
    const tipo = pf ? "Thin" : "Thick";
    filas.push({ que: `torcida ${carga.toUpperCase()} ${nl}x${nw} ${tipo}`, medido: e, limite: 1, ok: e <= 1,
      detalle: `${u.toExponential(4)} vs ${REF[carga]} (MH 1985)` + (nl === 12 ? `, ASDShellQ4 ${ASD[carga]}` : "") +
        `; sin alabeo ${u0.toExponential(4)} (${((u0 / REF[carga] - 1) * 100).toFixed(1)} %)` });
  }

  // ── 6 modos rigidos de un Q4 MUY alabeado (h = 0.18): 3 nudos con el movimiento rigido impuesto,
  //    el 4o libre y sin carga tiene que seguirlo; y lo recuperado (F, M) tiene que ser 0.
  const nodes = [[0, 0, 0], [2, 0, 0.3], [2.2, 1.5, -0.2], [-0.1, 1.4, 0.25]], c = [0.5, 0.4, 0.1];
  for (const pf of [0, 1]) {
    let peor = 0, peorF = 0;
    for (let k = 0; k < 6; k++) {
      const t = [0, 1, 2].map((j) => (j === k ? 1e-3 : 0)), w = [0, 1, 2].map((j) => (j + 3 === k ? 1e-3 : 0));
      const rig = (p) => { const r = [p[0] - c[0], p[1] - c[1], p[2] - c[2]];
        return [t[0] + w[1] * r[2] - w[2] * r[1], t[1] + w[2] * r[0] - w[0] * r[2], t[2] + w[0] * r[1] - w[1] * r[0], ...w]; };
      const ni = { supports: new Map([0, 1, 2].map((i) => [i, [true, true, true, true, true, true]])),
        groundDisplacements: new Map([0, 1, 2].map((i) => [i, rig(nodes[i])])), loads: new Map() };
      const M = (v) => new Map([[0, v]]);
      const ei = { elasticities: M(2e8), poissonsRatios: M(0.3), thicknesses: M(0.05), shearModuli: M(2e8 / 2.6), plateFormulations: M(pf) };
      const out = deform(nodes, [[0, 1, 2, 3]], ni, ei);
      const u4 = out.deformations.get(3), r4 = rig(nodes[3]);
      peor = Math.max(peor, ...u4.map((v, j) => Math.abs(v - r4[j]) / 1e-3));
      const a = analyze(nodes, [[0, 1, 2, 3]], ei, out);
      for (const f of ["membraneXX", "membraneYY", "membraneXY", "bendingXX", "bendingYY", "bendingXY"])
        peorF = Math.max(peorF, ...[].concat(a[f]?.get(0) ?? 0).map(Math.abs));
    }
    filas.push({ que: `modos rigidos Q4 alabeado ${pf ? "Thin" : "Thick"}`, medido: peor * 100, limite: 1e-6, ok: peor < 1e-8 && peorF < 1e-6,
      detalle: `|u4 − u_rigido|/|u| = ${peor.toExponential(1)}, |F|,|M| recuperados ≤ ${peorF.toExponential(1)} (sin alabeo: 0.165 y 2430)` });
  }
  return filas;
}
