// Barra de colores del muro de Manabí en las 3 formas (web pública o local): texto de #legend + captura.
import puppeteer from "puppeteer";
const base = process.argv[2] || "https://giorgioburbanelli89.github.io/hekatan-struct-lineal";
const b = await puppeteer.launch({ channel: "chrome", headless: "new", args: ["--window-size=1500,900", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const p = await b.newPage(); await p.setViewport({ width: 1500, height: 900 });
const errs = []; p.on("pageerror", (e) => errs.push(String(e).slice(0, 200)));
await p.goto(`${base}/workspace/?t=muro-manabi`, { waitUntil: "networkidle2", timeout: 120000 });
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
await espera(4000);
const out = [];
for (const [m, nom] of [[0, "membrana"], [1, "cascara"], [2, "solido"], [1, "cascara2"]]) {
  await p.evaluate((m) => window.__hekatanSetParam?.("modelo", m), m);
  await espera(5000);
  const leg = await p.evaluate(() => (document.querySelector("#legend")?.innerText || "").replace(/\s+/g, " ").slice(0, 400));
  await p.screenshot({ path: `cli/shots/muro_barra_${nom}.png` });
  out.push({ nom, leg });
}
console.log(JSON.stringify({ out, errs }, null, 1));
await b.close();
