import { diafragmaConApoyo } from "./utils/diafragmaConApoyo";
import { insertionSprings } from "./utils/insertionPoint";
import { atadurasDeArista } from "./utils/atarAristas";
import {
  Node,
  Element,
  ElementInputs,
  NodeInputs,
  DeformOutputs,
} from "./data-model.js";
import createModule from "./cpp/built/deform.js";
import { releasesA12 } from "./utils/releasesA12";
import { fijarAlabeoWasm, alabeoActivo } from "./utils/alabeoShell";

// @ts-ignore, load wasm
const mod = await createModule();

/**
 * DESPLAZAMIENTOS IMPUESTOS (el «Ground Displacement» de SAP2000, 30-nov-2026).
 * `nodeInputs.groundDisplacements` = valor por GDL; solo actúa donde `supports` restringe (como SAP2000:
 * en un GDL libre se ignora). Los GDL restringidos con valor 0 siguen eliminados (apoyo exacto). Los de
 * valor ≠ 0 salen del apoyo y se imponen con un muelle k + una fuerza k·t, CORRIGIENDO t hasta que
 * u = δ: t ← t + (δ − u). Cada vuelta reduce el error por S/(S+k) (S = rigidez condensada del GDL), así
 * que no depende de acertar con k — solo cuántas vueltas. Converge a 1e-13 relativo (lo mide aquí mismo).
 * Reacción en el GDL impuesto = k·(t − u), la fuerza que hace el apoyo. Sin el WASM tocado.
 */
export function deformCpp(
  nodes: Node[],
  elements: Element[],
  nodeInputs: NodeInputs,
  elementInputs: ElementInputs,
  springs?: Array<{ node: number; dof: number; k: number }>
): DeformOutputs {
  const gd = (nodeInputs as any)?.groundDisplacements as Map<number, number[]> | undefined;
  if (!gd || gd.size === 0 || nodes.length === 0) return deformCppBase(nodes, elements, nodeInputs, elementInputs, springs);
  const supports = new Map(nodeInputs.supports ?? []);
  const presc: Array<{ n: number; d: number; v: number }> = [];
  for (const [n, v] of gd) {
    const s = supports.get(n); if (!s) continue;
    const s2 = [...s] as typeof s;
    for (let d = 0; d < 6; d++) if (s[d] && Math.abs(v[d] ?? 0) > 0) { presc.push({ n, d, v: v[d] }); s2[d] = false; }
    supports.set(n, s2);
  }
  if (!presc.length) return deformCppBase(nodes, elements, nodeInputs, elementInputs, springs);
  // escala del muelle: rigidez axial/membrana mayor del modelo (E·t o E·A); en giros × L² del modelo
  let kT = 0;
  elements.forEach((_, i) => {
    const E = elementInputs.elasticities?.get(i) ?? 0;
    const a = elementInputs.thicknesses?.get(i) ?? elementInputs.areas?.get(i) ?? 0;
    kT = Math.max(kT, E * a);
  });
  if (!(kT > 0)) kT = 1;
  let L2 = 0;
  for (let k = 0; k < 3; k++) { const xs = nodes.map((p) => p[k]); L2 += (Math.max(...xs) - Math.min(...xs)) ** 2; }
  const kDe = (d: number) => (d < 3 ? kT : kT * (L2 || 1));
  const t = presc.map((p) => p.v);
  const vmax = Math.max(...presc.map((p) => Math.abs(p.v)));
  let out: DeformOutputs | undefined;
  let err = Infinity, it = 0;
  for (; it < 60; it++) {
    const loads = new Map<number, [number, number, number, number, number, number]>();
    for (const [n, f] of nodeInputs.loads ?? []) loads.set(n, [...f] as any);
    presc.forEach((p, j) => {
      const f = loads.get(p.n) ?? [0, 0, 0, 0, 0, 0];
      f[p.d] += kDe(p.d) * t[j]; loads.set(p.n, f);
    });
    const sp = [...(springs ?? []), ...presc.map((p) => ({ node: p.n, dof: p.d, k: kDe(p.d) }))];
    out = deformCppBase(nodes, elements, { ...nodeInputs, supports, loads } as NodeInputs, elementInputs, sp);
    err = 0;
    presc.forEach((p, j) => {
      const u = out!.deformations.get(p.n)?.[p.d] ?? 0;
      err = Math.max(err, Math.abs(p.v - u));
      t[j] += p.v - u;
    });
    if (err <= 1e-13 * vmax) break;
  }
  // el GDL impuesto vale EXACTAMENTE δ (lo que queda es < 1e-13·δ) y su reacción es la fuerza del muelle
  presc.forEach((p, j) => {
    const u = out!.deformations.get(p.n)!;
    const tPrev = t[j] - (p.v - u[p.d]);   // el t con el que se resolvió la última vuelta
    const R = kDe(p.d) * (tPrev - u[p.d]);
    u[p.d] = p.v;
    const r = (out!.reactions.get(p.n) ?? [0, 0, 0, 0, 0, 0]) as number[];
    r[p.d] = R; out!.reactions.set(p.n, r as any);
  });
  if (err > 1e-9 * vmax) console.warn(`[deform] desplazamientos impuestos: no convergió (error ${err.toExponential(2)} tras ${it} vueltas)`);
  (out as any).groundDispIter = { vueltas: it + 1, error: err };
  return out!;
}

function deformCppBase(
  nodes: Node[],
  elements: Element[],
  nodeInputs: NodeInputs,
  elementInputs: ElementInputs,
  springs?: Array<{ node: number; dof: number; k: number }>
): DeformOutputs {
  if (nodes.length === 0) return;
  // Apoyos dentro de un diafragma: fijan el diafragma, como en ETABS (utils/diafragmaConApoyo).
  {
    const dc = diafragmaConApoyo(nodeInputs.supports as any, (nodeInputs as any).diaphragms);
    nodeInputs = { ...nodeInputs, supports: dc.supports as any, diaphragms: dc.diaphragms } as NodeInputs;
  }

  const gc: number[] = []; // Garage Collector

  // 1- Allocate data
  // Nodes
  const nodesPtr = allocate(nodes.flat(), Float64Array, mod.HEAPF64);
  gc.push(nodesPtr);

  // Elements
  const elementIndices = elements.flat();
  const elementsPtr = allocate(elementIndices, Uint32Array, mod.HEAPU32);
  gc.push(elementsPtr);
  const elementSizes = elements.map((e) => e.length);
  const elementSizesPtz = allocate(elementSizes, Uint32Array, mod.HEAPU32);
  gc.push(elementSizesPtz);

  // NodeInputs.supports
  const supportKeys = nodeInputs.supports
    ? Array.from(nodeInputs.supports.keys())
    : [];
  const supportValues = nodeInputs.supports
    ? Array.from(nodeInputs.supports.values())
        .flat()
        .map((b) => (b ? 1 : 0))
    : [];
  const supportKeysPtr = allocate(supportKeys, Uint32Array, mod.HEAPU32);
  gc.push(supportKeysPtr);
  const supportValuesPtr = allocate(supportValues, Uint8Array, mod.HEAPU8);
  gc.push(supportValuesPtr);

  // NodeInputs.loads
  const loadKeys = nodeInputs.loads ? Array.from(nodeInputs.loads.keys()) : [];
  const loadValues = nodeInputs.loads
    ? Array.from(nodeInputs.loads.values()).flat()
    : [];
  const loadKeysPtr = allocate(loadKeys, Uint32Array, mod.HEAPU32);
  gc.push(loadKeysPtr);
  const loadValuesPtr = allocate(loadValues, Float64Array, mod.HEAPF64);
  gc.push(loadValuesPtr);

  // ElementInputs
  const processElementInput = (inputMap: Map<number, number> | undefined) => {
    const keys = inputMap ? Array.from(inputMap.keys()) : [];
    const values = inputMap ? Array.from(inputMap.values()) : [];
    const keysPtr = allocate(keys, Uint32Array, mod.HEAPU32);
    gc.push(keysPtr);
    const valuesPtr = allocate(values, Float64Array, mod.HEAPF64);
    gc.push(valuesPtr);

    return {
      keysPtr,
      valuesPtr,
      size: keys.length,
    };
  };

  const elasticities = processElementInput(elementInputs.elasticities);
  const elasticitiesOrthogonal = processElementInput(
    elementInputs.elasticitiesOrthogonal
  );
  const areas = processElementInput(elementInputs.areas);
  const moiZ = processElementInput(elementInputs.momentsOfInertiaZ);
  const moiY = processElementInput(elementInputs.momentsOfInertiaY);
  const shearMod = processElementInput(elementInputs.shearModuli);
  const torsion = processElementInput(elementInputs.torsionalConstants);
  const thickness = processElementInput(elementInputs.thicknesses);
  const poisson = processElementInput(elementInputs.poissonsRatios);
  const shearAreasY = processElementInput(elementInputs.shearAreasY);
  const shearAreasZ = processElementInput(elementInputs.shearAreasZ);

  // Rigid offsets: Map<number, [factorI, factorJ]> → flat [factI, factJ, factI, factJ, ...]
  const rigidOffsetKeys = elementInputs.rigidOffsets ? Array.from(elementInputs.rigidOffsets.keys()) : [];
  const rigidOffsetValues = elementInputs.rigidOffsets ? Array.from(elementInputs.rigidOffsets.values()).flat() : [];
  const rigidOffsetKeysPtr = allocate(rigidOffsetKeys, Uint32Array, mod.HEAPU32); gc.push(rigidOffsetKeysPtr);
  const rigidOffsetValuesPtr = allocate(rigidOffsetValues, Float64Array, mod.HEAPF64); gc.push(rigidOffsetValuesPtr);

  // END RELEASES. Al C++ van SIEMPRE 12 banderas por barra, en el orden de
  // ETABS: [U1 U2 U3 R1 R2 R3] en el nudo I + los mismos seis en el nudo J.
  // El modelo de datos admite ademas la forma corta de 6 —solo rotaciones,
  // [TI,M2I,M3I,TJ,M2J,M3J]—, asi que aqui se expande a las 12 posiciones.
  const releaseKeys = elementInputs.momentReleases ? Array.from(elementInputs.momentReleases.keys()) : [];
  const releaseValues = elementInputs.momentReleases
    ? Array.from(elementInputs.momentReleases.values()).flatMap(releasesA12)
    : [];
  const releaseKeysPtr = allocate(releaseKeys, Uint32Array, mod.HEAPU32); gc.push(releaseKeysPtr);
  const releaseValuesPtr = allocate(releaseValues, Uint8Array, mod.HEAPU8); gc.push(releaseValuesPtr);

  // Allocate memory for the pointers that C++ will write the results pointers to
  const deformationsDataPtrOutPtr = mod._malloc(4); // Pointer to a pointer (size 4 for 32-bit WASM)
  gc.push(deformationsDataPtrOutPtr);
  const deformationsSizeOutPtr = mod._malloc(4); // Pointer to an int (size 4)
  gc.push(deformationsSizeOutPtr);
  const reactionsDataPtrOutPtr = mod._malloc(4);
  gc.push(reactionsDataPtrOutPtr);
  const reactionsSizeOutPtr = mod._malloc(4);
  gc.push(reactionsSizeOutPtr);

  // Springs (Winkler foundation, nodal). Layout: [node, dof, k, ...]
  // + el PUNTO DE INSERCION de las barras (nudo negativo, gdl -5/-6): utils/insertionPoint.ts
  const springsAll = [...(springs ?? []), ...insertionSprings(elementInputs), ...atadurasDeArista(nodes, elements, elementInputs)];
  const springsFlat: number[] = springsAll.flatMap((s) => [s.node, s.dof, s.k]);
  const springsPtr = allocate(
    springsFlat.length > 0 ? springsFlat : [0],
    Float64Array,
    mod.HEAPF64
  );
  gc.push(springsPtr);

  // Plate formulation per shell: 0=Mindlin (Shell-Thick), 1=Kirchhoff MZC (Shell-Thin)
  // Map<elemIdx, int>
  const plateFormulations = (elementInputs as any).plateFormulations as
    | Map<number, number> | undefined;
  const plateFormKeys = plateFormulations ? Array.from(plateFormulations.keys()) : [];
  const plateFormValues = plateFormulations ? Array.from(plateFormulations.values()) : [];
  const plateFormKeysPtr = allocate(plateFormKeys, Uint32Array, mod.HEAPU32);
  gc.push(plateFormKeysPtr);
  // C++ espera int* — usamos HEAPU32 ya que valores son 0/1 (positivos)
  const plateFormValuesPtr = allocate(plateFormValues, Uint32Array, mod.HEAPU32);
  gc.push(plateFormValuesPtr);

  // Drilling DOF formulation per shell:
  //   0 = penalty 1e-6 legacy, 1 = PyNite weak, 2 = Hughes-Brezzi (default C++)
  // Mapa puede estar vacío → C++ usa default = 2 (Hughes-Brezzi) en todos los shells.
  const drillingTypes = (elementInputs as any).drillingTypes as
    | Map<number, number> | undefined;
  const drillTypeKeys = drillingTypes ? Array.from(drillingTypes.keys()) : [];
  const drillTypeValues = drillingTypes ? Array.from(drillingTypes.values()) : [];
  const drillTypeKeysPtr = allocate(drillTypeKeys, Uint32Array, mod.HEAPU32);
  gc.push(drillTypeKeysPtr);
  const drillTypeValuesPtr = allocate(drillTypeValues, Uint32Array, mod.HEAPU32);
  gc.push(drillTypeValuesPtr);

  // Drilling penalty scale (factor sobre γ=G·t para Hughes-Brezzi)
  // Map vacío → default 1.0 (HB original).
  const drillingPenaltyScales = (elementInputs as any).drillingPenaltyScales as
    | Map<number, number> | undefined;
  const drillScaleKeys = drillingPenaltyScales ? Array.from(drillingPenaltyScales.keys()) : [];
  const drillScaleValues = drillingPenaltyScales ? Array.from(drillingPenaltyScales.values()) : [];
  const drillScaleKeysPtr = allocate(drillScaleKeys, Uint32Array, mod.HEAPU32);
  gc.push(drillScaleKeysPtr);
  const drillScaleValuesPtr = allocate(drillScaleValues, Float64Array, mod.HEAPF64);
  gc.push(drillScaleValuesPtr);

  // Property Modifiers estilo ETABS: multiplican la rigidez de membrana y de
  // flexion del shell. Existian en el C++ y los aplicaba shellQ4, pero SOLO
  // llegaban por el camino modal — el estatico no los recibia y valian 1.0.
  // Sin ellos no se puede representar un deck (poca flexion) ni una membrana.
  const memMods = (elementInputs as any).membraneModifiers as Map<number, number> | undefined;
  const bendMods = (elementInputs as any).bendingModifiers as Map<number, number> | undefined;
  const memModKeys = memMods ? Array.from(memMods.keys()) : [];
  const memModValues = memMods ? Array.from(memMods.values()) : [];
  const memModKeysPtr = allocate(memModKeys, Uint32Array, mod.HEAPU32);
  gc.push(memModKeysPtr);
  const memModValuesPtr = allocate(memModValues, Float64Array, mod.HEAPF64);
  gc.push(memModValuesPtr);
  const bendModKeys = bendMods ? Array.from(bendMods.keys()) : [];
  const bendModValues = bendMods ? Array.from(bendMods.values()) : [];
  const bendModKeysPtr = allocate(bendModKeys, Uint32Array, mod.HEAPU32);
  gc.push(bendModKeysPtr);
  const bendModValuesPtr = allocate(bendModValues, Float64Array, mod.HEAPF64);
  gc.push(bendModValuesPtr);

  // Modificadores DIRECCIONALES: 8 valores por elemento, en el orden del e2k
  // de ETABS -> F11 F22 F12 M11 M22 M12 V13 V23.
  const dirMods = (elementInputs as any).shellModifiers as Map<number, number[]> | undefined;
  const dirModKeys = dirMods ? Array.from(dirMods.keys()) : [];
  const dirModValues: number[] = [];
  if (dirMods) for (const k of dirModKeys) {
    const v8 = dirMods.get(k) as number[];
    for (let i = 0; i < 8; i++) dirModValues.push(v8[i] ?? 1);
  }
  const dirModKeysPtr = allocate(dirModKeys, Uint32Array, mod.HEAPU32);
  gc.push(dirModKeysPtr);
  const dirModValuesPtr = allocate(dirModValues, Float64Array, mod.HEAPF64);
  gc.push(dirModValuesPtr);

  // Angulo de eje local por barra, en grados (Map<elemIdx, deg>). Sin esto el
  // C++ montaba todas las barras sin girar y un modelo venido de ETABS con
  // perfiles en C o 2L a 90 grados no era la misma estructura.
  const locAng = (elementInputs as any).localAngles as Map<number, number> | undefined;
  const locAngKeys = locAng ? Array.from(locAng.keys()) : [];
  const locAngValues = locAng ? Array.from(locAng.values()) : [];
  const locAngKeysPtr = allocate(locAngKeys, Uint32Array, mod.HEAPU32);
  gc.push(locAngKeysPtr);
  const locAngValuesPtr = allocate(locAngValues, Float64Array, mod.HEAPF64);
  gc.push(locAngValuesPtr);

  // Diafragma rigido por nudo (`diaph` del .heks): nodo -> grupo
  const diaph = processElementInput((nodeInputs as any).diaphragms);

  // END LENGTH OFFSETS de CSI: [offI, offJ, rz] por barra. Solo viajan las barras que
  // rigidizan de verdad (rz > 0 y algun offset): con rz = 0 la matriz es la de siempre.
  const endOff = (elementInputs as any).endOffsets as Map<number, number[]> | undefined;
  const endOffKeys: number[] = [];
  const endOffValues: number[] = [];
  if (endOff) for (const [k, v] of endOff) {
    if (!v || !(v[2] > 0) || !(v[0] > 0 || v[1] > 0)) continue;
    endOffKeys.push(k);
    endOffValues.push(v[0] ?? 0, v[1] ?? 0, v[2] ?? 0);
  }
  const endOffKeysPtr = allocate(endOffKeys, Uint32Array, mod.HEAPU32);
  gc.push(endOffKeysPtr);
  const endOffValuesPtr = allocate(endOffValues, Float64Array, mod.HEAPF64);
  gc.push(endOffValuesPtr);

  // 2- Call C++ Function
  fijarAlabeoWasm(mod, elementInputs);   // enlace rigido de alabeo de las cascaras Q4 (opcion `alabeo`)
  const argsDeform: number[] = [
    nodesPtr,
    nodes.length,
    elementsPtr,
    elementIndices.length,
    elementSizesPtz,
    elements.length,
    supportKeysPtr,
    supportValuesPtr,
    supportKeys.length,
    loadKeysPtr,
    loadValuesPtr,
    loadKeys.length,
    elasticities.keysPtr,
    elasticities.valuesPtr,
    elasticities.size,
    areas.keysPtr,
    areas.valuesPtr,
    areas.size,
    moiZ.keysPtr,
    moiZ.valuesPtr,
    moiZ.size,
    moiY.keysPtr,
    moiY.valuesPtr,
    moiY.size,
    shearMod.keysPtr,
    shearMod.valuesPtr,
    shearMod.size,
    torsion.keysPtr,
    torsion.valuesPtr,
    torsion.size,
    thickness.keysPtr,
    thickness.valuesPtr,
    thickness.size,
    poisson.keysPtr,
    poisson.valuesPtr,
    poisson.size,
    elasticitiesOrthogonal.keysPtr,
    elasticitiesOrthogonal.valuesPtr,
    elasticitiesOrthogonal.size,
    // shearAreasY/Z: As=0 (default) → Timoshenko 5/6·A; As<0 → Bernoulli puro
    shearAreasY.keysPtr,
    shearAreasY.valuesPtr,
    shearAreasY.size,
    shearAreasZ.keysPtr,
    shearAreasZ.valuesPtr,
    shearAreasZ.size,
    // NOTE: `rigidOffsets` (los del fork original) no llega al C++. Los brazos rigidos de
    // CSI son `endOffsets` y van al final de la llamada. Los RELEASES van mas abajo,
    // detras del angulo de eje local.
    // Springs (Winkler): flat [node, dof, k, ...] array
    springsPtr,
    springsAll.length,
    // Plate formulation switch (Shell-Thin vs Shell-Thick): map<elemIdx, int>
    plateFormKeysPtr,
    plateFormValuesPtr,
    plateFormKeys.length,
    // Drilling DOF: 0=penalty1e6, 1=PyNiteWeak, 2=Hughes-Brezzi (default si map vacío)
    drillTypeKeysPtr,
    drillTypeValuesPtr,
    drillTypeKeys.length,
    // Drilling penalty scale (factor sobre γ=G·t)
    drillScaleKeysPtr,
    drillScaleValuesPtr,
    drillScaleKeys.length,
    // Property modifiers (membrana / flexion)
    memModKeysPtr,
    memModValuesPtr,
    memModKeys.length,
    bendModKeysPtr,
    bendModValuesPtr,
    bendModKeys.length,
    // Modificadores direccionales (8 por elemento)
    dirModKeysPtr,
    dirModValuesPtr,
    dirModKeys.length,
    // Angulo de eje local por barra (grados)
    locAngKeysPtr,
    locAngValuesPtr,
    locAngKeys.length,
    // End releases: 12 banderas por barra [U1 U2 U3 R1 R2 R3]_I + _J
    releaseKeysPtr,
    releaseValuesPtr,
    releaseKeys.length,
    // La union viga-muro de ETABS (`etabsjoint 1` en el .heks); apagada por defecto
    (elementInputs as any).etabsWallJoint === false ? 0 : 1,   // encendida salvo que se apague: por defecto como ETABS
    // Diafragma rigido (ux, uy, rz atados por planta; ver utils/rigidDiaphragm.h)
    diaph.keysPtr, diaph.valuesPtr, diaph.size,
    // Solidos H8 (elementos de 8 nudos): modos incompatibles salvo que se apaguen
    (elementInputs as any).solidIncompatible === false ? 0 : 1,
    // Output pointers
    deformationsDataPtrOutPtr,
    deformationsSizeOutPtr,
    reactionsDataPtrOutPtr,
    reactionsSizeOutPtr,
    // End length offsets (brazos rigidos de CSI): al final, detras de las salidas
    endOffKeysPtr,
    endOffValuesPtr,
    endOffKeys.length
  ];
  // MOTOR NATIVO (escritorio, 26-dic-2026): si el anfitrion instala `globalThis.__hekatanNativo`, el estatico lo resuelve
  // el ejecutable nativo (mismo C++ + Intel MKL PARDISO) con ESTOS argumentos y esta memoria; devuelve los dos vectores
  // planos y aqui se dejan en el heap como los habria dejado el WASM. Sin gancho: el WASM de siempre.
  const nativo = (globalThis as any).__hekatanNativo as
    | undefined
    | ((args: number[], heap: Uint8Array, alabeo: number) => { def: Float64Array; rea: Float64Array } | null);
  let hechoNativo = false;
  if (typeof nativo === "function") {
    const r = nativo(argsDeform, mod.HEAPU8, alabeoActivo(elementInputs) ? 1 : 0);
    if (r && r.def.length) {
      const pd = mod._malloc(8 * Math.max(1, r.def.length)), pr = mod._malloc(8 * Math.max(1, r.rea.length));
      mod.HEAPF64.set(r.def, pd / 8); mod.HEAPF64.set(r.rea, pr / 8);
      mod.HEAPU32[deformationsDataPtrOutPtr / 4] = pd; mod.HEAPU32[deformationsSizeOutPtr / 4] = r.def.length;
      mod.HEAPU32[reactionsDataPtrOutPtr / 4] = pr; mod.HEAPU32[reactionsSizeOutPtr / 4] = r.rea.length;
      hechoNativo = true;
    }
  }
  if (!hechoNativo) (mod._deform as any)(...argsDeform);

  // 3- Read Output Data
  // Read the pointers and sizes written by C++
  const deformationsDataPtr = mod.HEAPU32[deformationsDataPtrOutPtr / 4];
  const deformationsSize = mod.HEAPU32[deformationsSizeOutPtr / 4];
  const reactionsDataPtr = mod.HEAPU32[reactionsDataPtrOutPtr / 4];
  const reactionsSize = mod.HEAPU32[reactionsSizeOutPtr / 4];

  // Read the actual data from the pointers
  const deformationsFlat = new Float64Array(
    mod.HEAPF64.buffer,
    deformationsDataPtr,
    deformationsSize
  );
  const reactionsFlat = new Float64Array(
    mod.HEAPF64.buffer,
    reactionsDataPtr,
    reactionsSize
  );

  // 4- Convert flat output arrays back to Map format
  const deformations: DeformOutputs["deformations"] = new Map();
  for (let i = 0; i < deformationsSize; i += 7) {
    const nodeIndex = deformationsFlat[i];
    deformations.set(
      nodeIndex,
      Array.from(deformationsFlat.slice(i + 1, i + 7)) as [
        number,
        number,
        number,
        number,
        number,
        number
      ]
    );
  }

  const reactions: DeformOutputs["reactions"] = new Map();
  for (let i = 0; i < reactionsSize; i += 7) {
    const nodeIndex = reactionsFlat[i];
    reactions.set(
      nodeIndex,
      Array.from(reactionsFlat.slice(i + 1, i + 7)) as [
        number,
        number,
        number,
        number,
        number,
        number
      ]
    );
  }
  if (deformationsDataPtr) gc.push(deformationsDataPtr);
  if (reactionsDataPtr) gc.push(reactionsDataPtr);

  // Free Memory
  gc.forEach((ptr) => mod._free(ptr));

  return {
    deformations,
    reactions,
  };
}

// Utils
type TypedArrayConstructor =
  | Int8ArrayConstructor
  | Uint8ArrayConstructor
  | Uint8ClampedArrayConstructor
  | Int16ArrayConstructor
  | Uint16ArrayConstructor
  | Int32ArrayConstructor
  | Uint32ArrayConstructor
  | Float32ArrayConstructor
  | Float64ArrayConstructor;

function allocate<T extends TypedArrayConstructor>(
  data: number[],
  TypedArrayCtor: T,
  heapTypedArray: InstanceType<T>
): number {
  const buffer = new TypedArrayCtor(data);
  const pointer = mod._malloc(buffer.length * buffer.BYTES_PER_ELEMENT);
  // Releer la vista del heap DESPUES del _malloc. Con -s ALLOW_MEMORY_GROWTH, si el
  // malloc necesita agrandar la memoria, emscripten crea un ArrayBuffer NUEVO y todas
  // las vistas viejas (mod.HEAPF64, HEAPU32, HEAPU8) quedan DETACHED. Como el argumento
  // `heapTypedArray` se evalua en el sitio de llamada (antes del malloc), usarlo tal cual
  // lanza "Cannot perform %TypedArray%.prototype.set on a detached ArrayBuffer" — y pasa
  // justo con los modelos grandes, que son los que obligan a crecer el heap.
  const heap: any =
    (TypedArrayCtor as any) === Float64Array ? mod.HEAPF64 :
    (TypedArrayCtor as any) === Uint32Array  ? mod.HEAPU32 :
    (TypedArrayCtor as any) === Uint8Array   ? mod.HEAPU8  :
    heapTypedArray;
  heap.set(buffer, pointer / buffer.BYTES_PER_ELEMENT);

  return pointer;
}
