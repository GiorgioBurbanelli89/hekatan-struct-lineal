// FASE 3 · DIBUJO RÁPIDO SOBRE LOS EJES en el CELULAR (412×915, toques reales por CDP) — 1-dic-2026.
// Sin hover: el dedo ABAJO enseña la vista previa (tramo resaltado + fantasma + cota; la mira va 64 px encima del dedo)
// y al LEVANTARLO se crea. Pórtico 3×2 vanos (5 × 4 m), 1 nivel de 3 m:
//   ANTES  («⚡ Rápido» apagado): un toque por cruce + cadenas de vigas (tocar «Viga» corta la cadena).
//   AHORA: un toque por tramo, o Columna + «Todos los ejes», Viga + «Todos los ejes».
//   node tests/fase3_ejes/ejes_movil.mjs [carpeta_png]      (HK_WH=915x412 para apaisado)
import { abrir, w } from "../fase1/lib.mjs";
const OUT = process.argv[2] || "tests/fase3_ejes";
const [W, H] = (process.env.HK_WH || "412x915").split("x").map(Number);
const A = await abrir({ W, H, movil: true }); const p = A.p;
const cdp = await p.target().createCDPSession();
await p.evaluate(() => { const capa = document.createElement("div"); capa.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:999999"; document.body.appendChild(capa);
  const pintar = (e) => { capa.innerHTML = ""; for (const t of e.touches) { const d = document.createElement("div"); d.style.cssText = `position:fixed;left:${t.clientX - 18}px;top:${t.clientY - 18}px;width:36px;height:36px;border-radius:50%;background:rgba(249,115,22,.35);border:2px solid #f97316`; capa.appendChild(d); } };
  for (const n of ["touchstart", "touchmove", "touchend"]) window.addEventListener(n, pintar, { capture: true, passive: true }); });
const toque = (type, pts) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: pts.map(([x, y], i) => ({ x, y, id: i + 1, radiusX: 8, radiusY: 8, force: 1 })) });
let n = 0;
const tap = async (x, y) => { await toque("touchStart", [[x, y]]); await w(70); await toque("touchEnd", []); await w(300); n++; };
const tapSel = async (sel) => { const r = await p.evaluate((s) => { const e = [...document.querySelectorAll(s)].find((q) => q.offsetWidth); if (!e) return null; e.scrollIntoView({ inline: "nearest", block: "nearest" }); const b = e.getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; }, sel); if (!r) throw new Error("no está " + sel); await tap(r[0], r[1]); };
const px = (q) => p.evaluate((q) => { const el = document.getElementById("viewer"); const c = el.__ctx, cv = el.querySelector("canvas"); const r = cv.getBoundingClientRect();
  const v = new c.camera.position.constructor(q[0], q[1], q[2]).project(c.camera); return [r.left + (v.x + 1) / 2 * r.width, r.top + (1 - v.y) / 2 * r.height]; }, q);
const mid = async (a, b) => { const [x0, y0] = await px(a), [x1, y1] = await px(b); return [(x0 + x1) / 2, (y0 + y1) / 2]; };
/** dedo con la MIRA en (x,y): baja 64 px debajo, se queda `ms` (vista previa) y se levanta (crea) */
const dedo = async ([x, y], ms = 120, foto) => { await toque("touchStart", [[x, y + 64]]); await w(60); await toque("touchMove", [[x + 1, y + 64]]); await w(ms);
  if (foto) await p.screenshot({ path: `${OUT}/${foto}.png` });
  const vis = await p.evaluate(() => ({ msg: document.querySelector("#hk-revit .rv-msg")?.textContent ?? "", lupa: document.getElementById("hk-tactil-lupa")?.textContent ?? "",
    fant: document.getElementById("viewer").__ctx.scene.getObjectByName("hk-revit-fantasma")?.children.length ?? 0, cotas: [...document.querySelectorAll("#hk-revit .rv-cota-t")].map((e) => e.textContent) }));
  await toque("touchEnd", []); await w(350); n++; return vis; };
const cuenta = () => p.evaluate(() => { const W = window, P = W.__hekatanDrawingPoints.rawVal, L = W.__hekatanDrawingPolylines.rawVal, Ar = new Set(W.__hekatanDrawingAreas?.rawVal ?? []);
  let col = 0, vig = 0, los = 0; L.forEach((l, i) => { if (!l || l.length < 2) return; if (Ar.has(i)) { los++; return; }
    for (let s = 0; s + 1 < l.length; s++) { const a = P[l[s]], b = P[l[s + 1]]; if (Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6) col++; else vig++; } }); return { col, vig, los }; });
const limpiar = async () => { await p.evaluate(() => { const W = window; W.__hekatanDrawingPoints.val = []; W.__hekatanDrawingPolylines.val = [[]]; if (W.__hekatanDrawingAreas) W.__hekatanDrawingAreas.val = []; W.__hekatanRebuild?.(); }); await w(700);
  await p.evaluate(() => window.__hekatanModoRevit.activarNivel(3)); await w(900); };
const filas = []; const ok = (c, t) => { filas.push(`${c ? "✓" : "✗"} ${t}`); return c; };
const xs = [0, 5, 10, 15], ys = [0, 4, 8];
await p.evaluate(() => window.__hekatanModoRevit.crearRejilla("3x5", "2x4", "1x3", { estructura: false })); await w(1800);
await p.evaluate(() => window.__hekatanModoRevit.activarNivel(3)); await w(900);
// ── ANTES: punto a punto ────────────────────────────────────────────────
await p.evaluate(() => window.__hekatanModoRevit.rapido(false));
let n0 = n;
await tapSel('#hk-cad-tit .rv-b[data-rv="columna"]');
for (const x of xs) for (const y of ys) await dedo(await px([x, y, 3]));
await tapSel('#hk-cad-tit .rv-b[data-rv="viga"]');
for (const y of ys) { for (const x of xs) await dedo(await px([x, y, 3])); await tapSel('#hk-cad-tit .rv-b[data-rv="viga"]'); }
for (const x of xs) { for (const y of ys) await dedo(await px([x, y, 3])); await tapSel('#hk-cad-tit .rv-b[data-rv="viga"]'); }
let c = await cuenta(); const antes = n - n0;
ok(c.col === 12 && c.vig === 17, `ANTES (punto a punto): ${c.col} columnas + ${c.vig} vigas en ${antes} toques`);
// ── AHORA ───────────────────────────────────────────────────────────────
await p.evaluate(() => window.__hekatanModoRevit.rapido(true)); await limpiar();
await tapSel('#hk-cad-tit .rv-b[data-rv="viga"]');
// mantener el dedo sobre un tramo = vista previa; al levantarlo, la viga
const v = await dedo(await mid([5, 4, 3], [10, 4, 3]), 700, "f3m_01_mantener_tramo");
ok(/tramo B–C del eje 2/.test(v.msg) && v.fant >= 2 && v.cotas.includes("5.00"), `dedo abajo = vista previa: «${v.msg.slice(0, 48)}», lupa «${v.lupa}», cota ${v.cotas}`);
c = await cuenta(); ok(c.vig === 1, `al levantar el dedo: 1 viga (${c.vig})`);
await dedo(await mid([5, 4, 3], [10, 4, 3])); c = await cuenta(); ok(c.vig === 1, `otro toque en el mismo tramo: no duplica (${c.vig})`);
await limpiar(); n0 = n;
await tapSel('#hk-cad-tit .rv-b[data-rv="columna"]'); await tapSel('#hk-revit .rv-op button[data-rv-todos]');
await tapSel('#hk-cad-tit .rv-b[data-rv="viga"]'); await tapSel('#hk-revit .rv-op button[data-rv-todos]');
c = await cuenta(); ok(c.col === 12 && c.vig === 17, `AHORA («Todos los ejes»): ${c.col} columnas + ${c.vig} vigas en ${n - n0} toques (antes ${antes})`);
await p.screenshot({ path: `${OUT}/f3m_02_resultado.png` });
// un tramo a toques: 17 toques (uno por viga) en vez de 31
await limpiar(); n0 = n;
for (const y of ys) for (let i = 0; i < 3; i++) await dedo(await mid([xs[i], y, 3], [xs[i + 1], y, 3]));
for (const x of xs) for (let j = 0; j < 2; j++) await dedo(await mid([x, ys[j], 3], [x, ys[j + 1], 3]));
c = await cuenta(); ok(c.vig === 17, `vigas tramo a tramo: ${c.vig} vigas en ${n - n0} toques (antes 31 con cadenas)`);
// ── ISO 3D: losa con un toque en el paño ───────────────────────────────
await tapSel('#hk-cad-tit .rv-b[data-rv="3d"]'); await w(1500);
if ((await p.evaluate(() => window.__hekatanModoRevit.estado().zAct)) < 3) await tapSel('#hk-revit .rv-nav [data-rv-piso="1"]'); await w(800);
ok(await p.evaluate(() => window.__hekatanModoRevit.vista().vista === "3d"), "vista 3D (iso) con el botón 🧊");
await tapSel('#hk-cad-tit .rv-b[data-rv="losa"]');
const vl = await dedo(await mid([5, 0, 3], [10, 4, 3]), 600, "f3m_03_iso_losa_previa");
c = await cuenta(); ok(c.los === 1 && /paño BC-12/.test(vl.msg), `iso 3D: dedo en el paño = losa (${c.los}) «${vl.msg.slice(0, 40)}»`);
await tapSel('#hk-revit .rv-op button[data-rv-todos]'); c = await cuenta(); ok(c.los === 6, `iso 3D: «Todos los ejes» = 6 losas sin duplicar (${c.los})`);
await p.screenshot({ path: `${OUT}/f3m_04_iso_resultado.png` });
console.log(filas.join("\n"));
if (A.err.length) console.log("errores:", A.err.slice(0, 5));
await A.cerrar();
process.exit(filas.some((f) => f.startsWith("✗")) || A.err.length ? 1 : 0);
