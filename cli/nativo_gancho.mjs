// Gancho del MOTOR NATIVO de Hekatan Struct (escritorio): instala globalThis.__hekatanNativo para que el estatico lo
// resuelva hekatan-fem/nativo/hekatan_struct_nativo.exe (mismo C++ del WASM + Intel MKL PARDISO).
//   import "./nativo_gancho.mjs"   o   NODE_OPTIONS="--import file:///.../cli/nativo_gancho.mjs" HK_NATIVO=1 node ...
// Variables: HK_NATIVO=1 lo activa · HK_MKL_DLL = ruta de mkl_rt.2.dll · HK_NATIVO_LOG=1 imprime la linea de PARDISO.
import { writeFileSync, readFileSync, existsSync, mkdtempSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { tmpdir, homedir } from "node:os";
const AQUI = dirname(fileURLToPath(import.meta.url));
export const EXE = join(AQUI, "..", "hekatan-fem", "nativo", "hekatan_struct_nativo.exe");
const MKL = process.env.HK_MKL_DLL || [join(homedir(), "AppData/Roaming/Python/Library/bin/mkl_rt.2.dll"), join(dirname(EXE), "mkl_rt.2.dll")].find(existsSync);
export const estado = { llamadas: 0, ms: 0, ultima: "" };
export function instalar() {
  if (!existsSync(EXE)) throw new Error("falta " + EXE + " (hekatan-fem\\nativo\\compilar.bat)");
  const dir = mkdtempSync(join(tmpdir(), "hkNat-"));
  globalThis.__hekatanNativo = (args, heap, alabeo) => {
    const ent = join(dir, "e.bin"), sal = join(dir, "s.bin");
    const cab = Buffer.alloc(12); cab.writeInt32LE(args.length, 0); cab.writeInt32LE(alabeo, 4); cab.writeInt32LE(heap.length, 8);
    writeFileSync(ent, Buffer.concat([cab, Buffer.from(new Float64Array(args).buffer), Buffer.from(heap.buffer, heap.byteOffset, heap.length)]));
    const t0 = performance.now();
    let out = "";
    try { out = execFileSync(EXE, [ent, sal], { env: { ...process.env, HK_MKL_DLL: MKL || "" }, encoding: "utf-8", maxBuffer: 1 << 26 }); }
    catch (e) { console.error("[nativo] fallo, se usa el WASM:", String(e.message).slice(0, 200)); return null; }
    estado.llamadas++; estado.ms += performance.now() - t0;
    estado.ultima = (out.split("\n").find((l) => l.includes("PARDISO")) || "").trim();
    if (process.env.HK_NATIVO_LOG) console.error("[nativo]", estado.ultima);
    const b = readFileSync(sal), nD = b.readInt32LE(0), nR = b.readInt32LE(4);
    const cp = (off, n) => new Float64Array(b.buffer.slice(b.byteOffset + off, b.byteOffset + off + 8 * n));
    return { def: cp(8, nD), rea: cp(8 + 8 * nD, nR) };
  };
}
if (process.env.HK_NATIVO === "1") instalar();
