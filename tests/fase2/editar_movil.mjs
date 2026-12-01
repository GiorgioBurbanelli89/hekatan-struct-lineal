// EDITAR en el CELULAR (412×915 táctil, toques CDP reales): doble toque = cota, pulsación larga = menú, 1 dedo arrastra lo
// designado (mira desplazada 64 px + lupa), hoja inferior de propiedades, ↩ visible. Fase 2, 1-dic-2026.
// Acción = 1 toque, 1 doble toque, 1 pulsación larga, 1 arrastre, 1 dato tecleado o 1 tecla (Enter).
import { cartel, abrir, w, pantalla, medio, estado } from "./lib2.mjs";
const OUT = process.argv[2] || "C:/Users/j-b-j/AppData/Local/Temp/claude/7a537ee28ba80366/0b092202-5a0c-492c-a114-c8afa400080c/scratchpad"; const GRABAR = process.argv[3];
const A = await abrir({ W: 412, H: 915, movil: true }); const p = A.p;
const cdp = await p.target().createCDPSession();
await p.evaluate(() => { const capa = document.createElement("div"); capa.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:999999"; document.body.appendChild(capa);
  const pintar = (e) => { capa.innerHTML = ""; for (const t of e.touches) { const d = document.createElement("div"); d.style.cssText = `position:fixed;left:${t.clientX - 18}px;top:${t.clientY - 18}px;width:36px;height:36px;border-radius:50%;background:rgba(249,115,22,.35);border:2px solid #f97316`; capa.appendChild(d); } };
  for (const n of ["touchstart", "touchmove", "touchend"]) window.addEventListener(n, pintar, { capture: true, passive: true }); });
const toque = async (type, pts) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: pts.map(([x, y], i) => ({ x, y, id: i + 1, radiusX: 8, radiusY: 8, force: 1 })) });
let n = 0; const log = [];
const arrastre = async (a, b, pasos = 12, nota = "arrastre") => { await toque("touchStart", [a]); await w(60); for (let k = 1; k <= pasos; k++) { await toque("touchMove", [[a[0] + (b[0] - a[0]) * k / pasos, a[1] + (b[1] - a[1]) * k / pasos]]); await w(GRABAR ? 60 : 30); } await toque("touchEnd", []); await w(500); n++; log.push(nota); };
const tap0 = async (x, y) => { await toque("touchStart", [[x, y]]); await w(50); await toque("touchEnd", []); };
const tap = async (x, y, nota = "toque") => { await tap0(x, y); await w(450); n++; log.push(`${nota} (${x | 0},${y | 0})`); };
const dobleToque = async (x, y, nota = "doble toque") => { await tap0(x, y); await w(120); await tap0(x, y); await w(600); n++; log.push(`${nota} (${x | 0},${y | 0})`); };
const largo = async (x, y, nota = "pulsación larga") => { await toque("touchStart", [[x, y]]); await w(800); await toque("touchEnd", []); await w(500); n++; log.push(`${nota} (${x | 0},${y | 0})`); };
const tapSel = async (sel, nota) => { const r = await p.evaluate((s) => { const e = [...document.querySelectorAll(s)].find((q) => q.offsetWidth); if (!e) return null; const b = e.getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; }, sel); if (!r) { console.error("no está", sel); return; } await tap(r[0], r[1], nota || sel); };
const tapTexto = async (sel, t) => { const r = await p.evaluate((s, t) => { const e = [...document.querySelectorAll(s)].find((q) => q.textContent.trim() === t && q.offsetWidth); if (!e) return null; const b = e.getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; }, sel, t); if (!r) { console.error("no está", t); return; } await tap(r[0], r[1], t); };
const dato = async (t) => { await p.keyboard.type(t, { delay: 40 }); n++; log.push(`dato «${t}»`); await w(200); };
const enter = async () => { await p.keyboard.press("Enter"); n++; log.push("Enter"); await w(1200); };
const GRAB = typeof GRABAR !== "undefined" ? GRABAR : process.env.GRABAR;
if (process.env.GRABAR && typeof GRABAR === "undefined") A.grabar(process.env.GRABAR + "/fotogramas_movil");
const filas = []; const ok = (c, t) => { filas.push(`${c ? "✓" : "✗"} ${t}`); return c; };
const foto = async (nom) => p.screenshot({ path: `${OUT}/${nom}.png` });
const limpiar = async () => { await p.evaluate(() => { window.__hekatanClearSelection(); document.activeElement?.blur?.(); }); await w(400); };
if (GRABAR) A.grabar(OUT + "/fotogramas");
await p.evaluate(() => window.__hekatanModoRevit.crearRejilla("3x5", "0", "2x3", {})); await w(2500);
await w(1500); await p.evaluate(() => window.__hekatanAutoFit?.()); await w(2000);
await foto("cel_00_portico");
// 1) LUZ: doble toque en la viga B-C → «6» → Enter
await cartel(p, "DESPUÉS · 1) LUZ: doble toque en la viga B-C → «6» → Enter"); await w(process.env.GRABAR || GRAB ? 1200 : 0);
let n0 = n; let m = await medio(p, [5, 0, 3], [10, 0, 3]);
await dobleToque(m.x, m.y, "doble toque viga B-C"); await foto("cel_01_luz_cota");
let e = await estado(p); console.error("cotas:", JSON.stringify(e.cotas), "foco:", await p.evaluate(() => document.activeElement?.className));
await dato("6"); await enter(); e = await estado(p);
ok([...new Set(e.P.map((q) => q[0]))].sort((a, b) => a - b).join() === "0,5,11,16", `luz B-C 5→6 en ${n - n0} acciones (doble toque, «6», Enter)`);
await foto("cel_02_luz_hecha"); await limpiar();
// 1b) igual por el camino largo: toque viga → toque cifra → «5» → Enter (vuelve a 5)
await cartel(p, "DESPUÉS · 1b) igual por el camino largo: toque viga → toque cifra → «5» → Enter (vue"); await w(process.env.GRABAR || GRAB ? 1200 : 0);
n0 = n; m = await medio(p, [5, 0, 3], [11, 0, 3]); console.error("antes", JSON.stringify(await p.evaluate(() => ({ t: window.__hekatanCadState.get().tool, r: window.__hekatanModoRevit.estado().herr, sel: [...window.__hekatanSelection], ae: document.activeElement?.tagName }))), JSON.stringify(m)); await tap(m.x, m.y, "toque viga B-C"); await foto("dbg_tap"); console.error("despues", JSON.stringify(await p.evaluate(() => ({ dbg: window.__hkEdDbg, sel: [...window.__hekatanSelection], tool: window.__hekatanCadState.get().tool, top: (() => { const i = document.querySelector(".hk-ed-cota"); const d = i.style.display; i.style.display = "block"; const r = i.getBoundingClientRect(); const out = [[r.left + r.width / 2, r.top + r.height / 2], [r.left + 2, r.top + 2]].map(([x, y]) => { const e = document.elementFromPoint(x, y); return e ? e.tagName + "#" + e.id + "." + e.className : "null"; }); i.style.display = d; return out; })(), raw: [...document.querySelectorAll(".hk-ed-cota")].map((i) => i.value + "/" + i.style.display + "/" + i.style.left + "," + i.style.top) }))));
e = await estado(p); const cL = e.cotas.find((c) => c.tipo === "L");
if (cL) { await tap(cL.x, cL.y, "toque cifra L"); await dato("5"); await enter(); }
e = await estado(p); ok([...new Set(e.P.map((q) => q[0]))].sort((a, b) => a - b).join() === "0,5,10,15", `luz B-C 6→5 por la cifra en ${n - n0} acciones (toque, toque cifra, «5», Enter)`);
await limpiar();
// 2) NUDO a coordenada exacta: doble toque nudo (5,0,6) → «5.5,0,6.4» → Enter
await cartel(p, "DESPUÉS · 2) NUDO a coordenada exacta: doble toque nudo (5,0,6) → «5.5,0,6.4» → Ent"); await w(process.env.GRABAR || GRAB ? 1200 : 0);
n0 = n; let s = await pantalla(p, [5, 0, 6]); await dobleToque(s.x, s.y, "doble toque nudo"); await dato("5.5,0,6.4"); await enter();
e = await estado(p); ok(e.P.some((q) => q[0] === 5.5 && q[2] === 6.4), `nudo → (5.5,0,6.4) en ${n - n0} acciones`);
// 3) ↩ visible: deshace el nudo
await cartel(p, "DESPUÉS · 3) ↩ visible: deshace el nudo"); await w(process.env.GRABAR || GRAB ? 1200 : 0);
n0 = n; await tapSel("#hk-ed-deshacer", "↩"); await w(800); e = await estado(p);
ok(e.P.some((q) => q[0] === 5 && q[2] === 6), `↩ (botón visible) deshace en ${n - n0} acción`);
await limpiar();
// 4) DIVIDIR viga A-B en 3: pulsación larga → Dividir → ÷3
await cartel(p, "DESPUÉS · 4) DIVIDIR viga A-B en 3: pulsación larga → Dividir → ÷3"); await w(process.env.GRABAR || GRAB ? 1200 : 0);
n0 = n; m = await medio(p, [0, 0, 3], [5, 0, 3]); await largo(m.x, m.y, "pulsación larga viga A-B"); await foto("cel_03_menu");
await tapSel('#hk-ed-menu .it[data-ed="Dividir"]', "Dividir"); await tapTexto("#hk-ed-menu .sub button", "÷3"); await w(800);
e = await estado(p); const z3 = e.P.filter((q) => q[2] === 3 && q[0] > 0 && q[0] < 5);
ok(z3.length === 2, `viga A-B en 3 en ${n - n0} acciones (${z3.length} nudos nuevos)`);
await limpiar();
// 5) SECCIÓN de las 6 vigas: pulsación larga en una viga → Designar similares → hoja: Sección → opción
await cartel(p, "DESPUÉS · 5) SECCIÓN de las 6 vigas: pulsación larga en una viga → Designar similar"); await w(process.env.GRABAR || GRAB ? 1200 : 0);
n0 = n; m = await medio(p, [10, 0, 6], [15, 0, 6]); await largo(m.x, m.y, "pulsación larga viga"); await tapSel('#hk-ed-menu .it[data-ed="Designar similares"]', "Designar similares"); await w(600);
await foto("cel_04_similares");
await tapSel('#hk-ed-props select[data-ed="seccion"]', "Sección"); await p.select('#hk-ed-props select[data-ed="seccion"]', "R 30x60"); n++; log.push("opción R 30x60"); await w(1200);
e = await estado(p); await foto("cel_05_seccion");
ok(e.secs.filter((q) => q.endsWith("R 30x60")).length >= 6, `sección R 30x60 a las vigas en ${n - n0} acciones (${e.secs.length} tramos con sección; la viga dividida cuenta 3)`);
await limpiar();
// 6) ARRASTRAR con 1 dedo un nudo designado: toque nudo (15,0,6) → arrastrar (la mira va 64 px encima del dedo) hasta x = 16
await cartel(p, "DESPUÉS · 6) ARRASTRAR con 1 dedo un nudo designado: toque nudo (15,0,6) → arrastra"); await w(process.env.GRABAR || GRAB ? 1200 : 0);
n0 = n; s = await pantalla(p, [15, 0, 6]); const t = await pantalla(p, [16, 0, 6]);
await tap(s.x, s.y, "toque nudo"); await w(600);
s = await pantalla(p, [15, 0, 6]); const t2 = await pantalla(p, [16, 0, 6]); t.x = t2.x; t.y = t2.y;   // la hoja pudo subir la vista
await toque("touchStart", [[s.x, s.y]]); await w(60); const pasos = 16;
for (let k = 1; k <= pasos; k++) { await toque("touchMove", [[s.x + (t.x - s.x) * k / pasos, s.y + 64 * k / pasos]]); await w(GRABAR ? 70 : 35); }
await foto("cel_06_arrastre_dedo"); const lupa = await p.evaluate(() => document.querySelector("#hk-tactil-lupa span")?.textContent);
await toque("touchEnd", []); await w(1200); n++; log.push("arrastre 1 dedo");
e = await estado(p); ok(e.P.some((q) => q[0] === 16 && q[2] === 6), `nudo arrastrado con 1 dedo a (16,0,6) en ${n - n0} acciones (lupa: «${lupa}»)`);
// 7) hoja inferior: no tapa los botones (sin choque) y se cierra con ✕
await cartel(p, "DESPUÉS · 7) hoja inferior: no tapa los botones (sin choque) y se cierra con ✕"); await w(process.env.GRABAR || GRAB ? 1200 : 0);
await foto("cel_07_hoja");
const choques = await p.evaluate(() => { const h = document.getElementById("hk-ed-props"); if (!h || h.style.display === "none") return "sin hoja"; const r = h.getBoundingClientRect();
  return [...document.querySelectorAll("button")].filter((b) => !h.contains(b) && b.offsetWidth && getComputedStyle(b).visibility !== "hidden").map((b) => [b, b.getBoundingClientRect()]).filter(([b, q]) => q.left < r.right && q.right > r.left && q.top < r.bottom && q.bottom > r.top && q.width && q.bottom > 0 && q.top < innerHeight).map(([b]) => b.textContent.trim().slice(0, 8)); });
ok(Array.isArray(choques) && choques.length === 0, `hoja inferior sin choques con botones (${JSON.stringify(choques)})`);
if (GRABAR) await A.parar(OUT + "/editar_movil.mp4");
console.log(filas.join("\n")); console.log("errores:", A.err); console.log(log.join(" | "));
await A.cerrar(); process.exit(filas.every((f) => f.startsWith("✓")) ? 0 : 1);
