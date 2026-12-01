// Las acciones del MENÚ de un toque que no cubren las otras pruebas: Mover, Copiar, Replicar, Espejo, Unir, Carga, Apoyo, Borrar
// (clic derecho real sobre la viga → ítem → dato → Enter) y que cada una sea UN paso de Ctrl+Z.
import { abrir, w, portico, medio } from "./lib2.mjs";
const A = await abrir(); const p = A.p; await portico(A);
const filas = []; const ok = (c, t) => { filas.push(`${c ? "✓" : "✗"} ${t}`); return c; };
const huella = () => p.evaluate(() => JSON.stringify([window.__hekatanDrawingPoints.rawVal, window.__hekatanDrawingPolylines.rawVal.filter((q) => q.length >= 2), [...window.__hekatanManualDistLoads.entries()], [...window.__hekatanManualSupports.entries()]]));
const cuenta = () => p.evaluate(() => ({ P: window.__hekatanDrawingPoints.rawVal.length, L: window.__hekatanDrawingPolylines.rawVal.filter((q) => q.length >= 2).length }));
const menuViga = async (a, b) => { await p.evaluate(() => window.__hekatanClearSelection()); await w(200); const m = await medio(p, a, b); await p.mouse.click(m.x, m.y, { button: "right" }); await w(400); };
const item = async (t) => { const s = `#hk-ed-menu .it[data-ed="${t}"]`; try { await p.waitForSelector(s, { visible: true, timeout: 3000 }); } catch { console.error("menú:", await p.evaluate(() => [document.getElementById("hk-ed-menu").style.display, document.getElementById("hk-ed-menu").innerText.slice(0, 80), [...window.__hekatanSelection]])); } await p.click(s); await w(250); };
const escribir = async (t) => { await p.keyboard.down("Control"); await p.keyboard.press("a"); await p.keyboard.up("Control"); await p.keyboard.type(t); await p.keyboard.press("Enter"); await w(1200); };
const deshacer = async (h0, nom) => { await p.keyboard.press("Escape"); await p.evaluate(() => document.getElementById("hk3-cmd-input")?.focus()); await p.keyboard.down("Control"); await p.keyboard.press("z"); await p.keyboard.up("Control"); await w(900); ok((await huella()) === h0, `  Ctrl+Z deshace «${nom}» en un paso`); };
let h0, c0, c1;
// Mover la viga del techo B-C 0 , 0.5 (sube 0,5 m)
h0 = await huella(); await menuViga([5, 0, 6], [10, 0, 6]); await item("Mover"); await escribir("0, 0.5");
ok(await p.evaluate(() => window.__hekatanDrawingPoints.rawVal.filter((q) => Math.abs(q[2] - 6.5) < 1e-9).length === 2), "Mover viga «0, 0.5» → sus 2 nudos a z=6.5"); await deshacer(h0, "Mover");
// Copiar
h0 = await huella(); c0 = await cuenta(); await menuViga([5, 0, 6], [10, 0, 6]); await item("Copiar"); await escribir("0, 3");
c1 = await cuenta(); ok(c1.L === c0.L + 1, `Copiar viga 3 m arriba (+1 barra: ${c0.L} → ${c1.L})`); await deshacer(h0, "Copiar");
// Replicar ; 3
h0 = await huella(); c0 = await cuenta(); await menuViga([5, 0, 6], [10, 0, 6]); await item("Replicar / matriz"); await escribir("0, 1 ; 3");
c1 = await cuenta(); ok(c1.L === c0.L + 3, `Replicar «0,1 ; 3» (+3 barras: ${c0.L} → ${c1.L})`); await deshacer(h0, "Replicar");
// Espejo x = 15 (copia el vano C-D al otro lado)
h0 = await huella(); c0 = await cuenta(); await menuViga([10, 0, 6], [15, 0, 6]); await item("Espejo (copia)"); await escribir("x = 15");
const xmax = await p.evaluate(() => Math.max(...window.__hekatanDrawingPoints.rawVal.map((q) => q[0])));
ok(xmax === 20, `Espejo x = 15 → aparece la viga hasta x = ${xmax}`); await deshacer(h0, "Espejo");
// Carga 25 kN/m en una viga
h0 = await huella(); await menuViga([0, 0, 3], [5, 0, 3]); await item("Carga"); await escribir("25");
ok(await p.evaluate(() => [...window.__hekatanManualDistLoads.values()].some((v) => v[2] === -25)), "Carga 25 kN/m ↓ en la viga"); await deshacer(h0, "Carga");
// Dividir ÷2 y luego Unir las dos mitades (designadas) = la viga de antes
h0 = await huella(); await menuViga([0, 0, 3], [5, 0, 3]); await item("Dividir"); await p.evaluate(() => [...document.querySelectorAll("#hk-ed-menu .sub button")].find((b) => b.textContent === "÷2").click()); await w(1200);
const dividida = await p.evaluate(() => window.__hekatanDrawingPoints.rawVal.some((q) => q[0] === 2.5 && q[2] === 3));
const sel = await p.evaluate(() => [...window.__hekatanSelection]);
await p.evaluate(() => { const r = document.querySelector("canvas").getBoundingClientRect(); }); const m = await medio(p, [0, 0, 3], [2.5, 0, 3]);
await p.mouse.click(m.x, m.y, { button: "right" }); await w(400); await item("Unir barras"); await w(1200);
const unida = await p.evaluate(() => { const P = window.__hekatanDrawingPoints.rawVal; return window.__hekatanDrawingPolylines.rawVal.some((q) => q.length === 2 && ((P[q[0]][0] === 0 && P[q[1]][0] === 5) || (P[q[0]][0] === 5 && P[q[1]][0] === 0)) && P[q[0]][2] === 3 && P[q[1]][2] === 3) && !window.__hekatanDrawingPolylines.rawVal.some((q) => q.includes(P.findIndex((r) => r[0] === 2.5 && r[2] === 3))); });
ok(dividida && unida, `Dividir ÷2 (designa ${sel.length} tramos) y Unir → una sola viga 0→5 otra vez`);
// Apoyo articulado en un nudo de base por el menú
h0 = await huella(); await p.evaluate(() => window.__hekatanClearSelection()); const b = await p.evaluate(() => { const el = document.getElementById("viewer"); const c = el.__ctx, cv = el.querySelector("canvas"); const r = cv.getBoundingClientRect(); const v = new c.camera.position.constructor(15, 0, 0).project(c.camera); return { x: r.left + (v.x + 1) / 2 * r.width, y: r.top + (1 - v.y) / 2 * r.height }; });
await p.mouse.click(b.x, b.y, { button: "right" }); await w(400); await item("Apoyo"); await p.evaluate(() => [...document.querySelectorAll("#hk-ed-menu .sub button")].find((q) => q.textContent.includes("Articulado")).click()); await w(1200);
ok(await p.evaluate(() => JSON.stringify(window.__hekatanManualSupports.get(6)) === "[true,true,true,false,false,false]"), "Apoyo articulado en la base x=15 por el menú");
console.log(filas.join("\n")); console.log("errores:", A.err); await A.cerrar(); process.exit(filas.every((f) => f.startsWith("✓")) ? 0 : 1);
