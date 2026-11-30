// Hover SAP2000 vs Struct: joints sin promediar (AreaForceShell vs bendingXXjoint) y promediados en el nudo
// (media de los joints de las areas que tocan el nudo vs bendingXX del colormap).
//   node cli/_sap_hover_comparar.mjs modelo.heks sap.json salida.json
import { readFileSync, writeFileSync } from "node:fs";
import { resolverHeks } from "../tests/lib/heks.mjs";
const [heks, sapj, outj] = process.argv.slice(2);
const S = JSON.parse(readFileSync(sapj, "utf-8"));
const r = await resolverHeks(heks); const a = r.analyzeOutputs, N = r.nodes, EL = r.elements, U = r.deformOutputs.deformations;
const k3 = (p) => p.map((v) => Math.round(v * 1e5)).join(",");
const nodoDe = new Map(N.map((p, i) => [k3(p), i]));
const sapPt = (n) => nodoDe.get(k3(S.puntos[n]));
// area SAP -> elemento Struct (mismo conjunto de nudos)
const elDe = new Map(EL.map((el, i) => [[...el].sort((x, y) => x - y).join(","), i]));
const C = ["M11", "M22", "M12"], H = ["bendingXX", "bendingYY", "bendingXY"];
const filas = []; const sapNudo = new Map();
for (const j of S.joints) {
  const nd = sapPt(j.joint); const i = elDe.get(S.areas[j.area].map(sapPt).sort((x, y) => x - y).join(","));
  const pos = EL[i].indexOf(nd);
  const f = { area: j.area, joint: j.joint, x: N[nd][0], y: N[nd][1] };
  C.forEach((c, q) => { f["sap_" + c] = j[c]; f["hek_" + c] = a[H[q] + "joint"].get(i)[pos]; f["hekAvg_" + c] = a[H[q]].get(i)[pos]; });
  filas.push(f);
  const l = sapNudo.get(j.joint) ?? sapNudo.set(j.joint, []).get(j.joint); l.push(f);
}
const nudos = [...sapNudo].map(([n, l]) => { const o = { joint: n, x: l[0].x, y: l[0].y, nAreas: l.length, uzSap: S.uz[n], uzHek: U.get(sapPt(n))[2] };
  C.forEach((c) => { o["sapAvg_" + c] = l.reduce((s, f) => s + f["sap_" + c], 0) / l.length; o["hekAvg_" + c] = l[0]["hekAvg_" + c]; }); return o; });
const mx = Math.max(...filas.map((f) => Math.abs(f.sap_M11)), ...filas.map((f) => Math.abs(f.sap_M22)));
let pJ = 0, pA = 0;
for (const f of filas) C.forEach((c) => (pJ = Math.max(pJ, Math.abs(f["sap_" + c] - f["hek_" + c]) / mx)));
for (const o of nudos) C.forEach((c) => (pA = Math.max(pA, Math.abs(o["sapAvg_" + c] - o["hekAvg_" + c]) / mx)));
console.log(`joints ${filas.length} · nudos ${nudos.length} · |M|max ${mx.toFixed(4)} · peor sin promediar ${(100 * pJ).toExponential(3)} % · peor promediado ${(100 * pA).toExponential(3)} %`);
writeFileSync(outj, JSON.stringify({ filas, nudos, mx, peorJoint: pJ, peorProm: pA }, null, 1));
