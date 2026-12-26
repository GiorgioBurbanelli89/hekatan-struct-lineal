// Volcado de Hekatan por elemento y joint (6 componentes).  node cli/dump_joints_art.mjs CASO.json SALIDA.json [k=v ...]
// CASO.json = {"id": "...", "params": {...}}  (el modo ETABS/SAP2000 va DENTRO: comparar / etabsjoint). k=v pisa params.
import { readFileSync } from "node:fs"; import { spawnSync } from "node:child_process"; import { fileURLToPath } from "node:url"; import { dirname, join } from "node:path";
const [caso, sal, ...kv] = process.argv.slice(2); if (!caso || !sal) { console.error("uso: node cli/dump_joints_art.mjs CASO.json SALIDA.json [k=v]"); process.exit(2); }
const c = JSON.parse(readFileSync(caso, "utf-8")); for (const x of kv) { const [k, v] = x.split("="); c.params[k] = +v; }
const r = spawnSync(process.execPath, [join(dirname(fileURLToPath(import.meta.url)), "_dump_joints_art.mjs"), c.id], { env: { ...process.env, SOLO_EXTRA: "1", EXTRA: JSON.stringify(c.params), SAL: sal }, stdio: ["ignore", "ignore", "inherit"] });
process.exit(r.status ?? 1);
