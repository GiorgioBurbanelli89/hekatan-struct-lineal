// CELULAR tras la Fase 2 (1-dic-2026): ¿el modelo queda GRANDE y CENTRADO en el hueco libre? ¿las cotas automáticas
// («5 m», «3 m») chocan con nudos, barras, otras cotas o botones? ¿algún botón flotante tapa el modelo?
// Se mide tras CREAR la rejilla (sin encuadrar a mano), tras EDITAR (luz B-C 5→6), tras GIRAR (412×915 ↔ 915×412).
//   node tests/movil/encuadre_cotas.mjs [carpeta_png]          (HK_URL = otra web, p. ej. la pública)
import { abrir, w } from "../fase1/lib.mjs";
const OUT = process.argv[2] || ".";
export const medir = (p) => p.evaluate(() => {
  const vis = (e) => { if (!e) return null; const q = e.getBoundingClientRect(); const s = getComputedStyle(e);
    return q.width > 0 && q.height > 0 && s.display !== "none" && s.visibility !== "hidden" && +s.opacity > 0.05 && q.right > 0 && q.bottom > 0 && q.left < innerWidth && q.top < innerHeight ? q : null; };
  const el = document.getElementById("viewer"); const c = el.__ctx, cv = el.querySelector("canvas"); const R = cv.getBoundingClientRect();
  const P = window.__hekatanDrawingPoints.rawVal, L = window.__hekatanDrawingPolylines.rawVal;
  const pr = (q) => { const v = new c.camera.position.constructor(q[0], q[1], q[2]).project(c.camera); return [R.left + (v.x + 1) / 2 * R.width, R.top + (1 - v.y) / 2 * R.height]; };
  const S = P.map(pr);
  // hueco útil: debajo de la barra de arriba y encima de la barra de estado, a todo lo ancho
  const tit = vis(document.getElementById("hk-cad-tit")); const sb = vis(document.getElementById("hk-statusbar"));
  const U = { x0: 0, y0: tit ? tit.bottom : 0, x1: innerWidth, y1: sb ? sb.top : innerHeight };
  const xs = S.map((s) => s[0]), ys = S.map((s) => s[1]);
  const B = { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
  const uw = U.x1 - U.x0, uh = U.y1 - U.y0, bw = B.x1 - B.x0, bh = B.y1 - B.y0;
  // ¿qué botón visible cae encima del modelo (su caja)?
  const corta = (a, b) => a.left < b.x1 - 1 && b.x0 < a.right - 1 && a.top < b.y1 - 1 && b.y0 < a.bottom - 1;
  const botones = [...document.querySelectorAll("button, .tp-btnv, [role=button], select, input")].map((e) => [e, vis(e)]).filter(([, q]) => q);
  const tapan = botones.filter(([e, q]) => corta(q, B) && !e.closest("#hk-ed-props, #hk-ed-menu")).map(([e]) => (e.id || e.textContent.trim().slice(0, 6) || e.className).toString().slice(0, 18));
  // cotas automáticas: texto vs texto, vs marcador de nudo, vs barras (segmentos en pantalla), vs botones
  const capa = document.getElementById("hk-cotas-auto");
  const kids = capa ? [...capa.children].filter((d) => vis(d)) : [];
  const txt = kids.filter((d) => d.textContent.trim()), nod = kids.filter((d) => !d.textContent.trim());
  const rr = (e) => { const q = e.getBoundingClientRect(); return { x0: q.left, y0: q.top, x1: q.right, y1: q.bottom }; };
  const solapa = (a, b) => a.x0 < b.x1 - 0.5 && b.x0 < a.x1 - 0.5 && a.y0 < b.y1 - 0.5 && b.y0 < a.y1 - 0.5;
  const segRect = (p, q, r) => { // ¿el segmento p-q pasa por el rectángulo r? (muestreo fino)
    const n = Math.max(2, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / 2));
    for (let i = 0; i <= n; i++) { const x = p[0] + (q[0] - p[0]) * i / n, y = p[1] + (q[1] - p[1]) * i / n; if (x > r.x0 + 0.5 && x < r.x1 - 0.5 && y > r.y0 + 0.5 && y < r.y1 - 0.5) return true; } return false; };
  const segs = []; for (const l of L) for (let i = 0; i + 1 < l.length; i++) if (S[l[i]] && S[l[i + 1]]) segs.push([S[l[i]], S[l[i + 1]]]);
  const T = txt.map(rr), N = nod.map(rr); const ch = { texto: 0, nudo: 0, barra: 0, boton: 0 };
  for (let i = 0; i < T.length; i++) {
    for (let j = i + 1; j < T.length; j++) if (solapa(T[i], T[j])) ch.texto++;
    for (const n of N) if (solapa(T[i], n)) ch.nudo++;
    for (const [a, b] of segs) if (segRect(a, b, T[i])) ch.barra++;
    for (const [, q] of botones) if (solapa(T[i], { x0: q.left, y0: q.top, x1: q.right, y1: q.bottom })) ch.boton++;
  }
  const fs = txt[0] ? getComputedStyle(txt[0]).fontSize : "-";
  return { vp: innerWidth + "x" + innerHeight, ancho: +(100 * bw / uw).toFixed(1), alto: +(100 * bh / uh).toFixed(1), area: +(100 * bw * bh / (uw * uh)).toFixed(1),
    centro: [+(((B.x0 + B.x1) / 2 - (U.x0 + U.x1) / 2)).toFixed(0), +(((B.y0 + B.y1) / 2 - (U.y0 + U.y1) / 2)).toFixed(0)], dentro: B.x0 >= 0 && B.x1 <= innerWidth && B.y0 >= U.y0 && B.y1 <= U.y1,
    tapan, cotas: T.length + "/" + segs.length, letra: fs, choques: ch, totalChoques: ch.texto + ch.nudo + ch.barra + ch.boton };
});
if (import.meta.url === (await import("node:url")).pathToFileURL(process.argv[1]).href) {
  const filas = [];
  for (const [W, H] of [[412, 915], [915, 412]]) {
    const A = await abrir({ W, H, movil: true }); const p = A.p;
    await p.evaluate(() => window.__hekatanModoRevit.crearRejilla("3x5", "0", "2x3", {})); await w(4000);
    const m1 = await medir(p); filas.push(["crear", m1]); await p.screenshot({ path: `${OUT}/enc_${W}_1crear.png` });
    // EDITAR: luz B-C 5 → 6 (como la Fase 2, por la API de la cota: designar viga y escribir)
    await p.evaluate(() => { const P = window.__hekatanDrawingPoints; const v = P.rawVal.map((q) => q[0] >= 10 - 1e-6 ? [q[0] + 1, q[1], q[2]] : q); window.__hekatanPushUndo?.(); P.val = v; window.__hekatanRebuild?.(); });
    await w(3000); const m2 = await medir(p); filas.push(["editar", m2]); await p.screenshot({ path: `${OUT}/enc_${W}_2editar.png` });
    // GIRAR: el mismo modelo con la pantalla al revés
    await p.setViewport({ width: H, height: W, isMobile: true, hasTouch: true, deviceScaleFactor: 1 }); await p.evaluate(() => window.dispatchEvent(new Event("orientationchange"))); await w(3500);
    const m3 = await medir(p); filas.push(["girar", m3]); await p.screenshot({ path: `${OUT}/enc_${W}_3girar.png` });
    if (A.err.length) console.log("errores:", A.err.slice(0, 3));
    await A.cerrar();
  }
  for (const [f, m] of filas) console.log(f.padEnd(7), JSON.stringify(m));
}
