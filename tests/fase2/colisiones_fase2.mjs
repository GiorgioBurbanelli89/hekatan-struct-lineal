// SIN COLISIONES de lo nuevo de la Fase 2 (cotas temporales, panel/hoja de propiedades, menú de un toque, ↩ ↪) contra botones,
// campos y paneles, en 1500×1000 y 412×915 (táctil). Memoria feedback_struct_sin_colisiones_ui.
import { abrir, w, medio } from "./lib2.mjs";
const OUT = process.argv[2] || "C:/Users/j-b-j/AppData/Local/Temp/claude/7a537ee28ba80366/0b092202-5a0c-492c-a114-c8afa400080c/scratchpad";
let malos = 0;
for (const [W, H, movil] of [[1500, 1000, false], [412, 915, true]]) {
  const A = await abrir({ W, H, movil }); const p = A.p;
  await p.evaluate(() => window.__hekatanModoRevit.crearRejilla("3x5", "0", "2x3", {})); await w(2500);
  const casos = [
    ["viga", async () => { const m = await medio(p, [5, 0, 3], [10, 0, 3]); if (movil) { const cdp = await p.target().createCDPSession(); const t = (type, pts) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: pts }); await t("touchStart", [{ x: m.x, y: m.y, id: 1, radiusX: 8, radiusY: 8, force: 1 }]); await w(60); await t("touchEnd", []); } else await p.mouse.click(m.x, m.y); }],
    ["columna", async () => { await p.evaluate(() => window.__hekatanSelectIds(["seg:2:0"])); }],
    ["nudo", async () => { await p.evaluate(() => window.__hekatanSelectIds(["pt:5"])); }],
    ["todo", async () => { await p.evaluate(() => window.__hekatanSelectIds(window.__hekatanDrawingPolylines.rawVal.map((q, i) => q.length >= 2 ? "seg:" + i + ":0" : null).filter(Boolean))); }],
    ["menú", async () => { const m = await medio(p, [5, 0, 3], [10, 0, 3]); await p.evaluate((m) => window.__hkEditar.menu(m.x, m.y), m); }],
  ];
  for (const [nom, fn] of casos) {
    await p.evaluate(() => { window.__hekatanClearSelection(); document.getElementById("hk-ed-menu").style.display = "none"; }); await w(300);
    await fn(); await w(900);
    const r = await p.evaluate(() => {
      const vis = (e) => { const q = e.getBoundingClientRect(); const cs = getComputedStyle(e); return q.width > 0 && q.height > 0 && cs.visibility !== "hidden" && cs.display !== "none" && +cs.opacity > 0.05 && q.right > 0 && q.bottom > 0 && q.left < innerWidth && q.top < innerHeight; };
      const mios = [...document.querySelectorAll(".hk-ed-cota, #hk-ed-props, #hk-ed-menu, #hk-ed-pista")].filter(vis);
      const ctrls = [...document.querySelectorAll("button, .tp-btnv, [role=button], select, input, #hk-revit .rv-nav, #hk3-cmdline, #hk-cad-status, #hk-leyenda-tipos")].filter(vis);
      const choques = [];
      for (const t of mios) { const L = t.getBoundingClientRect();
        for (const e of ctrls) { if (t.contains(e) || e.contains(t) || e.classList.contains("hk-ed-cota")) continue; const q = e.getBoundingClientRect();
          if (q.left < L.right - 1 && L.left < q.right - 1 && q.top < L.bottom - 1 && L.top < q.bottom - 1) {
            // el MENÚ es una ventana flotante temporal: puede pasar por encima de algo (como el de ETABS) siempre que quede ENCIMA
            const cx = (Math.max(q.left, L.left) + Math.min(q.right, L.right)) / 2, cy = (Math.max(q.top, L.top) + Math.min(q.bottom, L.bottom)) / 2;
            const arriba = document.elementFromPoint(cx, cy); if (t.id === "hk-ed-menu" && t.contains(arriba)) continue;
            choques.push(`${t.id || t.className} × ${(e.id || e.className || e.tagName).toString().slice(0, 28)}:${(e.textContent || e.value || "").trim().slice(0, 10)} @${Math.round(cx)},${Math.round(cy)}`); } } }
      return { n: mios.length, choques };
    });
    console.log(`${W}×${H} ${nom}: ${r.n} elementos nuevos · ${r.choques.length ? "✗ " + r.choques.join(" | ") : "✓ sin choques"}`);
    if (r.choques.length) malos++;
    await p.screenshot({ path: `${OUT}/col2_${W}_${nom}.png` });
  }
  if (A.err.length) console.log("errores:", A.err);
  await A.cerrar();
}
process.exit(malos ? 1 : 0);
