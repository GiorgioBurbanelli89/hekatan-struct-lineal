// Prueba: el mando «Modelo» del panel Acceso rápido cambia Membrana → Cáscara 3D → Sólido H8 (muro-manabi).
//   node cli/_muro_selector_rapido.mjs [url_base]   (defecto http://localhost:4600)
import puppeteer from "puppeteer";
const base = process.argv[2] || "http://localhost:4600";
const b = await puppeteer.launch({ headless: "new", channel: "chrome", args: ["--window-size=1500,900", "--enable-unsafe-swiftshader", "--use-angle=swiftshader"] });
const p = await b.newPage(); await p.setViewport({ width: 1500, height: 900 });
const errs = []; p.on("pageerror", (e) => errs.push(String(e)));
await p.goto(`${base}/workspace/?t=muro-manabi`, { waitUntil: "networkidle2", timeout: 120000 });
await new Promise((r) => setTimeout(r, 4000));
const leer = () => p.evaluate(() => {
  const m = document.body.innerText.match(/(\d+)\s+nudos/); 
  const fila = [...document.querySelectorAll("div,label")].find((e) => e.children.length <= 3 && /^Modelo/.test((e.textContent || "").trim()) && e.querySelector("select") && !e.closest("#hk-pane-host"));
  const s = fila?.querySelector("select");
  return { nudos: m ? +m[1] : null, hay: !!s, valor: s ? s.options[s.selectedIndex].text : null, opciones: s ? [...s.options].map((o) => o.text) : [] };
});
const pon = (i) => p.evaluate((i) => {
  const fila = [...document.querySelectorAll("div,label")].find((e) => e.children.length <= 3 && /^Modelo/.test((e.textContent || "").trim()) && e.querySelector("select") && !e.closest("#hk-pane-host"));
  const s = fila.querySelector("select"); s.selectedIndex = i; s.dispatchEvent(new Event("change", { bubbles: true }));
}, i);
const out = [await leer()];
for (const i of [1, 2, 0]) { await pon(i); await new Promise((r) => setTimeout(r, 6000)); out.push(await leer()); if (i === 2) await p.screenshot({ path: "cli/shots/muro_selector_rapido_solido.png" }); }
console.log(JSON.stringify({ out, errs }, null, 1));
await b.close();
