// Abre un enlace y lee lo calculado: node cli/_enlace_csi.mjs "<url>" [etiqueta]
import puppeteer from "puppeteer";
const nav = await puppeteer.launch({ headless: "new", args: ["--no-sandbox", "--enable-unsafe-swiftshader", "--use-angle=swiftshader"] });
const p = await nav.newPage(); await p.setViewport({ width: 412, height: 915, isMobile: true, hasTouch: true });
const errs = []; p.on("pageerror", (e) => errs.push(e.message)); p.on("dialog", async (d) => { errs.push("ALERT " + d.message().slice(0, 120)); await d.dismiss(); });
await p.goto(process.argv[2], { waitUntil: "networkidle2", timeout: 180000 }); await new Promise((r) => setTimeout(r, 15000));
const r = await p.evaluate(() => { const s = window.__hekatanStates; const D = s?.deformOutputs?.val?.deformations; let n = 0, uz = 0; if (D) for (const [, u] of D) { n++; if (Math.abs(u[2]) > Math.abs(uz)) uz = u[2]; }
  return { nudos: s?.nodes?.val?.length, deform: n, uzMax_mm: +(uz * 1000).toFixed(3), leyenda: (document.querySelector("#legend")?.innerText ?? "").replace(/\s+/g, " ").slice(0, 40) }; });
await p.screenshot({ path: `cli/shots/_enlace_${process.argv[3] ?? "x"}.png` });
console.log(process.argv[3], JSON.stringify(r), "errores:", errs.length, errs.slice(0, 2)); await nav.close();
