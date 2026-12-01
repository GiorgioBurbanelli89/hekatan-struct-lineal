// Aviso «Hay un dibujo guardado de antes · Recuperarlo / Empezar en blanco» (1-dic-2026): salía ENCIMA del modelo
// cuando llegaba un archivo («Abrir con» del APK = el .heks metido en el input de «📂 Abrir .heks» ~1.5 s después).
//  a) sin archivo: el aviso sale (se ofrece, como siempre)
//  b) llega un archivo por el input (lo que hace el APK): el aviso se va solo
//  c) el APK marca __hkArchivoEntrante antes de que salga: no sale
//   node tests/fase3_ejes/aviso_recuperar.mjs
import puppeteer from "puppeteer";
const URL = (process.env.HK_URL || "http://localhost:4600/workspace/?t=new-blank");
const w = (ms) => new Promise((r) => setTimeout(r, ms));
const filas = []; const ok = (c, t) => { filas.push(`${c ? "✓" : "✗"} ${t}`); return c; };
const b = await puppeteer.launch({ headless: "new", channel: "chrome", args: ["--no-sandbox"] });
const heks = "node 1 0 0 0\nnode 2 3 0 0\nframe 1 1 2 2e8 0.01 1e-4 # VIGA\nsupport 1 fixed\nload 2 0 0 -10\nsolve\n";
const aviso = (p) => p.evaluate(() => !!document.querySelector("[data-hk-recuperar]"));
{ // un dibujo guardado de antes (se guarda solo en localStorage al dibujar)
  const p = await b.newPage(); await p.goto(URL, { waitUntil: "domcontentloaded" });
  await p.waitForFunction(() => !!window.__hekatanDrawingPoints, { timeout: 120000 }); await w(2500);
  await p.evaluate(() => { window.__hekatanDrawingPoints.val = [[0, 0, 0], [5, 0, 0]]; window.__hekatanDrawingPolylines.val = [[0, 1], []]; });
  await w(3000); await p.close();
}
for (const caso of ["a", "b", "c"]) {
  const p = await b.newPage(); await p.setViewport({ width: 1400, height: 900 });
  if (caso === "c") await p.evaluateOnNewDocument(() => { window.__hkArchivoEntrante = 1; });
  await p.goto(URL, { waitUntil: "domcontentloaded" });
  await p.waitForFunction(() => !!window.__hekatanDrawingPoints, { timeout: 120000 });
  await w(2200);
  const antes = await aviso(p);
  if (caso === "a") ok(antes, "a) sin archivo: se ofrece recuperar el dibujo guardado");
  if (caso === "b") {
    // como el APK: el archivo entra por el input del botón «Abrir .heks»
    await p.evaluate((txt) => { const i = document.createElement("input"); i.type = "file"; document.body.appendChild(i);
      const dt = new DataTransfer(); dt.items.add(new File([txt], "modelo.heks")); i.files = dt.files; i.dispatchEvent(new Event("change", { bubbles: true })); }, heks);
    await w(600);
    ok(antes && !(await aviso(p)), `b) llega un archivo: el aviso se va solo (antes ${antes}, después ${await aviso(p)})`);
    await p.screenshot({ path: "tests/fase3_ejes/f3_aviso_b.png" });
  }
  if (caso === "c") ok(!antes, `c) el APK marca __hkArchivoEntrante: el aviso no sale (${antes})`);
  await p.close();
}
console.log(filas.join("\n"));
await b.close();
process.exit(filas.some((f) => f.startsWith("✗")) ? 1 : 0);
