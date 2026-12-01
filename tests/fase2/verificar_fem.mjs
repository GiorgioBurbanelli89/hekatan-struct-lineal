// VERIFICACIÓN FEM de una edición: pórtico 3×2 de la Rejilla (q = 10 kN/m, bases empotradas) → mover la columna C (toda la
// línea) 1 m con su cota EN LA INTERFAZ → volcar lo que resolvió Struct (nudos, reacciones, giros, momentos) a JSON.
// El juez es otro programa: tests/fase2/portico_independiente.py (rigidez directa propia, geometría escrita a mano).
import { abrir, w, portico, medio, estado } from "./lib2.mjs";
import fs from "fs";
const A = await abrir(); const p = A.p; await portico(A); await w(1500);
const volcar = () => p.evaluate(() => { const s = window.__hekatanStates; const ei = s.elementInputs.rawVal; const d = s.deformOutputs.rawVal, an = s.analyzeOutputs.rawVal;
  const o = (m) => (m instanceof Map ? Object.fromEntries(m.entries()) : m);
  return { nodes: s.nodes.rawVal, elements: s.elements.rawVal, E: o(ei.elasticities), G: o(ei.shearModuli), A: o(ei.areas), Iy: o(ei.momentsOfInertiaY), Iz: o(ei.momentsOfInertiaZ),
    frameLoads: o(ei.frameLoads), reactions: o(d.reactions), deformations: o(d.deformations), My: o(an.bendingsY), Mz: o(an.bendingsZ) }; });
const antes = await volcar();
// mover la columna C (x=10) a x=11: clic en la columna → clic en la cota a la columna B → «6» → Enter (4 acciones)
let m = await medio(p, [10, 0, 0], [10, 0, 3]); await A.clicXY(m.x, m.y, "columna C"); await w(600);
let e = await estado(p); const c = e.cotas.find((q) => q.tipo === "cx-");
await A.clicXY(Math.round(c.x), Math.round(c.y), "cota a B"); await A.dato("6"); await A.tecla("Enter"); await w(2500);
const despues = await volcar();
fs.writeFileSync(process.argv[2] || "fem_struct.json", JSON.stringify({ antes, despues, acciones: A.n - 7, log: A.log }, null, 0));
console.log("nudos x después:", [...new Set(despues.nodes.map((q) => +q[0].toFixed(4)))].join(","), "· acciones de la edición:", A.n - 7);
await A.cerrar();
