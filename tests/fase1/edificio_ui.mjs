// Tarea c) EDIFICIO 3D 2×2 vanos × 3 pisos con apoyos (y carga) — por la Rejilla, acciones reales.
import { abrir, w } from "./lib.mjs";
const OUT = process.argv[2] || ".";
const A = await abrir();
await A.clic('#hk-revit .rv-b[data-rv="ejes"]', "Rejilla");
await A.dato("2x5"); await A.tecla("Tab"); await A.dato("2x5"); await A.tecla("Tab"); await A.dato("3x3"); await A.tecla("Enter");
await w(3500);
const m = await A.modelo();
console.log(JSON.stringify({ acciones: A.n, log: A.log, modelo: m, solves: A.solves, err: A.err }, null, 1));
await A.foto(OUT + "/edificio_despues.png");
await A.cerrar();
