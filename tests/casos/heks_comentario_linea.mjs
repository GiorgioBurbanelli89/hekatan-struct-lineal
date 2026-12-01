/**
 * COMENTARIO EN LÍNEA del .heks (1-dic-2026): `frame … # VIGA` con MENOS de 11 números leía «#» como número → NaN →
 * el modelo daba todo en CERO sin avisar. Ahora un «#» precedido de espacio corta la línea en cualquier comando (el texto
 * queda como nombre de sección) y un token numérico que no es número es un ERROR con su línea.
 * Árbitro: la flecha del voladizo de Euler-Bernoulli P·L³/(3·E·I) (con cortante de Timoshenko 5/6·A, despreciable aquí).
 */
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { resolverHeks } from "../lib/heks.mjs";
const AQUI = dirname(fileURLToPath(import.meta.url));
export const nombre = "heks-comentario-linea";
export const descripcion = "«# comentario» al final de una línea del .heks (frame con < 11 números) y token no numérico = error con línea";
export async function correr() {
  const filas = [];
  const r = await resolverHeks(join(AQUI, "..", "datos", "comentario_linea_viga.heks"));
  const errs = globalThis.window.__hekatanCliErrors ?? [];
  const uz = r.deformOutputs.deformations?.get?.(1)?.[2] ?? NaN;
  const E = 2e8, I = 1e-4, L = 3, P = 10, A = 0.01, G = E / (2 * 1.2);
  const exacto = -(P * L ** 3 / (3 * E * I) + P * L / (G * 5 / 6 * A));
  const d = Math.abs(uz - exacto) / Math.abs(exacto) * 100;
  filas.push({ crudo: true, que: "frame … # VIGA: flecha = P·L³/3EI (+ cortante)", medido: `${(uz * 1000).toFixed(4)} mm (${d.toFixed(4)} %)`, limite: "0.01 %", ok: errs.length === 0 && d < 0.01, detalle: errs.join(" | ") || `exacto ${(exacto * 1000).toFixed(4)} mm` });
  const r2 = await resolverHeks(join(AQUI, "..", "datos", "comentario_linea_malo.heks"));
  const e2 = globalThis.window.__hekatanCliErrors ?? [];
  filas.push({ crudo: true, que: "token no numérico en frame → error con número de línea", medido: e2.join(" | ").slice(0, 90) || "sin error", limite: "«L3: frame mal formado … abc»", ok: e2.some((e) => /^L3: frame mal formado.*abc/.test(e)), detalle: `${r2.elements.length} elementos` });
  // espejo Python (hekatan-struct-py): mismo comentario y mismo error
  const py = spawnSync("python", ["-c", `
import sys; sys.path.insert(0, r"${join(AQUI, "..", "..", "hekatan-struct-py", "src")}")
from hekatan_struct.heks import leer_heks
m = leer_heks(r"${join(AQUI, "..", "datos", "comentario_linea_viga.heks")}")
print(len(m.errores), m.secciones[0] if hasattr(m, "secciones") and m.secciones else "")
m2 = leer_heks(r"${join(AQUI, "..", "datos", "comentario_linea_malo.heks")}")
print(len(m2.errores), (m2.errores or [""])[0][:60])
`], { encoding: "utf-8" });
  const out = (py.stdout || "").trim().split(/\r?\n/);
  filas.push({ crudo: true, que: "Python: comentario en línea sin errores · token malo = error L3", medido: out.join(" / ") || py.stderr?.slice(0, 120), limite: "0 · 1 L3", ok: /^0/.test(out[0] ?? "") && /^1 L3/.test(out[1] ?? ""), detalle: "hekatan_struct.heks.leer_heks" });
  return filas;
}
