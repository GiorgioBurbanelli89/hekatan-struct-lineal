// Diff por joint y componente (F11 F22 F12 M11 M22 M12), ordenado por desviacion.  node cli/compare_joints.mjs REF_CSI.json HEK.json [salida.txt]
import { spawnSync } from "node:child_process"; import { fileURLToPath } from "node:url"; import { dirname, join } from "node:path";
const r = spawnSync("python", [join(dirname(fileURLToPath(import.meta.url)), "joints_cascara_vs_csi.py"), ...process.argv.slice(2)], { stdio: "inherit" }); process.exit(r.status ?? 1);
