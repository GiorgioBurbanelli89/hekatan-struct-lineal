// PESO PROPIO en la INTERFAZ (PC y celular), 1-dic-2026: abre viga_pp.heks (selfweight 1) por enlace, pone M3, y lee
//   · el CURSOR sobre el centro de la biempotrada (debe decir M3 = +wL²/24 = 6.3547) y sobre su extremo (−12.7094),
//   · el gráfico de la barra (📈 Barra: la parábola, máx 6.355) y la vista 2D,
//   y captura el 3D (diagrama parabólico) — 0 errores de página.
//   node tests/peso_propio/ui_peso_propio.mjs <carpeta_salida> [movil]
import puppeteer from "puppeteer";
import fs from "fs";
const OUT = process.argv[2] || "."; const MOVIL = process.argv.includes("movil");
const BASE = process.env.HK_BASE || "http://localhost:4600/workspace/";
const HEKS = process.env.HK_HEKS || BASE.replace(/workspace\/?$/, "") + "viga_pp.heks";
const w = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(OUT, { recursive: true });
const ROT = MOVIL ? "celular 412×915" : "PC 1500×1000";
const [W, H] = MOVIL ? [412, 915] : [1500, 1000];
const b = await puppeteer.launch({ headless: "new", channel: "chrome", args: ["--no-sandbox", `--window-size=${W},${H}`], protocolTimeout: 120000 });
const p = await b.newPage();
await p.setViewport({ width: W, height: H, isMobile: MOVIL, hasTouch: MOVIL, deviceScaleFactor: 1 });
await p.evaluateOnNewDocument(() => { try { localStorage.setItem("hk_unitsPreset", "Metric SI"); } catch {} });
const err = []; p.on("pageerror", (e) => err.push(e.message));
await p.goto(`${BASE}?heks=${encodeURIComponent(HEKS)}`, { waitUntil: "networkidle2", timeout: 180000 });
await p.waitForFunction(() => (window.__hekatanStates?.analyzeOutputs?.val?.bendingsZ?.size ?? 0) >= 5, { timeout: 120000 });
await w(2500);
// caso Dead (el .heks trae también las combinaciones U1 = 1.4D y U2): el peso propio a factor 1
await p.evaluate(() => window.__hekatanElegirCaso?.("Dead")); await w(2500);
await p.evaluate(() => { const s = window.__hekatanSettings?.(); if (s?.frameResults) s.frameResults.val = "bendingsZ"; if (s?.loads) s.loads.val = false; if (s?.deformedShape) s.deformedShape.val = false; });
const camara = (t, pos) => p.evaluate((t, pos) => { const el = [...document.querySelectorAll("*")].find((e) => e.__ctx); const c = el.__ctx, cam = c.camera;
  c.setActiveCamera?.(cam);   // perspectiva (la planta XY abre en ortográfica)
  c.controls.target.set(...t); cam.position.set(...pos); cam.up.set(0, 0, 1);
  if (cam.isOrthographicCamera) { cam.zoom = 1; cam.updateProjectionMatrix(); } c.controls.update(); c.render?.(); }, t, pos);
const pantalla = (xyz) => p.evaluate((q) => { const el = [...document.querySelectorAll("*")].find((e) => e.__ctx); const c = el.__ctx, cam = c.camera;
  const r = (c.rendererElm ?? el.querySelector("canvas")).getBoundingClientRect(); const v = new cam.position.constructor(q[0], q[1], q[2]).project(cam); return { x: r.left + (v.x + 1) / 2 * r.width, y: r.top + (1 - v.y) / 2 * r.height }; }, xyz);
const tip = () => p.evaluate(() => [...document.querySelectorAll("div")].filter((d) => d.style.zIndex === "9999" && d.style.display === "block" && /diagrama en x/.test(d.textContent)).map((d) => d.textContent)[0] ?? "");
await camara([3, 7.5, 0], [3, -14, 9]); await w(1200);
await p.screenshot({ path: `${OUT}/01_iso_M3_parabolas.png` });
const filas = [];
const w0 = 4.2364728;
// el recuadro dice la estación x (3 decimales) y M3 ahí: se compara con la fórmula EN ESA x
const leerEn = async (xyz, nombre, Mde) => {
  let t = "";
  for (let k = 0; k < 4 && !/M3 = /.test(t); k++) {   // al cargar, el workspace re-encuadra / abre la hoja de comandos un rato
    await camara([3, 7.5, 0], [3, -14, 9]); await w(400 + 600 * k);
    const q = await pantalla(xyz);
    await p.mouse.move(q.x - 20, q.y - 20); await w(300); await p.mouse.move(q.x, q.y); await w(900);
    t = await tip();
  } const m = /M3 = (-?[\d.,]+)/.exec(t), mx = /diagrama en x = ([\d.,]+)/.exec(t);
  if (!m) console.log("  sin recuadro en", nombre);
  const v = m ? parseFloat(m[1].replace(",", ".")) : NaN, x = mx ? parseFloat(mx[1].replace(",", ".")) : NaN;
  const esperado = Mde(x), tol = 2e-3 + Math.abs(Mde(x + 5e-4) - Mde(x));   // x llega con 3 decimales
  filas.push({ nombre: `${nombre} (cursor en x = ${x})`, v, esperado, ok: Math.abs(v - esperado) <= tol });
  return t;
};
const biemp = (x) => -w0 * 36 / 12 + w0 * 3 * x - w0 * x * x / 2;   // M(x) = −wL²/12 + (wL/2)x − wx²/2
const t1 = await leerEn([3, 0, 0], "biempotrada, centro: +wL²/24", biemp);
await p.screenshot({ path: `${OUT}/02_cursor_centro_biempotrada.png` });
await leerEn([1.2, 0, 0], "biempotrada, x ≈ 1.2", biemp);
await leerEn([1.5, 5, 0], "voladizo, mitad: −w(L−x)²/2", (x) => -w0 * (3 - x) * (3 - x) / 2);
// gráfico de la barra 0 (biempotrada)
await p.evaluate(() => window.__hekatanDiagramaBarra?.(0)); await w(1200);
await p.screenshot({ path: `${OUT}/03_grafico_barra.png` });
const graf = await p.evaluate(() => document.querySelector("#hk-diagrama-barra, .hk-b-cuerpo")?.closest("div[style]")?.textContent ?? document.body.innerText.match(/Momento M3[^\n]*/)?.[0] ?? "");
const mMax = /máx (-?[\d.]+)/.exec(graf.slice(graf.indexOf("Momento M3")));
filas.push({ nombre: "📈 Barra: máx M3 = wL²/24", v: mMax ? +mMax[1] : NaN, esperado: 6.355, ok: mMax && Math.abs(+mMax[1] - 6.355) < 2e-3 });
console.log(ROT, "caso:", await p.evaluate(() => window.__hekatanActiveCase));
console.log(t1.split("\n").slice(-4).join(" | "));
for (const f of filas) console.log(`${f.ok ? "ok  " : "FALLA"} ${f.nombre}: ${f.v} (esperado ${f.esperado.toFixed(4)})`);
console.log("errores de página:", err.length, err.slice(0, 3));
fs.writeFileSync(`${OUT}/resultado.json`, JSON.stringify({ filas, err }, null, 1));
await b.close();
process.exit(filas.every((f) => f.ok) && !err.length ? 0 : 1);
