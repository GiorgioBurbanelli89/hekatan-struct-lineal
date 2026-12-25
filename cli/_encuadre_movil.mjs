// ¿Por qué el modelo importado sale chico en el móvil? Importa y mide cámara antes/después de __hekatanAutoFit.
import puppeteer from "puppeteer";
const [archivo, base = "http://localhost:4719/hekatan-struct-lineal/workspace/"] = process.argv.slice(2);
const nav = await puppeteer.launch({ headless: "new", args: ["--no-sandbox", "--enable-unsafe-swiftshader", "--use-angle=swiftshader"] });
const p = await nav.newPage(); await p.setViewport({ width: 412, height: 915, isMobile: true, hasTouch: true });
await p.goto(base + "?t=new-blank", { waitUntil: "networkidle2" }); await new Promise((r) => setTimeout(r, 6000));
const [fc] = await Promise.all([p.waitForFileChooser(), p.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.textContent.includes("Importar F2K…")).click())]);
await fc.accept([archivo]); await new Promise((r) => setTimeout(r, 15000));
const cam = () => p.evaluate(() => { const c = window.__hekatanViewerCtx();
  const k = c.camera; return { tipo: k.type, pos: k.position.toArray().map((v) => +v.toFixed(2)), zoom: k.zoom, fov: k.fov, aspect: +(k.aspect ?? 0).toFixed(3), target: c.controls.target.toArray().map((v) => +v.toFixed(2)), grid: window.__hekatanSettings?.()?.gridSize?.val }; });
console.log("bbox", JSON.stringify(await p.evaluate(() => { const bb = (a) => { const r=[1e9,1e9,1e9,-1e9,-1e9,-1e9]; for (const n of a) for (let i=0;i<3;i++){ if(isFinite(n[i])){r[i]=Math.min(r[i],n[i]); r[i+3]=Math.max(r[i+3],n[i]);} } return {n:a.length, r:r.map(v=>+v.toFixed(2))}; };
  const d = window.__hekatanDrawingPoints; return { nodos: bb(window.__hekatanStates.nodes.val), dibujo: bb(d?.rawVal ?? d?.val ?? []) }; })));
console.log("tras importar", JSON.stringify(await cam()));
await p.screenshot({ path: "cli/shots/_enc_antes.png" });
await p.evaluate(() => window.__hekatanAutoFit()); await new Promise((r) => setTimeout(r, 1500));
console.log("tras autoFit ", JSON.stringify(await cam()));
await p.screenshot({ path: "cli/shots/_enc_despues.png" }); await nav.close();
