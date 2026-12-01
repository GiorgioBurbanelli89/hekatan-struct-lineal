// DIBUJAR EN ISO 3D EN EL CELULAR con toques reales (CDP, dedos naranjas visibles) — 1-dic-2026, Jorge: «no olvides dibujo
// ISO 3D en el móvil y en la PC y web». Rejilla 2×2 vanos de 5 m (solo ejes, 1 piso de 3 m) desde la cinta de la barra de
// arriba → 🧊 3D → Columna: 9 toques en los cruces → Viga: 3+3 y 3+3 toques encadenados → 2 dedos (pellizco) → ⟳ orbitar
// y volver → Nivel: «Replicar» 2 copias cada 3 m con lo dibujado → 🧊 3D. El punto de mira va 64 px ENCIMA del dedo.
//   node tests/movil/iso_movil.mjs [carpeta] [grabar]      (HK_URL = otra web; W×H con HK_WH=915x412)
import { abrir, w } from "../fase1/lib.mjs";
const OUT = process.argv[2] || "."; const GRABAR = process.argv[3];
const [W, H] = (process.env.HK_WH || "412x915").split("x").map(Number);
const A = await abrir({ W, H, movil: true }); const p = A.p;
const cdp = await p.target().createCDPSession();
await p.evaluate(() => { const capa = document.createElement("div"); capa.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:999999"; document.body.appendChild(capa);
  const pintar = (e) => { capa.innerHTML = ""; for (const t of e.touches) { const d = document.createElement("div"); d.style.cssText = `position:fixed;left:${t.clientX - 18}px;top:${t.clientY - 18}px;width:36px;height:36px;border-radius:50%;background:rgba(249,115,22,.35);border:2px solid #f97316`; capa.appendChild(d); } };
  for (const n of ["touchstart", "touchmove", "touchend"]) window.addEventListener(n, pintar, { capture: true, passive: true }); });
const toque = (type, pts) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: pts.map(([x, y], i) => ({ x, y, id: i + 1, radiusX: 8, radiusY: 8, force: 1 })) });
let n = 0; const log = [];
const tap = async (x, y, nota) => { await toque("touchStart", [[x, y]]); await w(70); await toque("touchEnd", []); await w(GRABAR ? 450 : 300); n++; log.push(nota); };
const tapSel = async (sel, nota) => { const r = await p.evaluate((s) => { const e = [...document.querySelectorAll(s)].find((q) => q.offsetWidth); if (!e) return null; e.scrollIntoView({ inline: "nearest", block: "nearest" }); const b = e.getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; }, sel); if (!r) throw new Error("no está " + sel); await tap(r[0], r[1], nota || sel); };
const tapTexto = async (sel, t, nota) => { const r = await p.evaluate((s, t) => { const e = [...document.querySelectorAll(s)].find((q) => q.textContent.trim().startsWith(t) && q.offsetWidth); if (!e) return null; const b = e.getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; }, sel, t); if (!r) throw new Error("no está " + t); await tap(r[0], r[1], nota || t); };
const dato = async (t) => { await p.keyboard.type(t, { delay: 40 }); n++; log.push(`«${t}»`); await w(150); };
const tecla = async (k) => { await p.keyboard.press(k); n++; log.push(k); await w(200); };
const px = (x, y, z) => p.evaluate((q) => { const el = document.getElementById("viewer"); const c = el.__ctx, cv = el.querySelector("canvas"); const r = cv.getBoundingClientRect();
  const v = new c.camera.position.constructor(q[0], q[1], q[2]).project(c.camera); return [r.left + (v.x + 1) / 2 * r.width, r.top + (1 - v.y) / 2 * r.height]; }, [x, y, z]);
// poner un punto con el dedo: el dedo va 64 px DEBAJO del sitio (la mira sube 64 px) y se levanta
const dedoEn = async (x, y, z, nota) => { const [a, b] = await px(x, y, z); await toque("touchStart", [[a, b + 64]]); await w(60); await toque("touchMove", [[a + 1, b + 64]]); await w(60); await toque("touchEnd", []); await w(GRABAR ? 420 : 260); n++; log.push(nota); };
const modelo = () => p.evaluate(() => { const P = window.__hekatanDrawingPoints.rawVal, L = window.__hekatanDrawingPolylines.rawVal.filter((q) => q.length >= 2);
  let col = 0, vig = 0; for (const l of L) for (let i = 0; i + 1 < l.length; i++) { const a = P[l[i]], b = P[l[i + 1]]; if (!a || !b) continue; if (Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6) col++; else if (Math.abs(a[2] - b[2]) < 1e-6) vig++; }
  return { nudos: P.length, columnas: col, vigas: vig, zs: [...new Set(P.map((q) => q[2]))].sort((a, b) => a - b) }; });
const foto = (nom) => p.screenshot({ path: `${OUT}/${nom}.png` });
const cartel = (t) => p.evaluate((t) => { let c = document.getElementById("hk-cartel"); if (!c) { c = document.createElement("div"); c.id = "hk-cartel"; c.style.cssText = "position:fixed;left:50%;bottom:64px;transform:translateX(-50%);z-index:999998;background:#065f46;color:#fff;font:700 14px system-ui;padding:6px 12px;border-radius:8px;pointer-events:none;max-width:90vw;text-align:center"; document.body.appendChild(c); } c.textContent = t; }, t);
if (GRABAR) A.grabar(OUT + "/fotogramas_iso");
const filas = []; const ok = (c, t) => { filas.push(`${c ? "✓" : "✗"} ${t}`); return c; };
// 1) REJILLA desde la cinta (barra de arriba): 2×2 vanos de 5 m, 1 piso de 3 m, SOLO ejes
await cartel("1) Rejilla: 2x5 · 2x5 · 1x3, sin estructura"); await w(GRABAR ? 900 : 0);
let n0 = n;
await tapSel('#hk-cad-tit .rv-b[data-rv="ejes"]', "Rejilla");
await dato("2x5"); await tecla("Tab"); await dato("2x5"); await tecla("Tab"); await dato("1x3");
await p.evaluate(() => { const l = [...document.querySelectorAll("#hk-revit .rv-op label")].find((q) => /Estructura/.test(q.textContent)); l.scrollIntoView({ block: "nearest" }); });
await tapSel("#hk-revit .rv-op label:nth-of-type(1) input", "Estructura OFF");
await tapSel('#hk-revit .rv-op [data-hk-aceptar]', "Crear"); await w(2500);
const e1 = await p.evaluate(() => window.__hekatanModoRevit.estado());
ok(e1.ejes.xs.length === 3 && e1.ejes.ys.length === 3 && e1.niveles.length === 2, `rejilla 3×3 ejes y 2 niveles en ${n - n0} acciones`);
// 2) 🧊 3D
await cartel("2) 🧊 Vista 3D (iso): se dibuja en el nivel activo"); await w(GRABAR ? 900 : 0);
await tapSel('#hk-cad-tit .rv-b[data-rv="3d"]', "3D"); await w(1500);
if ((await p.evaluate(() => window.__hekatanModoRevit.estado().zAct)) < 3) await tapSel('#hk-revit .rv-nav [data-rv-piso="1"]', "▲ nivel 3"); await w(800);
ok(await p.evaluate(() => window.__hekatanModoRevit.vista().vista === "3d" && window.__hekatanModoRevit.estado().zAct === 3), "iso 3D con el nivel 3 activo (▲)");
await foto("iso_01_rejilla");
// 3) COLUMNAS: 9 toques en los cruces del nivel 3
await cartel("3) Columna: un toque en cada cruce (la mira va encima del dedo)"); await w(GRABAR ? 900 : 0);
n0 = n; await tapSel('#hk-cad-tit .rv-b[data-rv="columna"]', "Columna");
for (const x of [0, 5, 10]) for (const y of [0, 5, 10]) await dedoEn(x, y, 3, `col ${x},${y}`);
let m = await modelo(); ok(m.columnas === 9, `9 columnas en ${n - n0} acciones (${m.columnas})`); await foto("iso_02_columnas");
// 4) VIGAS: cadena de 3 cruces por eje; tocar «Viga» otra vez corta la cadena
await cartel("4) Viga: toques encadenados de cruce a cruce"); await w(GRABAR ? 900 : 0);
n0 = n; await tapSel('#hk-cad-tit .rv-b[data-rv="viga"]', "Viga");
for (const y of [0, 5, 10]) { for (const x of [0, 5, 10]) await dedoEn(x, y, 3, `viga ${x},${y}`); await tapSel('#hk-cad-tit .rv-b[data-rv="viga"]', "corta"); }
for (const x of [0, 5, 10]) { for (const y of [0, 5, 10]) await dedoEn(x, y, 3, `viga ${x},${y}`); await tapSel('#hk-cad-tit .rv-b[data-rv="viga"]', "corta"); }
m = await modelo(); ok(m.vigas === 12, `12 vigas en ${n - n0} acciones (${m.vigas})`); await foto("iso_03_vigas");
// 5) 2 DEDOS: pellizco (zoom) y ⟳ orbitar con 1 dedo, y vuelta
await cartel("5) 2 dedos = zoom/pan · ⟳ = orbitar con 1 dedo"); await w(GRABAR ? 900 : 0);
await tapSel('#hk-cad-tit .rv-b[data-rv="modificar"]', "Modificar");
const cx = W / 2, cy = H / 2;
await toque("touchStart", [[cx - 60, cy], [cx + 60, cy]]); for (let k = 1; k <= 10; k++) { await toque("touchMove", [[cx - 60 + 4 * k, cy], [cx + 60 - 4 * k, cy]]); await w(40); } await toque("touchEnd", []); await w(500);
await tapSel("#hk-tactil-orbitar", "⟳");
await toque("touchStart", [[cx, cy]]); for (let k = 1; k <= 12; k++) { await toque("touchMove", [[cx + 8 * k, cy]]); await w(40); } await toque("touchEnd", []); await w(500);
await tapSel("#hk-tactil-orbitar", "⟳ fuera"); await foto("iso_04_orbita");
m = await modelo(); ok(m.columnas === 9 && m.vigas === 12, "2 dedos y órbita no tocan el modelo");
// 6) NIVEL: replicar 2 pisos cada 3 m con lo dibujado
await cartel("6) Nivel → Replicar: 2 copias cada 3 m con lo dibujado"); await w(GRABAR ? 900 : 0);
n0 = n; await tapSel('#hk-cad-tit .rv-b[data-rv="nivel"]', "Nivel"); await w(600);
await tapSel('#hk-revit .rv-op input[type=number]', "copias"); await tecla("Backspace"); await dato("2");
await tapTexto("#hk-revit .rv-op button", "⧉ Replicar nivel", "Replicar"); await w(1500);
await tapSel('#hk-cad-tit .rv-b[data-rv="3d"]', "3D"); await w(1500);
await tapSel('#hk-cad-tit .rv-b[data-rv="modificar"]', "Modificar"); await w(2500);
m = await modelo(); ok(m.columnas === 27 && m.vigas === 36 && m.zs.join() === "0,3,6,9", `3 pisos (${m.columnas} col, ${m.vigas} vigas, ${m.nudos} nudos, z ${m.zs}) en ${n - n0} acciones`);
await cartel("✓ 3 pisos 2×2 dibujados a toques en la iso 3D"); await w(1500); await foto("iso_05_final");
const r = await p.evaluate(() => window.__hkmTeclado?.bienEncuadrado?.());
ok(r !== false, "modelo final encuadrado entero en el hueco");
if (GRABAR) { const g = await A.parar(`${OUT}/iso_movil_${W}x${H}.mp4`); console.log("vídeo", JSON.stringify(g)); }
console.log(filas.join("\n")); console.log("acciones:", n, "·", log.join(" | "));
if (A.err.length) console.log("errores:", A.err.slice(0, 5));
await A.cerrar();
process.exit(filas.some((f) => f.startsWith("✗")) ? 1 : 0);
