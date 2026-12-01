// FASE 3 · DIBUJO RÁPIDO SOBRE LOS EJES (ETABS Quick Draw / Revit «On Grids») — PC, 1-dic-2026.
// Jorge: «cuando tengo una grilla, al pasar el cursor automáticamente se crean frames».
// Pórtico 3×2 vanos (5 m × 4 m), 1 nivel de 3 m: columnas en los 12 cruces y vigas en los 17 tramos.
//   ANTES  (punto a punto, «⚡ Rápido» apagado): clic en cada cruce + cadenas de vigas con Esc.
//   AHORA  (rápido): Columna + ventana, Viga + ventana.
// Y además: hover resalta el tramo (banda + fantasma + cota), clic = 1 viga, 2º clic = no duplica, Ctrl+Z la quita,
// losa por paño y por ventana, muro por tramo, «Todos los ejes», y lo mismo en la iso 3D.
//   node tests/fase3_ejes/ejes_pc.mjs [carpeta_png]
import { abrir, w } from "../fase1/lib.mjs";
import { pantalla, medio } from "../fase2/lib2.mjs";
const OUT = process.argv[2] || "tests/fase3_ejes";
const filas = []; const ok = (c, t) => { filas.push(`${c ? "✓" : "✗"} ${t}`); return c; };
const cuenta = (p) => p.evaluate(() => { const W = window, P = W.__hekatanDrawingPoints.rawVal, L = W.__hekatanDrawingPolylines.rawVal, A = new Set(W.__hekatanDrawingAreas?.rawVal ?? []);
  let col = 0, vig = 0, los = 0, mur = 0;
  L.forEach((l, i) => { if (!l || l.length < 2) return;
    if (A.has(i)) { const zs = new Set(l.map((j) => P[j][2])); if (zs.size > 1) mur++; else los++; return; }
    for (let s = 0; s + 1 < l.length; s++) { const a = P[l[s]], b = P[l[s + 1]]; if (Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6) col++; else vig++; } });
  return { col, vig, los, mur, undo: W.__hekatanUndoInfo?.() }; });
const msg = (p) => p.evaluate(() => document.querySelector("#hk-revit .rv-msg")?.textContent ?? "");
const rejilla = async (p) => { await p.evaluate(() => window.__hekatanModoRevit.crearRejilla("3x5", "2x4", "1x3", { estructura: false })); await w(1800);
  await p.evaluate(() => window.__hekatanModoRevit.activarNivel(3)); await w(900); };
const herr = async (A, h) => A.clic(`#hk-revit .rv-b[data-rv="${h}"]`, h);
// ventana con el ratón: de (x0,y0) a (x1,y1) en coordenadas del modelo (z = 3)
const ventana = async (A, a, b, nota) => { const p = A.p; const P0 = await pantalla(p, a), P1 = await pantalla(p, b);
  await p.mouse.move(P0.x, P0.y); await p.mouse.down(); for (let k = 1; k <= 8; k++) { await p.mouse.move(P0.x + (P1.x - P0.x) * k / 8, P0.y + (P1.y - P0.y) * k / 8); await w(30); }
  if (nota) await w(200);
  const foto = nota ? await p.screenshot({ path: `${OUT}/${nota}.png` }) : null;
  await p.mouse.up(); A.log.push("arrastre ventana"); await w(700); return foto; };
const xs = [0, 5, 10, 15], ys = [0, 4, 8];

// ── 1) ANTES: punto a punto ───────────────────────────────────────────────
{
  const A = await abrir(); const p = A.p; await rejilla(p);
  await p.evaluate(() => window.__hekatanModoRevit.rapido(false));
  const n0 = A.n;
  await herr(A, "columna");
  for (const x of xs) for (const y of ys) { const s = await pantalla(p, [x, y, 3]); await A.clicXY(Math.round(s.x), Math.round(s.y), "cruce"); }
  await herr(A, "viga");
  for (const y of ys) { for (const x of xs) { const s = await pantalla(p, [x, y, 3]); await A.clicXY(Math.round(s.x), Math.round(s.y), "cruce"); } await A.tecla("Escape"); }
  for (const x of xs) { for (const y of ys) { const s = await pantalla(p, [x, y, 3]); await A.clicXY(Math.round(s.x), Math.round(s.y), "cruce"); } await A.tecla("Escape"); }
  const c = await cuenta(p);
  ok(c.col === 12 && c.vig === 17, `ANTES (punto a punto): ${c.col} columnas + ${c.vig} vigas en ${A.n - n0} acciones`);
  filas.antes = A.n - n0;
  await p.evaluate(() => window.__hekatanModoRevit.rapido(true));
  await A.cerrar();
}

// ── 2) AHORA: rápido sobre los ejes ──────────────────────────────────────
const A = await abrir(); const p = A.p; await rejilla(p);
await p.evaluate(() => window.__hekatanModoRevit.rapido(true));
{
  const n0 = A.n; let ext = 0;
  await herr(A, "columna"); await ventana(A, [-0.9, -0.9, 3], [15.9, 8.9, 3], "f3_01_ventana_columnas"); ext++;
  await herr(A, "viga"); await ventana(A, [-0.9, -0.9, 3], [15.9, 8.9, 3], "f3_02_ventana_vigas"); ext++;
  const c = await cuenta(p);
  ok(c.col === 12 && c.vig === 17, `AHORA (ventana): ${c.col} columnas + ${c.vig} vigas en ${A.n - n0 + ext} acciones (antes ${filas.antes})`);
  await p.screenshot({ path: `${OUT}/f3_03_resultado_portico.png` });
  // Ctrl+Z deshace la ventana de vigas ENTERA (un paso) y Ctrl+Y la repone
  await p.evaluate(() => document.getElementById("hk3-cmd-input")?.focus()); await A.combo("Control", "z"); await w(700);
  const cz = await cuenta(p); await A.combo("Control", "y"); await w(700); const cy = await cuenta(p);
  ok(cz.vig === 0 && cz.col === 12 && cy.vig === 17, `Ctrl+Z quita las 17 vigas de la ventana en un paso (${cz.vig}) y Ctrl+Y las repone (${cy.vig})`);
  // ventana otra vez: no duplica
  await ventana(A, [-0.9, -0.9, 3], [15.9, 8.9, 3]);
  const c2 = await cuenta(p); ok(c2.vig === 17, `2ª ventana sobre lo mismo: no duplica (${c2.vig} vigas) · «${(await msg(p)).slice(0, 70)}»`);
}

// ── 3) HOVER + clic en un tramo (lienzo nuevo) ───────────────────────────
await p.evaluate(() => { const W = window; W.__hekatanDrawingPoints.val = []; W.__hekatanDrawingPolylines.val = [[]]; if (W.__hekatanDrawingAreas) W.__hekatanDrawingAreas.val = []; W.__hekatanRebuild?.(); });
await w(800); await p.evaluate(() => window.__hekatanModoRevit.activarNivel(3)); await w(700);
await herr(A, "viga");
{
  const m = await medio(p, [5, 4, 3], [10, 4, 3]);
  await p.mouse.move(m.x - 30, m.y + 2); await w(80); await p.mouse.move(m.x, m.y + 3); await w(400);
  const t = await msg(p); const cotas = await p.evaluate(() => [...document.querySelectorAll("#hk-revit .rv-cota-t")].map((e) => e.textContent));
  const fant = await p.evaluate(() => { const el = document.getElementById("viewer"); const g = el.__ctx.scene.getObjectByName("hk-revit-fantasma"); return g ? g.children.length : 0; });
  ok(/tramo B–C del eje 2/.test(t) && cotas.includes("5.00") && fant >= 2, `hover resalta el tramo: «${t.slice(0, 60)}», cota ${cotas.join(",")}, ${fant} objetos fantasma`);
  await p.screenshot({ path: `${OUT}/f3_04_hover_tramo.png` });
  const u0 = await cuenta(p);
  await A.clicXY(m.x, m.y + 3, "tramo B–C"); await w(500);
  const c1 = await cuenta(p); ok(c1.vig === 1, `UN clic = UNA viga del tramo (${c1.vig})`);
  await p.mouse.move(m.x + 1, m.y + 3); await w(400); await p.screenshot({ path: `${OUT}/f3_05_tramo_ya_existe.png` });
  ok(/no se duplica/.test(await msg(p)), "hover sobre la viga existente: rojo, «no se duplica»");
  await A.clicXY(m.x, m.y + 3, "otra vez"); await w(500);
  const c2 = await cuenta(p); ok(c2.vig === 1, `2º clic en el mismo tramo no duplica (${c2.vig})`);
  await p.evaluate(() => document.getElementById("hk3-cmd-input")?.focus()); await A.combo("Control", "z"); await w(700);
  const c3 = await cuenta(p); ok(c3.vig === 0, `Ctrl+Z quita la viga del clic (${c3.vig}; undo ${JSON.stringify(u0.undo)} → ${JSON.stringify(c3.undo)})`);
  // junto a un CRUCE sigue la cadena de siempre (clic-clic)
  const s1 = await pantalla(p, [0, 0, 3]), s2 = await pantalla(p, [5, 0, 3]);
  await A.clicXY(Math.round(s1.x), Math.round(s1.y), "cruce A1"); await A.clicXY(Math.round(s2.x), Math.round(s2.y), "cruce B1"); await A.tecla("Escape");
  const c4 = await cuenta(p); ok(c4.vig === 1, `clic-clic entre cruces (cadena) sigue funcionando (${c4.vig})`);
}
// «Todos los ejes»
await A.clic('#hk-revit .rv-op button[data-rv-todos]', "Todos los ejes"); await w(600);
{ const c = await cuenta(p); ok(c.vig === 17, `«Todos los ejes» (Viga): 17 vigas, sin duplicar la que había (${c.vig})`); }
await herr(A, "columna"); await A.clic('#hk-revit .rv-op button[data-rv-todos]', "Todos los ejes"); await w(600);
{ const c = await cuenta(p); ok(c.col === 12, `«Todos los ejes» (Columna): 12 columnas (${c.col})`); }
// hover de columna
{ const s = await pantalla(p, [10, 8, 3]); await p.mouse.move(s.x + 3, s.y - 2); await w(400); ok(/cruce C-3/.test(await msg(p)), `hover de columna en el cruce: «${(await msg(p)).slice(0, 50)}»`); }
// LOSA: hover y clic en un paño, luego ventana con el resto
await herr(A, "losa");
{
  const m = await medio(p, [0, 0, 3], [5, 4, 3]); await p.mouse.move(m.x, m.y); await w(400);
  await p.screenshot({ path: `${OUT}/f3_06_hover_losa.png` });
  ok(/paño AB-12/.test(await msg(p)), `hover de losa: «${(await msg(p)).slice(0, 60)}»`);
  await A.clicXY(m.x, m.y, "paño"); await w(500);
  let c = await cuenta(p); ok(c.los === 1, `clic en el paño = 1 losa (${c.los})`);
  await ventana(A, [-0.9, -0.9, 3], [15.9, 8.9, 3], "f3_07_ventana_losas");
  c = await cuenta(p); ok(c.los === 6, `ventana de losas: 6 paños, sin duplicar (${c.los})`);
}
// MURO por tramo
await herr(A, "muro");
{ const m = await medio(p, [0, 0, 3], [0, 4, 3]); await p.mouse.move(m.x + 2, m.y); await w(400); await p.screenshot({ path: `${OUT}/f3_08_hover_muro.png` });
  await A.clicXY(m.x + 2, m.y, "muro tramo"); await w(500); const c = await cuenta(p); ok(c.mur === 1, `clic en un tramo = 1 muro de 0 a 3 m (${c.mur})`); }
// ISO 3D: un nivel nuevo arriba y vigas por tramo en la iso
await p.evaluate(() => { window.__hekatanModoRevit.nuevoNivel(3); }); await w(800);
await p.evaluate(() => { window.__hekatanModoRevit.ver3D(); }); await w(900);
await p.evaluate(() => window.__hekatanModoRevit.ponerPlano3D(6)); await w(600);
await herr(A, "viga");
{
  const m = await medio(p, [5, 8, 6], [10, 8, 6]); await p.mouse.move(m.x - 20, m.y); await w(60); await p.mouse.move(m.x, m.y + 1); await w(400);
  await p.screenshot({ path: `${OUT}/f3_09_iso_hover.png` });
  const t = await msg(p); ok(/tramo B–C del eje 3/.test(t), `iso 3D: hover resalta el tramo en z=6 «${t.slice(0, 50)}»`);
  await A.clicXY(m.x, m.y + 1, "iso tramo"); await w(500);
  const z6 = await p.evaluate(() => { const P = window.__hekatanDrawingPoints.rawVal; return window.__hekatanDrawingPolylines.rawVal.filter((l) => l.length === 2 && P[l[0]][2] === 6 && P[l[1]][2] === 6).length; });
  ok(z6 === 1, `iso 3D: clic = viga en z = 6 (${z6})`);
  // en la iso la ventana se arrastra en PANTALLA: su caja tiene que encerrar las cuatro esquinas proyectadas
  await herr(A, "columna");
  { const E = await Promise.all([[-0.6, -0.6], [15.6, -0.6], [15.6, 8.6], [-0.6, 8.6]].map(([x, y]) => pantalla(p, [x, y, 6])));
    const X0 = Math.min(...E.map((e) => e.x)), X1 = Math.max(...E.map((e) => e.x)), Y0 = Math.min(...E.map((e) => e.y)), Y1 = Math.max(...E.map((e) => e.y));
    await p.mouse.move(X0, Y0); await p.mouse.down(); for (let k = 1; k <= 8; k++) { await p.mouse.move(X0 + (X1 - X0) * k / 8, Y0 + (Y1 - Y0) * k / 8); await w(30); }
    await w(200); await p.screenshot({ path: `${OUT}/f3_10_iso_ventana_columnas.png` }); await p.mouse.up(); await w(700); }
  const c = await cuenta(p); ok(c.col === 24, `iso 3D: ventana de columnas del nivel 6 (${c.col} en total)`);
  await A.foto(`${OUT}/f3_11_iso_resultado.png`);
}
console.log(filas.join("\n"));
console.log(`\nCLICS pórtico 3×2, 1 nivel (12 columnas + 17 vigas): ANTES ${filas.antes} · AHORA 4 (ETABS Quick Draw ≈ 4)`);
if (A.err.length) console.log("errores:", A.err.slice(0, 5));
await A.cerrar();
process.exit(filas.some((f) => f.startsWith("✗")) || A.err.length ? 1 : 0);
