/**
 * Carga repartida LINEAL A TROZOS sobre una barra -> vector nodal CONSISTENTE (12, globales).
 *
 * La usan los lectores de CSI (e2kParser: LINELOAD UNIFF/TRAPF y peso propio; s2kParser:
 * FRAME LOADS - DISTRIBUTED con RelDist y peso propio) para que una carga parcial o trapecial
 * entre al solver igual que en mesa_modelo.py (`_hermite_loads`) y en CSI:
 *
 *   q(s) = q0 + (q1 - q0)(s - s0)/(s1 - s0)  en  [s0, s1] (s desde el nudo i, longitud real)
 *   w(s) = q(s) * dir   (dir = vector unitario GLOBAL; GRAV = [0, 0, -1])
 *
 *   componente transversal  -> Hermite:  F_i = ∫q N1 ds, M_i = ∫q N2 ds (t × dir),
 *                                         F_j = ∫q N3 ds, M_j = ∫q N4 ds (t × dir)
 *   componente axial        -> lineal:   F_i = ∫q (1-x) ds, F_j = ∫q x ds
 *
 * Para la uniforme de extremo a extremo da exactamente w·L/2 y ±(L²/12)(t×w): lo mismo que
 * ya escribian el cliModeler y los parsers para UNIFF. Integracion: Gauss de 3 puntos por
 * trozo (q lineal × cubica = grado 4: exacta).
 *
 * El vector de EMPOTRAMIENTO PERFECTO es el opuesto (fe = -eq): `analyze()` lo suma a k·u
 * (campo `elementInputs.frameFixedEnd`) para dar los esfuerzos de barra de verdad.
 */
const GP = [-Math.sqrt(3 / 5), 0, Math.sqrt(3 / 5)];
const GW = [5 / 9, 8 / 9, 5 / 9];

export function cargaBarraConsistente(
  a: number[], b: number[], s0: number, s1: number, q0: number, q1: number, dir: number[],
  timo?: { angDeg?: number; phi12: number; phi13: number } | null,
): number[] {
  // (1-dic-2026) TIMOSHENKO: con φ de la barra, las funciones de forma de la viga de Timoshenko (las del solver) por
  // plano; con φ = 0 son las de Hermite. Una carga NO simétrica (trapecial, parcial) da otro empotramiento: empotrada-
  // articulada con 0→12 kN/m entre 0.2L y 0.8L, Hermite 19.9336, Timoshenko 19.9701 = ETABS 22.
  if (timo && (timo.phi12 || timo.phi13)) return cargaBarraTimoshenko(a, b, s0, s1, q0, q1, dir, timo.angDeg ?? 0, timo.phi12, timo.phi13);
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const L = Math.hypot(d[0], d[1], d[2]);
  const out = new Array(12).fill(0);
  if (!(L > 1e-12) || !(s1 - s0 > 1e-12)) return out;
  const t = [d[0] / L, d[1] / L, d[2] / L];
  const da = t[0] * dir[0] + t[1] * dir[1] + t[2] * dir[2];             // componente axial
  const dp = [dir[0] - da * t[0], dir[1] - da * t[1], dir[2] - da * t[2]]; // transversal
  const txd = [t[1] * dir[2] - t[2] * dir[1], t[2] * dir[0] - t[0] * dir[2], t[0] * dir[1] - t[1] * dir[0]];
  let n1 = 0, n2 = 0, n3 = 0, n4 = 0, l1 = 0, l2 = 0;
  const h = (s1 - s0) / 2, c = (s1 + s0) / 2;
  for (let k = 0; k < 3; k++) {
    const s = c + h * GP[k], w = h * GW[k];
    const q = q0 + (q1 - q0) * (s - s0) / (s1 - s0);
    const x = s / L;
    n1 += w * q * (1 - 3 * x * x + 2 * x ** 3);
    n2 += w * q * L * x * (1 - x) ** 2;
    n3 += w * q * (3 * x * x - 2 * x ** 3);
    n4 += w * q * L * x * x * (x - 1);
    l1 += w * q * (1 - x);
    l2 += w * q * x;
  }
  for (let k = 0; k < 3; k++) {
    out[k] = n1 * dp[k] + l1 * da * t[k];
    out[3 + k] = n2 * txd[k];
    out[6 + k] = n3 * dp[k] + l2 * da * t[k];
    out[9 + k] = n4 * txd[k];
  }
  return out;
}

/** Como cargaBarraConsistente pero con las funciones de forma de Timoshenko de cada plano (ejes locales de CSI):
 *    N1 = [1 + φ − φξ − 3ξ² + 2ξ³]/(1+φ)            N2 = L[(1 + φ/2)ξ − (2 + φ/2)ξ² + ξ³]/(1+φ)
 *    N3 = [φξ + 3ξ² − 2ξ³]/(1+φ)                    N4 = L[−(φ/2)ξ − (1 − φ/2)ξ² + ξ³]/(1+φ)
 *  (desplazamiento exacto de la viga de Timoshenko por giro/flecha unitaria de un extremo: por Betti, empotramiento exacto). */
function cargaBarraTimoshenko(a: number[], b: number[], s0: number, s1: number, q0: number, q1: number, dir: number[],
                              angDeg: number, phi12: number, phi13: number): number[] {
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const L = Math.hypot(d[0], d[1], d[2]);
  const out = new Array(12).fill(0);
  if (!(L > 1e-12) || !(s1 - s0 > 1e-12)) return out;
  const [e1, e2, e3] = ejesLocalesCSI(a, b, angDeg);
  const dot = (u: number[], v: number[]) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
  const da = dot(e1, dir), d2 = dot(e2, dir), d3 = dot(e3, dir);
  const h = (s1 - s0) / 2, c = (s1 + s0) / 2;
  const integ = (ph: number) => {
    let n1 = 0, n2 = 0, n3 = 0, n4 = 0;
    for (let k = 0; k < 3; k++) {
      const s = c + h * GP[k], w = h * GW[k];
      const q = q0 + (q1 - q0) * (s - s0) / (s1 - s0);
      const x = s / L, k1 = 1 / (1 + ph);
      n1 += w * q * k1 * (1 + ph - ph * x - 3 * x * x + 2 * x ** 3);
      n2 += w * q * k1 * L * ((1 + ph / 2) * x - (2 + ph / 2) * x * x + x ** 3);
      n3 += w * q * k1 * (ph * x + 3 * x * x - 2 * x ** 3);
      n4 += w * q * k1 * L * (-(ph / 2) * x - (1 - ph / 2) * x * x + x ** 3);
    }
    return [n1, n2, n3, n4];
  };
  let l1 = 0, l2 = 0;
  for (let k = 0; k < 3; k++) {
    const s = c + h * GP[k], w = h * GW[k];
    const q = q0 + (q1 - q0) * (s - s0) / (s1 - s0);
    l1 += w * q * (1 - s / L); l2 += w * q * (s / L);
  }
  const P = integ(phi12), Q = integ(phi13);
  // carga según e2 (plano 1-2): fuerza en e2, momento en e1 × e2 = e3; según e3 (plano 1-3): momento en e1 × e3 = −e2
  for (let k = 0; k < 3; k++) {
    out[k] = l1 * da * e1[k] + P[0] * d2 * e2[k] + Q[0] * d3 * e3[k];
    out[3 + k] = P[1] * d2 * e3[k] - Q[1] * d3 * e2[k];
    out[6 + k] = l2 * da * e1[k] + P[2] * d2 * e2[k] + Q[2] * d3 * e3[k];
    out[9 + k] = P[3] * d2 * e3[k] - Q[3] * d3 * e2[k];
  }
  return out;
}

/** Suma `eq` (12) a las cargas nodales y su opuesto al empotramiento de la barra `elem`. */
export function acumularCargaBarra(
  loads: Map<number, number[]>, frameFixedEnd: Map<number, number[]>,
  elem: number, ni: number, nj: number, eq: number[],
) {
  const suma = (n: number, off: number) => {
    const p = loads.get(n) ?? [0, 0, 0, 0, 0, 0];
    for (let k = 0; k < 6; k++) p[k] += eq[off + k];
    loads.set(n, p);
  };
  suma(ni, 0); suma(nj, 6);
  const fe = frameFixedEnd.get(elem) ?? new Array(12).fill(0);
  for (let k = 0; k < 12; k++) fe[k] -= eq[k];
  frameFixedEnd.set(elem, fe);
}

// La condensación por releases vive en hekatan-fem (la usan también analyze() y la secuencia constructiva con
// `frameload`): un solo sitio, para que la carga nodal y el empotramiento no puedan discrepar.
export { condensarCargaPorLiberaciones } from "hekatan-fem";
import { ejesLocalesCSI } from "hekatan-fem";
