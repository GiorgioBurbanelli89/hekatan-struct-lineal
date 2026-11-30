// Hover REAL de Hekatan Struct (puppeteer, ratón) en puntos del mundo, en los 3 modos de Stress Averaging.
//   node cli/_struct_hover_puntos.mjs modelo.heks puntos.json salida.json [base=http://localhost:4600] [campos=bendingXX,bendingYY,bendingXY]
import puppeteer from "puppeteer";
import { readFileSync, writeFileSync } from "node:fs";
import { deflateRawSync } from "node:zlib";
const [heks, ptsF, out, base = "http://localhost:4600", camposS = "bendingXX,bendingYY,bendingXY"] = process.argv.slice(2);
const P = JSON.parse(readFileSync(ptsF, "utf-8")), campos = camposS.split(",");
const h = deflateRawSync(Buffer.from(readFileSync(heks, "utf-8"))).toString("base64url");
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const nav = await puppeteer.launch({ headless: "new", executablePath: process.env.CHROME ?? "C:/Program Files/Google/Chrome/Application/chrome.exe", args: ["--no-sandbox", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const pag = await nav.newPage(); await pag.setViewport({ width: 1400, height: 950 });
const errs = []; pag.on("pageerror", (e) => errs.push(String(e)));
await pag.goto(`${base}/workspace/#h=${h}`, { waitUntil: "networkidle2", timeout: 180000 }); await espera(8000);
await pag.evaluate(() => { for (const s of ["#hk-revit", "#parameters", "#settings", "#hk-pane-host", "#hk-ribbon", "#hk-revit-toggle", "#hk-ribbon-guia"]) document.querySelectorAll(s).forEach((e) => e.style.display = "none"); window.__hekatanSetView("plan"); try { window.__hekatanSettings().deformedShape.val = false; } catch {} });
await espera(1500);
const res = []; if (process.env.CONT) await pag.evaluate(() => { window.__CONT = 1; });
for (const modo of ["ninguno", "todos", "objeto"]) for (const campo of campos) {
  await pag.evaluate(async (modo, campo) => { window.__hekatanPromediado.val = modo; if (window.__CONT) window.__hekatanContinuos.val = true; window.__hekatanSettings().shellResults.val = campo; await new Promise((r) => setTimeout(r, 700)); }, modo, campo);
  for (const [x, y] of P) {
    const sc = await pag.evaluate((x, y) => { const c = window.__hekatanViewerCtx(); const el = c.renderer?.domElement ?? document.querySelector("canvas");
      const r = el.getBoundingClientRect(); const V = c.camera.position.constructor; const v = new V(x, y, 0).project(c.camera);
      return [r.left + (v.x + 1) / 2 * r.width, r.top + (1 - v.y) / 2 * r.height]; }, x, y);
    await pag.mouse.move(sc[0] - 6, sc[1] - 6); await pag.mouse.move(sc[0], sc[1], { steps: 3 }); await espera(350);
    const txt = await pag.evaluate(() => [...document.querySelectorAll(".hekatan-hover-tooltip")].map((t) => t.style.display !== "none" ? t.innerText : "").join("\n"));
    const val = (lab) => { const m = txt.match(new RegExp(lab + " = (-?[\d.]+(?:e[-+]?\d+)?)")); return m ? Number(m[1]) : null; };
    const pt = txt.match(/punto \(([-\d.]+), ([-\d.]+)/);
    res.push({ modo, campo, x, y, px: sc, punto: pt ? [Number(pt[1]), Number(pt[2])] : null, M11: val("M11"), M22: val("M22"), M12: val("M12"), txt });
  }
  if (campo === campos[0]) await pag.screenshot({ path: out.replace(/\.json$/, `_${modo}.png`) });
}
writeFileSync(out, JSON.stringify({ errs, res }, null, 1)); console.log("lecturas", res.length, "errores", errs.length);
await nav.close();
