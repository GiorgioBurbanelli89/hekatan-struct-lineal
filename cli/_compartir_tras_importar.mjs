// Importa un e2k/s2k/f2k en el sitio, pide el enlace de «Compartir» y lo abre en una página NUEVA.
// Uso: node cli/_compartir_tras_importar.mjs <archivo> [base]
import puppeteer from "puppeteer";
const [archivo, base = "https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/"] = process.argv.slice(2);
const ext = archivo.split(".").pop().toLowerCase();
const titulo = { e2k: "Importar E2K", s2k: "Importar S2K", f2k: "Importar F2K…" }[ext];
const nav = await puppeteer.launch({ headless: "new", args: ["--no-sandbox", "--enable-unsafe-swiftshader", "--use-angle=swiftshader"] });
const leer = (p) => p.evaluate(() => { const s = window.__hekatanStates; const D = s?.deformOutputs?.val?.deformations; let uz = 0; if (D) for (const [, u] of D) if (Math.abs(u[2]) > Math.abs(uz)) uz = u[2];
  return { nudos: s?.nodes?.val?.length, uzMax_mm: +(uz * 1000).toFixed(3) }; });
const p = await nav.newPage(); await p.setViewport({ width: 412, height: 915, isMobile: true, hasTouch: true });
p.on("dialog", (d) => d.dismiss());
await p.goto(base + "?t=new-blank", { waitUntil: "networkidle2", timeout: 180000 }); await new Promise((r) => setTimeout(r, 6000));
const [fc] = await Promise.all([p.waitForFileChooser({ timeout: 30000 }), p.evaluate((t) => { const b = [...document.querySelectorAll("button")].find((b) => b.textContent.trim().includes(t)); b.click(); }, titulo)]);
await fc.accept([archivo]); await new Promise((r) => setTimeout(r, 15000));
const a = await leer(p);
const url = await p.evaluate(() => window.__hekatanEnlaceModelo());
const q = await nav.newPage(); await q.setViewport({ width: 412, height: 915, isMobile: true, hasTouch: true });
await q.goto(url, { waitUntil: "networkidle2", timeout: 180000 }); await new Promise((r) => setTimeout(r, 15000));
const b = await leer(q); await q.screenshot({ path: `cli/shots/_compartir_${ext}.png` });
console.log(ext, "importado", JSON.stringify(a), "| enlace", url.slice(0, 90), `(${url.length} car.)`, "| abierto", JSON.stringify(b));
await nav.close();
