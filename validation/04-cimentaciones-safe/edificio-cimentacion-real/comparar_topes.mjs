import { resolverHeks } from "file:///C:/Users/j-b-j/Documents/Hekatan%20Calc%201.0.0/hekatan-struct/tests/lib/heks.mjs";
import { readFileSync } from "node:fs";
const SAFE = [-12.42, -17.53, -29.09, -13.57, -19.87, -21.53, -15.58, -17.54, -25.89];
const T = process.env.TOPES ? JSON.parse(process.env.TOPES) : [26, 52, 78, 104, 130, 156, 182, 208, 234];
for (const f of process.argv.slice(2)) {
  const m = await resolverHeks(f); const D = m.deformOutputs.deformations;
  const uz = T.map((n) => D.get(n - 1)[2] * 1000), ux = T.map((n) => D.get(n - 1)[0] * 1000);
  let peor = 0; uz.forEach((v, i) => peor = Math.max(peor, Math.abs(v - SAFE[i]) / 29.09 * 100));
  console.log(f.split(/[\\/]/).pop(), "Uz", uz.map((v) => v.toFixed(2)).join(" "), "| ux", ux.map((v) => v.toFixed(3)).join(" "), "| peor", peor.toFixed(2), "% del máx");
}
console.log("SAFE    Uz", SAFE.join(" "), "| ux 0.446 todos");
