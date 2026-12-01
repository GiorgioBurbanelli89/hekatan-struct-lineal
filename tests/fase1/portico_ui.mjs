// Tarea a) PÓRTICO 2D 3 vanos × 2 pisos, empotrado y con carga — por la Rejilla, contando acciones reales.
import { abrir, w } from "./lib.mjs";
const OUT = process.argv[2] || ".";
const A = await abrir();
await A.clic('#hk-revit .rv-b[data-rv="ejes"]', "Rejilla");
await A.dato("3x5"); await A.tecla("Tab"); await A.dato("0"); await A.tecla("Tab"); await A.dato("2x3"); await A.tecla("Enter");
await w(3000);
const m = await A.modelo();
const campos = await A.p.evaluate(() => [...document.querySelectorAll("#hk-revit .rv-op input")].map((i) => i.value));
console.log(JSON.stringify({ acciones: A.n, log: A.log, modelo: m, campos, err: A.err }, null, 1));
await A.foto(OUT + "/portico_despues.png");
await A.cerrar();
