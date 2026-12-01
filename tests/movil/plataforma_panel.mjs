// CELULAR, PANTALLA DIVIDIDA (1-dic-2026). Jorge: «cuando está dividida la pantalla la plataforma debe verse completa del
// lado de arriba». ¿La plataforma (lienzo vacío: la rejilla de dibujo entera; con modelo: modelo + ejes) cabe ENTERA en el
// hueco libre que deja la hoja (📁 «¿Con qué vas a trabajar?», ☰ vista, formulario de Rejilla, teclado)? ¿la llena?
// ¿algún botón la tapa? ¿algún botón choca con el aviso del CAD?
//   node tests/movil/plataforma_panel.mjs [carpeta_png]     (HK_URL = raíz del workspace, p. ej. la web pública; HK_WH=915x412)
import puppeteer from "puppeteer";
const OUT = process.argv[2] || ".";
const BASE = (process.env.HK_URL || "http://localhost:4600/workspace/").replace(/\?.*$/, "");
const [W, H] = (process.env.HK_WH || "412x915").split("x").map(Number);
const TAG = `${W}x${H}`;
const w = (ms) => new Promise((r) => setTimeout(r, ms));
const b = await puppeteer.launch({ headless: "new", channel: "chrome", args: ["--no-sandbox"], protocolTimeout: 60000 });
const p = await b.newPage();
await p.setViewport({ width: W, height: H, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
const err = []; p.on("pageerror", (e) => err.push(e.message));
const cdp = await p.target().createCDPSession();
const tap = async (x, y) => { const tp = (t, pts) => cdp.send("Input.dispatchTouchEvent", { type: t, touchPoints: pts.map(([a, c], i) => ({ x: a, y: c, id: i + 1, radiusX: 8, radiusY: 8, force: 1 })) });
  await tp("touchStart", [[x, y]]); await w(60); await tp("touchEnd", []); await w(250); };
const tapSel = async (sel) => { const r = await p.evaluate((s) => { const e = [...document.querySelectorAll(s)].find((q) => q.offsetWidth); if (!e) return null; e.scrollIntoView({ inline: "nearest", block: "nearest" }); const q = e.getBoundingClientRect(); return [q.left + q.width / 2, q.top + q.height / 2]; }, sel); if (!r) throw new Error("no está " + sel); await tap(r[0], r[1]); };

const medir = () => p.evaluate(() => {
  const vis = (e) => { if (!e) return null; const q = e.getBoundingClientRect(), s = getComputedStyle(e);
    return q.width > 0 && q.height > 0 && s.display !== "none" && s.visibility !== "hidden" && +s.opacity > 0.05 && q.right > 0 && q.bottom > 0 && q.left < innerWidth && q.top < innerHeight ? q : null; };
  const el = document.getElementById("viewer"), c = el.__ctx, R = el.querySelector("canvas").getBoundingClientRect();
  const pr = (q) => { const v = new c.camera.position.constructor(q[0], q[1], q[2]).project(c.camera); return [R.left + (v.x + 1) / 2 * R.width, R.top + (1 - v.y) / 2 * R.height]; };
  // PLATAFORMA, medida aparte de teclado_movil.js: modelo (FEM + dibujo) + ejes × nivel más bajo y más alto; sin nada, el borde de la rejilla
  const leer = (s) => (s && (s.rawVal || s.val)) || [];
  let pts = [...leer(window.__hekatanStates && window.__hekatanStates.nodes), ...leer(window.__hekatanDrawingPoints)].filter((q) => q && isFinite(q[0]));
  const L = (window.__hekatanLevels || []).filter((l) => l && l.tipo !== "aux" && isFinite(l.z)); const zs = L.length ? [Math.min(...L.map((l) => l.z)), Math.max(...L.map((l) => l.z))] : [0];
  for (const a of window.__hekatanAxisGrids || []) for (const z of zs) pts.push([a.start[0], a.start[1], z], [a.end[0], a.end[1], z]);
  const verts = (nombre, filtro) => { const g = c.scene.getObjectByName(nombre); if (!g || !g.visible) return []; g.updateMatrixWorld(true); const out = [];
    g.traverse((o) => { if (!filtro(o) || !o.geometry || !o.visible) return; const P = o.geometry.attributes.position; for (let i = 0; i < P.count; i++) { const v = c.camera.position.clone().set(P.getX(i), P.getY(i), P.getZ(i)).applyMatrix4(o.matrixWorld); out.push([v.x, v.y, v.z]); } }); return out; };
  const borde = () => verts("hekatan-grid", (o) => /border/.test(o.name));
  // ISO: la plataforma entera (rejilla de dibujo + líneas de ejes y niveles hasta sus burbujas); PLANTA: el modelo
  const iso = !c.camera.isOrthographicCamera; let que = iso ? "iso: rejilla+modelo+ejes" : "planta: modelo+ejes";
  if (iso) pts.push(...borde(), ...verts("axis-grids", (o) => o.isLine), ...verts("levels", (o) => o.isLine));
  if (!pts.length) { que = "rejilla"; pts = borde(); }
  const S = pts.map(pr); const B = { x0: Math.min(...S.map((s) => s[0])), x1: Math.max(...S.map((s) => s[0])), y0: Math.min(...S.map((s) => s[1])), y1: Math.max(...S.map((s) => s[1])) };
  // HUECO LIBRE: bajo la barra de arriba (y el formulario de la herramienta), encima de barra de estado / hojas / teclado;
  // una hoja que no ocupa todo el ancho (horizontal) corta por la DERECHA
  const U = { x0: 0, y0: 0, x1: innerWidth, y1: Math.min(innerHeight, visualViewport ? visualViewport.offsetTop + visualViewport.height : innerHeight) };
  for (const id of ["hk-cad-tit"]) { const q = vis(document.getElementById(id)); if (q) U.y0 = Math.max(U.y0, q.bottom); }
  const op = vis(document.querySelector("#hk-revit .rv-op")); if (op) U.y0 = Math.max(U.y0, op.bottom);
  const hojas = [];
  for (const s of ["#hk-pane-host", "#settings", "#hk3-cmdline", "#hk-statusbar", "#hk-diagrama-barra"]) { const q = vis(document.querySelector(s)); if (!q || q.top < U.y0 + 20) { if (q && q.width < 0.7 * innerWidth && q.left > innerWidth / 3) { U.x1 = Math.min(U.x1, q.left); hojas.push(s); } continue; }
    if (q.width >= 0.7 * innerWidth) { U.y1 = Math.min(U.y1, q.top); hojas.push(s); } else if (q.left > innerWidth / 3) { U.x1 = Math.min(U.x1, q.left); hojas.push(s); } }
  // en HORIZONTAL los botones flotantes van en COLUMNAS a los lados (⟳🔒↩↪ a la izquierda, 📁☰⌨ a la derecha): no son hueco
  if (innerWidth > innerHeight) for (const id of ["hk-tactil-botones", "hkm-fab"]) { const q = vis(document.getElementById(id)); if (!q || q.height < 2 * q.width) continue;
    if (q.right < innerWidth / 3) U.x0 = Math.max(U.x0, q.right); else if (q.left < U.x1 + 1) U.x1 = Math.min(U.x1, q.left); }
  const dentro = B.x0 >= U.x0 - 0.5 && B.x1 <= U.x1 + 0.5 && B.y0 >= U.y0 - 0.5 && B.y1 <= U.y1 + 0.5;
  const llena = Math.max((B.x1 - B.x0) / (U.x1 - U.x0), (B.y1 - B.y0) / (U.y1 - U.y0));
  // botones flotantes encima de la plataforma (no los de las barras/hojas)
  const fuera = "#hk-cad-tit, #hk-pane-host, #settings, #hk3-cmdline, #hk-statusbar, #hk-revit .rv-op, #hk-diagrama-barra";
  const corta = (q, r) => q.left < r.x1 - 1 && r.x0 < q.right - 1 && q.top < r.y1 - 1 && r.y0 < q.bottom - 1;
  const botones = [...document.querySelectorAll("button, [role=button], select, input")].map((e) => [e, vis(e)]).filter(([e, q]) => q && !e.closest(fuera));
  const tapan = botones.filter(([, q]) => corta(q, B)).map(([e]) => (e.id || e.title || e.textContent.trim()).slice(0, 14));
  // aviso del CAD contra botones (texto vs botón)
  const st = vis(document.getElementById("hk-cad-status")); const choques = st ? [...document.querySelectorAll("button, [role=button], input, select")].filter((e) => { const q = vis(e); return q && corta(q, { x0: st.left, y0: st.top, x1: st.right, y1: st.bottom }); }).map((e) => (e.id || e.textContent.trim()).slice(0, 12)) : [];
  const r0 = (v) => Math.round(v);
  return { que, dentro, llena: +llena.toFixed(2), plataforma: [B.x0, B.y0, B.x1, B.y1].map(r0), hueco: [U.x0, U.y0, U.x1, U.y1].map(r0), hojas, tapan, aviso: st ? { alto: r0(st.height), choques } : "oculto" };
});
const filas = []; let malos = 0;
const caso = async (nom, foto) => {
  await w(1800); const m = await medir(); await p.screenshot({ path: `${OUT}/${foto}_${TAG}.png` });
  const bien = m.dentro && m.llena >= 0.6 && !m.tapan.length && !(m.aviso.choques || []).length; if (!bien) malos++;
  filas.push(`${bien ? "✓" : "✗"} ${nom}: ${m.que} dentro=${m.dentro} llena=${m.llena} plataforma=${m.plataforma} hueco=${m.hueco} hojas=${m.hojas.join(" ")} tapan=[${m.tapan}] aviso=${JSON.stringify(m.aviso)}`);
};
// 1) al ABRIR (sin ?t): la hoja «¿Con qué vas a trabajar?» abajo
await p.goto(BASE, { waitUntil: "networkidle2", timeout: 180000 }); await w(6000);
await caso("inicio con la hoja 📁 abierta", "p1_inicio");
// 2) se cierra la hoja: la plataforma se encuadra en la pantalla entera
await tapSel('#hkm-fab button[data-c="hkm-pane"]'); await caso("hoja 📁 cerrada", "p2_sin_hoja");
// 3) ☰ vista (hoja de ajustes) abierta
await tapSel('#hkm-fab button[data-c="hkm-panel"]'); await caso("hoja ☰ abierta", "p3_hoja_vista");
await tapSel('#hkm-fab button[data-c="hkm-panel"]'); await w(800);
// 4) lienzo en blanco → 🔲 Rejilla: su formulario arriba
await p.goto(BASE + "?t=new-blank", { waitUntil: "networkidle2", timeout: 180000 }); await p.waitForFunction(() => !!window.__hekatanModoRevit, { timeout: 120000 }); await w(4000);
await tapSel('#hk-cad-tit .rv-b[data-rv="ejes"]'); await caso("formulario de Rejilla abierto", "p4_rejilla_form");
// 5) + TECLADO (APK adjustResize: la ventana se encoge ~ 45 %)
await tapSel("#hk-revit .rv-op input[type=text]");
await p.setViewport({ width: W, height: Math.round(H * (H > W ? 0.6 : 0.45)), isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
await caso("formulario de Rejilla + teclado", "p5_rejilla_teclado");
await p.setViewport({ width: W, height: H, isMobile: true, hasTouch: true, deviceScaleFactor: 1 }); await w(600);
// 6) Crear la rejilla (3×3 ejes, 1 piso) y abrir 📁 con el modelo
await p.evaluate(() => { const i = [...document.querySelectorAll("#hk-revit .rv-op input[type=text]")]; const v = ["2x5", "2x5", "1x3"]; i.slice(0, 3).forEach((e, k) => { e.value = v[k]; e.dispatchEvent(new Event("input", { bubbles: true })); e.dispatchEvent(new Event("change", { bubbles: true })); }); document.activeElement && document.activeElement.blur && document.activeElement.blur(); });
await tapSel('#hk-revit .rv-op [data-hk-aceptar]'); await w(2500);
await caso("rejilla creada", "p6_rejilla_creada");
await tapSel('#hkm-fab button[data-c="hkm-pane"]'); await caso("modelo + hoja 📁 abierta", "p7_modelo_hoja");
console.log(`plataforma_panel ${TAG}  (${BASE})`); console.log(filas.join("\n")); console.log(`${filas.length - malos}/${filas.length}`, err.length ? "errores JS: " + err.slice(0, 3).join(" | ") : "sin errores JS");
await b.close();
