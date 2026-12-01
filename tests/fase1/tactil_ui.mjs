// TOQUES REALES (CDP Input.dispatchTouchEvent, 1 y 2 dedos) en 412×915 táctil, sobre la iso 3D:
//  1 dedo con herramienta de dibujo NO mueve la cámara y SÍ dibuja (nudo al levantar) · 2 dedos = pan y pellizco ·
//  🔒 Vista fija bloquea los 2 dedos · ⟳ Orbitar deja que 1 dedo gire. Graba vídeo con los dedos dibujados.
import { abrir, w } from "./lib.mjs";
const OUT = process.argv[2] || "."; const GRABAR = process.argv[3]; const PASOS = GRABAR ? 40 : 12;   // lento al grabar: los dedos se ven
const A = await abrir({ W: 412, H: 915, movil: true }); const p = A.p;
const cdp = await p.target().createCDPSession();
// círculos donde están los dedos (solo para el vídeo de la prueba)
await p.evaluate(() => { const capa = document.createElement("div"); capa.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:99999"; document.body.appendChild(capa);
  const pintar = (e) => { capa.innerHTML = ""; for (const t of e.touches) { const d = document.createElement("div"); d.style.cssText = `position:fixed;left:${t.clientX - 18}px;top:${t.clientY - 18}px;width:36px;height:36px;border-radius:50%;background:rgba(250,204,21,.35);border:2px solid #facc15`; capa.appendChild(d); } };
  for (const n of ["touchstart", "touchmove", "touchend"]) window.addEventListener(n, pintar, { capture: true, passive: true }); });
const toque = async (type, pts) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: pts.map(([x, y], i) => ({ x, y, id: i + 1, radiusX: 8, radiusY: 8, force: 1 })) });
const arrastre = async (desde, hasta, pasos = 10) => { // desde/hasta = listas de [x,y] (1 ó 2 dedos)
  await toque("touchStart", desde); await w(60);
  for (let k = 1; k <= pasos; k++) { await toque("touchMove", desde.map(([x, y], i) => [x + (hasta[i][0] - x) * k / pasos, y + (hasta[i][1] - y) * k / pasos])); await w(35); }
  await toque("touchEnd", []); await w(400); };
const tap = async (x, y) => arrastre([[x, y]], [[x, y]], 1);
const cam = () => p.evaluate(() => { const el = [...document.querySelectorAll("*")].find((e) => e.__ctx); const c = el.__ctx.camera; c.updateMatrixWorld(); return JSON.stringify([...c.matrixWorld.elements.map((v) => +v.toFixed(5)), +(c.zoom ?? 1).toFixed(5)]); });
const nBarras = () => p.evaluate(() => window.__hekatanDrawingPolylines.rawVal.filter((q) => q.length >= 2).length);
const px = (x, y, z) => p.evaluate((x, y, z) => { const el = [...document.querySelectorAll("*")].find((e) => e.__ctx); const c = el.__ctx; const cv = el.querySelector("canvas");
  const r = cv.getBoundingClientRect(); const v = new c.camera.position.constructor(x, y, z).project(c.camera); return [Math.round((v.x * 0.5 + 0.5) * r.width + r.left), Math.round((-v.y * 0.5 + 0.5) * r.height + r.top)]; }, x, y, z);
let ok = 0, mal = 0; const check = (n, c, d = "") => { c ? ok++ : mal++; console.log((c ? "  ✓ " : "  ✗ ") + n + (d ? "  " + d : "")); };
if (GRABAR) A.grabar(OUT + "/fotogramas");
await p.evaluate(() => window.__hekatanModoRevit.crearRejilla("2x5", "2x5", "1x3", { estructura: false })); await w(1800);
const est0 = await p.evaluate(() => ({ t: window.__hekatanTactil?.estado(), bot: !!document.querySelector("#hk-tactil-botones") && getComputedStyle(document.querySelector("#hk-tactil-botones")).display, touches: (() => { const el = [...document.querySelectorAll("*")].find((e) => e.__ctx); return el.__ctx.controls.touches; })() }));
console.log("estado táctil:", JSON.stringify(est0));
// 1) herramienta LÍNEA en la iso 3D: un dedo arrastra (ajusta) y suelta → punto; dos toques = una barra. La cámara NO se mueve.
await p.evaluate(() => { window.__hekatanCadState.setTool("line"); });
const c0 = await cam(), b0 = await nBarras();
// el punto de mira va 64 px por encima del dedo: para poner el nudo en (0,0,z) se toca 64 px más abajo
const [ax, ay] = await px(0, 0, 0), [bx, by] = await px(5, 0, 0);
await arrastre([[ax + 30, ay + 64 + 25]], [[ax, ay + 64]], PASOS);   // desliza hasta el nudo y suelta
await arrastre([[bx - 20, by + 64 + 30]], [[bx, by + 64]], PASOS);
await w(500);
const c1 = await cam(), b1 = await nBarras();
check("1 dedo arrastrando con LÍNEA no mueve la cámara", c0 === c1);
check("1 dedo dibuja: dos toques = una barra nueva", b1 === b0 + 1, `${b0} → ${b1}`);
const ult = await p.evaluate(() => { const W = window, P = W.__hekatanDrawingPoints.rawVal, L = W.__hekatanDrawingPolylines.rawVal.filter((q) => q.length >= 2); const l = L[L.length - 1]; return l ? l.map((i) => P[i].map((v) => +v.toFixed(2))) : null; });
check("la barra va de nudo a nudo del punto de mira (0,0)→(5,0)", JSON.stringify(ult) === "[[0,0,0],[5,0,0]]", JSON.stringify(ult));
await p.evaluate(() => { window.__hekatanEscapeCancel?.() || window.__hekatanCancelarTodo?.(); window.__hekatanCadState.setTool("line"); });
// 2) dos dedos: pan
const c2 = await cam();
await arrastre([[150, 450], [260, 450]], [[210, 520], [320, 520]], PASOS);
const c3 = await cam(); check("2 dedos desplazan la vista (pan)", c3 !== c2);
check("2 dedos no dibujan", (await nBarras()) === b1);
// pellizco
await arrastre([[160, 450], [250, 450]], [[110, 450], [300, 450]], PASOS);
const c4 = await cam(); check("pellizco hace zoom", c4 !== c3);
// 3) 🔒 vista fija (toque real en el botón)
const q = await p.evaluate(() => { const r = document.getElementById("hk-tactil-fija").getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
await tap(q[0], q[1]); await w(300);
const fija = await p.evaluate(() => window.__hekatanTactil.estado().fija); check("toque en 🔒 activa Vista fija", fija === true);
const c5 = await cam();
await arrastre([[150, 450], [260, 450]], [[210, 520], [320, 520]], PASOS);
await arrastre([[160, 450], [250, 450]], [[110, 450], [300, 450]], PASOS);
check("con 🔒 ni pan ni zoom", (await cam()) === c5);
await tap(q[0], q[1]); await w(300);
// 4) ⟳ Orbitar: con Seleccionar y Orbitar, 1 dedo gira
const o = await p.evaluate(() => { const r = document.getElementById("hk-tactil-orbitar").getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
await p.evaluate(() => window.__hekatanCancelarTodo?.());
await tap(o[0], o[1]); await w(300);
const c6 = await cam(); await arrastre([[200, 500]], [[300, 470]], PASOS);
check("con ⟳ Orbitar, 1 dedo gira la vista", (await cam()) !== c6);
await tap(o[0], o[1]); await w(300);
const c7 = await cam(); await arrastre([[200, 500]], [[300, 470]], PASOS);
check("sin ⟳, 1 dedo (Seleccionar) ya no gira", (await cam()) === c7);
if (GRABAR) { await w(800); const v = await A.parar(GRABAR); console.log("vídeo", JSON.stringify(v)); }
await A.foto(OUT + "/tactil_final.png");
console.log(`\n${ok} ok · ${mal} fallan`, A.err.length ? A.err : "");
await A.cerrar(); process.exit(mal ? 1 : 0);
