// VÍDEO en el EMULADOR (APK hekatan-struct-android, emulator-5554) con toques REALES de Android (adb, show_touches = 1) — 1-dic-2026.
// Jorge: «la plataforma debe verse completa del lado de arriba», «no se ve cuando se presiona con el dedo» y «vanos editables».
// Recorrido: app recién abierta (plataforma ENTERA arriba, panel abajo) → 📄 Lienzo en blanco → Rejilla (ejes) → 🧊 3D →
// 9 columnas y 12 vigas a toques → Modificar: tocar la viga A-B → tocar su cota 5.00 → teclado: «6» ✓ → tocar la cota de piso
// 3.00 → «3.5» ✓. Cada toque es un «swipe» quieto de 160 ms (así show_touches lo pinta varios fotogramas) y la app pinta además
// su círculo naranja. Solo se LEEN coordenadas por el depurador de la WebView; nada se pulsa por JavaScript.
//   TECLAS=1 node tests/movil/video_apk.mjs <carpeta>      (TECLAS=1: las cifras se tocan en el teclado de Android)
import { execFileSync, spawn } from "node:child_process";
const OUT = process.argv[2] || ".";
const ADB = process.env.LOCALAPPDATA + "/Android/Sdk/platform-tools/adb.exe";
const adb = (...a) => execFileSync(ADB, ["-s", "emulator-5554", ...a], { encoding: "utf8" });
const w = (ms) => new Promise((r) => setTimeout(r, ms));
// app recién abierta
adb("shell", "am", "force-stop", "com.hekatan.struct"); await w(800);
adb("shell", "monkey", "-p", "com.hekatan.struct", "-c", "android.intent.category.LAUNCHER", "1"); await w(9000);
const sock = adb("shell", "cat /proc/net/unix").split("\n").map((l) => /@(webview_devtools_remote_\d+)/.exec(l)?.[1]).filter(Boolean).pop();
adb("forward", "tcp:9339", "localabstract:" + sock);
const lista = await (await fetch("http://127.0.0.1:9339/json")).json();
const ws = new WebSocket(lista.find((t) => /workspace/.test(t.url)).webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r));
let idc = 0; const esperan = new Map();
ws.addEventListener("message", (m) => { const d = JSON.parse(m.data); if (esperan.has(d.id)) { esperan.get(d.id)(d); esperan.delete(d.id); } });
const p = { evaluate: (fn, ...args) => new Promise((res, rej) => { const id = ++idc; esperan.set(id, (d) => { const r = d.result?.result; if (d.error || d.result?.exceptionDetails) rej(new Error(JSON.stringify(d.error || d.result.exceptionDetails).slice(0, 300))); else res(r?.value); });
  ws.send(JSON.stringify({ id, method: "Runtime.evaluate", params: { expression: `(${fn.toString()})(...${JSON.stringify(args)})`, returnByValue: true, awaitPromise: true } })); }) };
const dpr = await p.evaluate(() => devicePixelRatio);
const offY = Math.round(+(process.env.OFFY || 137));
const R = (x, y) => [Math.round(x * dpr), Math.round(y * dpr + offY)];
let n = 0; const log = []; const t0 = Date.now(); const marcas = [];
const marca = (q) => marcas.push(`${((Date.now() - t0) / 1000).toFixed(1)} s  ${q}`);
const tocarReal = (a, c) => adb("shell", "input", "swipe", String(a), String(c), String(a), String(c), "160");
const tap = async (x, y, nota, ms = 700) => { const [a, c] = R(x, y); marca(nota); tocarReal(a, c); n++; log.push(nota); await w(ms); };
const rect = (sel, texto) => p.evaluate((s, t) => { const e = [...document.querySelectorAll(s)].find((q) => q.offsetWidth && (!t || q.textContent.trim().startsWith(t))); if (!e) return null; e.scrollIntoView({ inline: "nearest", block: "nearest" }); const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }, sel, texto);
const tapSel = async (sel, nota, texto) => { const r = await rect(sel, texto); if (!r) throw new Error("no está " + sel + " " + (texto || "")); await tap(r[0], r[1], nota); };
const texto = async (t) => { marca(`teclado «${t}»`); adb("shell", "input", "text", t); n++; log.push(`«${t}»`); await w(500); };
// teclado NUMÉRICO de Android (inputmode decimal de las cotas), medido en una captura del emulador 1080×2400: columnas y filas
// de las teclas en px reales. TECLAS=1 → las cifras se escriben TOCANDO las teclas (show_touches y el vídeo las enseñan).
const COL = [140, 405, 672], FIL = [1749, 1903, 2058, 2213];
const TECLA = { 1: [0, 0], 2: [1, 0], 3: [2, 0], 4: [0, 1], 5: [1, 1], 6: [2, 1], 7: [0, 2], 8: [1, 2], 9: [2, 2], ",": [0, 3], 0: [1, 3], ".": [2, 3] };
const TECLAS = !!process.env.TECLAS;
const px = (q) => p.evaluate((q) => { const el = document.getElementById("viewer"); const c = el.__ctx, cv = el.querySelector("canvas"); const r = cv.getBoundingClientRect();
  const v = new c.camera.position.constructor(q[0], q[1], q[2]).project(c.camera); return [r.left + (v.x + 1) / 2 * r.width, r.top + (1 - v.y) / 2 * r.height]; }, q);
const dedoEn = async (q, nota) => { const [x, y] = await px(q); await tap(x, y + 64, nota, 650); };
const modelo = () => p.evaluate(() => { const P = window.__hekatanDrawingPoints.rawVal, L = window.__hekatanDrawingPolylines.rawVal.filter((q) => q.length >= 2);
  let col = 0, vig = 0; for (const l of L) for (let i = 0; i + 1 < l.length; i++) { const a = P[l[i]], c = P[l[i + 1]]; if (!a || !c) continue; if (Math.abs(a[0] - c[0]) < 1e-6 && Math.abs(a[1] - c[1]) < 1e-6) col++; else if (Math.abs(a[2] - c[2]) < 1e-6) vig++; }
  return { columnas: col, vigas: vig, xs: [...new Set(P.map((q) => +q[0].toFixed(3)))].sort((a, c) => a - c), zs: [...new Set(P.map((q) => +q[2].toFixed(3)))].sort((a, c) => a - c) }; });
// Jorge (1-dic): «con esa pancarta será difícil entender dónde eliges con el dedo» → el rótulo NO va encima de la app:
// se anota con su tiempo y al final se quema como subtítulo en una franja AÑADIDA debajo de la pantalla (ffmpeg pad).
let tRec = Date.now(); const carteles = [];
const cartel = async (t) => { carteles.push({ t: (Date.now() - tRec) / 1000, texto: t }); };
const filas = []; const ok = (c, t) => { filas.push(`${c ? "✓" : "✗"} ${t}`); return c; };
const cotas = () => p.evaluate(() => window.__hkEditar.cotas());
// ¿está el teclado de Android a la vista? (si el toque en la cota solo la enfocó/seleccionó, se toca otra vez)
const tecladoVisible = () => /mInputShown=true/.test(adb("shell", "dumpsys", "input_method"));
const tocarCampo = async (x, y, nota) => {
  await tap(x, y, nota, 1500);
  // la cota enfocada se va a un campo fijo encima del teclado: si el teclado no salió, se toca ESE campo (no el sitio de antes)
  for (let k = 0; k < 2 && !tecladoVisible(); k++) {
    const r = await p.evaluate(() => { const i = document.querySelector(".hk-ed-cota.hkm-cota-fija"); if (!i) return null; const q = i.getBoundingClientRect(); return [q.left + q.width / 2, q.top + q.height / 2]; });
    await tap(r ? r[0] : x, r ? r[1] : y, nota + " (otra vez: sin teclado)", 1500);
  }
};
const escribir = async (valor) => {          // escribe en el campo enfocado: con las teclas del teclado si se conocen, si no adb text
  if (TECLAS) for (const ch of valor) { const [i, j] = TECLA[ch]; marca(`tecla «${ch}» del teclado`); tocarReal(COL[i], FIL[j]); n++; await w(450); }
  else await texto(valor);
  marca("Enter"); adb("shell", "input", "keyevent", "66");
  n++; await w(1600);
};

try { adb("shell", "rm", "-f", "/sdcard/video_apk.mp4"); } catch {}
const rec = spawn(ADB, ["-s", "emulator-5554", "shell", "screenrecord", "--bit-rate", "6000000", "--time-limit", "175", "/sdcard/video_apk.mp4"]);
tRec = Date.now();
await w(1500);
// 0) al abrir
marca("inicio");
const enc = await p.evaluate(() => window.__hkmTeclado?.bienEncuadrado?.());
await cartel("Al abrir: la plataforma ENTERA arriba, el panel abajo"); await w(3500);
ok(enc !== false, "al abrir: plataforma entera en el hueco sobre el panel");
// 1) lienzo en blanco (panel Tweakpane)
await tapSel("#hk-pane-host .tp-btnv_b", "📄 Lienzo en blanco", "📄 Lienzo"); await w(4000);
if (await rect("button", "Empezar")) await tapSel("button", "Empezar en blanco", "Empezar");
// 2) Rejilla: ejes solos
await cartel("1) Rejilla 2x5 · 2x5 · 1x3 (solo ejes)"); await w(800);
await tapSel('#hk-cad-tit .rv-b[data-rv="ejes"]', "Rejilla"); await w(600);
const campos = await p.evaluate(() => [...document.querySelectorAll("#hk-revit .rv-op input[type=text]")].slice(0, 3).map((i) => { const r = i.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }));
for (const [k, t] of [[0, "2x5"], [1, "2x5"], [2, "1x3"]]) { await tap(campos[k][0], campos[k][1], "campo " + k, 600); await p.evaluate(() => { const a = document.activeElement; if (a && a.select) a.select(); }); await texto(t); }
adb("shell", "input", "keyevent", "BACK"); await w(900);
if (await p.evaluate(() => document.querySelector("#hk-revit .rv-op label:nth-of-type(1) input").checked)) await tapSel("#hk-revit .rv-op label:nth-of-type(1) input", "Estructura OFF");
await tapSel("#hk-revit .rv-op [data-hk-aceptar]", "Crear"); await w(2500);
// 3) iso 3D, nivel 3
await cartel("2) 🧊 3D: se dibuja en la iso"); await tapSel('#hk-cad-tit .rv-b[data-rv="3d"]', "3D"); await w(1500);
if ((await p.evaluate(() => window.__hekatanModoRevit.estado().zAct)) < 3) await tapSel('#hk-revit .rv-nav [data-rv-piso="1"]', "▲");
// 4) columnas y vigas
await cartel("3) Columna: un toque por cruce"); await tapSel('#hk-cad-tit .rv-b[data-rv="columna"]', "Columna");
for (const x of [0, 5, 10]) for (const y of [0, 5, 10]) await dedoEn([x, y, 3], `col ${x},${y}`);
await cartel("4) Viga: toques encadenados"); await tapSel('#hk-cad-tit .rv-b[data-rv="viga"]', "Viga");
for (const y of [0, 5, 10]) { for (const x of [0, 5, 10]) await dedoEn([x, y, 3], `viga ${x},${y}`); await tapSel('#hk-cad-tit .rv-b[data-rv="viga"]', "corta"); }
for (const x of [0, 5, 10]) { for (const y of [0, 5, 10]) await dedoEn([x, y, 3], `viga ${x},${y}`); await tapSel('#hk-cad-tit .rv-b[data-rv="viga"]', "corta"); }
let m = await modelo(); ok(m.columnas === 9 && m.vigas === 12, `edificio a toques: ${m.columnas} columnas, ${m.vigas} vigas`);
// 5) EDITAR EL VANO A-B: 5 → 6
await cartel("5) Modificar: toco la viga A-B → su cota → 6"); await tapSel('#hk-cad-tit .rv-b[data-rv="modificar"]', "Modificar"); await w(1500);
let [a, b] = [await px([0, 0, 3]), await px([5, 0, 3])];
await tap((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, "toque viga A-B (lienzo)", 1800);
let c = (await cotas()).find((q) => q.tipo === "L");
ok(!!c, `cota de la luz visible al tocar la viga (${c ? c.valor + ", " + Math.round(c.w) + "×" + Math.round(c.h) + " px" : "no"})`);
if (c) { await tocarCampo(c.x, c.y, "toque cota 5.00 (campo de valor)"); await escribir("6"); await w(2500); }
m = await modelo(); ok(m.xs.join() === "0,6,11", `vano A-B 5 → 6 m (x = ${m.xs})`);
// 6) ALTURA DE PISO: 3 → 3.5 — al tocar la viga sale también la cota del PISO (3.00): se toca y se escribe
await cartel("6) Altura de piso: toco la viga → cota 3.00 → 3.5"); await w(2500);
[a, b] = [await px([0, 0, 3]), await px([6, 0, 3])];
await tap((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, "toque viga (lienzo)", 2000);
c = (await cotas()).find((q) => q.tipo === "hz");
ok(!!c, `cota de piso visible al tocar la viga (${c ? c.valor : "no"})`);
if (c) { await tocarCampo(c.x, c.y, "toque cota 3.00 (campo de valor)"); await escribir("3.5"); await w(1500); }
m = await modelo(); ok(m.zs.join() === "0,3.5", `piso 3 → 3.5 m (z = ${m.zs})`);
await cartel("✓ vano 6 m y piso 3.5 m"); await w(3000);
// 7) deshacer (botón ↩)
await cartel("7) ↩ deshace el piso"); await tapSel("#hk-ed-deshacer", "↩ deshacer (botón)", undefined); await w(1500);
m = await modelo(); ok(m.zs.join() === "0,3", `↩ deshace el piso: z = ${m.zs}`);
await cartel("✓ plataforma entera · cada toque visible · vano 5→6 y piso 3→3.5"); await w(3000);
const tFin = (Date.now() - tRec) / 1000;
try { adb("shell", "pkill", "-INT", "screenrecord"); } catch {}
await w(2500); rec.kill();
adb("pull", "/sdcard/video_apk.mp4", OUT + "/video_apk_crudo.mp4");
// subtítulos en una franja negra de 220 px DEBAJO de la pantalla del celular: no tapan nada de la app
{
  const fs = await import("node:fs"), path = await import("node:path");
  const dir = path.resolve(OUT, "subs"); fs.mkdirSync(dir, { recursive: true });
  const limpio = (s) => s.replace(/[\u{1F000}-\u{1FFFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, "").replace(/\s+/g, " ").trim();
  const json = path.join(dir, "carteles.json");
  fs.writeFileSync(json, JSON.stringify({ carteles: carteles.map((c) => ({ t: c.t, texto: limpio(c.texto) })), fin: tFin }));
  // el ffmpeg de la PC no trae drawtext: los rótulos se dibujan con PIL (subtitular.py) y se superponen
  execFileSync("python", [decodeURIComponent(new URL("./subtitular.py", import.meta.url).pathname).replace(/^\/([A-Z]:)/, "$1"), json, OUT + "/video_apk_crudo.mp4", OUT + "/video_apk.mp4"], { stdio: "inherit" });
}
console.log(filas.join("\n")); console.log("toques/acciones:", n); console.log(marcas.join("\n"));
ws.close();
