// SIN COLISIONES EN TODOS LOS EJEMPLOS (1-dic-2026). Jorge, con la cúpula a 2560 px: «tienes que darte cuenta de que no
// colisione y se pueda revisar». Memoria feedback_struct_sin_colisiones_ui. Recorre los ejemplos del registro (o los
// que se pidan) en 1920×1080, 2560×1440, 1366×768 (modo Revit, el de Jorge), 1920×1080 con la cinta clásica y el
// celular (412×915, táctil), con el panel izquierdo (Settings) ABIERTO en escritorio, y falla si:
//   · un flotante (barra Revit, opciones, PLANTAS, aviso, 📐, acceso rápido, leyenda de tipos, panel de un ejemplo)
//     pisa a otro, a una banda fija (título, cinta, órdenes, estado), a un panel lateral o a un botón;
//   · un botón suelto pisa una banda fija o un panel lateral;
//   · algo visible se sale de la ventana (cortado) o un texto de una línea no cabe en su caja.
//
//   node tests/fase2/colisiones_ejemplos.mjs [salida] [id ...]
//   HK_BASE=https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/  (por defecto localhost:4600)
//   HK_TAMANOS=1920x1080r,2560x1440r,1366x768r,1920x1080c,412x915m   (r = Revit, c = cinta clásica, m = celular)
import puppeteer from "puppeteer";
import fs from "fs";
const OUT = process.argv[2] && !/^[a-z0-9-]+$/.test(process.argv[2]) ? process.argv[2] : "tests/_colisiones";
const pedidos = process.argv.slice(2).filter((a) => /^[a-z0-9-]+$/.test(a) && a !== OUT);
const BASE = process.env.HK_BASE || "http://localhost:4600/workspace/";
const TAM = (process.env.HK_TAMANOS || "1920x1080r,2560x1440r,1366x768r,1920x1080c,412x915m").split(",");
fs.mkdirSync(OUT, { recursive: true });
const w = (ms) => new Promise((r) => setTimeout(r, ms));

/** Lo que se mide, dentro de la página. */
function medir() {
  const vis = (e) => { if (!e) return null; const q = e.getBoundingClientRect(); const cs = getComputedStyle(e);
    if (q.width < 2 || q.height < 2 || cs.display === "none" || cs.visibility === "hidden" || +cs.opacity < 0.05) return null;
    if (q.right <= 0 || q.bottom <= 0 || q.left >= innerWidth || q.top >= innerHeight) return null; return q; };
  const nom = (e) => (e.id ? "#" + e.id : "") + (typeof e.className === "string" && e.className ? "." + e.className.split(" ")[0] : "") || e.tagName;
  const FLOT = ["#legend", "#frame-legend", "#hk-revit .rv-bar", "#hk-revit .rv-op", "#hk-revit .rv-nav", "#hk-revit .rv-msg", "#hk-sec-btn", "#hk-acceso", "#hk-acceso-boton", "#hk-leyenda-tipos", "[data-hk-flotante]"];
  const FIJ = ["#hk-cad-tit", "#hk-ribbon", "#hk-barra", "#hk3-cmdline", "#hk-statusbar", "#hk-revit-toggle", "#settings", "#hk-pane-host", "#hk-properties-pane", "#hk-nav-camara"];
  const flot = [...new Set(FLOT.flatMap((s) => [...document.querySelectorAll(s)]))].filter(vis);
  const fij = FIJ.map((s) => document.querySelector(s)).filter(vis);
  const botones = [...document.querySelectorAll("button, [role=button], .tp-btnv, select, input")].filter((b) => vis(b) && !flot.some((f) => f.contains(b)) && !fij.some((f) => f.contains(b)));
  // caja con lo que cuelga fuera (números de la barra de colores, la unidad): un panel con scroll recorta a sus hijos
  const cajas = new Map();
  const caja = (e) => { if (cajas.has(e)) return cajas.get(e); const r = e.getBoundingClientRect(); const u = { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    if (flot.includes(e) && getComputedStyle(e).overflow === "visible") e.querySelectorAll("*").forEach((h) => { const q = vis(h); if (q) { u.left = Math.min(u.left, q.left); u.top = Math.min(u.top, q.top); u.right = Math.max(u.right, q.right); u.bottom = Math.max(u.bottom, q.bottom); } });
    cajas.set(e, u); return u; };
  const choca = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
  const fallos = [];
  // 1. flotante contra todo lo demás
  const otros = [...flot, ...fij, ...botones];
  for (const f of flot) { const A = caja(f);
    for (const o of otros) { if (o === f || o.contains(f) || f.contains(o)) continue; const B = caja(o);
      if (!choca(A, B)) continue;
      // el par se cuenta una vez
      if (flot.includes(o) && flot.indexOf(o) < flot.indexOf(f)) continue;
      fallos.push(`choque ${nom(f)} × ${nom(o)}${(o.textContent || "").trim() ? ":" + (o.textContent || "").trim().slice(0, 12) : ""} @${Math.round((Math.max(A.left, B.left) + Math.min(A.right, B.right)) / 2)},${Math.round((Math.max(A.top, B.top) + Math.min(A.bottom, B.bottom)) / 2)}`); } }
  // 2. botón suelto contra bandas y paneles laterales
  for (const b of botones) { const A = b.getBoundingClientRect();
    for (const o of fij) { if (o.contains(b)) continue; const B = o.getBoundingClientRect(); if (choca(A, B)) fallos.push(`choque ${nom(b)}:${(b.textContent || "").trim().slice(0, 10)} × ${nom(o)}`); } }
  // 2a. bandas y paneles laterales entre sí (la cinta clásica tapaba la cabecera de Settings)
  for (let i = 0; i < fij.length; i++) for (let j = i + 1; j < fij.length; j++) { const a = fij[i], c = fij[j];
    if (a.contains(c) || c.contains(a)) continue;
    if (choca(a.getBoundingClientRect(), c.getBoundingClientRect())) fallos.push(`choque ${nom(a)} × ${nom(c)}`); }
  // 2b. botones sueltos entre sí
  for (let i = 0; i < botones.length; i++) for (let j = i + 1; j < botones.length; j++) { const a = botones[i], c = botones[j];
    if (a.contains(c) || c.contains(a)) continue;
    if (choca(a.getBoundingClientRect(), c.getBoundingClientRect())) fallos.push(`choque ${nom(a)}:${(a.textContent || "").trim().slice(0, 10)} × ${nom(c)}:${(c.textContent || "").trim().slice(0, 10)}`); }
  // 3. cortado: se sale de la ventana
  // dentro de una banda con scroll (la fila de herramientas del celular se desliza con el dedo) no está cortado
  const enScroll = (e) => { for (let x = e.parentElement; x && x !== document.body; x = x.parentElement) { const cs = getComputedStyle(x);
    if (/(auto|scroll)/.test(cs.overflowX + cs.overflowY) && (x.scrollWidth > x.clientWidth + 2 || x.scrollHeight > x.clientHeight + 2)) return true; } return false; };
  for (const e of [...flot, ...fij, ...botones]) { const q = caja(e);
    if (enScroll(e)) continue;
    if (q.left < -1 || q.top < -1 || q.right > innerWidth + 1 || q.bottom > innerHeight + 1) fallos.push(`cortado ${nom(e)} [${Math.round(q.left)},${Math.round(q.top)},${Math.round(q.right)},${Math.round(q.bottom)}]`); }
  // 4. texto que no cabe (sin scroll que lo enseñe)
  for (const e of [...flot, ...fij]) { const cs = getComputedStyle(e);
    if ((cs.overflowX === "hidden" || cs.overflow === "hidden") && e.scrollWidth > e.clientWidth + 2) fallos.push(`texto cortado ${nom(e)} (${e.scrollWidth} > ${e.clientWidth})`); }
  return { fallos: [...new Set(fallos)], n: { flot: flot.length, fij: fij.length, botones: botones.length } };
}

const lanzar = () => puppeteer.launch({ headless: "new", channel: "chrome", args: ["--no-sandbox"], protocolTimeout: 120000 });
let b = await lanzar();
let ids = pedidos;
if (!ids.length) ids = fs.readFileSync("cli/shots/deploy/_ids.txt", "utf-8").split(/\s+/).filter(Boolean);
if (process.env.HK_DESDE) ids = ids.slice(Math.max(0, ids.indexOf(process.env.HK_DESDE)));
const resumen = []; let malos = 0;
// Los tamaños del MISMO modo comparten página: el ejemplo se carga UNA vez y se mide en cada tamaño (redimensionando),
// que es además lo que pasa al cambiar el tamaño de la ventana. Revit/cinta/celular necesitan página propia.
const grupos = new Map();
for (const t of TAM) { const [, W, H, modo] = t.match(/^(\d+)x(\d+)([rcm])$/); if (!grupos.has(modo)) grupos.set(modo, []); grupos.get(modo).push({ t, W: +W, H: +H }); }
for (const [modo, tams] of grupos) {
  const movil = modo === "m";
  const err = [];
  let p;
  const vp = (z) => p.setViewport({ width: z.W, height: z.H, isMobile: movil, hasTouch: movil, deviceScaleFactor: 1 });
  // página nueva (también tras un ejemplo que CUELGA la pestaña: se anota y se sigue con otra)
  const abrirPagina = async (id) => {
    try { await p?.close(); } catch { /* ya muerta */ }
    // un ejemplo pesado puede tumbar el navegador entero (sin memoria): se lanza otro y se sigue
    if (!b.connected) { try { await b.close(); } catch { /* muerto */ } b = await lanzar(); }
    p = await b.newPage();
    await vp(tams[0]);
    await p.evaluateOnNewDocument((r) => { try { localStorage.setItem("hk_modo_revit", r ? "1" : "0"); } catch {} }, modo === "r");
    p.on("pageerror", (e) => err.push(e.message.slice(0, 140)));
    await p.goto(BASE + "?t=" + id, { waitUntil: "networkidle2", timeout: 240000 });
    await p.waitForFunction(() => typeof window.__hekatanLoadExampleById === "function", { timeout: 240000 });
    await w(5000);
  };
  await abrirPagina(ids[0]);
  for (const id of ids) {
    err.length = 0;
    try {
      // un ejemplo con página propia (standalone) se lleva la pestaña: se vuelve al workspace
      if (!(await p.evaluate(() => typeof window.__hekatanLoadExampleById === "function").catch(() => false))) await abrirPagina("new-blank");
      await p.bringToFront();
      await vp(tams[0]);
      await p.evaluate((id) => window.__hekatanLoadExampleById(id), id);
      await p.waitForFunction((id) => window.__hekatanExample?.() === id, { timeout: 60000 }, id);
      await w(3500);
      // Settings ABIERTO (el panel izquierdo de Jorge) en escritorio
      if (!movil) await p.evaluate(() => { const s = document.getElementById("settings"); const q = s?.getBoundingClientRect();
        if (s && (!q || q.right <= 0)) { const t = [...document.querySelectorAll("button, div")].find((e) => e.textContent.trim() === "⟩" && e.getBoundingClientRect().left < 40); t?.click(); } });
      for (const z of tams) {
        await vp(z); await w(1100);
        // que el visor pinte lo nuevo (en una pestaña sin foco el navegador no da cuadros)
        await p.evaluate(() => { const v = [...document.querySelectorAll("div")].find((d) => d.__ctx?.render); v?.__ctx.render(); });
        await p.mouse.move(3, z.H / 2);
        let r = await p.evaluate(medir);
        // un choque de un instante (un botón que aparece y el gestor lo reparte en el siguiente sondeo, 300 ms) no cuenta:
        // se vuelve a medir y vale lo que SIGUE chocando
        if (r.fallos.length) { await w(900); r = await p.evaluate(medir); }
        const ok = r.fallos.length === 0;
        if (!ok) malos++;
        if (!ok || process.env.HK_FOTOS) await p.screenshot({ path: `${OUT}/${z.t}_${id}.png` });
        resumen.push({ t: z.t, id, ok, fallos: r.fallos, n: r.n, errores: [...err] });
        console.log(`${ok ? "✓" : "✗"} ${z.t} ${id}${ok ? "" : "  " + r.fallos.slice(0, 6).join(" | ")}${err.length ? "  [pageerror " + err.length + "]" : ""}`);
      }
    } catch (e) {
      malos++; resumen.push({ t: modo, id, ok: false, fallos: ["excepción " + e.message.slice(0, 120)] }); console.log(`✗ ${modo} ${id} excepción ${e.message.slice(0, 120)}`);
      try { await abrirPagina("new-blank"); } catch (e2) { console.log("no se pudo reabrir: " + e2.message.slice(0, 80)); }
    }
  }
  try { await p.close(); } catch { /* muerta */ }
}
fs.writeFileSync(`${OUT}/resumen.json`, JSON.stringify(resumen, null, 1));
console.log(`\n${resumen.length - malos} sin choques · ${malos} con choques (detalle en ${OUT}/resumen.json)`);
await b.close();
process.exit(malos ? 1 : 0);
