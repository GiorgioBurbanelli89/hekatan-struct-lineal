// Catálogo «✅ Verificación SAP2000» en el deploy (o en local): el selector lo muestra, cada entrada abre y
// resuelve sin errores, «🔎 Buscar» encuentra «2-001», ?t=2-001 abre el ejemplo, y la malla ON/OFF se ve.
//   node cli/check_catalogo_sap2000.mjs [base]     (base por defecto: el deploy público)
// PNG en cli/shots/sap_verif/catalogo/ — MIRARLOS.
import puppeteer from "puppeteer";
import { mkdirSync } from "node:fs";
const BASE = process.argv[2] || "https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/";
const OUT = "cli/shots/sap_verif/catalogo";
mkdirSync(OUT, { recursive: true });
const IDS = ["macneal-harder-1985-patch-test", "macneal-harder-1985-placa-rectangular", "sap2000-2-007-hemisferio", "roark-young-1975-placa-anular"];
const nav = await puppeteer.launch({ headless: "new", executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe", args: ["--no-sandbox", "--enable-unsafe-swiftshader", "--use-angle=swiftshader"] });
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
async function abrir(q) {
  const p = await nav.newPage(); await p.setViewport({ width: 1500, height: 950 });
  const errs = [], logs = [];
  p.on("pageerror", (e) => errs.push(String(e.message).slice(0, 200)));
  p.on("console", (m) => { const t = m.text(); if (m.type() === "error") errs.push("console: " + t.slice(0, 200)); if (t.startsWith("[SAP")) logs.push(t); });
  await p.goto(BASE + q + (q.includes("?") ? "&" : "?") + "nocache=" + Date.now(), { waitUntil: "networkidle2", timeout: 120000 });
  await espera(6000);
  return { p, errs, logs };
}
const res = [];
// 1) cada entrada del catálogo + malla ON y OFF
for (const id of IDS) {
  const { p, errs, logs } = await abrir(`?t=${id}`);
  const info = await p.evaluate(() => ({
    ejemplo: [...document.querySelectorAll(".tp-lblv")].find((e) => e.querySelector(".tp-lblv_l")?.textContent.trim() === "Ejemplo")?.querySelector("select")?.selectedOptions?.[0]?.textContent?.trim(),
    categorias: [...document.querySelectorAll(".tp-lblv")].find((e) => e.querySelector(".tp-lblv_l")?.textContent.trim() === "Categoría")?.querySelector("select") ? [...[...document.querySelectorAll(".tp-lblv")].find((e) => e.querySelector(".tp-lblv_l")?.textContent.trim() === "Categoría").querySelectorAll("option")].map((o) => o.textContent.trim()).filter((t) => /SAP2000/.test(t)) : [],
    malla: (window).__hekatanMallaOn?.(),
    boton: document.querySelector("#hk-btn-malla")?.textContent?.trim(),
    barra: document.querySelector("#hk-malla-btn")?.textContent?.trim() + " en " + document.querySelector("#hk-malla-btn")?.parentElement?.className,
    nNodos: (window).__hekatanStates?.nodes?.rawVal?.length,
  }));
  await p.screenshot({ path: `${OUT}/${id}_malla_on.png` });
  // el botón de la barra de arriba (siempre a la vista); el del panel dice lo mismo
  const rect = await p.evaluate(() => { const r = document.querySelector("#hk-malla-btn")?.getBoundingClientRect(); return r ? [r.x, r.y, r.width, r.height] : null; });
  if (rect) await p.mouse.click(rect[0] + rect[2] / 2, rect[1] + rect[3] / 2);
  await espera(800);
  const off = await p.evaluate(() => ({ malla: (window).__hekatanMallaOn?.(), boton: document.querySelector("#hk-btn-malla")?.textContent?.trim(), barra: document.querySelector("#hk-malla-btn")?.textContent?.trim() }));
  await p.screenshot({ path: `${OUT}/${id}_malla_off.png` });
  res.push({ id, errores: errs, log: logs.slice(-2), ...info, despuesDelClic: off });
  await p.close();
}
// 2) alias ?t=2-001 y 3) Buscar «2-007»
{
  const { p, errs } = await abrir("?t=2-001");
  const ej = await p.evaluate(() => [...document.querySelectorAll(".tp-lblv")].find((e) => e.querySelector(".tp-lblv_l")?.textContent.trim() === "Ejemplo")?.querySelector("select")?.selectedOptions?.[0]?.textContent?.trim());
  res.push({ alias: "?t=2-001", ejemplo: ej, errores: errs });
  const campo = await p.evaluateHandle(() => [...document.querySelectorAll(".tp-lblv")].find((e) => e.querySelector(".tp-lblv_l")?.textContent.includes("Buscar"))?.querySelector("input"));
  if (campo && campo.asElement()) {
    await p.evaluate((el) => { el.value = "2-007"; el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); }, campo.asElement());
    await espera(5000);
    const tras = await p.evaluate(() => ({
      buscar: [...document.querySelectorAll(".tp-lblv_l")].map((e) => e.textContent.trim()).find((t) => t.includes("Buscar")),
      ejemplo: [...document.querySelectorAll(".tp-lblv")].find((e) => e.querySelector(".tp-lblv_l")?.textContent.trim() === "Ejemplo")?.querySelector("select")?.selectedOptions?.[0]?.textContent?.trim(),
    }));
    await p.screenshot({ path: `${OUT}/_buscar_2-007.png` });
    res.push({ buscar: "2-007", ...tras, errores: errs });
  } else res.push({ buscar: "sin campo Buscar" });
  await p.close();
}
console.log(JSON.stringify(res, null, 1));
await nav.close();
