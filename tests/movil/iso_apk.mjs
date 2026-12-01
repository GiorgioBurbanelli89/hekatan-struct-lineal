// El MISMO recorrido de iso_movil.mjs pero en el APK (hekatan-struct-android) dentro del EMULADOR emulator-5554, con toques
// REALES de Android (adb input tap/swipe: los ve el sistema, show_touches los pinta). Solo se LEEN coordenadas por el depurador
// de la WebView (adb forward → puppeteer.connect); nada se pulsa por JavaScript. Graba la pantalla con screenrecord.
//   node tests/movil/iso_apk.mjs <carpeta>        (requiere: emulador arrancado, APK instalado y abierto en «Lienzo en blanco»)
import { execFileSync, spawn } from "node:child_process";
const OUT = process.argv[2] || ".";
const ADB = process.env.LOCALAPPDATA + "/Android/Sdk/platform-tools/adb.exe";
const adb = (...a) => execFileSync(ADB, ["-s", "emulator-5554", ...a], { encoding: "utf8" });
const w = (ms) => new Promise((r) => setTimeout(r, ms));
const sock = adb("shell", "cat /proc/net/unix").split("\n").map((l) => /@(webview_devtools_remote_\d+)/.exec(l)?.[1]).filter(Boolean).pop();
adb("forward", "tcp:9339", "localabstract:" + sock);
// la WebView (Chrome 113) no habla el «auto-attach» de puppeteer nuevo → CDP a pelo por WebSocket: solo Runtime.evaluate
const lista = await (await fetch("http://127.0.0.1:9339/json")).json();
const ws = new WebSocket(lista.find((t) => /workspace/.test(t.url)).webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r));
let idc = 0; const esperan = new Map();
ws.addEventListener("message", (m) => { const d = JSON.parse(m.data); if (esperan.has(d.id)) { esperan.get(d.id)(d); esperan.delete(d.id); } });
const p = { evaluate: (fn, ...args) => new Promise((res, rej) => { const id = ++idc; esperan.set(id, (d) => { const r = d.result?.result; if (d.error || d.result?.exceptionDetails) rej(new Error(JSON.stringify(d.error || d.result.exceptionDetails).slice(0, 300))); else res(r?.value); });
  ws.send(JSON.stringify({ id, method: "Runtime.evaluate", params: { expression: `(${fn.toString()})(...${JSON.stringify(args)})`, returnByValue: true, awaitPromise: true } })); }) };
const b = { disconnect: () => ws.close() };
const dpr = await p.evaluate(() => devicePixelRatio);
const alto = +/(\d+)x(\d+)/.exec(adb("shell", "wm size"))[2];
// la WebView empieza bajo la barra de estado: su borde de arriba en px reales = alto de pantalla − barra de navegación − innerHeight·dpr
const offY = Math.round(+(process.env.OFFY || 137));
const R = (x, y) => [Math.round(x * dpr), Math.round(y * dpr + offY)];
let n = 0; const log = [];
const tap = async (x, y, nota, ms = 700) => { const [a, c] = R(x, y); adb("shell", "input", "tap", String(a), String(c)); n++; log.push(nota); await w(ms); };
const rect = (sel, texto) => p.evaluate((s, t) => { const e = [...document.querySelectorAll(s)].find((q) => q.offsetWidth && (!t || q.textContent.trim().startsWith(t))); if (!e) return null; e.scrollIntoView({ inline: "nearest", block: "nearest" }); const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }, sel, texto);
const tapSel = async (sel, nota, texto) => { const r = await rect(sel, texto); if (!r) throw new Error("no está " + sel); await tap(r[0], r[1], nota); };
const texto = async (t) => { adb("shell", "input", "text", t); n++; log.push(`«${t}»`); await w(500); };
const px = (q) => p.evaluate((q) => { const el = document.getElementById("viewer"); const c = el.__ctx, cv = el.querySelector("canvas"); const r = cv.getBoundingClientRect();
  const v = new c.camera.position.constructor(q[0], q[1], q[2]).project(c.camera); return [r.left + (v.x + 1) / 2 * r.width, r.top + (1 - v.y) / 2 * r.height]; }, q);
const dedoEn = async (q, nota) => { const [x, y] = await px(q); await tap(x, y + 64, nota, 650); };      // la mira va 64 px encima del dedo
const modelo = () => p.evaluate(() => { const P = window.__hekatanDrawingPoints.rawVal, L = window.__hekatanDrawingPolylines.rawVal.filter((q) => q.length >= 2);
  let col = 0, vig = 0; for (const l of L) for (let i = 0; i + 1 < l.length; i++) { const a = P[l[i]], c = P[l[i + 1]]; if (!a || !c) continue; if (Math.abs(a[0] - c[0]) < 1e-6 && Math.abs(a[1] - c[1]) < 1e-6) col++; else if (Math.abs(a[2] - c[2]) < 1e-6) vig++; }
  return { nudos: P.length, columnas: col, vigas: vig, zs: [...new Set(P.map((q) => q[2]))].sort((a, c) => a - c) }; });
const cartel = (t) => p.evaluate((t) => { let c = document.getElementById("hk-cartel"); if (!c) { c = document.createElement("div"); c.id = "hk-cartel"; c.style.cssText = "position:fixed;left:50%;bottom:64px;transform:translateX(-50%);z-index:999998;background:#065f46;color:#fff;font:700 14px system-ui;padding:6px 12px;border-radius:8px;pointer-events:none;max-width:80vw;text-align:center"; document.body.appendChild(c); } c.textContent = t; }, t);
const filas = []; const ok = (c, t) => { filas.push(`${c ? "✓" : "✗"} ${t}`); return c; };
// grabar
try { adb("shell", "rm", "-f", "/sdcard/iso_apk.mp4"); } catch {}
const rec = spawn(ADB, ["-s", "emulator-5554", "shell", "screenrecord", "--bit-rate", "6000000", "--time-limit", "180", "/sdcard/iso_apk.mp4"]);
await w(1500);
// 0) aviso «dibujo guardado» → Empezar en blanco
if (await rect("button", "Empezar")) await tapSel("button", "Empezar en blanco", "Empezar");
// 1) Rejilla
await cartel("APK · 1) Rejilla 2x5 · 2x5 · 1x3, sin estructura"); await w(1200);
let n0 = n;
await tapSel('#hk-cad-tit .rv-b[data-rv="ejes"]', "Rejilla"); await w(500);
const campos = await p.evaluate(() => [...document.querySelectorAll("#hk-revit .rv-op input[type=text]")].slice(0, 3).map((i) => { const r = i.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }));
for (const [k, t] of [[0, "2x5"], [1, "2x5"], [2, "1x3"]]) { await tap(campos[k][0], campos[k][1], "campo " + k, 600); await texto(t); }
adb("shell", "input", "keyevent", "BACK"); await w(900);         // baja el teclado
await tapSel("#hk-revit .rv-op label:nth-of-type(1) input", "Estructura OFF");
await tapSel("#hk-revit .rv-op [data-hk-aceptar]", "Crear"); await w(2500);
let e = await p.evaluate(() => window.__hekatanModoRevit.estado());
ok(e.ejes.xs.length === 3 && e.ejes.ys.length === 3 && e.niveles.length === 2, `rejilla 3×3 y 2 niveles en ${n - n0} acciones`);
// 2) iso 3D y nivel 3 con ▲
await cartel("APK · 2) 🧊 3D y ▲ al nivel 3"); await w(1000);
await tapSel('#hk-cad-tit .rv-b[data-rv="3d"]', "3D", undefined); await w(1200);
if ((await p.evaluate(() => window.__hekatanModoRevit.estado().zAct)) < 3) await tapSel('#hk-revit .rv-nav [data-rv-piso="1"]', "▲");
ok(await p.evaluate(() => window.__hekatanModoRevit.vista().vista === "3d" && window.__hekatanModoRevit.estado().zAct === 3), "iso 3D con el nivel 3");
// 3) columnas
await cartel("APK · 3) Columna: un toque por cruce"); await w(1000);
n0 = n; await tapSel('#hk-cad-tit .rv-b[data-rv="columna"]', "Columna");
for (const x of [0, 5, 10]) for (const y of [0, 5, 10]) await dedoEn([x, y, 3], `col ${x},${y}`);
let m = await modelo(); ok(m.columnas === 9, `9 columnas en ${n - n0} toques (${m.columnas})`);
// 4) vigas
await cartel("APK · 4) Viga: toques encadenados"); await w(1000);
n0 = n; await tapSel('#hk-cad-tit .rv-b[data-rv="viga"]', "Viga");
for (const y of [0, 5, 10]) { for (const x of [0, 5, 10]) await dedoEn([x, y, 3], `viga ${x},${y}`); await tapSel('#hk-cad-tit .rv-b[data-rv="viga"]', "corta"); }
for (const x of [0, 5, 10]) { for (const y of [0, 5, 10]) await dedoEn([x, y, 3], `viga ${x},${y}`); await tapSel('#hk-cad-tit .rv-b[data-rv="viga"]', "corta"); }
m = await modelo(); ok(m.vigas === 12, `12 vigas en ${n - n0} toques (${m.vigas})`);
// 5) ⟳ orbitar con 1 dedo (swipe real) y vuelta
await cartel("APK · 5) ⟳ orbitar con 1 dedo"); await w(1000);
await tapSel('#hk-cad-tit .rv-b[data-rv="modificar"]', "Modificar");
await tapSel("#hk-tactil-orbitar", "⟳");
{ const [a, c] = R(150, 520), [a2] = R(260, 520); adb("shell", "input", "swipe", String(a), String(c), String(a2), String(c), "700"); await w(900); }
await tapSel("#hk-tactil-orbitar", "⟳ fuera");
m = await modelo(); ok(m.columnas === 9 && m.vigas === 12, "orbitar no toca el modelo");
// 6) replicar 2 pisos
await cartel("APK · 6) Nivel → Replicar 2 copias cada 3 m"); await w(1000);
n0 = n; await tapSel('#hk-cad-tit .rv-b[data-rv="nivel"]', "Nivel"); await w(700);
await tapSel("#hk-revit .rv-op input[type=number]", "copias"); adb("shell", "input", "keyevent", "DEL"); await texto("2");
adb("shell", "input", "keyevent", "BACK"); await w(900);
await tapSel("#hk-revit .rv-op button", "Replicar", "⧉ Replicar nivel"); await w(1500);
await tapSel('#hk-cad-tit .rv-b[data-rv="3d"]', "3D"); await w(1500);
await tapSel('#hk-cad-tit .rv-b[data-rv="modificar"]', "Modificar"); await w(3000);
m = await modelo(); ok(m.columnas === 27 && m.vigas === 36 && m.zs.join() === "0,3,6,9", `3 pisos (${m.columnas} col, ${m.vigas} vigas, ${m.nudos} nudos) en ${n - n0} acciones`);
ok(await p.evaluate(() => window.__hkmTeclado?.bienEncuadrado?.() !== false), "modelo final encuadrado");
await cartel("✓ APK: 3 pisos 2×2 dibujados a toques en la iso 3D"); await w(3000);
await p.evaluate(() => document.getElementById("hk-cartel")?.remove());
try { adb("shell", "pkill", "-INT", "screenrecord"); } catch {}
await w(2500); rec.kill();
adb("pull", "/sdcard/iso_apk.mp4", OUT + "/iso_apk.mp4");
console.log(filas.join("\n")); console.log("acciones:", n, "·", log.join(" | "));
b.disconnect();
