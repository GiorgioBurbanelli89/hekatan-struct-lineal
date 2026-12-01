// Utilidades de la Fase 2 (editar): pórtico de partida y lectura del modelo.
import { abrir, w } from "../fase1/lib.mjs";
export { abrir, w };
export async function portico(A, { movil = false } = {}) {
  const p = A.p;
  if (!movil) { await p.click('#hk-revit .rv-b[data-rv="ejes"]'); await w(300); await p.keyboard.type("3x5"); await p.keyboard.press("Tab"); await p.keyboard.type("0"); await p.keyboard.press("Tab"); await p.keyboard.type("2x3"); await p.keyboard.press("Enter"); }
  else await p.evaluate(() => window.__hekatanModoRevit.crearRejilla("3x5", "0", "2x3", {}));
  await w(2500); await p.mouse.move(5, 300);
}
export const pantalla = (p, xyz) => p.evaluate((q) => { const el = document.getElementById("viewer") ?? [...document.querySelectorAll("*")].find((e) => e.__ctx); const c = el.__ctx, cv = el.querySelector("canvas");
  const r = cv.getBoundingClientRect(); const v = new c.camera.position.constructor(q[0], q[1], q[2]).project(c.camera); return { x: r.left + (v.x + 1) / 2 * r.width, y: r.top + (1 - v.y) / 2 * r.height }; }, xyz);
export const medio = async (p, a, b) => { const A = await pantalla(p, a), B = await pantalla(p, b); return { x: Math.round((A.x + B.x) / 2), y: Math.round((A.y + B.y) / 2) }; };
export const estado = (p) => p.evaluate(() => { const W = window; return { P: W.__hekatanDrawingPoints.rawVal.map((q) => q.map((v) => +v.toFixed(4))), L: W.__hekatanDrawingPolylines.rawVal.filter((q) => q.length >= 2),
  sel: [...W.__hekatanSelection], secs: [...(W.__hekatanManualSections ?? new Map()).entries()].map(([k, v]) => k + "=" + v.name), sup: W.__hekatanManualSupports?.size, cargas: W.__hekatanManualDistLoads?.size, cotas: W.__hkEditar.cotas(), undo: W.__hekatanUndoInfo?.() }; });
export const cartel = (p, t, color = "#065f46") => p.evaluate((t, color) => { let c = document.getElementById("hk-cartel-prueba"); if (!c) { c = document.createElement("div"); c.id = "hk-cartel-prueba"; c.style.cssText = "position:fixed;left:50%;top:170px;transform:translateX(-50%);z-index:999999;color:#fff;font:700 17px system-ui;padding:8px 16px;border-radius:8px;pointer-events:none;max-width:92vw;text-align:center"; document.body.appendChild(c); } c.style.background = color; c.textContent = t; }, t, color);
