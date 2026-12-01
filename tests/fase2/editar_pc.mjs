// EDITAR en PC (1500×1000): acciones REALES contadas (clic, tecla, dato tecleado) — Fase 2, 1-dic-2026.
import { cartel, abrir, w, portico, pantalla, medio, estado } from "./lib2.mjs";
const SH = process.env.HK_SHOTS || "C:/Users/j-b-j/AppData/Local/Temp/claude/7a537ee28ba80366/0b092202-5a0c-492c-a114-c8afa400080c/scratchpad";
const A = await abrir(); const p = A.p; await portico(A);
let extra = 0; const N = () => A.n + extra;
const GRAB = typeof GRABAR !== "undefined" ? GRABAR : process.env.GRABAR;
if (process.env.GRABAR && typeof GRABAR === "undefined") A.grabar(process.env.GRABAR + "/fotogramas_pc");
const filas = [];
const clicDer = async (x, y) => { await p.mouse.click(x, y, { button: "right" }); A.log.push(`clic derecho (${x},${y})`); extra++; };
const clicTexto = async (sel, t) => { const ok = await p.evaluate((s, t) => { const b = [...document.querySelectorAll(s)].find((e) => e.textContent.trim() === t && e.offsetWidth); if (b) b.click(); return !!b; }, sel, t); A.log.push("clic " + t); extra++; if (!ok) console.error("no está:", t); await w(300); }; const ok = (c, t) => { filas.push(`${c ? "✓" : "✗"} ${t}`); return c; };
let n0;
// 1) cambiar una luz: clic en la viga B-C (nivel 3) → teclear 6 → Enter
await cartel(p, "DESPUÉS · 1) cambiar una luz: clic en la viga B-C (nivel 3) → teclear 6 → Enter"); await w(process.env.GRABAR || GRAB ? 1200 : 0);
n0 = N(); let m = await medio(p, [5, 0, 3], [10, 0, 3]);
await A.clicXY(m.x, m.y, "viga B-C"); await w(400);
let e = await estado(p); console.error("cotas viga:", JSON.stringify(e.cotas));
await A.foto(`${SH}/pc_luz_cotas.png`);
await A.dato("6"); await A.tecla("Enter"); await w(1200);
e = await estado(p);
const xs = [...new Set(e.P.map((q) => q[0]))].sort((a, b) => a - b);
ok(JSON.stringify(xs) === "[0,5,11,16]", `luz B-C 5 → 6 en ${N() - n0} acciones (x de los nudos: ${xs})`);
await A.foto(`${SH}/pc_luz_hecha.png`);
// 2) mover un nudo a coordenada exacta: clic nudo (5,0,6) → «5.5,0,6.4» → Enter
await cartel(p, "DESPUÉS · 2) mover un nudo a coordenada exacta: clic nudo (5,0,6) → «5.5,0,6.4» → E"); await w(process.env.GRABAR || GRAB ? 1200 : 0);
n0 = N(); let s = await pantalla(p, [5, 0, 6]); await A.clicXY(Math.round(s.x), Math.round(s.y), "nudo"); await w(300);
await A.dato("5.5,0,6.4"); await A.tecla("Enter"); await w(1000); e = await estado(p);
ok(e.P.some((q) => q[0] === 5.5 && q[2] === 6.4), `nudo (5,0,6) → (5.5,0,6.4) en ${N() - n0} acciones`);
await A.combo("Control", "z"); await w(800); e = await estado(p); ok(e.P.some((q) => q[0] === 5 && q[2] === 6), "Ctrl+Z devuelve el nudo");
// 3) sección de las 6 vigas: Ctrl+A → «solo vigas» → elegir sección
await cartel(p, "DESPUÉS · 3) sección de las 6 vigas: Ctrl+A → «solo vigas» → elegir sección"); await w(process.env.GRABAR || GRAB ? 1200 : 0);
await p.keyboard.press("Escape"); await w(300);
n0 = N(); await A.combo("Control", "a"); await w(600);
await A.clic('#hk-ed-props button[data-ed="solo-vigas"]', "solo vigas"); await w(500);
await A.clic('#hk-ed-props select[data-ed="seccion"]', "Sección"); await p.select('#hk-ed-props select[data-ed="seccion"]', "R 30x60"); A.log.push("opción R 30x60"); extra++; await w(1200);
e = await estado(p); await A.foto(`${SH}/pc_seccion.png`);
ok(e.secs.length === 6 && e.secs.every((q) => q.endsWith("R 30x60")), `sección R 30x60 a 6 vigas en ${N() - n0} acciones (${e.secs.length} con sección)`);
// 4) dividir una viga en 3: clic derecho → Dividir → ÷3
await cartel(p, "DESPUÉS · 4) dividir una viga en 3: clic derecho → Dividir → ÷3"); await w(process.env.GRABAR || GRAB ? 1200 : 0);
await p.keyboard.press("Escape"); await p.evaluate(() => window.__hekatanClearSelection()); await w(300);
n0 = N(); m = await medio(p, [0, 0, 3], [5, 0, 3]);
await clicDer(m.x, m.y); await w(400);
await A.foto(`${SH}/pc_menu.png`);
await A.clic('#hk-ed-menu .it[data-ed="Dividir"]', "Dividir"); await clicTexto("#hk-ed-menu .sub button", "÷3"); await w(1200);
e = await estado(p);
const enZ3 = e.P.filter((q) => q[2] === 3 && q[0] > 0 && q[0] < 5).map((q) => q[0]).sort((a, b) => a - b);
ok(enZ3.length === 2 && Math.abs(enZ3[0] - 5 / 3) < 1e-3, `viga A-B dividida en 3 en ${N() - n0} acciones (nudos nuevos x=${enZ3})`);
await A.foto(`${SH}/pc_dividida.png`);
// 5) arrastrar un nudo con el ratón (1 gesto): nudo (16,0,6) a la derecha 1 m con orto
await cartel(p, "DESPUÉS · 5) arrastrar un nudo con el ratón (1 gesto): nudo (16,0,6) a la derecha 1"); await w(process.env.GRABAR || GRAB ? 1200 : 0);
await p.keyboard.press("Escape"); await p.evaluate(() => window.__hekatanClearSelection()); await w(300);
n0 = N(); let a = await pantalla(p, [16, 0, 6]), b = await pantalla(p, [17, 0, 6]);
await p.mouse.move(a.x, a.y); await p.mouse.down(); for (let k = 1; k <= 12; k++) { await p.mouse.move(a.x + (b.x - a.x) * k / 12, a.y + 3 * Math.sin(k), { steps: 2 }); await w(30); }
await p.screenshot({ path: `${SH}/pc_arrastre.png` }); await p.mouse.up(); extra++; await w(1200); e = await estado(p);
ok(e.P.some((q) => q[0] === 17 && q[2] === 6), `nudo arrastrado (16,0,6) → (17,0,6) con enganche, 1 gesto`);
// 6) mover la columna C entera 1 m por su cota: clic columna → clic cota «c x-» → 6 → Enter
await cartel(p, "DESPUÉS · 6) mover la columna C entera 1 m por su cota: clic columna → clic cota «c"); await w(process.env.GRABAR || GRAB ? 1200 : 0);
await p.evaluate(() => window.__hekatanClearSelection()); await w(300);
n0 = N(); m = await medio(p, [11, 0, 0], [11, 0, 3]); await A.clicXY(m.x, m.y, "columna C"); await w(500);
e = await estado(p); const cx = e.cotas.find((c) => c.tipo === "cx-"); console.error("cotas col:", JSON.stringify(e.cotas));
await A.foto(`${SH}/pc_columna_cotas.png`);
if (cx) { await A.clicXY(Math.round(cx.x), Math.round(cx.y), "cota a la columna B"); await A.dato("7"); await A.tecla("Enter"); await w(1200); }
e = await estado(p);
ok(e.P.filter((q) => q[0] === 12).length === 3, `columna C movida 1 m (11 → 12, sus 3 nudos) en ${N() - n0} acciones`);
// 7) apoyo por el panel: clic nudo de base → botón articulado
await cartel(p, "DESPUÉS · 7) apoyo por el panel: clic nudo de base → botón articulado"); await w(process.env.GRABAR || GRAB ? 1200 : 0);
n0 = N(); s = await pantalla(p, [0, 0, 0]); await A.clicXY(Math.round(s.x), Math.round(s.y), "nudo base"); await w(400);
await A.clic('#hk-ed-props button[data-ed="apoyo-Articulado"]', "articulado"); await w(1000);
const sup0 = await p.evaluate(() => JSON.stringify(window.__hekatanManualSupports.get(0)));
ok(sup0 === "[true,true,true,false,false,false]", `apoyo articulado en ${N() - n0} acciones`);
// 8) deshacer todo y rehacer: el modelo vuelve al pórtico de partida
await cartel(p, "DESPUÉS · 8) deshacer todo y rehacer: el modelo vuelve al pórtico de partida"); await w(process.env.GRABAR || GRAB ? 1200 : 0);
const undo = await p.evaluate(() => window.__hekatanUndoInfo());
console.error("undo:", JSON.stringify(undo));
await A.foto(`${SH}/pc_final.png`);
if (process.env.GRABAR && typeof GRABAR === "undefined") { await w(1500); await A.parar(process.env.GRABAR + "/despues_pc.mp4"); }
console.log(filas.join("\n")); console.log("errores:", A.err, "solves:", A.solves.slice(-1));
console.log(A.log.join(" | "));
await A.cerrar(); process.exit(filas.every((f) => f.startsWith("✓")) ? 0 : 1);
