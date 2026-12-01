// Secuencia constructiva en la INTERFAZ (PC y celular): abre edificio15_secuencia.heks por enlace, mira el caso
// combinado DEAD_SDL («de una vez») y SECCONS (secuencia constructiva), lee M3 de la viga A-B del piso 15 en el apoyo B
// (lo mismo que dibuja el diagrama y que muestra el cursor) y la combinación U1 = 1.2·SECCONS + 1.6·Live.
//   node tests/secuencia/ui_secuencia.mjs <carpeta_salida> [grabar] [movil]
import puppeteer from "puppeteer";
import fs from "fs";
import { execFileSync } from "child_process";
const OUT = process.argv[2] || "."; const GRABAR = process.argv.includes("grabar"); const MOVIL = process.argv.includes("movil");
const BASE = process.env.HK_BASE || "http://localhost:4600/workspace/";
const w = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(OUT, { recursive: true });
const [W, H] = MOVIL ? [412, 915] : [1500, 1000];
const b = await puppeteer.launch({ headless: "new", channel: "chrome", args: ["--no-sandbox", `--window-size=${W},${H}`], protocolTimeout: 120000 });
const p = await b.newPage();
await p.setViewport({ width: W, height: H, isMobile: MOVIL, hasTouch: MOVIL, deviceScaleFactor: 1 });
await p.evaluateOnNewDocument(() => { try { localStorage.setItem("hk_unitsPreset", "Metric SI"); } catch {} });
const err = []; p.on("pageerror", (e) => err.push(e.message));
p.on("console", (m) => { const t = m.text(); if (/secuencia|Solve error/i.test(t)) console.log("  [consola]", t.slice(0, 160)); });
const heks = BASE.replace(/workspace\/?$/, "") + "edificio15_secuencia.heks";
await p.goto(`${BASE}?heks=${encodeURIComponent(heks)}`, { waitUntil: "networkidle2", timeout: 180000 });
await p.waitForFunction(() => (window.__hekatanStates?.elements?.val?.length ?? 0) > 50 && typeof window.__hekatanElegirCaso === "function", { timeout: 120000 });
await w(3000);

let rec = null;
const grabar = () => { const dir = OUT + "/fotogramas"; fs.mkdirSync(dir, { recursive: true }); rec = { dir, fr: [], on: true };
  (async () => { while (rec?.on) { const t = Date.now(); const f = `${dir}/f_${String(rec.fr.length).padStart(4, "0")}.png`; try { await p.screenshot({ path: f }); rec.fr.push({ f, t }); } catch { break; } await w(110); } })(); };
const parar = async (mp4) => { if (!rec) return; rec.on = false; await w(500); const R = rec; rec = null; const NL = "\n";
  fs.writeFileSync(`${R.dir}/lista.txt`, R.fr.map((q, i) => `file '${q.f.split("/").pop()}'${NL}duration ${(((R.fr[i + 1]?.t ?? q.t + 1500) - q.t) / 1000).toFixed(3)}`).join(NL) + `${NL}file '${R.fr.at(-1).f.split("/").pop()}'${NL}`);
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", `${R.dir}/lista.txt`, "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p", "-r", "15", "-c:v", "libx264", mp4]); return R.fr.length; };
const cartel = (t, color = "#065f46") => p.evaluate((t, color) => { let c = document.getElementById("hk-cartel-prueba"); if (!c) { c = document.createElement("div"); c.id = "hk-cartel-prueba"; c.style.cssText = "position:fixed;left:50%;top:120px;transform:translateX(-50%);z-index:999999;color:#fff;font:700 17px system-ui;padding:8px 16px;border-radius:8px;pointer-events:none;max-width:92vw;text-align:center"; document.body.appendChild(c); } c.style.background = color; c.textContent = t; }, t, color);
// M3 de la viga A-B del piso k en el apoyo B: en el extremo j el diagrama de CSI = +Mz (fuerza de extremo; en i es −Mz)
const leer = (k) => p.evaluate((k) => { const S = window.__hekatanStates, N = S.nodes.val, E = S.elements.val, A = S.analyzeOutputs.val;
  const z = 3 * k; const e = E.findIndex((el) => el.length === 2 && Math.abs(N[el[0]][2] - z) < 1e-6 && Math.abs(N[el[1]][2] - z) < 1e-6 && Math.abs(N[el[0]][0]) < 1e-6);
  const m = A?.bendingsZ?.get?.(e); const info = window.__hekatanSecuenciaInfo;
  return { e, Mj: m ? m[1] : null, etapas: info?.etapas?.length ?? 0, caso: window.__hekatanActiveCase }; }, k);
// cámara de frente (plano XZ) mirando la cota zc
const camara = (zc, dist) => p.evaluate((zc, dist) => { const el = [...document.querySelectorAll("*")].find((e) => e.__ctx); const c = el.__ctx;
  c.controls.target.set(6, 0, zc); c.camera.position.set(6, -dist, zc); c.camera.up.set(0, 0, 1); if (c.camera.zoom !== undefined && c.camera.isOrthographicCamera) { c.camera.zoom = 45 / dist; c.camera.updateProjectionMatrix(); }
  c.controls.update(); c.render?.(); }, zc, dist);
const pantalla = (xyz) => p.evaluate((q) => { const el = [...document.querySelectorAll("*")].find((e) => e.__ctx); const c = el.__ctx, cv = el.querySelector("canvas");
  const r = cv.getBoundingClientRect(); const v = new c.camera.position.constructor(q[0], q[1], q[2]).project(c.camera); return { x: r.left + (v.x + 1) / 2 * r.width, y: r.top + (1 - v.y) / 2 * r.height }; }, xyz);
const elegir = async (nombre) => { await p.evaluate((n) => window.__hekatanElegirCaso(n), nombre); await w(2500);
  await p.evaluate(() => { const s = window.__hekatanSettings?.(); if (s?.frameResults) s.frameResults.val = "bendingsZ"; if (s?.deformedShape) s.deformedShape.val = false; if (s?.loads) s.loads.val = false; }); await w(800); };

const filas = [];
await p.evaluate(() => { const s = window.__hekatanSettings?.(); if (s?.frameResults) s.frameResults.val = "bendingsZ"; if (s?.loads) s.loads.val = false; });
await camara(22.5, 60); await w(800);
if (GRABAR) grabar();
await cartel("Pórtico de 15 pisos: muro A · columna chica B · columna C — carga muerta (Dead + SDL)"); await w(2500);

await cartel("«De una vez»: toda la carga sobre el edificio entero (combinación DEAD_SDL)", "#9a3412");
await elegir("DEAD_SDL"); const r1 = await leer(15);
await w(1500);
await camara(40.5, 24); await w(900);
let q = await pantalla([5.4, 0, 45]); await p.mouse.move(q.x, q.y); await w(400); await p.mouse.move(q.x + 2, q.y + 1);
await cartel(`Piso 15, apoyo B: M3 = ${r1.Mj.toFixed(2)} kN·m  →  POSITIVO (invertido)`, "#9a3412"); await w(3500);
await p.screenshot({ path: `${OUT}/01_de_una_vez_piso15.png` });

await camara(22.5, 60); await w(600);
await cartel("Secuencia constructiva (auto): un piso por etapa, cada viga nace sin esfuerzo (caso SECCONS)", "#1d4ed8");
await elegir("SECCONS"); const r2 = await leer(15);
await w(1500);
await camara(40.5, 24); await w(900);
q = await pantalla([5.4, 0, 45]); await p.mouse.move(q.x, q.y); await w(400); await p.mouse.move(q.x + 2, q.y + 1);
await cartel(`Piso 15, apoyo B: M3 = ${r2.Mj.toFixed(2)} kN·m  →  negativo, como debe ser (= ETABS)`, "#1d4ed8"); await w(3500);
await p.screenshot({ path: `${OUT}/02_secuencia_piso15.png` });

await camara(22.5, 60); await w(600);
await elegir("U1"); const r3 = await leer(15);
await cartel(`Combinación U1 = 1.2·SECCONS + 1.6·Live: M3 = ${r3.Mj.toFixed(2)} kN·m (la secuencia entra al diseño)`, "#6d28d9"); await w(3000);
await p.screenshot({ path: `${OUT}/03_combo_U1.png` });
if (GRABAR) console.log("fotogramas:", await parar(`${OUT}/secuencia_constructiva${MOVIL ? "_movil" : ""}.mp4`));

// referencias (juez propio = ETABS 22): M_B piso 15  de una vez −(−26.8699)… en convención de diagrama: +26.8699 / −101.1184
filas.push(["de una vez, piso 15, M3 en B (diagrama)", r1.Mj, 26.8699]);
filas.push(["secuencial, piso 15, M3 en B (diagrama)", r2.Mj, -101.1184]);
filas.push(["U1 = 1.2 SC + 1.6 L, piso 15 (diagrama)", r3.Mj, -1.2 * 101.1184 + 1.6 * 7.8479]);
for (const [que, v, ref] of filas) console.log(`${ref === null || Math.abs(v - ref) < 1e-3 ? "ok  " : "MAL "} ${que}: ${v?.toFixed(4)}${ref !== null ? " / ref (ETABS) " + ref.toFixed(4) : ""}`);
console.log("etapas:", r2.etapas, "· errores de página:", err.length, err.slice(0, 3));
await b.close();
