/**
 * ENLACE RIGIDO DE ALABEO de la cascara Q4 (2-dic-2026). Espejo de shellQ4.cpp
 * (`shellWarpHeights`, `applyShellWarp`, `applyShellWarpDisp`).
 *
 * Las placas Q4 proyectan los 4 nudos al plano medio (normal = d02 x d13) y
 * descartan la altura h_i de cada nudo. En un elemento alabeado eso mete
 * rigidez espuria (viga torcida de MacNeal-Harder 12x2: -72 %). El punto
 * proyectado se une RIGIDAMENTE al nudo real (MacNeal 1978; Taylor 1987):
 *     u' = u - h th_y,   v' = v + h th_x      (ejes locales, z = normal)
 *     K_l <- W^T K_l W;  desplazamientos locales del elemento <- W u
 * La formula no depende de como se elijan los ejes 1-2 dentro del plano: solo
 * de la normal, asi que vale tambien en el marco de CSI de analyze.ts.
 *
 * Opcion: `elementInputs.shellWarp = false` (o `alabeo off` en el .heks, o
 * `globalThis.__hekatanShellWarp = false`) lo apaga. Defecto: encendido.
 */
import { Node } from "../data-model";

export function alabeoActivo(ei: any): boolean {
  const v = ei?.shellWarp ?? (globalThis as any).__hekatanShellWarp;
  return v !== false;
}

/** h_i = (p_i - c) . n; null si el elemento es plano (|h| <= 1e-9 diag) o degenerado. */
export function alturasAlabeo(p: Node[]): number[] | null {
  if (p.length !== 4) return null;
  const d02 = [p[2][0] - p[0][0], p[2][1] - p[0][1], p[2][2] - p[0][2]];
  const d13 = [p[3][0] - p[1][0], p[3][1] - p[1][1], p[3][2] - p[1][2]];
  const n = [d02[1] * d13[2] - d02[2] * d13[1], d02[2] * d13[0] - d02[0] * d13[2], d02[0] * d13[1] - d02[1] * d13[0]];
  const ln = Math.hypot(n[0], n[1], n[2]);
  if (ln < 1e-12) return null;
  const c = [0, 1, 2].map((k) => 0.25 * (p[0][k] + p[1][k] + p[2][k] + p[3][k]));
  const L = Math.max(Math.hypot(d02[0], d02[1], d02[2]), Math.hypot(d13[0], d13[1], d13[2]));
  const h = p.map((q) => ((q[0] - c[0]) * n[0] + (q[1] - c[1]) * n[1] + (q[2] - c[2]) * n[2]) / ln);
  const hmax = Math.max(...h.map(Math.abs));
  return hmax <= 1e-9 * L ? null : h;
}

/** d (24 locales: u v w thx thy thz por nudo) <- W d, en sitio. */
export function aplicarAlabeoDesp(d: number[], h: number[]): void {
  for (let i = 0; i < 4; i++) {
    d[6 * i] -= h[i] * d[6 * i + 4];
    d[6 * i + 1] += h[i] * d[6 * i + 3];
  }
}

/** K (24x24 locales) <- W^T K W, en sitio. */
export function aplicarAlabeoK(K: number[][], h: number[]): void {
  const n = K.length;
  for (let i = 0; i < 4; i++) {
    for (let r = 0; r < n; r++) {
      K[r][6 * i + 4] += -h[i] * K[r][6 * i];
      K[r][6 * i + 3] += h[i] * K[r][6 * i + 1];
    }
  }
  for (let i = 0; i < 4; i++) {
    for (let c = 0; c < n; c++) {
      K[6 * i + 4][c] += -h[i] * K[6 * i][c];
      K[6 * i + 3][c] += h[i] * K[6 * i + 1][c];
    }
  }
}

/** Fija la opcion en una instancia del WASM (cada modulo TS tiene la suya). */
export function fijarAlabeoWasm(mod: any, ei: any): void {
  if (typeof mod?._set_shell_warp === "function") mod._set_shell_warp(alabeoActivo(ei) ? 1 : 0);
}
