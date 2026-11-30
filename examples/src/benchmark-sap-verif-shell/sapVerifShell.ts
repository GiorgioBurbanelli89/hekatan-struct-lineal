/**
 * Manual de verificación de SAP2000 24 (Manuals\Verification\Analysis\Shells): dos ejemplos para VER en 3D lo que valida
 * `tests/casos/placa_rect_sap2000.mjs` y `tests/casos/anular_shear_sap2000.mjs`.
 *
 *  · 2-005  Placa rectangular (MacNeal & Harder 1985, Timoshenko): un cuarto de placa con simetría, t = 0.0001 in,
 *           E = 17 472 000 lb/in², ν = 0.3, carga uniforme 0.0001 lb/in² o carga central 0.0004 lb.
 *  · 2-012  Placa anular gruesa (Roark & Young 1975): r = 1.4 … 2 in, t = 0.5 in, E = 18 000 000 lb/in², carga lineal de
 *           800 lb/in en r = 1.8 in, apoyo simple en el borde interior, malla 6 × 96.
 *
 * El PDF está en in y lb; aquí se usan SUS NÚMEROS tal cual: 1 in se dibuja como 1 m, 1 psi como 1 kN/m² y 1 lb como 1 kN. La leyenda del visor
 * (poner «Desplazamiento = m») dice 4.06 y eso son 4.06 in. Solo en el 2-005 E y las cargas se multiplican por 1e8
 * (los desplazamientos NO cambian, es lineal): con t tan chico la tolerancia absoluta del elemento grueso daba un falso «Kaa singular» y caía al Q4 estándar.
 * Formulaciones (plateFormulations): 1 Thin = DKE + ITW (defecto) · 6 DKE literal del libro de Wilson · 0 MITC4 ·
 * 4 DSE de Wilson · 8 Thick CSI (la de SAP2000).
 */
import { deform, analyze, type Node, type Element } from "hekatan-fem";
import type { ExampleDef } from "../workspace/exampleRegistry";

/** La flecha del PDF puede ser mayor que la placa (2-005: 103 mm contra 25 mm): la deformada se dibuja a una fracción para que se lea. */
function escalaVisible(ancho: number, wmax: number, fraccion = 0.25) {
  setTimeout(() => {
    const st = (document.querySelector("#viewer") as any)?.__settings;
    if (st?.deformScale && wmax > 0) st.deformScale.val = Math.min(Number(st.deformScale.val) || 1, fraccion * ancho / wmax);
  }, 500);
}
const FORMULACION = { "Thin · DKE de Wilson (= DKQ)": 1, "DKE literal del libro": 6, "Thick · MITC4": 0, "Thick · DSE de Wilson": 4, "Thick · CSI (SAP2000)": 8 };
const RESULTADOS = ["none", "displacementZ", "bendingXX", "bendingYY", "bendingXY", "transverseShearMax"];

// ---------------------------------------------------------------------------------------------- 2-005
const ESC = 1e8;
const LAM = 1, PSI = 1, LBF = 1;          // 1 in = 1 unidad del visor, 1 psi = 1 kN/m², 1 lb = 1 kN (los mismos números del PDF)
export const macnealHarderPlacaRect: ExampleDef = {
  id: "macneal-harder-1985-placa-rectangular",
  name: "SAP2000 2-005 · Shell – Rectangular plate with static loads (MacNeal & Harder 1985, Timoshenko 1959)",
  category: "2️⃣ Shells · 🧱 Placas",
  sap2000: "2-005",
  benchmark: true,
  defaultShellResult: "displacementZ",
  availableShellResults: RESULTADOS,
  params: {
    form: { default: 1, label: "Formulación de placa", options: FORMULACION },
    carga: { default: 1, label: "Carga", options: { "Uniforme 0.0001 lb/in²": 1, "Puntual central 0.0004 lb": 2 } },
    malla: { default: 4, label: "Malla del cuarto", options: { "4×4": 4, "16×16": 16 } },
    largo: { default: 1, label: "Largo (cuarto)", options: { "2×2 in (cuarto 1×1)": 1, "2×10 in (cuarto 1×5)": 5 } },
    borde: { default: 0, label: "Borde", options: { "Simple": 0, "Empotrado": 1 } },
  },
  build(p, states) {
    const pf = Math.round(p.form), n = Math.round(p.malla), ax = 1 * LAM, ay = Math.round(p.largo) * LAM, fijo = Math.round(p.borde) === 1;
    const E = 17472000 * PSI * ESC, NU = 0.3, T = 0.0001 * LAM;
    const id = (i: number, j: number) => i * (n + 1) + j;
    const nodes: Node[] = [], elements: Element[] = [];
    for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) nodes.push([ax * i / n, ay * j / n, 0]);
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) elements.push([id(i, j), id(i + 1, j), id(i + 1, j + 1), id(i, j + 1)] as Element);
    const supports = new Map<number, [boolean, boolean, boolean, boolean, boolean, boolean]>();
    for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) {
      const xb = i === n, yb = j === n, sx = i === 0, sy = j === 0;
      const rx = sy || (fijo && (xb || yb)), ry = sx || (fijo && (xb || yb));
      supports.set(id(i, j), [true, true, xb || yb, rx, ry, true]);               // placa pura: los GDL del plano van sujetos
    }
    const loads = new Map<number, [number, number, number, number, number, number]>();
    const areaLoad = new Map<number, number>();
    if (Math.round(p.carga) === 2) loads.set(id(0, 0), [0, 0, -0.0004 * LBF * ESC / 4, 0, 0, 0]);       // un cuarto de la carga central
    else {                                                                                          // uniforme: fuerzas nodales consistentes
      const q = -0.0001 * PSI * ESC, A = (ax / n) * (ay / n);
      for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) {
        const f = ((i === 0 || i === n) ? 0.5 : 1) * ((j === 0 || j === n) ? 0.5 : 1);
        loads.set(id(i, j), [0, 0, q * A * f, 0, 0, 0]);
      }
      void areaLoad;
    }
    const em = (v: number) => new Map<number, number>(elements.map((_, k) => [k, v]));
    const ei = { thicknesses: em(T), elasticities: em(E), poissonsRatios: em(NU), densities: em(0), plateFormulations: em(pf) } as any;
    states.nodes.val = nodes;
    states.elements.val = elements;
    states.elementInputs.val = ei;
    // lo que se dibuja: sin triángulos de apoyo ni flechas (el apoyo y la carga ya están en el cálculo)
    states.nodeInputs.val = { supports: new Map(), loads: new Map() };      // sin flechas: la carga va ×1e8 y su rótulo sería absurdo
    const d = deform(nodes, elements, { supports, loads } as any, ei);
    states.deformOutputs.val = d;
    const c = d.deformations.get(id(0, 0)) as number[];
    escalaVisible(Math.max(ax, ay), Math.abs(c[2]));
    console.log(`[SAP 2-005] formulación pf=${pf} · malla ${n}×${n} · cuarto ${ax}×${ay} · ${fijo ? "empotrado" : "simple"} · Uz(centro) = ${(Math.abs(c[2]) / LAM).toFixed(4)} in`);
  },
};

// ---------------------------------------------------------------------------------------------- 2-012
export const roarkYoungAnular: ExampleDef = {
  id: "roark-young-1975-placa-anular",
  name: "SAP2000 2-012 · Shell – Plate bending when shear deformations are significant (Roark & Young 1975)",
  category: "2️⃣ Shells · 🧱 Placas",
  sap2000: "2-012",
  benchmark: true,
  defaultShellResult: "displacementZ",
  availableShellResults: RESULTADOS,
  params: {
    form: { default: 0, label: "Formulación de placa", options: FORMULACION },
    v13: { default: 1, label: "Modificadores de cortante v13 = v23", options: { "1 (normal)": 1, "1000 (cortante despreciable)": 1000 } },
  },
  build(p, states) {
    const pf = Math.round(p.form), v13 = Math.round(p.v13);
    const RI = 1.4 * LAM, RO = 2.0 * LAM, RL = 1.8 * LAM, T = 0.5 * LAM, E = 18e6 * PSI, NU = 0.3, Q = 800 * LBF / LAM, NR = 6, NT = 96;   // Q en kN/m
    const nodes: Node[] = [], idx: number[][] = [], elements: Element[] = [];
    for (let i = 0; i <= NR; i++) {
      idx.push([]);
      const r = RI + (RO - RI) * i / NR;
      for (let j = 0; j < NT; j++) { const a = 2 * Math.PI * j / NT; idx[i].push(nodes.length); nodes.push([r * Math.cos(a), r * Math.sin(a), 0]); }
    }
    for (let i = 0; i < NR; i++) for (let j = 0; j < NT; j++) { const k = (j + 1) % NT; elements.push([idx[i][j], idx[i][k], idx[i + 1][k], idx[i + 1][j]] as Element); }
    const iL = Math.round((RL - RI) / (RO - RI) * NR);
    const P = -Q * (2 * Math.PI * RL / NT);
    const supports = new Map<number, [boolean, boolean, boolean, boolean, boolean, boolean]>();
    nodes.forEach((_, n) => supports.set(n, [true, true, false, false, false, true]));
    for (const n of idx[0]) supports.set(n, [true, true, true, false, false, true]);             // apoyo simple en el borde interior
    const loads = new Map<number, [number, number, number, number, number, number]>();
    for (const n of idx[iL]) loads.set(n, [0, 0, P, 0, 0, 0]);
    const em = (v: number) => new Map<number, number>(elements.map((_, k) => [k, v]));
    const ei: any = { thicknesses: em(T), elasticities: em(E), poissonsRatios: em(NU), densities: em(0), plateFormulations: em(pf) };
    if (v13 !== 1) ei.shellModifiers = new Map(elements.map((_, k) => [k, [1, 1, 1, 1, 1, 1, v13, v13]]));
    states.nodes.val = nodes;
    states.elements.val = elements;
    states.elementInputs.val = ei;
    states.nodeInputs.val = { supports: new Map(), loads: new Map() };
    const d = deform(nodes, elements, { supports, loads } as any, ei);
    states.deformOutputs.val = d;
    let s = 0; for (const n of idx[NR]) s += (d.deformations.get(n) as number[])[2];
    escalaVisible(2 * RO, Math.abs(s / idx[NR].length));
    console.log(`[SAP 2-012] pf=${pf} v13=v23=${v13} · Uz borde exterior = ${(s / idx[NR].length / LAM).toExponential(6)} in (Roark: flexión −0.00521, suma −0.00534)`);
  },
};

// ---------------------------------------------------------------------------------------------- 2-001
const PATCH_XY: [number, number][] = [[0, 0], [0, 0.12], [0.04, 0.02], [0.08, 0.08], [0.18, 0.03], [0.16, 0.08], [0.24, 0], [0.24, 0.12]];
const PATCH_ELEMS: Element[] = [[1, 0, 2, 3], [0, 6, 4, 2], [6, 7, 5, 4], [7, 1, 3, 5], [2, 4, 5, 3]] as Element[];
const PATCH_BORDE = [0, 1, 6, 7], PATCH_INT = [2, 3, 4, 5];
/** Campo exacto del patch test: [Ux, Uy, Uz, Rx, Ry, Rz]. Rx = +dw/dy, Ry = −dw/dx. */
const patchCampo = (x: number, y: number) => [1e-3 * (x + y / 2), 1e-3 * (y + x / 2), 1e-3 * (x * x + x * y + y * y) / 2, 1e-3 * (x / 2 + y), -1e-3 * (x + y / 2), 0];

export const macnealHarderPatch: ExampleDef = {
  id: "macneal-harder-1985-patch-test",
  name: "SAP2000 2-001 · Shell – Patch test with prescribed displacements (MacNeal & Harder 1985)",
  category: "2️⃣ Shells · 🧱 Placas",
  sap2000: "2-001",
  benchmark: true,
  defaultShellResult: "bendingXX",
  availableShellResults: RESULTADOS,
  guide: [
    "Manual de verificación de SAP2000 24, Example 2-001: 5 áreas irregulares, E = 1e6 lb/in², ν = 0.25, t = 0.001 in.",
    "Nudos 1, 2, 7 y 8 restringidos en Ux Uy Uz Rx Ry (Rz libre) con desplazamientos IMPUESTOS (Ground Displacement).",
    "Caso PlBend: Uz = (x²+xy+y²)/2000, Rx = (x+2y)/2000, Ry = −(2x+y)/2000 → Mxx = Myy = 1.111e-7, Mxy = 3.333e-8 lb·in/in.",
    "Caso Membrane: Ux = (x+y/2)/1000, Uy = (y+x/2)/1000 → σxx = σyy = 1333, σxy = 400 lb/in².",
    "Shell-Thin (DKE) y Shell-Thick (CSI): el manual trae los dos modelos (Example 2-001-thin y 2-001-thick).",
  ],
  params: {
    form: { default: 1, label: "Shell (SAP2000)", options: { "Shell-Thin · DKE (2-001-thin)": 1, "Shell-Thick · CSI (2-001-thick)": 8, "Thick · MITC4": 0, "Thick · DSE de Wilson": 4, "DKE literal del libro": 6 } },
    caso: { default: 1, label: "Load case", options: { "PlBend (Uz, Rx, Ry)": 1, "Membrane (Ux, Uy)": 2 } },
  },
  build(p, states) {
    const pf = Math.round(p.form), flex = Math.round(p.caso) === 1;
    const E = 1e6, NU = 0.25, T = 0.001;                          // lb, in
    const gdls = flex ? [2, 3, 4] : [0, 1];
    const nodes: Node[] = PATCH_XY.map(([x, y]) => [x, y, 0]);
    // como el .sdb del manual: nudos de borde con Ux Uy Uz Rx Ry restringidos (Rz libre), interiores libres,
    // y los valores del caso como Ground Displacement en esos GDL (los demás GDL restringidos quedan en 0)
    const supports = new Map<number, [boolean, boolean, boolean, boolean, boolean, boolean]>();
    const groundDisplacements = new Map<number, [number, number, number, number, number, number]>();
    for (const n of PATCH_BORDE) {
      supports.set(n, [true, true, true, true, true, false]);
      const u = patchCampo(...PATCH_XY[n]), g: number[] = [0, 0, 0, 0, 0, 0];
      for (const k of gdls) g[k] = u[k];
      groundDisplacements.set(n, g as any);
    }
    const em = (v: number) => new Map<number, number>(PATCH_ELEMS.map((_, k) => [k, v]));
    const ei = { thicknesses: em(T), elasticities: em(E), poissonsRatios: em(NU), densities: em(0), plateFormulations: em(pf) } as any;
    states.nodes.val = nodes;
    states.elements.val = PATCH_ELEMS;
    states.elementInputs.val = ei;
    states.nodeInputs.val = { supports, loads: new Map() } as any;
    const d = deform(nodes, PATCH_ELEMS, { supports, groundDisplacements, loads: new Map() } as any, ei);
    states.deformOutputs.val = d;
    let a: any = null;
    try { a = analyze(nodes, PATCH_ELEMS, ei, d); states.analyzeOutputs.val = a; } catch (e) { console.error("[SAP 2-001] analyze:", e); }
    let peor = 0;
    for (const n of PATCH_INT) {
      const u = d.deformations.get(n) as number[]; const ex = patchCampo(...PATCH_XY[n]);
      const ref = Math.max(...PATCH_XY.map(([x, y]) => Math.abs(patchCampo(x, y)[gdls[0]])));
      for (const g of gdls) peor = Math.max(peor, Math.abs(u[g] - ex[g]) / ref * 100);
    }
    escalaVisible(0.24, Math.max(...nodes.map((_, n) => Math.abs((d.deformations.get(n) as number[])[gdls[0]]))), 0.1);
    const m = (k: string) => (a?.[k] as Map<number, number> | undefined)?.get(0);
    const txt = flex ? `Mxx ${m("bendingXXcentro")?.toExponential(4)} · Myy ${m("bendingYYcentro")?.toExponential(4)} · Mxy ${m("bendingXYcentro")?.toExponential(4)} (exacto 1.1111e-7 · 1.1111e-7 · 3.3333e-8)`
      : `Nxx ${m("membraneXXcentro")?.toExponential(4)} · Nyy ${m("membraneYYcentro")?.toExponential(4)} · Nxy ${m("membraneXYcentro")?.toExponential(4)} (exacto σ·t = 1.3333 · 1.3333 · 0.4)`;
    console.log(`[SAP 2-001] pf=${pf} · ${flex ? "PlBend" : "Membrane"} · área 1: ${txt} · error en los 4 nudos interiores = ${peor.toExponential(2)} %`);
  },
};

// ---------------------------------------------------------------------------------------------- 2-007
/**
 * Example 2-007 del manual: cuarto de hemisferio R = 10 ft, t = 0.04 ft, E = 68 250 000 k/ft², ν = 0.3, agujero de 18°
 * en el polo, malla 8×8, 1 kip por cuadrante (+X en el nudo 1, −Y en el nudo 9, ambos en el ecuador). Simetría en los
 * dos bordes laterales y Uz en el nudo 5 (centro del ecuador) para que no flote. SAP2000 pone ejes locales radiales y
 * restringe U2 y R3; aquí los mismos planos de simetría en ejes globales (borde XZ: uy rx rz · borde YZ: ux ry rz).
 * Resultado del manual: Shell-Thin Ux(1) = 0.0939 ft · Shell-Thick 0.0927 ft · MacNeal & Harder 0.0940.
 * Es el mismo problema que «ITW Test IV» (itw-test-4-hemisferio), que lo usa para el drilling.
 */
export const sap2007Hemisferio: ExampleDef = {
  id: "sap2000-2-007-hemisferio",
  name: "SAP2000 2-007 · Shell – Hemispherical shell structure with static loads (MacNeal & Harder 1985)",
  category: "2️⃣ Shells · 🐚 Cáscaras",
  sap2000: "2-007",
  benchmark: true,
  defaultShellResult: "displacementX",
  availableShellResults: ["none", "displacementX", "displacementY", "displacementZ", "membraneXX", "membraneYY", "bendingXX", "bendingYY", "vonMises"],
  guide: [
    "Manual de verificación de SAP2000 24, Example 2-007: cuarto de hemisferio R = 10 ft, t = 0.04 ft, agujero de 18°, malla 8×8.",
    "E = 68 250 000 k/ft², ν = 0.3. Carga 1 kip por cuadrante: +X en el nudo 1 y −Y en el nudo 9 (ecuador).",
    "Simetría en los bordes laterales y Uz en el nudo 5 (centro del ecuador).",
    "SAP2000: Shell-Thin Ux(1) = 0.0939 ft, Shell-Thick 0.0927 ft; MacNeal & Harder 0.0940 ft.",
  ],
  params: {
    form: { default: 1, label: "Shell (SAP2000)", options: { "Shell-Thin · DKE (2-007-thin)": 1, "Shell-Thick · CSI (2-007-thick)": 8, "Thick · MITC4": 0 } },
    n: { default: 8, label: "Malla", options: { "8×8 (manual)": 8, "16×16": 16 } },
  },
  build(p, states) {
    const pf = Math.round(p.form), n = Math.round(p.n), R = 10, T = 0.04, E = 68250000, NU = 0.3, P = 1;
    const d2r = Math.PI / 180, id = (j: number, i: number) => j * (n + 1) + i;   // j: ecuador (0) → agujero (n) · i: 0° (eje X) → 90° (eje Y)
    const nodes: Node[] = [], elements: Element[] = [];
    for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
      const th = (90 - (72 * j) / n) * d2r, ph = (90 * i / n) * d2r;          // colatitud 90° (ecuador) … 18° (agujero)
      nodes.push([R * Math.sin(th) * Math.cos(ph), R * Math.sin(th) * Math.sin(ph), R * Math.cos(th)]);
    }
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) elements.push([id(j, i), id(j, i + 1), id(j + 1, i + 1), id(j + 1, i)] as Element);
    const supports = new Map<number, [boolean, boolean, boolean, boolean, boolean, boolean]>();
    for (let j = 0; j <= n; j++) {
      supports.set(id(j, 0), [false, true, false, true, false, true]);          // plano XZ
      supports.set(id(j, n), [true, false, false, false, true, true]);          // plano YZ
    }
    supports.set(id(0, n / 2), [false, false, true, false, false, false]);      // nudo 5: Uz
    const loads = new Map<number, [number, number, number, number, number, number]>([
      [id(0, 0), [P, 0, 0, 0, 0, 0]], [id(0, n), [0, -P, 0, 0, 0, 0]],
    ]);
    const em = (v: number) => new Map<number, number>(elements.map((_, k) => [k, v]));
    const ei = { thicknesses: em(T), elasticities: em(E), poissonsRatios: em(NU), densities: em(0), plateFormulations: em(pf) } as any;
    states.nodes.val = nodes;
    states.elements.val = elements;
    states.elementInputs.val = ei;
    states.nodeInputs.val = { supports, loads } as any;
    const d = deform(nodes, elements, { supports, loads } as any, ei);
    states.deformOutputs.val = d;
    try { states.analyzeOutputs.val = analyze(nodes, elements, ei, d); } catch (e) { console.error("[SAP 2-007] analyze:", e); }
    const u1 = (d.deformations.get(id(0, 0)) as number[])[0], u9 = (d.deformations.get(id(0, n)) as number[])[1];
    escalaVisible(R, Math.abs(u1), 0.15);
    console.log(`[SAP 2-007] pf=${pf} · malla ${n}×${n} · Ux(1) = ${u1.toFixed(4)} ft · Uy(9) = ${u9.toFixed(4)} ft (SAP2000 thin 0.0939 / thick 0.0927 · MacNeal-Harder 0.0940)`);
  },
};
