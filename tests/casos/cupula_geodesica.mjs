/**
 * CÚPULA GEODÉSICA de doble capa (ejemplo `cupula-geodesica`): el mismo modelo nudo a nudo en
 *   1. el solver propio del ejemplo (cercha 3 GDL, banda LDLᵀ, Ritz) — lo que ve la web;
 *   2. OpenSees (openseespy, `truss` lineal, eigen ARPACK) — el ÁRBITRO;
 *   3. el WASM de Hekatan Struct leyendo el `.heks` que exporta el ejemplo (frames con M2/M3/T liberados).
 * Compara desplazamientos y axiles del caso D (peso propio a los nudos + cubierta) y los periodos.
 * Además vigila los números del ejemplo: 8n² barras, luz diagonal, ratio ≤ objetivo, 1 nudo ≫ 1.
 * Script del árbitro: validation/cupula-geodesica/opensees_cupula.py.
 */
import { empaquetar, R } from "../lib/bundle.mjs";
import { resolverHeks } from "../lib/heks.mjs";
import { writeFileSync, readFileSync, mkdtempSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const nombre = "cupula-geodesica";
export const descripcion = "cúpula geodésica 9 248 barras: solver del ejemplo vs OpenSees (u, N, T) y vs WASM por .heks; ratios y 1 nudo vs bloque";

export async function correr() {
  const filas = [];
  const fila = (que, medido, limite, ok, detalle = "") => filas.push({ que, crudo: true, medido, limite, ok, detalle });
  globalThis.window ??= globalThis;
  const M = await empaquetar(`export * from "${R}/examples/src/cupula-geodesica/cupulaGeodesica";\nexport * from "${R}/examples/src/cupula-geodesica/cupulaCore";\nexport { DISENO_DEFECTO } from "${R}/examples/src/cupula-geodesica/disenoDefecto";\n`, "cupula-test");
  const ex = M.cupulaGeodesica;
  const p = Object.fromEntries(Object.entries(ex.params).map(([k, d]) => [k, d.default]));
  const { pg, pa, clave } = M.claveCalculo(p);
  fila("dimensionado guardado = parámetros por defecto", clave === M.DISENO_DEFECTO.clave ? "sí" : "NO", "sí", clave === M.DISENO_DEFECTO.clave, "si no, regenerar tests/_tmp/_cupula_guardar.mjs");
  const geo = M.generarCupula(pg);
  const n = pg.n;
  fila("barras = 8n² (patrón desplazado)", geo.elements.length, `${8 * n * n}`, geo.elements.length === 8 * n * n, "publicación: 9 216");
  fila("luz entre esquinas opuestas", geo.luzDiag.toFixed(3) + " m", "145 ± 1 m", Math.abs(geo.luzDiag - 145) < 1);
  const cat = M.CATALOGO.filter(([D]) => D >= p.Dmin - 0.05 && D <= p.Dmax + 0.05).map(([D, t]) => M.tubo(D, t));
  const sec = Array.from(Buffer.from(M.DISENO_DEFECTO.idx, "base64"), (k) => cat[k]);
  const res = M.analizar(geo, sec, geo.apoyos6, pa);
  fila("ratio máx (bloque de 6) ≤ objetivo", res.ratioMax.toFixed(4), `≤ ${p.objetivo}`, res.ratioMax <= p.objetivo + 1e-9);
  const uno = M.analizar(geo, sec, geo.apoyos1, pa);
  fila("1 nudo por esquina, mismas secciones: ratio máx", uno.ratioMax.toFixed(2), "> 5 (publicación 19.8)", uno.ratioMax > 5);
  fila("masa participante X, Y con los Ritz", res.masaPart.slice(0, 2).map((x) => (100 * x).toFixed(2) + " %").join(" / "), "≥ 90 % (E.030 29.1.2)", res.masaPart[0] >= 0.9 && res.masaPart[1] >= 0.9);
  const sR = [0, 0, 0]; for (const v of res.reacD.values()) for (let d = 0; d < 3; d++) sR[d] += v[d];
  const W = -res.FD.reduce((t, v, k) => (k % 3 === 2 ? t + v : t), 0);
  fila("equilibrio D: ΣRz = carga", `${sR[2].toFixed(3)} / ${W.toFixed(3)} kN`, "1e-9 rel", Math.abs(sR[2] - W) <= 1e-9 * W);

  // ── OpenSees ──
  const dir = mkdtempSync(join(tmpdir(), "cupula-"));
  const EA = sec.map((s) => M.ALU.E * s.A);
  writeFileSync(join(dir, "m.json"), JSON.stringify({ nodes: geo.nodes, elements: geo.elements, EA, apoyos: res.apoyos, FD: Array.from(res.FD), masa: Array.from(res.masa) }));
  const nm = 10;
  const py = spawnSync("python", [join(R, "validation/cupula-geodesica/opensees_cupula.py"), join(dir, "m.json"), join(dir, "o.json"), String(nm)], { encoding: "utf-8" });
  if (py.status !== 0) { fila("OpenSees corre", "NO", "sí", false, (py.stderr || "").slice(-300)); return filas; }
  const O = JSON.parse(readFileSync(join(dir, "o.json"), "utf-8"));
  let umax = 0, du = 0;
  O.u.forEach((u, k) => { for (let d = 0; d < 3; d++) { umax = Math.max(umax, Math.abs(u[d])); du = Math.max(du, Math.abs(u[d] - res.uD[3 * k + d])); } });
  fila("D: desplazamientos vs OpenSees (máx |Δu| / máx |u|)", (du / umax).toExponential(2), "≤ 1e-6", du / umax <= 1e-6, `Uz máx ${(umax * 1000).toFixed(3)} mm, ${geo.nodes.length} nudos`);
  let nmax = 0, dn = 0;
  O.N.forEach((N, e) => { nmax = Math.max(nmax, Math.abs(N)); dn = Math.max(dn, Math.abs(N - res.ND[e])); });
  fila("D: axiles vs OpenSees (máx |ΔN| / máx |N|)", (dn / nmax).toExponential(2), "≤ 1e-6", dn / nmax <= 1e-6, `N máx ${nmax.toFixed(2)} kN, ${geo.elements.length} barras`);
  // periodos: los Ritz convergen a los modos bajos; OpenSees da los EXACTOS
  for (let k = 0; k < nm; k++) {
    const e = Math.abs(res.modos.T[k] - O.T[k]) / O.T[k];
    fila(`T${k + 1} Ritz (${res.modos.T.length} vectores) vs eigen OpenSees`, `${res.modos.T[k].toFixed(6)} / ${O.T[k].toFixed(6)} s`, "≤ 1e-6", e <= 1e-6, `rel ${e.toExponential(2)}`);
  }

  // ── WASM por el .heks del ejemplo (solo el patrón Dead = peso propio) ──
  const cal = { geo, sec, res, otro: uno, iter: 0, ms: 0, apoyoMostrado: 1 };
  const heks = M.cupulaHeks(cal, { ...p, qD: 0, qL: 0 });
  writeFileSync(join(dir, "c.heks"), heks);
  const H = await resolverHeks(join(dir, "c.heks"));
  const FD0 = new Float64Array(3 * geo.nodes.length);
  geo.elements.forEach(([i, j], e) => { const A = geo.nodes[i], B = geo.nodes[j]; const w = M.ALU.rho * sec[e].A * Math.hypot(B[0] - A[0], B[1] - A[1], B[2] - A[2]) * M.G; FD0[3 * i + 2] -= w / 2; FD0[3 * j + 2] -= w / 2; });
  const s = M.solverCercha({ nodes: geo.nodes, elements: geo.elements, EA: Float64Array.from(EA), apoyos: res.apoyos });
  const u0 = s.estatico(FD0), N0 = s.axiles(u0);
  let du2 = 0, um2 = 0, dn2 = 0, nm2 = 0;
  geo.nodes.forEach((_, k) => { const w = H.deformOutputs.deformations?.get(k); for (let d = 0; d < 3; d++) { um2 = Math.max(um2, Math.abs(u0[3 * k + d])); du2 = Math.max(du2, Math.abs((w?.[d] ?? NaN) - u0[3 * k + d])); } });
  geo.elements.forEach((_, e) => { const v = H.analyzeOutputs.normals?.get(e); nm2 = Math.max(nm2, Math.abs(N0[e])); dn2 = Math.max(dn2, Math.abs((v ? v[1] : NaN) - N0[e])); });
  fila("peso propio: u WASM (.heks, frames articulados) vs solver del ejemplo", (du2 / um2).toExponential(2), "≤ 1e-6", du2 / um2 <= 1e-6);
  fila("peso propio: N WASM vs solver del ejemplo", (dn2 / nm2).toExponential(2), "≤ 1e-6", dn2 / nm2 <= 1e-6);
  return filas;
}
