// ¿Importar E2K/S2K/F2K CALCULA? Mismo camino que el APK: botón de la web + selector de archivo.
//   node cli/_importar_csi_movil.mjs <archivo> [url_base]
import puppeteer from "puppeteer"; import { basename, extname } from "node:path";
const f = process.argv[2]; const base = process.argv[3] ?? "https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/";
const ext = extname(f).toLowerCase().slice(1);
const boton = { e2k: "Importar E2K", s2k: "Importar S2K", f2k: "Importar F2K…" }[ext];
const nav = await puppeteer.launch({ headless: "new", args: ["--no-sandbox", "--enable-unsafe-swiftshader", "--use-angle=swiftshader"] });
const p = await nav.newPage(); await p.setViewport({ width: 412, height: 915, isMobile: true, hasTouch: true });
const log = []; p.on("console", (m) => { const t = m.text(); if (/import|E2K|S2K|F2K|Solve|error|heks/i.test(t)) log.push(t.slice(0, 200)); });
const errs = []; p.on("pageerror", (e) => errs.push(e.message)); p.on("dialog", async (d) => { log.push("ALERT: " + d.message().slice(0, 200)); await d.dismiss(); });
await p.goto(base + "?t=new-blank", { waitUntil: "networkidle2", timeout: 180000 }); await new Promise((r) => setTimeout(r, 6000));
const hay = await p.evaluate((t) => [...document.querySelectorAll("button")].some((b) => b.textContent.includes(t)), boton);
if (!hay) { console.log("NO existe el botón", boton); }
const [fc] = await Promise.all([p.waitForFileChooser({ timeout: 15000 }).catch(() => null),
  p.evaluate((t) => { const b = [...document.querySelectorAll("button")].find((b) => b.textContent.includes(t)); b?.click(); }, boton)]);
if (fc) await fc.accept([f]); else log.push("sin selector de archivo");
await new Promise((r) => setTimeout(r, 20000));
const r = await p.evaluate(() => { const s = window.__hekatanStates; const D = s?.deformOutputs?.val?.deformations; let n = 0, nan = 0, uz = 0;
  if (D) for (const [, u] of D) { n++; if (u.some((v) => !Number.isFinite(v))) nan++; else if (Math.abs(u[2]) > Math.abs(uz)) uz = u[2]; }
  return { url: location.search.slice(0, 60) + (location.hash ? " #h…" : ""), nudos: s?.nodes?.val?.length, elem: s?.elements?.val?.length, deform: n, nan, uzMax_mm: +(uz * 1000).toFixed(3),
    leyenda: document.querySelector("#legend")?.innerText.replace(/\s+/g, " ").slice(0, 60) }; });
await p.screenshot({ path: `cli/shots/_imp_${ext}.png` });
console.log(basename(f), JSON.stringify(r), "errores:", errs.length, errs.slice(0, 2)); console.log(log.slice(-6).join("\n")); await nav.close();
