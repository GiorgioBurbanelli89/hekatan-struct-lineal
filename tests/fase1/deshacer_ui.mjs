// DESHACER / REHACER coherente: 10 operaciones; tras cada una, Ctrl+Z (tecla real) devuelve EXACTO el estado
// de antes y Ctrl+Y el de después (dibujo, ejes, niveles, apoyos y cargas). Fase 1, 1-dic-2026.
import { abrir, w } from "./lib.mjs";
const A = await abrir(); const p = A.p;
const huella = () => p.evaluate(() => { const W = window; const ent = (m) => m ? JSON.stringify([...m.entries()].sort()) : "";
  return JSON.stringify({ P: W.__hekatanDrawingPoints.rawVal, L: W.__hekatanDrawingPolylines.rawVal.filter((q) => q.length >= 2), A: W.__hekatanDrawingAreas?.rawVal,
    E: W.__hekatanAxisGrids, N: W.__hekatanLevels, S: ent(W.__hekatanManualSupports), Q: ent(W.__hekatanManualDistLoads) }); });
const foco = () => p.evaluate(() => document.getElementById("hk3-cmd-input")?.focus());
const resumen = (h) => { const o = JSON.parse(h); return `${o.P.length} nudos · ${o.L.length} polil. · ${o.A?.length ?? 0} áreas · ${o.E.length} ejes · ${o.N.length} niv · apoyos ${JSON.parse(o.S || "[]").length} · cargas ${JSON.parse(o.Q || "[]").length}`; };
const ops = [
  ["Rejilla pórtico 3×2 (apoyos + carga)", async () => { await A.clic('#hk-revit .rv-b[data-rv="ejes"]'); await A.dato("3x5"); await A.tecla("Tab"); await A.dato("0"); await A.tecla("Tab"); await A.dato("2x3"); await A.tecla("Enter"); await w(1500); }],
  ["Borrar una viga (Supr con la línea de órdenes enfocada)", async () => { await p.evaluate(() => { const W = window, L = W.__hekatanDrawingPolylines.rawVal, P = W.__hekatanDrawingPoints.rawVal;
      const i = L.findIndex((q) => q.length === 2 && Math.abs(P[q[0]][2] - P[q[1]][2]) < 1e-6 && P[q[0]][2] > 0); W.__hekatanSelection.clear(); W.__hekatanSelection.add("poly:" + i); W.__hekatanRefreshSelection?.(); }); await foco(); await A.tecla("Delete"); await w(600); }],
  ["Mover un nudo 1 m en X", async () => { await p.evaluate(() => { const W = window; W.__hekatanSelection.clear(); W.__hekatanSelection.add("pt:5"); W.__hekatanMoveSelection(1, 0, 0); W.__hekatanSelection.clear(); }); await w(500); }],
  ["Cambiar la luz: eje C 10 → 11 m (un clic en la cifra)", async () => { await A.clic('#hk-revit .rv-nav [data-eje="C"] .rv-cota'); await A.dato("11"); await A.tecla("Enter"); await w(600); }],
  ["Nuevo nivel (+ Nivel)", async () => { await A.clic("#hk-revit .rv-nav .rv-add button"); await w(500); }],
  ["Columnas en ejes del nivel nuevo", async () => { await p.evaluate(() => window.__hekatanModoRevit.columnasEnEjes(false)); await w(500); }],
  ["Vigas en ejes del nivel nuevo", async () => { await p.evaluate(() => window.__hekatanModoRevit.vigasEnEjes(false)); await w(500); }],
  ["Replicar una barra 1.5 m arriba", async () => { await p.evaluate(() => { const W = window; W.__hekatanSelection.clear(); W.__hekatanSelection.add("poly:3"); W.__hekatanReplicateSelection(0, 0, 1.5, 1); W.__hekatanSelection.clear(); }); await w(500); }],
  ["Cambiar la cota de un nivel (N+6.00 → 6.5)", async () => { await p.evaluate(() => window.__hekatanModoRevit.moverNivel(6, 6.5)); await w(500); }],
  ["Ctrl+A + Supr (borrar todo)", async () => { await p.evaluate(() => { const i = document.getElementById("hk3-cmd-input"); if (i) i.value = ""; }); await foco(); await A.combo("Control", "a"); await A.tecla("Delete"); await w(600); }],
];
let ok = 0; const filas = [];
for (const [nom, fn] of ops) {
  console.error("→", nom); const h0 = await huella(); await fn(); console.error("   hecho"); const h1 = await huella();
  const cambio = h0 !== h1;
  await foco(); await A.combo("Control", "z"); await w(700); const hz = await huella();
  await foco(); await A.combo("Control", "y"); await w(700); const hy = await huella();
  const bien = cambio && hz === h0 && hy === h1; if (bien) ok++;
  filas.push(`${bien ? "✓" : "✗"} ${nom}\n     antes: ${resumen(h0)}\n     después: ${resumen(h1)}${cambio ? "" : "  (¡NO CAMBIÓ!)"}\n     Ctrl+Z ${hz === h0 ? "= antes" : "≠ antes: " + resumen(hz)} · Ctrl+Y ${hy === h1 ? "= después" : "≠ después: " + resumen(hy)}`);
}
console.log(filas.join("\n")); console.log(`\nDESHACER/REHACER: ${ok}/${ops.length}`, A.err.length ? A.err : "");
await A.cerrar(); process.exit(ok === ops.length ? 0 : 1);
