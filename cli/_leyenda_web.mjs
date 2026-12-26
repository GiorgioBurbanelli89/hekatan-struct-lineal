// Sirve el build local (website/src/examples) y lee la leyenda del colormap de un ejemplo en Edge headless (WASM).
//   node cli/_leyenda_web.mjs [id] [salida.png]
import puppeteer from "puppeteer"; import { createServer } from "node:http"; import { readFileSync, existsSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url"; import { dirname, join, extname } from "node:path";
const __dirname = dirname(fileURLToPath(import.meta.url)); const BASE = "/hekatan-struct-lineal/"; const raiz = join(__dirname, "..", "website", "src", "examples");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".wasm": "application/wasm", ".png": "image/png", ".svg": "image/svg+xml" };
const srv = createServer((q, r) => { let p = decodeURIComponent((q.url || "/").split("?")[0]); if (p.startsWith(BASE)) p = p.slice(BASE.length - 1);
  let f = join(raiz, p); if (existsSync(f) && statSync(f).isDirectory()) f = join(f, "index.html"); if (!existsSync(f)) { r.writeHead(404); return r.end("404"); }
  r.writeHead(200, { "content-type": MIME[extname(f)] || "application/octet-stream" }); r.end(readFileSync(f)); });
await new Promise((r) => srv.listen(4734, r));
const id = process.argv[2] || "edificio-con-muros";
const b = await puppeteer.launch({ headless: "new", channel: "msedge", args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] }).catch(() => puppeteer.launch({ headless: "new", args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] }));
const pag = await b.newPage(); await pag.setViewport({ width: 1500, height: 900 });
await pag.goto(process.env.URL_PUBLICA ? `${process.env.URL_PUBLICA}workspace/?t=${id}` : `http://localhost:4734${BASE}workspace/?t=${id}`, { waitUntil: "networkidle0", timeout: 180000 }); await new Promise((r) => setTimeout(r, 15000));
console.log(JSON.stringify(await pag.evaluate(() => ({ leyenda: [...document.querySelectorAll("#legend .marker p")].map((p) => p.innerText).join(" "), nudos: window.__hekatanStates?.nodes.val.length, campo: window.__hekatanSettings?.().shellResults.val }))));
if (process.argv[3]) await pag.screenshot({ path: process.argv[3] });
await b.close(); srv.close();
