// VÍDEOS antes/después de la Fase 1 (1-dic-2026). Uso: node videos_fase1.mjs antes|despues <carpeta> [tarea…]
//   antes   = la web PÚBLICA de hoy · despues = local (Vite :4600)
// Cada tarea graba fotogramas PNG + mp4 en <carpeta>/<tarea>_<cuando>/ y escribe cuántas acciones hizo.
import { w } from "./lib.mjs";
import fs from "fs";
const CUANDO = process.argv[2] || "despues", OUT = process.argv[3] || ".", SOLO = process.argv.slice(4);
if (CUANDO === "antes") process.env.HK_URL = "https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=new-blank";
process.env.HK_CURSOR = "1";
const { abrir: abrir2 } = await import("./lib.mjs?" + CUANDO);   // relee URL con el entorno puesto
const px = (p, x, y, z) => p.evaluate((x, y, z) => { const el = [...document.querySelectorAll("*")].find((e) => e.__ctx); const c = el.__ctx; const cv = el.querySelector("canvas");
  const r = cv.getBoundingClientRect(); const v = new c.camera.position.constructor(x, y, z).project(c.camera); return [Math.round((v.x * 0.5 + 0.5) * r.width + r.left), Math.round((-v.y * 0.5 + 0.5) * r.height + r.top)]; }, x, y, z);
const tareas = {
  async portico(A) {
    await A.clic('#hk-revit .rv-b[data-rv="ejes"]', "Rejilla");
    await A.dato("3x5"); await A.tecla("Tab"); await A.dato("0"); await A.tecla("Tab"); await A.dato("2x3"); await A.tecla("Enter"); await w(2500);
  },
  async deshacer(A) {
    const p = A.p;
    await p.evaluate(() => { const M = window.__hekatanModoRevit; window.__hekatanGenerarRejilla("2x5", "2x5", "1x3", false);
      setTimeout(() => { M.columnasEnEjes(true); M.vigasEnEjes(true); M.losasTodas(true); M.ver3D(); }, 300); });
    await w(2500); A.log.length = 0;
    const antes = await A.modelo(); A.log.push(`modelo: ${antes.lineas} barras, ${antes.areas} losas`);
    await A.clic('button[title^="Borrar (hover"]', "papelera");
    const [x, y] = await px(p, 2.5, 0, 3); await p.mouse.move(x, y, { steps: 6 }); await w(500); await A.clicXY(x, y, "viga del frente");
    await w(800); const med = await A.modelo(); A.log.push(`tras borrar: ${med.lineas} barras, ${med.areas} losas`);
    await A.clic('button[title^="Deshacer"]', "deshacer"); await w(1200);
    const fin = await A.modelo(); A.log.push(`tras deshacer: ${fin.lineas} barras, ${fin.areas} losas`);
  },
  async luz(A) {
    const p = A.p;
    await p.evaluate(() => { const M = window.__hekatanModoRevit; window.__hekatanGenerarRejilla("2x10", "1x6", "1x3", false);
      setTimeout(() => { M.columnasEnEjes(true); M.vigasEnEjes(true); M.activarNivel(3); }, 300); });
    await w(2500); A.log.length = 0;
    const e = await p.$('#hk-revit .rv-nav [data-eje="C"] .rv-cota'); const q = await e.boundingBox();
    await p.mouse.move(q.x + q.width / 2, q.y + q.height / 2, { steps: 8 }); await w(300);
    await A.clicXY(q.x + q.width / 2, q.y + q.height / 2, "cifra del eje C");
    await A.dato("21"); await A.tecla("Enter"); await w(1500);
    const xs = await p.evaluate(() => [...new Set(window.__hekatanDrawingPoints.rawVal.map((q) => q[0]))].sort((a, b) => a - b));
    A.log.push(`x de los nudos: ${xs.join(", ")}`);
  },
  async iso3d(A) {
    const p = A.p;
    await A.clic('#hk-revit .rv-b[data-rv="ejes"]', "Rejilla");
    await A.dato("2x5"); await A.tecla("Tab"); await A.dato("2x5"); await A.tecla("Tab"); await A.dato("3x3");
    await A.clic("#hk-revit .rv-op label:nth-of-type(1) input", "Estructura OFF"); await A.tecla("Enter"); await w(1800);
    const cm = async (x, y, z, n) => { const [a, b] = await px(p, x, y, z); await p.mouse.move(a, b, { steps: 5 }); await w(60); await A.clicXY(a, b, n); };
    const xs = [0, 5, 10], z = 3;
    await A.clic('#hk-revit .rv-b[data-rv="columna"]', "Columna");
    for (const x of xs) for (const y of xs) await cm(x, y, z, "col");
    await A.clic('#hk-revit .rv-b[data-rv="viga"]', "Viga");
    for (const y of xs) { for (const x of xs) await cm(x, y, z, "viga"); await A.tecla("Escape"); }
    for (const x of xs) { for (const y of xs) await cm(x, y, z, "viga"); await A.tecla("Escape"); }
    await A.clic('#hk-revit .rv-b[data-rv="losa"]', "Losa");
    for (const [x, y] of [[2.5, 2.5], [7.5, 2.5], [2.5, 7.5], [7.5, 7.5]]) await cm(x, y, z, "losa");
    await A.tecla("Escape");
    await p.evaluate(() => { const i = document.getElementById("hk3-cmd-input"); i.value = ""; i.focus(); });
    await A.combo("Control", "a"); await A.dato("REP 0,0,3 2"); await A.tecla("Enter"); await w(1200);
    await p.evaluate(() => { window.__hekatanSelection?.clear(); window.__hekatanRefreshSelection?.(); window.__hekatanModoRevit.ver3D(); }); await w(1500);
  },
};
const res = {};
for (const [nom, fn] of Object.entries(tareas)) {
  if (SOLO.length && !SOLO.includes(nom)) continue;
  if (CUANDO === "antes" && nom === "iso3d") continue;
  const dir = `${OUT}/${nom}_${CUANDO}`; fs.rmSync(dir, { recursive: true, force: true });
  const A = await abrir2(); A.p.on("dialog", async (d) => { A.log.push(`ALERT «${d.message().slice(0, 60)}»`); await w(1200); await d.dismiss(); });
  A.grabar(dir + "/fotogramas"); await w(800);
  try { await fn(A); } catch (e) { A.log.push("ERROR " + e.message.slice(0, 120)); }
  await A.p.mouse.move(5, 500); await w(1200);
  const v = await A.parar(`${OUT}/${nom}_${CUANDO}.mp4`);
  res[nom] = { acciones: A.n, log: A.log, modelo: await A.modelo().catch(() => null), frames: v?.frames, err: A.err };
  await A.foto(`${dir}/final.png`);
  await A.cerrar();
  console.log(nom, JSON.stringify(res[nom]));
}
fs.writeFileSync(`${OUT}/resultado_${CUANDO}.json`, JSON.stringify(res, null, 1));
