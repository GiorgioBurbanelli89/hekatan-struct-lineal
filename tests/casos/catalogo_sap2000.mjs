/**
 * CATÁLOGO «✅ Verificación SAP2000» (30-nov-2026, Jorge: «catalogarlos como para reconocerlos igual
 * que en SAP2000»).
 *
 * Los ejemplos con `sap2000: "N-NNN"` salen en el selector con las familias y números del manual de
 * verificación de SAP2000 24 (Manuals\Verification\Analysis). Este caso comprueba que:
 *   1. el código existe en el manual (1-001…1-030, 2-001…2-020, 3-001…3-005, 4-001…4-004,
 *      5-001…5-013, 6-001…6-012, 7-001…7-003) y no se repite;
 *   2. el nombre empieza por «SAP2000 N-NNN · » y lleva el título del PDF;
 *   3. el ejemplo da el número del manual (árbitro: la tabla del PDF de SAP2000 24):
 *      2-001 Mxx = Myy = 1.1111e-7, Mxy = 3.3333e-8 (thin y thick) · 2-007 Ux(1) thin 0.0939, thick 0.0927.
 */
import { empaquetar, R } from "../lib/bundle.mjs";

const MANUAL = { 1: 30, 2: 20, 3: 5, 4: 4, 5: 13, 6: 12, 7: 3 };
const TITULO = {
  "2-001": "Patch test with prescribed displacements",
  "2-005": "Rectangular plate with static loads",
  "2-007": "Hemispherical shell structure with static loads",
  "2-012": "Plate bending when shear deformations are significant",
};

const FUENTE = `
const g = globalThis; g.window = g;
const ctx2d = () => new Proxy({ font:"", measureText:()=>({width:10}),
  createLinearGradient:()=>({addColorStop(){}}), getImageData:()=>({data:new Uint8ClampedArray(4)}) },
  { get:(t,k)=> k in t ? t[k] : (()=>{}) });
const nodo = () => ({ style:{}, width:300, height:150, appendChild(){}, setAttribute(){},
  addEventListener(){}, removeEventListener(){}, classList:{add(){},remove(){},toggle(){},contains:()=>false},
  getContext:()=>ctx2d(), querySelector:()=>null, querySelectorAll:()=>[], remove(){}, insertBefore(){},
  cloneNode:()=>nodo(), toDataURL:()=>"", getBoundingClientRect:()=>({width:0,height:0,top:0,left:0}) });
g.document = { createElement: nodo, createElementNS: nodo, body: nodo(), head: nodo(),
  documentElement: nodo(), querySelector:()=>null, querySelectorAll:()=>[],
  addEventListener(){}, getElementById:()=>null };
g.localStorage = { getItem:()=>null, setItem(){}, removeItem(){} };
g.addEventListener = () => {};
g.matchMedia = () => ({ matches:false, addEventListener(){}, addListener(){} });
const { examplesRegistry } = await import("${R}/examples/src/workspace/exampleRegistry");
export const sap = examplesRegistry.filter((e) => e.sap2000).map((e) => ({ id: e.id, name: e.name, cod: e.sap2000 }));
export function correr(id, p) {
  const ex = examplesRegistry.find((e) => e.id === id);
  const q = {}; for (const [k, d] of Object.entries(ex.params || {})) q[k] = d.default; Object.assign(q, p);
  const st = { nodes:{val:[]}, elements:{val:[]}, nodeInputs:{val:{}}, elementInputs:{val:{}},
               deformOutputs:{val:{}}, analyzeOutputs:{val:{}}, objects3D:{val:[]} };
  ex.build(q, st, {});
  return { d: st.deformOutputs.val.deformations, a: st.analyzeOutputs.val, n: st.elements.val.length };
}`;

export const nombre = "catalogo-sap2000";
export const descripcion = "catálogo Verificación SAP2000: códigos y títulos del manual de SAP2000 24, y sus números";

export async function correr() {
  const mod = await empaquetar(FUENTE, "catalogo-sap2000");
  const filas = [];
  const malos = mod.sap.filter(({ cod }) => {
    const m = /^([1-7])-(\d{3})$/.exec(cod || "");
    return !m || +m[2] < 1 || +m[2] > MANUAL[m[1]];
  });
  const cods = mod.sap.map((e) => e.cod);
  const rep = cods.filter((c, i) => cods.indexOf(c) !== i);
  filas.push({ que: "códigos del manual de SAP2000 24, sin repetir", medido: malos.length + rep.length, limite: 0,
    ok: !malos.length && !rep.length, detalle: `${cods.sort().join(", ")}${rep.length ? " · repetidos " + rep : ""}` });
  const nom = mod.sap.filter((e) => !e.name.startsWith(`SAP2000 ${e.cod} · `) ||
    (TITULO[e.cod] && !e.name.toLowerCase().includes(TITULO[e.cod].toLowerCase())));
  filas.push({ que: "nombre = «SAP2000 N-NNN · <título del PDF>»", medido: nom.length, limite: 0, ok: !nom.length,
    detalle: nom.length ? nom.map((e) => e.id).join(", ") : `${mod.sap.length} ejemplos` });

  // 2-001: thin (pf 1) y thick (pf 8), PlBend y Membrane
  const ex2001 = mod.sap.find((e) => e.cod === "2-001").id;
  for (const [form, lab] of [[1, "Shell-Thin"], [8, "Shell-Thick"]]) {
    const { a, n } = mod.correr(ex2001, { form, caso: 1 });
    let peor = 0;
    for (let k = 0; k < n; k++) {
      peor = Math.max(peor, Math.abs(a.bendingXXcentro.get(k) / 1.1111111e-7 - 1), Math.abs(a.bendingYYcentro.get(k) / 1.1111111e-7 - 1),
        Math.abs(a.bendingXYcentro.get(k) / 3.3333333e-8 - 1));
    }
    filas.push({ que: `2-001 ${lab} PlBend: Mxx Myy Mxy en las 5 áreas = manual`, medido: peor * 100, limite: 1e-4, ok: peor * 100 < 1e-4,
      detalle: "1.111E-07 · 1.111E-07 · 3.333E-08 (0 % en el PDF)" });
    const m = mod.correr(ex2001, { form, caso: 2 });
    let pm = 0;
    for (let k = 0; k < m.n; k++) {
      pm = Math.max(pm, Math.abs(m.a.membraneXXcentro.get(k) / 1.333333 - 1), Math.abs(m.a.membraneYYcentro.get(k) / 1.333333 - 1),
        Math.abs(m.a.membraneXYcentro.get(k) / 0.4 - 1));
    }
    filas.push({ que: `2-001 ${lab} Membrane: σ·t en las 5 áreas = manual`, medido: pm * 100, limite: 1e-3, ok: pm * 100 < 1e-3,
      detalle: "σxx = σyy = 1333, σxy = 400 lb/in² (t = 0.001 in)" });
  }
  // 2-007: malla 8×8 del manual
  const ex2007 = mod.sap.find((e) => e.cod === "2-007").id;
  for (const [form, lab, ref] of [[1, "Shell-Thin", 0.0939], [8, "Shell-Thick", 0.0927]]) {
    const { d } = mod.correr(ex2007, { form, n: 8 });
    const u1 = d.get(0)[0], e = Math.abs(u1 / ref - 1) * 100;
    filas.push({ que: `2-007 ${lab} Ux(nudo 1) vs SAP2000 24`, medido: e, limite: 0.5, ok: e < 0.5,
      detalle: `Struct ${u1.toFixed(5)} ft · SAP2000 ${ref} ft (MacNeal & Harder 0.0940)` });
  }
  return filas;
}
