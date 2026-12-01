// Utilidades de las pruebas de la Fase 1 de dibujo (1-dic-2026): abrir el lienzo, contar acciones REALES
// (clic de ratón / tecla / dato tecleado, igual que la auditoría) y medir el modelo.
import puppeteer from "puppeteer";
import fs from "fs";
import { execFileSync } from "child_process";
export const URL = (process.env.HK_URL || "http://localhost:4600/workspace/?t=new-blank") + (process.env.HK_CURSOR ? "&cursor=1" : "");
export const w = (ms) => new Promise((r) => setTimeout(r, ms));
export async function abrir({ W = 1500, H = 1000, movil = false } = {}) {
  const b = await puppeteer.launch({ headless: "new", channel: "chrome", args: ["--no-sandbox", `--window-size=${W},${H}`], protocolTimeout: 60000 });
  const p = await b.newPage();
  await p.setViewport({ width: W, height: H, isMobile: movil, hasTouch: movil, deviceScaleFactor: 1 });
  const err = []; p.on("pageerror", (e) => err.push(e.message));
  const solves = []; p.on("console", (m) => { const t = m.text(); if (/Solve OK|Solve error|singular/i.test(t)) solves.push(t.slice(0, 160)); });
  await p.goto(URL, { waitUntil: "networkidle2", timeout: 180000 });
  await p.waitForFunction(() => !!window.__hekatanModoRevit && !!window.__hekatanDrawingPoints, { timeout: 120000 });
  await w(2500);
  let n = 0; const log = []; let rec = null;
  const A = {
    get n() { return n; }, log, err, p, b, solves,
    async clic(sel, nota) { const e = await p.waitForSelector(sel, { visible: true, timeout: 15000 }); await e.click(); n++; log.push("clic " + (nota || sel)); await w(250); },
    async clicXY(x, y, nota) { await p.mouse.click(x, y); n++; log.push(`clic ${nota || ""} (${x},${y})`); await w(250); },
    async tecla(k, nota) { await p.keyboard.press(k); n++; log.push("tecla " + k + (nota ? " " + nota : "")); await w(200); },
    async combo(mod, k) { await p.keyboard.down(mod); await p.keyboard.press(k); await p.keyboard.up(mod); n++; log.push(`tecla ${mod}+${k}`); await w(250); },
    async dato(t) { await p.keyboard.type(t, { delay: 15 }); n++; log.push(`dato «${t}»`); await w(150); },
    async modelo() { return p.evaluate(() => { const W = window; const P = W.__hekatanDrawingPoints.rawVal, L = W.__hekatanDrawingPolylines.rawVal.filter((q) => q.length >= 2), A = W.__hekatanDrawingAreas?.rawVal ?? [];
      return { nudos: P.length, lineas: L.length - A.length, areas: A.length, apoyos: W.__hekatanManualSupports?.size ?? 0, cargasBarra: W.__hekatanManualDistLoads?.size ?? 0, ejes: (W.__hekatanAxisGrids ?? []).length, niveles: (W.__hekatanLevels ?? []).length,
        resuelto: !!W.__hekatanUltimoSolve, undo: W.__hekatanUndoInfo?.() }; }); },
    async foto(ruta) { await p.mouse.move(5, 500); await w(300); await p.screenshot({ path: ruta }); },
    async cerrar() { await b.close(); },
    // GRABAR: capturas seguidas con su hora → mp4 (ffmpeg, concat con duraciones reales) + fotogramas PNG
    grabar(dir) { fs.mkdirSync(dir, { recursive: true }); rec = { dir, fr: [], on: true };
      (async () => { while (rec?.on) { const t = Date.now(); const f = `${dir}/f_${String(rec.fr.length).padStart(4, "0")}.png`;
        try { await p.screenshot({ path: f }); rec.fr.push({ f, t }); } catch { break; } await w(120); } })(); },
    async parar(mp4) { if (!rec) return; rec.on = false; await w(600); const R = rec; rec = null; if (!R.fr.length) return;
      const NL = String.fromCharCode(10);
      const lista = R.fr.map((q, i) => "file '" + q.f.split("/").pop() + "'" + NL + "duration " + ((((R.fr[i + 1]?.t ?? q.t + 1500) - q.t) / 1000).toFixed(3))).join(NL) + NL + "file '" + R.fr[R.fr.length - 1].f.split("/").pop() + "'" + NL;
      fs.writeFileSync(`${R.dir}/lista.txt`, lista);
      execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", `${R.dir}/lista.txt`, "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p", "-r", "15", "-c:v", "libx264", mp4]);
      return { frames: R.fr.length, mp4 }; },
  };
  await p.evaluate(() => { window.addEventListener("hk:solved", () => { window.__hekatanUltimoSolve = Date.now(); }); });
  return A;
}
