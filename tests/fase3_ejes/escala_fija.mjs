// ESCALA Y COLORES FIJOS (Jorge, 1-dic-2026: «al cambiar la carga siempre debe haber cambio visual, no solo de números»).
// Placa delgada: q 5 → 10 kN/m² con el parámetro. Con «Escala fija» y «Colores fijos» (defecto): la escala de la deformada
// NO cambia (→ dibujada ×2), la leyenda NO cambia y los colores se intensifican (escalares medios suben). «Reajustar» vuelve
// a autoescalar (leyenda ×2). PNG antes/después.   node tests/fase3_ejes/escala_fija.mjs [carpeta]
import puppeteer from "puppeteer";
const OUT = process.argv[2] || "tests/fase3_ejes";
const URL = (process.env.HK_URL || "http://localhost:4600/workspace/") + "?t=plate-thin";
const w = (ms) => new Promise((r) => setTimeout(r, ms));
const b = await puppeteer.launch({ headless: "new", channel: "chrome", args: ["--no-sandbox"] });
const p = await b.newPage(); const err = []; p.on("pageerror", (e) => err.push(e.message));
await p.setViewport({ width: 1400, height: 900 });
await p.goto(URL, { waitUntil: "networkidle2", timeout: 180000 });
await p.waitForFunction(() => !!window.__hekatanSetParam && !!document.querySelector("canvas"), { timeout: 120000 }); await w(4000);
const leer = () => p.evaluate(() => { const el = [...document.querySelectorAll("*")].find((e) => e.__settings); const s = el.__settings, c = el.__ctx;
  let cm = null; c.scene.traverse((o) => { if (!cm && o.geometry?.attributes?.scalar && o.visible) cm = o; });
  const sc = cm ? [...cm.geometry.attributes.scalar.array].filter((v) => v >= 0) : [];
  const ley = [...document.querySelectorAll("#legend *")].map((e) => e.childElementCount === 0 ? e.textContent.trim() : "").filter((t) => /\d/.test(t));
  let uz = 0; window.__hekatanStates?.deformOutputs?.val?.deformations?.forEach?.((d) => { uz = Math.max(uz, Math.abs(d[2])); });
  return { escala: s.deformScale.val, escalaZ: s.deformScaleZ.val, leyenda: ley.slice(0, 3).join(" "), medio: sc.length ? sc.reduce((a, v) => a + v, 0) / sc.length : NaN, uz }; });
const filas = []; const ok = (c, t) => { filas.push(`${c ? "✓" : "✗"} ${t}`); return c; };
const a = await leer(); await p.screenshot({ path: `${OUT}/f3_escala_antes_q5.png` });
await p.evaluate(() => window.__hekatanSetParam("q", 10)); await w(3000);
const d = await leer(); await p.screenshot({ path: `${OUT}/f3_escala_despues_q10.png` });
ok(a.escala === d.escala && [1, 2, 5].includes(+String(a.escala / 10 ** Math.floor(Math.log10(a.escala))).slice(0, 1)), `escala de la deformada fija y redonda: ${a.escala} → ${d.escala}`);
ok(a.leyenda && a.leyenda === d.leyenda, `misma leyenda: «${a.leyenda}» → «${d.leyenda}»`);
ok(d.medio > a.medio * 1.3, `colores más intensos: escalar medio ${a.medio.toFixed(3)} → ${d.medio.toFixed(3)}`);
await p.evaluate(() => window.dispatchEvent(new CustomEvent("hk:reajustar-escala"))); await w(1500);
const r = await p.evaluate(() => window.__hekatanRebuild?.()); await w(2500);
const z = await leer(); await p.screenshot({ path: `${OUT}/f3_escala_reajustada.png` });
ok(z.leyenda !== d.leyenda && Math.abs(z.medio - a.medio) < 0.05, `«Reajustar»: leyenda nueva «${z.leyenda}», escala ${z.escala}, colores como al principio (${z.medio.toFixed(3)})`);
console.log(filas.join("\n")); console.log(JSON.stringify({ a, d, z })); if (err.length) console.log("errores:", err.slice(0, 4));
await b.close(); process.exit(filas.some((f) => f.startsWith("✗")) || err.length ? 1 : 0);
