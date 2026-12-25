// f2k → heks (la tubería de la app). Uso: node cli/_f2k_a_heks.mjs modelo.f2k salida.heks
import { readFileSync, writeFileSync } from "node:fs";
import { empaquetar, R } from "../tests/lib/bundle.mjs";
const mod = await empaquetar(`export { f2kAHeks } from "${R}/examples/src/shared/f2kAHeks";\n`, "f2k-a-heks");
const t0 = Date.now();
const r = mod.f2kAHeks(readFileSync(process.argv[2], "latin1"), process.argv[2].split(/[\\/]/).pop());
writeFileSync(process.argv[3], r.heks);
console.log("ms", Date.now() - t0, r.resumen); for (const a of r.avisos) console.log("  aviso:", a);
