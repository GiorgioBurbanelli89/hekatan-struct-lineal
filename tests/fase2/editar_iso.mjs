// EDITAR en la ISO 3D (1500×1000): cotas en el plano del elemento, luz por la cota armada, altura de piso, arrastre en planta.
import { cartel, abrir, w, pantalla, medio, estado } from "./lib2.mjs";
const OUT = process.argv[2] || "C:/Users/j-b-j/AppData/Local/Temp/claude/7a537ee28ba80366/0b092202-5a0c-492c-a114-c8afa400080c/scratchpad";
const A = await abrir(); const p = A.p; let extra = 0; const N = () => A.n + extra;
const GRAB = typeof GRABAR !== "undefined" ? GRABAR : process.env.GRABAR;
if (process.env.GRABAR && typeof GRABAR === "undefined") A.grabar(process.env.GRABAR + "/fotogramas_iso");
const filas = []; const ok = (c, t) => { filas.push(`${c ? "✓" : "✗"} ${t}`); return c; };
await p.evaluate(() => window.__hekatanModoRevit.crearRejilla("2x5", "2x4", "3x3", {})); await w(2500);
await p.evaluate(() => window.__hekatanModoRevit.ver3D()); await w(2000); await p.mouse.move(5, 300);
const xs = (e) => [...new Set(e.P.map((q) => q[0]))].sort((a, b) => a - b).join();
const zs = (e) => [...new Set(e.P.map((q) => q[2]))].sort((a, b) => a - b).join();
await p.screenshot({ path: `${OUT}/iso_00.png` });
// 1) luz en X: clic viga (0,0,6)-(5,0,6) → «6» → Enter
await cartel(p, "DESPUÉS · 1) luz en X: clic viga (0,0,6)-(5,0,6) → «6» → Enter"); await w(process.env.GRABAR || GRAB ? 1200 : 0);
let n0 = N(); let m = await medio(p, [0, 0, 6], [5, 0, 6]); await A.clicXY(m.x, m.y, "viga iso"); await w(500);
let e = await estado(p); console.error("cotas:", JSON.stringify(e.cotas.map((c) => c.tipo + "=" + c.valor)), e.sel);
await A.foto(`${OUT}/iso_01_cotas.png`);
await A.dato("6"); await A.tecla("Enter"); await w(1500); e = await estado(p);
ok(xs(e) === "0,6,11", `iso: luz 5 → 6 en ${N() - n0} acciones (x = ${xs(e)})`);
// 2) altura de piso: clic columna (0,4,3)-(0,4,6) → «3.5» → Enter (todo lo de arriba sube 0.5)
await cartel(p, "DESPUÉS · 2) altura de piso: clic columna (0,4,3)-(0,4,6) → «3.5» → Enter (todo lo "); await w(process.env.GRABAR || GRAB ? 1200 : 0);
await p.evaluate(() => window.__hekatanClearSelection()); await w(300);
n0 = N(); m = await medio(p, [0, 4, 3], [0, 4, 6]); await A.clicXY(m.x, m.y, "columna iso"); await w(500);
e = await estado(p); console.error("cotas col:", JSON.stringify(e.cotas.map((c) => c.tipo + "=" + c.valor)), e.sel);
await A.foto(`${OUT}/iso_02_columna.png`);
await A.dato("3.5"); await A.tecla("Enter"); await w(1500); e = await estado(p);
ok(zs(e) === "0,3,6.5,9.5", `iso: altura de piso 3 → 3.5 en ${N() - n0} acciones (z = ${zs(e)})`);
// 3) arrastrar en la iso un nudo de cubierta 1 m en Y (plano horizontal del nudo, enganche)
await cartel(p, "DESPUÉS · 3) arrastrar en la iso un nudo de cubierta 1 m en Y (plano horizontal del"); await w(process.env.GRABAR || GRAB ? 1200 : 0);
await p.evaluate(() => window.__hekatanClearSelection()); await w(300);
const a = await pantalla(p, [11, 8, 9.5]), b = await pantalla(p, [11, 9, 9.5]);
await p.mouse.move(a.x, a.y); await p.mouse.down(); for (let k = 1; k <= 14; k++) { await p.mouse.move(a.x + (b.x - a.x) * k / 14, a.y + (b.y - a.y) * k / 14, { steps: 2 }); await w(30); }
await p.screenshot({ path: `${OUT}/iso_03_arrastre.png` }); await p.mouse.up(); extra++; await w(1500); e = await estado(p);
ok(e.P.some((q) => q[0] === 11 && q[1] === 9 && q[2] === 9.5), "iso: nudo (11,8,9.5) arrastrado a (11,9,9.5) con 1 gesto");
// 4) Ctrl+Z ×3 = edificio de partida
await cartel(p, "DESPUÉS · 4) Ctrl+Z ×3 = edificio de partida"); await w(process.env.GRABAR || GRAB ? 1200 : 0);
for (let k = 0; k < 3; k++) { await A.combo("Control", "z"); await w(900); }
e = await estado(p); ok(xs(e) === "0,5,10" && zs(e) === "0,3,6,9", `Ctrl+Z ×3 = de partida (x ${xs(e)} · z ${zs(e)})`);
if (process.env.GRABAR && typeof GRABAR === "undefined") { await w(1500); await A.parar(process.env.GRABAR + "/despues_iso.mp4"); }
console.log(filas.join("\n")); console.log("errores:", A.err, A.solves.slice(-1)); console.log(A.log.join(" | "));
await A.cerrar(); process.exit(filas.every((f) => f.startsWith("✓")) ? 0 : 1);
