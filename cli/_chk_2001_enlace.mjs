// Abre el modelo compartido 2-001 (?m=<id>) y lee lo que resolvió la app: M11/M22/M12 por área + captura.
//   node cli/_chk_2001_enlace.mjs <url-base-workspace> <id> <png>
import puppeteer from "puppeteer";
const [B, id, png] = process.argv.slice(2);
const nav = await puppeteer.launch({ headless: "new", executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe", args: ["--no-sandbox", "--enable-unsafe-swiftshader", "--use-angle=swiftshader", "--enable-webgl"], defaultViewport: { width: 1600, height: 900 } });
const p = await nav.newPage(); const e = []; p.on("pageerror", (x) => e.push(x.message));
await p.goto(`${B}?m=${id}`, { waitUntil: "domcontentloaded", timeout: 120000 }).catch(() => {});
await new Promise((r) => setTimeout(r, 20000));
const r = await p.evaluate(() => {
  const s = window.__hekatanStates, a = s?.analyzeOutputs?.val ?? {}, d = s?.deformOutputs?.val?.deformations;
  const el = s?.elements?.val ?? [];
  return { nudos: s?.nodes?.val?.length, elementos: el.length,
    areas: el.map((_, i) => [a.bendingXXcentro?.get?.(i), a.bendingYYcentro?.get?.(i), a.bendingXYcentro?.get?.(i)]),
    uz: d ? [...d.values()].map((u) => u[2]) : null };
});
console.log(JSON.stringify(r), "errores:", e.length, e.slice(0, 3));
await p.screenshot({ path: png }); await nav.close();
