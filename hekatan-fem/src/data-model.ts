import { State } from "vanjs-core";

// Analytical Model
export type Mesh = {
  nodes?: State<Node[]>;
  elements?: State<Element[]>;
  nodeInputs?: State<NodeInputs>;
  elementInputs?: State<ElementInputs>;
  deformOutputs?: State<DeformOutputs>;
  analyzeOutputs?: State<AnalyzeOutputs>;
  /**
   * SELLO DEL CASO. Identifica el modelo + el caso de carga que se esta
   * MOSTRANDO ahora mismo. Cuando esta puesto, el visor compara este valor con
   * el `caseId` que traen `deformOutputs` y `analyzeOutputs` y **se niega a
   * pintar** si no coinciden.
   *
   * Existe porque el bug de la deformada no fue un error de calculo: fue un
   * resultado VIEJO pintado sobre un modelo NUEVO. Un calculo que llega tarde
   * (el modal, un arrastre de slider, un boton asincrono) trae el sello de
   * cuando arranco; si el modelo cambio por debajo, el sello ya no cuadra y el
   * dibujo se descarta en vez de mentir.
   *
   * Sin sello (cadena vacia o `undefined`) el visor se comporta como siempre.
   */
  caseId?: State<string>;
};

// The geometry of any structure can be represented by these two entities:
export type Node = [number, number, number]; // position coordinates [x,y,z]
export type Element = number[]; // indices of the nodes list

export type NodeInputs = {
  supports?: Map<
    number,
    [boolean, boolean, boolean, boolean, boolean, boolean]
  >;
  loads?: Map<number, [number, number, number, number, number, number]>;
  /**
   * Desplazamiento IMPUESTO en los GDL restringidos de un nudo: el «Ground Displacement» de
   * SAP2000 (JOINT LOADS - GROUND DISPLACEMENT). [ux uy uz rx ry rz]; solo actúa en los GDL que
   * `supports` fija (en un GDL libre se ignora, como SAP2000). Ver deformCpp.ts.
   */
  groundDisplacements?: Map<number, [number, number, number, number, number, number]>;
  /**
   * Masa concentrada en el nudo, en toneladas. La que NO sale del peso propio
   * de los elementos.
   *
   * En ETABS la fuente de masa son dos interruptores independientes:
   * `INCLUDEELEMENTS` (rho*A*L) e `INCLUDELOADS` (patrones de carga entre g).
   * El CIMENTAC del GAD RIOCHICO tiene el primero en "No" y el segundo en "Yes"
   * con PP y SCP: alli la masa no es el peso propio, son las cargas.
   */
  masses?: Map<number, number>;
  /**
   * Diafragma rigido al que pertenece cada nudo (0 o ausente = ninguno).
   *
   * Un diafragma rigido ata Ux, Uy y Rz de todos los nudos del mismo id: la
   * planta se mueve como un solido en su plano. ETABS lo pone como
   * RESTRICCION, no como rigidez, y sin el un modelo con losas de diafragma
   * sale mucho mas flexible.
   */
  diaphragms?: Map<number, number>;
};

export type SectionShape = {
  type: "rect" | "circ" | "I" | "HSS" | "CFT" | "L" | "2L" | "C" | "2C" | "T" | "pipe" | "coldC";
  // rect: rectangular | circ: circular | I: I/W beam | HSS: hollow rect tube
  // CFT: concrete-filled tube | L: angle | 2L: double angle
  // C: channel | 2C: double channel | T: tee | pipe: circular hollow
  // coldC: cold-formed C/Z
  b?: number;   // width (rect) or flange width (I/C/T) or leg width (L) or outer width (HSS)
  h?: number;   // height (rect) or depth (I/C/T) or leg height (L) or outer height (HSS)
  d?: number;   // diameter (circ/pipe)
  tw?: number;  // web thickness (I/C/T) or wall thickness (HSS/pipe) or leg thickness (L)
  tf?: number;  // flange thickness (I/C/T)
  t?: number;   // uniform thickness (L/coldC)
  r?: number;   // corner radius (HSS/CFT/coldC)
  lip?: number; // lip length (coldC)
  dis?: number; // separation between shapes (2L/2C)
  name?: string; // profile name e.g. "W14x82", "L50x3", "C100x50x2"
  fillE?: number; // CFT: E del hormigon de relleno (mismas unidades que E); con el, el s2k sale como Section Designer
};

export type ElementInputs = {
  /**
   * DECK colaborante por cáscara (m y kN/m²), como la «Deck Section» de ETABS:
   * tc = loseta sobre el nervio, hr = altura del nervio, wrt / wrb = ancho del nervio
   * arriba / abajo, sr = paso de nervios, w = peso de la lámina. MEDIDO en ETABS 22
   * (13-sep-2026): la membrana del deck tiene espesor tc (sin nervio) y el peso es
   * γc·(tc + hr·(wrt+wrb)/2/sr) + w. La cáscara lleva t = tc y la densidad equivalente.
   */
  deckSections?: Map<number, { tc: number; hr: number; wrt: number; wrb: number; sr: number; w: number }>;
  elasticities?: Map<number, number>;
  elasticitiesOrthogonal?: Map<number, number>;
  shearModuli?: Map<number, number>;
  areas?: Map<number, number>;
  momentsOfInertiaZ?: Map<number, number>;
  momentsOfInertiaY?: Map<number, number>;
  torsionalConstants?: Map<number, number>;
  thicknesses?: Map<number, number>;
  poissonsRatios?: Map<number, number>;
  densities?: Map<number, number>; // mass density per element (rho)
  polarMomentsOfInertia?: Map<number, number>; // I0 (polar moment of inertia, Paz formulation)
  shearAreasY?: Map<number, number>; // shear area in Y direction (Timoshenko beam)
  shearAreasZ?: Map<number, number>; // shear area in Z direction (Timoshenko beam)
  /** Carga uniformemente repartida sobre la barra, [wx, wy, wz] en GLOBALES.
   *
   *  No la usa el solver —esa carga entra al sistema como fuerzas nodales
   *  equivalentes, que es lo correcto y ya se hacia— sino `analyze()`, para
   *  poder devolver los esfuerzos de verdad. Sin ella, `analyze()` daba solo
   *  k*u y le faltaba el termino de EMPOTRAMIENTO PERFECTO: en una viga de 5 m
   *  con 20 kN/m salia V = 3.71 donde ETABS da 53.71, porque faltaban los
   *  wL/2 = 50, y M = 15.06 donde ETABS da 45.17, porque faltaban los
   *  wL^2/12 = 41.67. Los desplazamientos si eran exactos. */
  frameLoads?: Map<number, [number, number, number]>;
  /** Empotramiento perfecto GENERAL de la barra, 12 valores en GLOBALES (fe = -carga nodal
   *  equivalente). Lo ponen los lectores de CSI para cargas parciales/trapeciales y el peso
   *  propio consistente; `analyze()` lo suma a k*u. Se suma al de `frameLoads`. */
  frameFixedEnd?: Map<number, number[]>;
  rigidOffsets?: Map<number, [number, number]>; // [offsetI, offsetJ] rigid zone factors (0-1) at each end
  // END LENGTH OFFSETS de CSI: [offI, offJ, rigidZoneFactor] — longitudes en
  // unidades del modelo y factor 0-1. NO es `rigidOffsets` (el del fork original, que
  // ALARGA la barra): aqui el brazo va DENTRO de la luz y lo que se acorta es
  // el tramo flexible. Con rz = 0 —el defecto de ETABS— no cambia la rigidez.
  endOffsets?: Map<number, [number, number, number]>;
  /** PUNTO DE INSERCION (cardinal point de CSI): vector nudo -> centroide [d2, d3] en ejes LOCALES
   *  (m). K = R^T K R y esfuerzos del centroide; ver utils/insertionPoint.ts. Ausente = centroide. */
  insertionOffsets?: Map<number, [number, number]>;
  /**
   * Angulo de eje local de barra, en GRADOS, alrededor del eje 1 — el "local
   * axis angle" de CSI (`FrameObj.SetLocalAxes` de ETABS). Ausente = 0.
   * Gira la seccion sin mover la barra: una C 200x50 a 90 grados pasa de
   * I = 6.20e6 a 0.53e6 mm4, asi que sin esto un modelo importado de ETABS no
   * es la misma estructura por mucho que las secciones coincidan.
   */
  localAngles?: Map<number, number>;
  // Frame releases via static condensation. Two formats:
  //  6 flags: [TI,M2I,M3I, TJ,M2J,M3J]  (rotational only, legacy)
  // 12 flags: [FxI,FyI,FzI,TI,M2I,M3I, FxJ,FyJ,FzJ,TJ,M2J,M3J] (all DOFs, like ETABS)
  momentReleases?: Map<number, boolean[]>;
  // Partial fixity springs (semi-rigid connections), kip/in or kN/m, kip-in/rad or kN-m/rad
  // 12 values: [kFxI,kFyI,kFzI,kTI,kM2I,kM3I, kFxJ,kFyJ,kFzJ,kTJ,kM2J,kM3J]
  // 0 = no spring (fully released if release=true, fully fixed if release=false)
  // >0 = partial fixity spring stiffness
  partialFixitySprings?: Map<number, number[]>;
  insertionPoints?: Map<number, [number, number]>; // [dy, dz] offset from centroid in local coords
  sectionShapes?: Map<number, SectionShape>; // visual section data for rendering
  /**
   * Tipo de cascara por elemento (numeracion PROPIA de Hekatan; NO es la de la
   * OAPI: ETABS SetSlab usa 1 Thin / 2 Thick / 3 Membrane y SAP SetShell_1
   * 1 Thin / 2 Thick / 5 Membrane):
   *   0 = Shell-Thick, MITC4 (Mindlin)            [defecto]
   *   1 = Shell-Thin, Kirchhoff (MZC/DKQ)
   *   2 = «Membrane» PARA LOS EXPORTADORES
   *   3 = DKMQ de Katili
   *   4 = placa DSE de Wilson (cap. 8 de su libro), `shelltype <id> wilson`
   *
   * ⚠️ El 2 NO es membrana en el solver: ahi cae en el MITC4 igual que el 0
   * (medido con el WASM de 6be372b75, 16-sep: mismo w que el 0). La membrana
   * del SOLVER es flexion 0 (`bendingModifiers` = 0, o `shellModifiers` con
   * m11 = m22 = m12 = 0). Un modelo que quiera ser membrana en los dos sitios
   * pone las DOS cosas, como el galpon. Del 17 al 19-sep el 2 fue por error
   * la placa de Wilson; ahora es el 4.
   *
   * Por que el exportador lo escribe: ETABS y SAP reciben `MODELINGTYPE
   * "Membrane"` / `Type=Membrane` para que el fichero sea el MISMO elemento que
   * se monto por la OAPI (ITW patch test: 1.500000 por los dos caminos). El
   * 1.491651 que salia antes por fichero era el Poisson fijo, no el tipo
   * (tests/casos/export_fidelidad.mjs).
   */
  plateFormulations?: Map<number, number>;
  /** Drilling DOF (rotación θz normal al shell) por elemento:
   *   0 = penalty 1e-6 legacy (drilling efectivamente desacoplado — usar para
   *       compatibilidad con resultados previos)
   *   1 = PyNite weak spring (k_Rz = min(diag_rot)/1000)
   *   2 = Hughes-Brezzi 1989 / Ibrahimbegovic-Taylor-Wilson 1990  [DEFAULT]
   *       penalty acoplado al residual θz - 0.5·(∂v/∂x − ∂u/∂y),
   *       γ = G·t · drillingPenaltyScales[idx] (default scale=1.0).
   *
   * El modo 2 es el ÚNICO que transmite torsión losa↔viga consistente con
   * ETABS/SAP (referencia: CSI Analysis Reference Manual §10.1.1 cita
   * Taylor & Simo 1985 / Ibrahimbegovic & Wilson 1991; Wilson Cap 9
   * "Elemento de Membrana con Rotaciones Normales").
   */
  drillingTypes?: Map<number, number>;
  /** Enlace rigido de ALABEO de las cascaras Q4 (utils/alabeoShell.ts, shellQ4.cpp). Defecto true; false = sin el. */
  shellWarp?: boolean;
  drillingPenaltyScales?: Map<number, number>;
  /**
   * La union viga-muro de ETABS (medida el 2-sep-2026): en cada nudo de un muro
   * donde entra una barra, ETABS ata el giro drilling al giro de la arista
   * horizontal con c = E·t·(H/L)³/32. `etabsjoint 1` en el .heks. Apagado por
   * defecto: SAP2000 no lo hace. Ver addEtabsWallJoint en deform.cpp.
   */
  etabsWallJoint?: boolean;
  /** Solidos H8 (elementos de 8 nudos): modos incompatibles de Wilson-Taylor, como SAP2000 (defecto true). */
  solidIncompatible?: boolean;
  /**
   * Property modifiers de cascara, estilo ETABS
   * (Assign -> Area -> Stiffness Modifiers). Multiplican la rigidez de
   * MEMBRANA y de FLEXION del shell. Por defecto 1.0.
   *
   * Ya los usaban `shellQ4.cpp` y `shellThin.cpp`, y `deformCpp.ts` ya los
   * pasa al WASM, pero **no estaban declarados aqui**, asi que solo se podian
   * poner con un `as any`. Hacen falta para:
   *
   *   - **pure-plate**: `membraneModifiers = 0` deja la FLEXION sola. Es lo
   *     que SAP2000 llama Plate-Thin / Plate-Thick, y lo que el manual de CSI
   *     describe como «pure-plate behavior» (§10.1.1).
   *   - **deck / nervada / waffle**: una losa nervada no es una placa maciza
   *     de su canto total; sin poder bajarle la rigidez en una direccion sale
   *     rigida de mas.
   */
  membraneModifiers?: Map<number, number>;
  bendingModifiers?: Map<number, number>;
  /**
   * Property modifiers DIRECCIONALES por elemento, en el orden del .e2k:
   *
   *   [0..2] F11MOD F22MOD F12MOD   membrana
   *   [3..5] M11MOD M22MOD M12MOD   flexion
   *   [6..7] V13MOD V23MOD          cortante transversal
   *
   * Es lo que define una losa NERVADA o un DECK: rigido en el sentido del
   * nervio (M11 ~ 1) y blando cruzado (M22 ~ 0). Con un escalar no se puede
   * expresar — o se multiplica todo o nada, y poniendo 0 la matriz sale
   * singular. Si un elemento esta en este mapa, MANDAN estos y los escalares
   * de arriba quedan en 1.0.
   *
   * Ya estaba en el C++ (`shellModifiers`) y `deformCpp.ts` ya lo pasaba al
   * WASM; faltaba declararlo aqui.
   */
  shellModifiers?: Map<number, number[]>;
  /**
   * Modificadores de BARRA (seccion x objeto), en el orden de CSI:
   *   [A, As2, As3, J, I22, I33, Masa, Peso]
   * El motor NO los aplica: `areas`, `momentsOfInertia*`, `torsionalConstants`,
   * `shearAreas*` y `densities` ya llevan el valor EFECTIVO (bruto x factor).
   * Este mapa solo dice que parte es modificador, para que el e2k exportado
   * escriba la seccion BRUTA y `PROPMODA ... PROPMODW` en el LINEASSIGN.
   */
  propertyModifiers?: Map<number, number[]>;
};

export type DeformOutputs = {
  deformations?: Map<number, [number, number, number, number, number, number]>;
  reactions?: Map<number, [number, number, number, number, number, number]>;
  /** Sello del modelo/caso con el que se calculo esto. Ver `Mesh.caseId`. */
  caseId?: string;
};

export type AnalyzeOutputs = {
  /** Sello del modelo/caso con el que se calculo esto. Ver `Mesh.caseId`. */
  caseId?: string;
  normals?: Map<number, [number, number]>;
  shearsY?: Map<number, [number, number]>;
  shearsZ?: Map<number, [number, number]>;
  torsions?: Map<number, [number, number]>;
  bendingsY?: Map<number, [number, number]>;
  bendingsZ?: Map<number, [number, number]>;
  /** Carga de vano equivalente de cada barra, [q1, q2, q3] en LOCALES (kN/m, sentido de la carga): −(fe_i + fe_j)/L.
   *  Exacta en carga uniforme (peso propio, frameload). Con ella el diagrama de M a lo largo de la barra es la
   *  parábola M(x) = M_i + (M_j − M_i)·x/L − (q/2)·x·(L − x) (ver diagramaCSI.ts). */
  cargaVano?: Map<number, [number, number, number]>;
  bendingXX?: Map<number, number[]>;
  bendingYY?: Map<number, number[]>;
  bendingXY?: Map<number, number[]>;
  membraneXX?: Map<number, number[]>;
  membraneYY?: Map<number, number[]>;
  membraneXY?: Map<number, number[]>;
  tranverseShearX?: Map<number, number[]>;
  tranverseShearY?: Map<number, number[]>;
  vonMises?: Map<number, number[]>;
  /** Momentos de cascara SIN promediar entre elementos: en el centroide (un numero por
   *  elemento) y en sus 4 joints (Shell-Thick de CSI). Signo de CSI. Para comparar con
   *  AreaForceShell de ETABS/SAP2000 elemento a elemento; el colormap usa bendingXX. */
  bendingXXcentro?: Map<number, number>;
  bendingYYcentro?: Map<number, number>;
  bendingXYcentro?: Map<number, number>;
  bendingXXjoint?: Map<number, number[]>;
  bendingYYjoint?: Map<number, number[]>;
  bendingXYjoint?: Map<number, number[]>;
  membraneXXcentro?: Map<number, number>;
  membraneYYcentro?: Map<number, number>;
  membraneXYcentro?: Map<number, number>;
  membraneXXjoint?: Map<number, number[]>;
  membraneYYjoint?: Map<number, number[]>;
  membraneXYjoint?: Map<number, number[]>;
  /** Presión de contacto Winkler/soil (kN/m² o tonf/m²). Usado por zapatas con springs. */
  pressure?: Map<number, number[]>;
  /**
   * Tensiones de los SÓLIDOS H8, por elemento: 8 puntos de Gauss × [σxx, σyy, σzz, τxy, τyz, τxz]
   * (kN/m²). El punto de Gauss g lleva los mismos signos (ξ, η, ζ) que el nudo g del elemento.
   * El visor las extrapola a los nudos y promedia entre elementos (`hekatan-ui … utils/solidos.ts`).
   */
  solidStress?: Map<number, number[][]>;
  /** Von Mises de los sólidos H8 en sus 8 puntos de Gauss (kN/m²). */
  solidVonMises?: Map<number, number[]>;
  /**
   * Override opcional del rango [min, max] del colormap por campo específico.
   * Keys: "pressure", "bendingXX", "vonMises", etc. (los del shell results dropdown).
   * Cualquier campo no listado aquí usa auto-escala.
   * Útil p.ej. para zapata: { pressure: [0, -q_adm] } fija rango de pressure pero NO afecta bendingXX.
   */
  colorMapRanges?: Record<string, [number, number]>;
};

export type ModalOutputs = {
  frequencies?: number[];    // natural frequencies [Hz]
  modeShapes?: number[][];   // mode shapes [mode_index][dof_index], normalizadas a máx = 1
  massParticipation?: number[][]; // [mode_index][6] ratios (ux,uy,uz,rx,ry,rz)

  // ── AÑADIDO 17-sep-2026 para el espectral estilo SAP2000 ──
  // Nada de lo de arriba cambia; esto es información que antes se perdía.
  //
  // Γ_mj = φ_mᵀ·M·r_j con φ MASA-NORMALIZADO (φᵀMφ = 1). El ratio de arriba es
  // Γ²/M_total: pierde el SIGNO y la escala absoluta, y sin signo los modos
  // acoplados (modo 2 = Y + torsión) no se combinan como en SAP2000.
  participationFactors?: number[][]; // [mode_index][6], unidades √masa
  totalMass?: number[];              // [6] masa que PUEDE participar por dirección
  // φ_masa_normalizado = modeShapes[m] · modeScales[m]
  modeScales?: number[];             // [mode_index]
};

// ═══════════════════════════════════════════════════════════════════════════
// LOAD PATTERNS & LOAD CASES — equivalente conceptual al diálogo ETABS
// ═══════════════════════════════════════════════════════════════════════════
// Pattern = "origen físico" de la carga (Dead, Live, Wind, EQX, ...). Los
//   códigos de diseño (ASCE/ACI/AISC/NEC) los combinan con factores
//   distintos, por eso hay que mantenerlos separados desde el origen.
// Case = "operación de análisis" (Linear Static, Modal, THA, RS, Pushover...)
//   que aplica uno o más patterns con factores de escala. Un mismo pattern
//   puede usarse en muchos cases (Dead service vs Dead pushover).

export type LoadPatternType =
  | "Dead"
  | "Live"
  | "Live (Roof)"
  | "Wind"
  | "Seismic"
  | "Snow"
  | "Rain"
  | "Temperature"
  | "Other";

export type LoadPattern = {
  /** Nombre único, e.g. "Dead", "Live", "EQX". Coincide con el `LC` que
   *  pueden referenciar las cargas nodales (nodeInputs.loads → POINTLOAD).  */
  name: string;
  type: LoadPatternType;
  /** Multiplicador de peso propio aplicado por el solver (γ·V·SW_mult).
   *  Típicamente 1.0 para Dead, 0 para los demás. */
  selfWeightMultiplier: number;
  /** Auto-lateral load — string informativo por ahora (e.g. "ASCE 7-22",
   *  "NSR-10", "None"). En el futuro: trigger de generación automática de
   *  fuerzas estáticas equivalentes. */
  autoLateralLoad?: string;
};

export type LoadCaseType =
  | "Linear Static"
  | "Modal - Eigen"
  | "Modal - Ritz"
  | "Response Spectrum"
  | "Time History - Linear"
  | "Time History - Nonlinear"
  | "Nonlinear Static (Pushover)"
  | "Buckling"
  | "Multi-step Static"
  | "Moving Load"
  | "Steady State"
  | "Power Spectral Density"
  | "Hyperstatic"
  /** Secuencia constructiva automática por niveles (Auto Construction Sequence de ETABS), lineal: secuenciaConstructiva.ts */
  | "Construction Sequence";

export type LoadCase = {
  name: string;
  type: LoadCaseType;
  /** Patterns aplicados con factor de escala. Vacío si el case no usa
   *  patterns (e.g. Modal-Eigen). */
  patterns?: Array<{ pattern: string; scaleFactor: number }>;
  /** Condición inicial — "Zero" parte del estado descargado, "Preset"
   *  hereda del case anterior (típico en multi-stage analyses). */
  initialCondition?: "Zero" | "Preset";
  /** Sólo para Modal cases — número máximo de modos a calcular. */
  maxModes?: number;
};

// ═══════════════════════════════════════════════════════════════════════════
// LOAD COMBINATIONS (combinaciones lineales de cases para diseño)
// ═══════════════════════════════════════════════════════════════════════════
// Combo = Σ (case_i × SF_i). No requiere re-análisis, solo suma de
// resultados. Típico de códigos: ASCE 7-22 LRFD genera ~12 combos, ACI 318
// otros ~8, AISC 360 LRFD/ASD ~10 cada uno.

export type LoadCombinationType =
  | "Linear Add"
  | "Envelope"
  | "Absolute Add"
  | "SRSS";

export type LoadCombination = {
  name: string;          // e.g. "1.2D+1.6L", "0.9D+1.0W"
  type: LoadCombinationType;
  cases: Array<{ case: string; scaleFactor: number }>;
};
