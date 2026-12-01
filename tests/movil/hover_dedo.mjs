// HOVER CON EL DEDO (Jorge, 1-dic-2026: «el hover solo funciona en Android cuando presiono, no cuando arrastro»).
// Placa delgada (colormap de cáscara), celular 412×915, toques reales por CDP:
//  1) arrastrar 1 dedo despacio sobre la placa: el recuadro del hover SIGUE a la mira (64 px encima del dedo), cambia de
//     valor en cada instante (3 PNG) y queda ENCIMA del dedo; al soltar sigue a la vista; la cámara no se mueve.
//  2) ⟳ Orbitar puesto: arrastrar sin esperar = la vista gira; mantener 400 ms y arrastrar = hover y la vista NO gira.
//   node tests/movil/hover_dedo.mjs [carpeta_png]
import puppeteer from "puppeteer";
const OUT = process.argv[2] || "tests/movil";
const URL = (process.env.HK_URL || "http://localhost:4600/workspace/") + "?t=plate-thin";
const w = (ms) => new Promise((r) => setTimeout(r, ms));
const b = await puppeteer.launch({ headless: "new", channel: "chrome", args: ["--no-sandbox", "--window-size=412,915"] });
const p = await b.newPage(); const err = []; p.on("pageerror", (e) => err.push(e.message));
await p.setViewport({ width: 412, height: 915, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
await p.goto(URL, { waitUntil: "networkidle2", timeout: 180000 });
await p.waitForFunction(() => !!window.__hkTactil && !!document.querySelector("canvas"), { timeout: 120000 }); await w(4000);
const cdp = await p.target().createCDPSession();
const toque = (type, pts) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: pts.map(([x, y], i) => ({ x, y, id: i + 1, radiusX: 8, radiusY: 8, force: 1 })) });
await p.evaluate(() => { const capa = document.createElement("div"); capa.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:999999"; document.body.appendChild(capa);
  const pintar = (e) => { capa.innerHTML = ""; for (const t of e.touches) { const d = document.createElement("div"); d.style.cssText = `position:fixed;left:${t.clientX - 18}px;top:${t.clientY - 18}px;width:36px;height:36px;border-radius:50%;background:rgba(249,115,22,.35);border:2px solid #f97316`; capa.appendChild(d); } };
  for (const n of ["touchstart", "touchmove", "touchend"]) window.addEventListener(n, pintar, { capture: true, passive: true }); });
const tip = () => p.evaluate(() => { for (const id of ["shell-hover-tooltip", "hk-hover-tip"]) { const e = document.getElementById(id); if (e && e.style.display !== "none" && e.textContent.trim()) { const r = e.getBoundingClientRect(); return { id, txt: e.textContent.replace(/\s+/g, " ").trim(), top: r.top, bottom: r.bottom, left: r.left, right: r.right }; } } return null; });
const cam = () => p.evaluate(() => { const el = [...document.querySelectorAll("*")].find((e) => e.__ctx); const c = el.__ctx.camera; return c.position.toArray().map((v) => +v.toFixed(4)).join(","); });
// la placa en pantalla: centro y extensión de los nudos proyectados
const caja = await p.evaluate(() => { const el = [...document.querySelectorAll("*")].find((e) => e.__ctx); const c = el.__ctx, cv = el.querySelector("canvas"), r = cv.getBoundingClientRect();
  const N = window.__hekatanNodes?.rawVal ?? window.__hekatanStates?.nodes?.val ?? []; let xs = [], ys = [];
  for (const n of N) { const v = new c.camera.position.constructor(n[0], n[1], n[2]).project(c.camera); xs.push(r.left + (v.x + 1) / 2 * r.width); ys.push(r.top + (1 - v.y) / 2 * r.height); }
  return xs.length ? { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys), n: xs.length } : { x0: 80, x1: 330, y0: 300, y1: 600, n: 0 }; });
const filas = []; const ok = (c, t) => { filas.push(`${c ? "✓" : "✗"} ${t}`); return c; };
const yM = (caja.y0 + caja.y1) / 2, xA = caja.x0 + 0.15 * (caja.x1 - caja.x0), xB = caja.x0 + 0.85 * (caja.x1 - caja.x0);
// 1) arrastre lento: la MIRA (64 px encima del dedo) recorre la placa de xA a xB
const c0 = await cam(); const vals = [];
await toque("touchStart", [[xA, yM + 64]]); await w(120);
const N = 24;
for (let k = 1; k <= N; k++) {
  const x = xA + (xB - xA) * k / N; await toque("touchMove", [[x, yM + 64]]); await w(70);
  if (k === 6 || k === 12 || k === 20) { await w(150); const t = await tip(); vals.push(t); await p.screenshot({ path: `${OUT}/hover_dedo_${vals.length}.png` });
    ok(t && t.bottom <= yM + 64 - 20, `instante ${vals.length}: recuadro «${t?.txt.slice(0, 50)}» ENCIMA del dedo (abajo ${t?.bottom?.toFixed(0)} < dedo ${(yM + 64).toFixed(0)})`); }
}
const distintos = new Set(vals.map((v) => v?.txt)).size;
ok(distintos === 3, `3 instantes, ${distintos} valores distintos`);
await toque("touchEnd", []); await w(500);
const tf = await tip(); ok(!!tf, `al soltar el dedo el recuadro sigue a la vista («${tf?.txt.slice(0, 40)}»)`);
await p.screenshot({ path: `${OUT}/hover_dedo_4_soltado.png` });
ok((await cam()) === c0, "arrastrar con 1 dedo (sin ⟳) no mueve la cámara");
// 2) ⟳ orbitar
const bo = await p.evaluate(() => { const e = document.getElementById("hk-tactil-orbitar"); const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
await toque("touchStart", [bo]); await w(60); await toque("touchEnd", []); await w(400);
ok(await p.evaluate(() => window.__hkTactil.orbitar), "⟳ Orbitar puesto");
let ca = await cam();
await toque("touchStart", [[xA, yM]]); for (let k = 1; k <= 10; k++) { await toque("touchMove", [[xA + 12 * k, yM]]); await w(30); } await toque("touchEnd", []); await w(400);
ok((await cam()) !== ca, "⟳: arrastrar sin esperar = la vista GIRA");
ca = await cam(); const v2 = [];
await toque("touchStart", [[xA, yM + 64]]); await w(450);
for (let k = 1; k <= N; k++) { await toque("touchMove", [[xA + (xB - xA) * k / N, yM + 64]]); await w(60); if (k === 8 || k === 18) { await w(150); v2.push(await tip()); } }
await p.screenshot({ path: `${OUT}/hover_dedo_5_orbitar_mantener.png` });
await toque("touchEnd", []); await w(400);
ok((await cam()) === ca && v2.every(Boolean) && v2[0].txt !== v2[1].txt, `⟳: mantener 400 ms y arrastrar = hover (${v2.map((v) => v?.txt.slice(0, 25)).join(" → ")}) y la vista NO gira`);
console.log(filas.join("\n")); if (err.length) console.log("errores:", err.slice(0, 5));
await b.close(); process.exit(filas.some((f) => f.startsWith("✗")) || err.length ? 1 : 0);
