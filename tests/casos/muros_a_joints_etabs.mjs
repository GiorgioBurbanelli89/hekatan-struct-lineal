/**
 * EDIFICIO CON MUROS A (edificio-aporticado, muros en X, 6 pisos) contra ETABS 22, elemento a elemento y joint a joint.
 *
 * Lo que guarda (26-dic-2026): desde el commit cecc37905 (15-sep-2026, membrana tipo 12 ajustada a CSI -> formulacion
 * publicada; hoy tipo 13) este edificio YA NO es ETABS a 0.0000 %. Medido por `git bisect run` (primer malo = cecc37905,
 * para el desplazamiento y para el M11 de muros). Con malla de 1 m pasa lo mismo y ETABS corrido hoy = referencia del 8-sep.
 *   - F22 de MUROS: sigue dentro de 0.05 % en los 2880 joints  -> limite duro.
 *   - M11 de MUROS (momento fuera del plano, |max| 0.47 kN.m/m): 62 de 2880 joints dentro de 0.05 %, peor 51 %.
 *     Es una divergencia CONOCIDA: va con BANDA y falla tambien si MEJORA, para que el arreglo no pase desapercibido.
 * 26-dic-2026 (2): la causa es SOLO la placa gruesa (Shell-Thick, MITC4 + Wilson). Con muro Shell-Thin (`muroForm=1`; el DEFECTO es Thick, regla de Jorge:
 * muros Thick, losas Thin) las 6 componentes dan 0.0000 % en muros y losas -> limite DURO 0.05 % por joint (`A_murosX_thin.json`).
 * El muro Thick (`muroForm=0`) se sigue vigilando con banda contra `A_murosX.json`.
 * Referencia: `validation/modelos/vs_muros/etabs_fix/A_murosX.json` (ETABS 22 por OAPI, AreaForceShell, misma malla).
 * Error de cada joint sobre el maximo |ETABS| de su familia. Espejo en Python: `cli/joints_cascara_vs_csi.py`.
 */
import { readFileSync } from "node:fs";
import { empaquetar, R } from "../lib/bundle.mjs";

export const nombre = "muros-a-joints-etabs";
export const descripcion = "Edificio con muros A: F22 y M11 joint a joint vs ETABS 22 (divergencia de membrana vigilada con banda)";

const CAB = `
const g = globalThis; g.window = g;
const ctx2d = () => new Proxy({ font:"", measureText:()=>({width:10}), createLinearGradient:()=>({addColorStop(){}}), getImageData:()=>({data:new Uint8ClampedArray(4)}) }, { get:(t,k)=> k in t ? t[k] : (()=>{}) });
const nodo = () => ({ style:{}, width:300, height:150, appendChild(){}, setAttribute(){}, addEventListener(){}, removeEventListener(){}, classList:{add(){},remove(){},toggle(){},contains:()=>false}, getContext:()=>ctx2d(), querySelector:()=>null, querySelectorAll:()=>[], remove(){}, insertBefore(){}, cloneNode:()=>nodo(), toDataURL:()=>"", getBoundingClientRect:()=>({width:0,height:0,top:0,left:0}) });
g.document = { createElement: nodo, createElementNS: nodo, body: nodo(), head: nodo(), documentElement: nodo(), querySelector:()=>null, querySelectorAll:()=>[], addEventListener(){}, getElementById:()=>null };
g.localStorage = { getItem:()=>null, setItem(){}, removeItem(){} }; g.addEventListener = () => {}; g.matchMedia = () => ({ matches:false, addEventListener(){}, addListener(){} });
const { examplesRegistry } = await import("${R}/examples/src/workspace/exampleRegistry");
export function modelo(over) {
  const ex = examplesRegistry.find(e => e.id === "edificio-aporticado");
  const p = {}; for (const [k, d] of Object.entries(ex.params || {})) p[k] = d.default; Object.assign(p, over);
  const estado = (ini) => { let v = ini; return { get val(){ return v; }, set val(x){ v = x; }, get rawVal(){ return v; }, set rawVal(x){ v = x; } }; };
  const st = { nodes: estado([]), elements: estado([]), nodeInputs: estado({}), elementInputs: estado({}), deformOutputs: estado({}), analyzeOutputs: estado({}), objects3D: estado([]) };
  ex.build(p, st, { render(){}, clear(){}, show(){}, hide(){} });
  return st;
}`;


export async function correr() {
  const mod = await empaquetar(CAB.replace("${R}", R), "muros-a-joints");
  const leer = (f) => JSON.parse(readFileSync(R + "/validation/modelos/vs_muros/etabs_fix/" + f, "utf-8").replace(/\bNaN\b/g, "null"));
  const k3 = (c) => c.map((v) => Math.round(v * 1000)).join(",");
  const COMP = [["F11", "membraneXXjoint", 1], ["F22", "membraneYYjoint", 2], ["F12", "membraneXYjoint", 3], ["M11", "bendingXXjoint", 4], ["M22", "bendingYYjoint", 5], ["M12", "bendingXYjoint", 6]];
  const medirCaso = (muroForm, J) => {
    const st = mod.modelo({ murosMode: 1, nPisos: 6, bracesMode: 0, slabOn: 1, comparar: 1, muroForm });
    const N = st.nodes.val, EL = st.elements.val, a = st.analyzeOutputs.val;
    const P = new Map(J.puntos.map((p) => [p.n, k3([p.x, p.y, p.z])])); const ref = new Map();
    for (const ar of J.areas) { const rows = J.shells[ar.n]; if (rows) ref.set(ar.pts.map((n) => P.get(n)).sort().join("|"), new Map(rows.map((r) => [P.get(r[0]), r]))); }
    const S = {}; let sin = 0;
    EL.forEach((el, i) => {
      if (el.length !== 4) return;
      const cs = el.map((n) => k3(N[n])); const r = ref.get([...cs].sort().join("|")); if (!r) { sin++; return; }
      const f = new Set(el.map((n) => Math.round(N[n][2] * 1000))).size > 1 ? "muro" : "losa";
      for (const [nom, campo, col] of COMP) cs.forEach((c, k) => (S[nom + " " + f] ??= []).push([a[campo].get(i)[k], r.get(c)[col], i]));
    });
    const out = { sin };
    for (const [k, v] of Object.entries(S)) { const mx = Math.max(...v.map((s) => Math.abs(s[1]))); let peor = 0, den = 0, el = -1; for (const s of v) { const e = Math.abs(s[0] - s[1]) / mx * 100; if (e < 0.05) den++; if (e > peor) { peor = e; el = s[2]; } } out[k] = { peor, den, n: v.length, el }; }
    return out;
  };
  const fila = (que, medido, limite, ok, detalle) => ({ que, medido, limite, ok, detalle });
  const thin = medirCaso(1, leer("A_murosX_thin.json")), thick = medirCaso(0, leer("A_murosX.json"));
  const filas = [fila("Thin: cascaras sin pareja en ETABS", thin.sin, 0, thin.sin === 0, "")];
  for (const [nom] of COMP) for (const f of ["muro", "losa"]) { const m = thin[nom + " " + f]; filas.push(fila(`Thin: ${nom} ${f}, peor joint (%)`, m.peor, 0.05, m.peor < 0.05, `${m.den}/${m.n} dentro, elem ${m.el}`)); }
  // Thick de CSI (plateFormulations 8, DEFECTO del muro): rigidez del kernel + momentos recuperados de su propio campo
  const csi = medirCaso(8, leer("A_murosX.json"));
  for (const [nom] of COMP) for (const f of ["muro", "losa"]) { const m = csi[nom + " " + f]; filas.push(fila(`Thick CSI: ${nom} ${f}, peor joint (%)`, m.peor, 0.05, m.peor < 0.05, `${m.den}/${m.n} dentro, elem ${m.el}`)); }
  const t = thick["M11 muro"], tf = thick["F22 muro"];
  filas.push(fila("Thick MITC4: F22 muros, peor joint (%)", tf.peor, 0.05, tf.peor < 0.05, `${tf.den}/${tf.n} dentro`));
  filas.push(fila("Thick MITC4: M11 muros, peor joint (%) BANDA 45-57", t.peor, 57, t.peor > 45 && t.peor < 57, `divergencia conocida de la placa gruesa, elem ${t.el}; si baja de 45 alguien lo arreglo: actualizar`));
  filas.push(fila("Thick MITC4: M11 muros, joints dentro BANDA 40-90", t.den, 90, t.den >= 40 && t.den <= 90, "de 2880; el 15-sep-2026 (88cc0cfb) eran 2880"));
  return filas;
}
