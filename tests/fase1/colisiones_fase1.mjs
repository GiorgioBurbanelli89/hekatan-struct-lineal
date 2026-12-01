// SIN COLISIONES (memoria feedback_struct_sin_colisiones_ui): ningún texto/panel de la Fase 1 pisa un botón o un campo.
// Se mide en 1500×1000 y 412×915 (táctil) con el pórtico creado, el formulario de Rejilla abierto y el panel derecho abierto.
import { abrir, w } from "./lib.mjs";
const OUT = process.argv[2] || ".";
let malos = 0;
for (const [W, H, movil] of [[1500, 1000, false], [412, 915, true]]) {
  const A = await abrir({ W, H, movil });
  await A.p.evaluate(() => window.__hekatanModoRevit.crearRejilla("3x5", "0", "2x3", { q: 10, base: "emp" }));
  await w(1600);
  for (const fase of ["modelo", "rejilla", "panel"]) {
    if (fase === "rejilla") { await A.p.evaluate(() => window.__hekatanModoRevit.abrirEjes()); await w(400); }
    if (fase === "panel") { await A.p.evaluate(() => { window.__hekatanModoRevit.usar("modificar"); const t = [...document.querySelectorAll("button, div")].find((e) => e.textContent.trim() === "⟨" && e.getBoundingClientRect().left > innerWidth - 60); t?.click(); }); await w(900); }
    const r = await A.p.evaluate(() => {
      const vis = (e) => { const q = e.getBoundingClientRect(); const cs = getComputedStyle(e); return q.width > 0 && q.height > 0 && cs.visibility !== "hidden" && cs.display !== "none" && +cs.opacity > 0.05 && q.right > 0 && q.bottom > 0 && q.left < innerWidth && q.top < innerHeight; };
      const textos = [document.getElementById("hk-leyenda-tipos"), document.querySelector("#hk-revit .rv-nav"), document.querySelector("#hk-revit .rv-op"), document.querySelector("#hk-revit .rv-msg"), document.getElementById("hk-tactil-botones"), ...document.querySelectorAll("#hk-revit .rv-cotas > div, #hk-revit .rv-cota-t")].filter((e) => e && vis(e));
      const ctrls = [...document.querySelectorAll("button, .tp-btnv, [role=button], select, input")].filter(vis);
      const choques = [];
      for (const t of textos) { const L = t.getBoundingClientRect();
        // el panel (hk-pane-host) TAPA: si el navegador cae debajo, choque
        const tapa = [...document.querySelectorAll("#hk-pane-host, #hk-properties-pane")].filter(vis);
        for (const e of [...ctrls, ...tapa]) { if (t.contains(e) || e.contains(t)) continue; const q = e.getBoundingClientRect();
          if (q.left < L.right - 1 && L.left < q.right - 1 && q.top < L.bottom - 1 && L.top < q.bottom - 1) {
            // ¿quién está ENCIMA en el centro de la intersección? si es el propio texto/su botón, no estorba
            const cx = (Math.max(q.left, L.left) + Math.min(q.right, L.right)) / 2, cy = (Math.max(q.top, L.top) + Math.min(q.bottom, L.bottom)) / 2;
            choques.push(`${(t.className || t.id)} × ${(e.id || e.className || e.tagName).toString().slice(0, 30)}:${(e.textContent || "").trim().slice(0, 12)} @${Math.round(cx)},${Math.round(cy)}`); } } }
      return { n: textos.length, choques };
    });
    console.log(`${W}×${H} ${fase}: ${r.n} textos · ${r.choques.length ? "✗ " + r.choques.join(" | ") : "✓ sin choques"}`);
    if (r.choques.length) malos++;
    await A.foto(`${OUT}/col_${W}_${fase}.png`);
  }
  if (A.err.length) console.log("errores:", A.err);
  await A.cerrar();
}
process.exit(malos ? 1 : 0);
