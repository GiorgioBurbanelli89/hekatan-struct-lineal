// Tarea b) LOSA 6 × 4 m con MALLA y CARGA de área (sobre 4 columnas empotradas) — por la Rejilla, acciones reales.
import { abrir, w } from "./lib.mjs";
const OUT = process.argv[2] || ".";
const A = await abrir();
if (process.argv[3]) A.grabar(OUT + "/fotogramas");
await A.clic('#hk-revit .rv-b[data-rv="ejes"]', "Rejilla");
await A.dato("6"); await A.tecla("Tab"); await A.dato("4"); await A.tecla("Tab"); await A.dato("3"); await A.tecla("Tab"); await A.dato("1"); await A.tecla("Enter");
await w(3500);
const m = await A.modelo();
const extra = await A.p.evaluate(() => ({ qArea: [...(window.__hekatanManualAreaLoads ?? new Map()).values()].slice(0, 3), nq: window.__hekatanManualAreaLoads?.size }));
if (process.argv[3]) { await w(500); await A.parar(process.argv[3]); }
console.log(JSON.stringify({ acciones: A.n, log: A.log, modelo: m, extra, solves: A.solves, err: A.err }, null, 1));
await A.foto(OUT + "/losa_despues.png");
await A.cerrar();
