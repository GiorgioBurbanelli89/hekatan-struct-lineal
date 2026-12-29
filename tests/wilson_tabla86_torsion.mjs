// Wilson, cap. 8.9.5 - Fig. 8.7 / Tabla 8.6: viga en voladizo a torsion modelada con elementos PLACA.
// L = 6.0 (eje X), ancho b = 0.2 (eje Y), espesor t = 0.1 (eje Z), E = 1e7, nu = 0.30, T = 1.0 en el extremo.
// PRUEBA de Hekatan Struct (cliModeler + WASM, el mismo camino que la app): DKE y DSE, mallas 1x6 y 9x9.
// Juez: SAP2000 24 Shell-Thin por OAPI, misma malla nudo a nudo (C:/hk_v4/wilson86/sap_1x6.json y sap_tabla.json).
//   node tests/wilson_tabla86_torsion.mjs   -> sale con codigo 1 si algun caso falla
import { writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
const AQUI = fileURLToPath(new URL("./", import.meta.url)).split("\\").join("/");
const W = (process.env.HEKATAN_STRUCT ?? AQUI.replace(/\/tests\/$/, "")).split("\\").join("/");          // por defecto, el repo donde está esta prueba
process.chdir(W);
const { resolverHeks } = await import("file:///" + W + "/tests/lib/heks.mjs");
mkdirSync(AQUI + "datos/wilson86/heks", { recursive: true });

const Lx = 6.0, B = 0.2, T_ESP = 0.1, E = 1e7, NU = 0.30, TORQUE = 1.0;

/**
 * nb = elementos en el ancho, nl = elementos en el largo.
 * ry: "libre" | "punta" | "apoyo" | "todos"  -> donde se restringe el giro Y (ry).
 * carga: "momento" (Mx repartido en los nudos de la punta) | "par" (fuerzas +-Fz en los bordes).
 */
export function guion({ nb, nl, form, ry, carga }) {
  const L = [`# Wilson Fig. 8.7 - torsion con placas ${nb}x${nl} ${form} ry=${ry} carga=${carga}`, "selfweight 0"];
  const id = (i, j) => i * (nb + 1) + j + 1;          // i a lo largo (X), j en el ancho (Y)
  for (let i = 0; i <= nl; i++) for (let j = 0; j <= nb; j++)
    L.push(`node ${id(i, j)} ${(i * Lx / nl).toFixed(10)} ${(-B / 2 + j * B / nb).toFixed(10)} 0`);
  let s = 0;
  for (let i = 0; i < nl; i++) for (let j = 0; j < nb; j++) {
    s++; L.push(`shell ${s} ${id(i, j)} ${id(i + 1, j)} ${id(i + 1, j + 1)} ${id(i, j + 1)} ${T_ESP} ${E} 0 0`);
  }
  L.push(`shellnu 1-${s} ${NU}`, `shelltype 1-${s} ${form}`);
  // apoyos: placa pura -> ux, uy, rz fuera en todos; empotramiento en x = 0
  for (let i = 0; i <= nl; i++) for (let j = 0; j <= nb; j++) {
    let fijaRy = ry === "todos" || (ry === "punta" && i === nl);
    if (i === 0) L.push(`support ${id(i, j)} 1 1 1 1 ${ry === "apoyo-libre" ? 0 : 1} 1`);
    else L.push(`support ${id(i, j)} 1 1 0 0 ${fijaRy ? 1 : 0} 1`);
  }
  // torque en la punta
  if (carga === "momento") {
    for (let j = 0; j <= nb; j++) {
      const trib = (j === 0 || j === nb ? 0.5 : 1) / nb;
      L.push(`load ${id(nl, j)} 0 0 0 ${(TORQUE * trib).toFixed(12)} 0 0`);
    }
  } else {
    const F = TORQUE / B;
    L.push(`load ${id(nl, 0)} 0 0 ${(-F).toFixed(12)}`, `load ${id(nl, nb)} 0 0 ${F.toFixed(12)}`);
  }
  L.push("solve");
  return { texto: L.join("\n") + "\n", id };
}

export async function correr(c) {
  const { texto, id } = guion(c);
  const ruta = AQUI + `datos/wilson86/heks/torsion_${c.form}_${c.nb}x${c.nl}_ry-${c.ry}_${c.carga}.heks`;
  writeFileSync(ruta, texto);
  const ol = console.log; console.log = () => {};
  let r; try { r = await resolverHeks(ruta); } finally { console.log = ol; }
  const U = r.deformOutputs.deformations;
  if (!U?.get) throw new Error("sin deformaciones: " + ruta);
  const u = (n) => U.get(n - 1) ?? [0, 0, 0, 0, 0, 0];
  const a = u(id(c.nl, 0)), b = u(id(c.nl, c.nb));
  let rxMed = 0; for (let j = 0; j <= c.nb; j++) rxMed += u(id(c.nl, j))[3]; rxMed /= c.nb + 1;
  return { ...c, rxBorde: a[3], rxMedio: rxMed, giroCuerda: (b[2] - a[2]) / B, pf: r.elementInputs.plateFormulations?.get?.(0), ruta };
}


// «fijo» = giro Y restringido en TODOS los nudos; par = momentos Mx en los nudos de la punta.
// sap = SAP2000 Shell-Thin (juez del DKE). wilson = valor impreso en la Tabla 8.6.
const CASOS = [
  { form: "dke", nb: 1, nl: 6, ry: "libre", sap: 0.0233659462, wilson: 0.0284, tolWilson: null },   // el 0.0284 impreso no lo reproduce ni SAP2000
  { form: "dke", nb: 1, nl: 6, ry: "todos", sap: 0.0228421677, wilson: 0.0227, tolWilson: 0.01 },
  { form: "dke", nb: 9, nl: 9, ry: "libre", sap: 0.0233018994, wilson: 0.0233, tolWilson: 0.01 },
  { form: "dke", nb: 9, nl: 9, ry: "todos", sap: 0.0220120329, wilson: 0.0218, tolWilson: 0.015 },
  { form: "dse", nb: 1, nl: 6, ry: "libre", sap: null, wilson: 0.2368, tolWilson: 0.025 },           // SAP2000 no tiene el DSE de Wilson
  { form: "dse", nb: 1, nl: 6, ry: "todos", sap: null, wilson: 0.0849, tolWilson: 0.01 },
  { form: "dse", nb: 9, nl: 9, ry: "libre", sap: null, wilson: 0.1249, tolWilson: 0.01 },
  { form: "dse", nb: 9, nl: 9, ry: "todos", sap: null, wilson: 0.0756, tolWilson: 0.01 },
];
let fallos = 0;
for (const c of CASOS) {
  const r = await correr({ ...c, carga: "momento" });
  const v = r.rxBorde, lin = [`${c.form} ${c.nb}x${c.nl} ry=${c.ry.padEnd(5)} giro=${v.toFixed(6)}`];
  if (c.sap != null) { const d = Math.abs(v - c.sap) / c.sap; const ok = d < 1e-6; if (!ok) fallos++; lin.push(`SAP2000 ${c.sap.toFixed(6)} dif ${(d * 100).toExponential(1)} % ${ok ? "OK" : "FALLA"}`); }
  if (c.tolWilson != null) { const d = Math.abs(v - c.wilson) / c.wilson; const ok = d < c.tolWilson; if (!ok) fallos++; lin.push(`Wilson ${c.wilson} dif ${(d * 100).toFixed(2)} % ${ok ? "OK" : "FALLA"}`); }
  else lin.push(`Wilson ${c.wilson} (impreso; no se exige: dif ${((v - c.wilson) / c.wilson * 100).toFixed(1)} %)`);
  console.log(lin.join("  |  "));
}
console.log(fallos ? `FALLARON ${fallos}` : "TODO OK");
process.exit(fallos ? 1 : 0);
