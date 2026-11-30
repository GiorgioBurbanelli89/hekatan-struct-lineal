// SAP2000 verificacion 2-001 (patch test de placa, Shell-Thin DKE) resuelto en Hekatan Struct por cliModeler.
//   node cli/_sap_2001_struct.mjs [cli/shots/sap_verif/2-001_patch_dke.heks] [salida.json]
import { writeFileSync } from "node:fs";
import { resolverHeks } from "../tests/lib/heks.mjs";
const heks = process.argv[2] || "cli/shots/sap_verif/2-001_patch_dke.heks";
const r = await resolverHeks(heks);
const a = r.analyzeOutputs, U = r.deformOutputs.deformations;
console.log("errores:", r.nodeInputs?.errores ?? "", "iter:", r.deformOutputs.groundDispIter);
const out = { nudos: [], areas: [] };
r.nodes.forEach((p, i) => { const u = U.get(i); out.nudos.push({ n: i + 1, x: p[0], y: p[1], uz: u[2], rx: u[3], ry: u[4] });
  const ex = (p[0] ** 2 + p[0] * p[1] + p[1] ** 2) / 2000;
  console.log(`nudo ${i + 1}  uz ${u[2].toExponential(6)} (exacto ${ex.toExponential(6)})  rx ${u[3].toExponential(6)}  ry ${u[4].toExponential(6)}`); });
r.elements.forEach((el, i) => {
  const c = [a.bendingXXcentro?.get(i), a.bendingYYcentro?.get(i), a.bendingXYcentro?.get(i)];
  const j = [a.bendingXXjoint?.get(i), a.bendingYYjoint?.get(i), a.bendingXYjoint?.get(i)];
  out.areas.push({ area: i + 1, nudos: el.map((n) => n + 1), centro: c, joints: j });
  console.log(`area ${i + 1}  M11 ${c[0]?.toExponential(5)}  M22 ${c[1]?.toExponential(5)}  M12 ${c[2]?.toExponential(5)} | joints M11 ${j[0]?.map((v) => v.toExponential(5)).join(" ")}`);
});
if (process.argv[3]) writeFileSync(process.argv[3], JSON.stringify(out, null, 1));
