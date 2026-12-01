// DIBUJAR EN ISO 3D (pedido de Jorge, 1-dic-2026): edificio 2×2 vanos × 3 pisos dibujado A MANO en la isométrica,
// con clics de ratón reales en los cruces de ejes del plano de trabajo (nivel activo), y replicado del piso.
// Modo «rapido» usa los botones «En ejes» (= Quick Draw de ETABS). Graba fotogramas si se pasa una carpeta.
import { abrir, w } from "./lib.mjs";
const OUT = process.argv[2] || "."; const MODO = process.argv[3] || "mano";
const A = await abrir(); const p = A.p; let fr = 0;
const foto = async () => { if (process.argv[2]) { await p.screenshot({ path: `${OUT}/iso_${MODO}_${String(fr++).padStart(3, "0")}.png` }); } };
const px = (x, y, z) => p.evaluate((x, y, z) => { const el = [...document.querySelectorAll("*")].find((e) => e.__ctx); const c = el.__ctx; const cv = el.querySelector("canvas");
  const r = cv.getBoundingClientRect(); const v = new c.camera.position.constructor(x, y, z).project(c.camera); return [Math.round((v.x * 0.5 + 0.5) * r.width + r.left), Math.round((-v.y * 0.5 + 0.5) * r.height + r.top)]; }, x, y, z);
const clicMundo = async (x, y, z, nota) => { const [a, b] = await px(x, y, z); await p.mouse.move(a, b, { steps: 4 }); await w(80); await A.clicXY(a, b, nota); };
// 1) rejilla SOLO ejes y niveles (Estructura apagada)
await A.clic('#hk-revit .rv-b[data-rv="ejes"]', "Rejilla");
await A.dato("2x5"); await A.tecla("Tab"); await A.dato("2x5"); await A.tecla("Tab"); await A.dato("3x3");
await p.evaluate(() => { const c = [...document.querySelectorAll("#hk-revit .rv-op label")].find((l) => /Estructura/.test(l.textContent)); c.scrollIntoView(); });
await A.clic("#hk-revit .rv-op label:nth-of-type(1) input", "Estructura OFF");
await A.tecla("Enter"); await w(1800); await foto();
const est = await p.evaluate(() => window.__hekatanModoRevit.estado()); console.error("estado", JSON.stringify(est));
const xs = [0, 5, 10], ys = [0, 5, 10], z = 3;
if (MODO === "mano") {
  await A.clic('#hk-revit .rv-b[data-rv="columna"]', "Columna");
  for (const x of xs) for (const y of ys) await clicMundo(x, y, z, `col ${x},${y}`);
  await foto();
  await A.clic('#hk-revit .rv-b[data-rv="viga"]', "Viga");
  for (const y of ys) { for (const x of xs) await clicMundo(x, y, z, `viga ${x},${y}`); await A.tecla("Escape"); }
  for (const x of xs) { for (const y of ys) await clicMundo(x, y, z, `viga ${x},${y}`); await A.tecla("Escape"); }
  await foto();
  await A.clic('#hk-revit .rv-b[data-rv="losa"]', "Losa");
  for (const [x, y] of [[2.5, 2.5], [7.5, 2.5], [2.5, 7.5], [7.5, 7.5]]) await clicMundo(x, y, z, `losa ${x},${y}`);
  await foto();
} else {
  await A.clic('#hk-revit .rv-b[data-rv="columna"]', "Columna"); await A.clic("#hk-revit .rv-op button", "En ejes");
  await A.clic('#hk-revit .rv-b[data-rv="viga"]', "Viga"); await A.clic("#hk-revit .rv-op button", "En ejes");
  await A.clic('#hk-revit .rv-b[data-rv="losa"]', "Losa"); await A.clic("#hk-revit .rv-op button", "Todas");
  await foto();
}
const piso = await A.modelo(); console.error("un piso:", JSON.stringify(piso));
// 2) replicar el piso 2 veces 3 m arriba: Ctrl+A, «REP 0,0,3 2», Enter
await A.tecla("Escape"); A.log.pop(); /* Esc de soltar herramienta: lo cuenta el bucle de arriba */
await p.evaluate(() => { const i = document.getElementById("hk3-cmd-input"); i.value = ""; i.focus(); });
await A.combo("Control", "a"); await A.dato("REP 0,0,3 2"); await A.tecla("Enter"); await w(1500);
await p.evaluate(() => { window.__hekatanSelection?.clear(); window.__hekatanRefreshSelection?.(); window.__hekatanModoRevit.ver3D(); }); await w(900); await foto();
const m = await A.modelo();
console.log(JSON.stringify({ modo: MODO, acciones: A.n, piso, modelo: m, err: A.err }, null, 1));
console.log(A.log.join(" | "));
await A.foto(`${OUT}/iso_${MODO}_final.png`);
await A.cerrar();
