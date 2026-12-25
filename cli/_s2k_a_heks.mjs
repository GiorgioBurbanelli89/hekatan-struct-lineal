// s2k → heks (la tubería de la app: parseS2k + modeloAHeks). Uso: node cli/_s2k_a_heks.mjs modelo.s2k salida.heks
import { readFileSync, writeFileSync } from "node:fs";
import { empaquetar, R } from "../tests/lib/bundle.mjs";
const mod = await empaquetar(`export { parseS2k } from "${R}/examples/src/shared/s2kParser";\nexport { modeloAHeks } from "${R}/examples/src/workspace/modeloAHeks";\n`, "s2k-a-heks");
const m = mod.parseS2k(readFileSync(process.argv[2], "latin1"));
const st = { nodes: { val: m.nodes }, elements: { val: m.elements }, nodeInputs: { val: m.nodeInputs }, elementInputs: { val: m.elementInputs } };
const heks = mod.modeloAHeks(st, { nombre: process.argv[2].split(/[\\/]/).pop(), directivas: ["comportamiento sap2000"], springs: m.nodeInputs?.springs ?? [] });
writeFileSync(process.argv[3], heks); console.log("nudos", m.nodes.length, "elems", m.elements.length, "muelles", (m.nodeInputs?.springs ?? []).length);
