/**
 * ETABS .e2k File Parser
 * Converts ETABS text model files into Hekatan mesh data.
 *
 * Supported sections:
 *   CONTROLS (units), STORIES, MATERIAL PROPERTIES, FRAME SECTIONS,
 *   POINT COORDINATES, LINE CONNECTIVITIES, AREA CONNECTIVITIES,
 *   POINT ASSIGNS (restraints), LINE ASSIGNS (section assignment),
 *   FRAME OBJECT LOADS
 */
import type { Node, Element, NodeInputs, ElementInputs, SectionShape } from "hekatan-fem";
import { getTransformationMatrix, desfaseDeInsercionE2k, trasladarCargaAlNudo, condensarCargaPorLiberaciones, phiTimoshenkoBarra, releases12 } from "hekatan-fem";
import { cftSectionEc, cftPipeSectionEc, iSectionCsi, tubeSectionCsi, channelSectionCsi, dblAngleSectionCsi } from "./cadSections";
import { propiedadesSD, formaDesdeE2k, type PiezaSD } from "./sectionDesigner";
import { cargaBarraConsistente, acumularCargaBarra } from "./cargaBarraConsistente";
import { reticularEtabs } from "./losaReticular";
import { pavimentar } from "../cli-modeler/pavimentador";
import { brazosAutomaticosETABS } from "./brazosAutomaticos";

export interface E2kGrid {
  label: string;   // "A", "B", "1", "2", etc.
  dir: "X" | "Y";
  coord: number;
}

/**
 * Un NIVEL AUXILIAR de ETABS. En el `.e2k` es `REFERENCEPLANE ... Z <z>` y va
 * dentro de `$ GRIDS`, **no** dentro de `$ STORIES`.
 *
 * Y esa es la respuesta a por que **no cortan nada**: son entidades de
 * REJILLA, ayudas de dibujo, igual que una linea de ejes. Lo unico que parte un
 * elemento es una PLANTA de verdad, y solo a las columnas que la atraviesan
 * (`nStories`). Un arco o una cascara curva pasan por la cota de una planta sin
 * que eso sea una union, y partirlos ahi estropea el modelo.
 */
export interface E2kPlanoRef {
  z: number;
}

/** `LOADPATTERN "CM" TYPE "Super Dead" SELFWEIGHT 0` */
export interface E2kPatron { name: string; type: string; sw: number }

/** Las cargas del fichero separadas por patron, ya en kN y m. `elem`/`node` = indice del motor. */
export interface E2kCargasPorPatron {
  patrones: E2kPatron[];
  /** Lineas `MASSSOURCE…` tal cual (solo nombres de patron y factores). */
  masaFuente: string[];
  /** Lineas `SEISMIC …` tal cual (coeficientes y nombres de planta). */
  sismoEstatico: string[];
  barras: { elem: number; lc: string; dir: string; type: "UNIFF" | "TRAPF";
            val: number; fs?: number; fe?: number; rs?: number; re?: number }[];
  areas: { elem: number; lc: string; dir: string; q: number }[];
  puntuales: { node: number; lc: string; v: number[] }[];
}

import { tomarBase, resumenPreservado, type BaseE2k } from "./e2kParche";

export interface E2kModel {
  units: { force: string; length: string };
  stories: { name: string; height: number; elev: number }[];
  grids: E2kGrid[];
  /** Los niveles AUXILIARES (`REFERENCEPLANE`). Se dibujan; NO cortan nada. */
  planosRef: E2kPlanoRef[];
  materials: Map<string, { type: string; E: number; G: number; nu: number; fy?: number; fc?: number; density?: number }>;
  frameSections: Map<string, { material: string; shape: string; D: number; B: number; TF: number; TW: number; T?: number; R?: number; fillMaterial?: string; modI2?: number; modI3?: number; mods?: number[];
                               /** SHAPE "General": las propiedades vienen escritas (unidades del fichero). */
                               AREA?: number; AS2?: number; AS3?: number; I33?: number; I22?: number; TORSION?: number }>;
  nodes: Node[];
  nodeNames: string[];           // e2k point name → index in nodes[]
  nodeNameToIdx: Map<string, number>;
  elements: Element[];
  elementNames: string[];
  elementTypes: string[];        // "COLUMN" | "BEAM" | "BRACE"
  elementStories: string[];
  elementSections: Map<number, string>;  // elemIdx → section name
  nodeInputs: NodeInputs;
  elementInputs: ElementInputs;
  sectionShapes: Map<number, SectionShape>;
  /**  = las que hay en el fichero ·  = las que llegaron
   *  a ser elementos. Si no coinciden, algo se perdio por el camino. */
  /** Las propiedades de muelle del fichero, por nombre. Ver `e2kMuelles.ts`. */
  springProps: Map<string, { tipo: "point" | "line" | "area"; k: number[] }>;
  info: { nNodes: number; nFrames: number; nAreas: number; nAreasMontadas?: number;
          nSDCompuestas?: number; nSDLeidas?: number;
          /** Trozos del modelo que no llegan a ningun apoyo (ver `piezasFlotantes`). */
          nPiezasFlotantes?: number; nNudosFlotantes?: number;
          title: string };
  /** Raw text blocks from original e2k for round-trip export */
  rawSections?: Map<string, string[]>;
  /** Foto del modelo recien importado (para detectar ediciones y parchear el crudo al exportar, ver e2kParche.ts). */
  base?: BaseE2k;
  /** Cargas nodales POR PATRÓN (kN y kN·m), con el peso propio dentro de su patrón y las cargas
   *  NOCIONALES ya calculadas. `nodeInputs.loads` sigue siendo la SUMA de todos (carga de servicio). */
  cargasPatron?: Map<string, Map<number, number[]>>;
  /** Empotramiento (12, globales) de las LINELOAD por patrón y barra: el `fixedend` del .heks (e2kAHeks). */
  fixedEndPatron?: Map<string, Map<number, number[]>>;
  /** Diafragma RÍGIDO por nudo: id 1..n, uno por (nombre del diafragma, planta). Sale del `DIAPH` de
   *  los AREAASSIGN (todos los nudos de la malla de la losa) y de los POINTASSIGN. */
  diafragmas?: Map<number, number>;
  /** Peso propio de cada barra (con `pesoBarrasAparte`): q en kN/m hacia −Z, aplicado de s0 a s1 (m, medidos
   *  desde el nudo I). Lo parte `coserModelo` con la barra. */
  pesoBarras?: Map<number, { q: number; s0: number; s1: number }>;
  /** Con `losaUnaDireccion`: la carga de las losas en una dirección sobre cada barra, en puntos (s en m desde el nudo
   *  I, P en kN hacia −Z, patrón). La parte `coserModelo` con la barra. */
  cargasLosa?: Map<number, Array<{ s: number; P: number; lc: string }>>;
  /** Barra → factor de zona rígida (RIGIDZONE) leído del fichero (0..1). */
  zonaRigida?: Map<number, number>;
  /** Lo que ETABS ANALIZA además de la geometría (patrones, fuente de masa, sismo por coeficiente,
   *  espectros y casos de espectro). Lo escribe `e2kAHeks` como directivas del `.heks`. */
  analisis?: AnalisisE2k;
}

/** Lo que el `.e2k` dice de CÓMO se analiza (no de qué se analiza). Unidades ya en kN y m. */
export interface AnalisisE2k {
  patrones: Array<{ nombre: string; tipo: string; pesoPropio: number;
                    nocional?: { base: string; factor: number; dir: "X" | "Y" } }>;
  /** MASSSOURCE (la que lleva ISDEFAULT, o la primera). */
  fuenteMasa?: { elementos: boolean; cargas: boolean; lateral: boolean; lump: boolean; patrones: Array<[string, number]> };
  /** SEISMIC "User Coefficient": V = C·W, F_x ∝ w_x·h_x^k, con la excentricidad ±ecc·(lado de la planta). */
  sismos: Array<{ nombre: string; tipo: string; dir: "X" | "Y"; signoEcc: -1 | 0 | 1; ecc: number; coef?: number; k?: number }>;
  /** FUNCTION … FUNCTYPE "SPECTRUM": pares (T, Sa) tal cual (Sa en las unidades del fichero, normalmente g). */
  espectros: Map<string, { T: number[]; Sa: number[]; amort: number }>;
  /** LOADCASE … "Response Spectrum": dirección, función, factor de escala (a m/s² ya convertido) y excentricidad. */
  casosRS: Array<{ nombre: string; dir: "U1" | "U2" | "U3"; func: string; sf: number; amort: number; ecc: number; combModal?: string }>;
  nModos?: number;
  /** Análisis directo AISC: barras con EA y EI × 0.8 (el G no se toca) y el método de reducción que dice el e2k. */
  metodoDirecto?: { barras: number; acero?: string; compuesto?: string; /** a que se aplico el 0.8 */ sobre?: "ambos" | "EI" | "EA" };
  /** Orificios (`AREAASSIGN … OPENING "Yes"`): cuántos se leyeron y cuántos recortaron una losa. */
  orificios: { leidos: number; recortes: number; /** m² que los orificios quitaron, por propiedad de la losa */ areaPorSeccion: Record<string, number> };
  /** Cada sección de barra, clasificada SOLO con lo que dice el fichero: clase del material (`MATERIAL … TYPE`),
   *  para qué se usa (`LINE … BEAM|COLUMN|BRACE`) y su tipo de diseño (`CONCRETESECTION … TYPE`). */
  secciones?: Array<{ nombre: string; material: string; clase: string; forma: string; usos: string[]; diseno?: string; aviso?: string }>;
}

export interface OpcionesE2k {
  /** Brazos rígidos AUTOMÁTICOS de ETABS («Automatic from connectivity») en las barras sin LENGTHOFF,
   *  con el RIGIDZONE de cada barra. Lo que hace ETABS por defecto; el lector solo lo aplica cuando se
   *  le pide (los `.e2k` que escribe Hekatan ya traen sus brazos). */
  brazosAuto?: boolean;
  /** `true` = aplicar el ANALYSISMETHOD "DIRECT ANALYSIS" del e2k (E × 0.8 en acero y CFT con diseño). Por defecto no; e2kAHeks lo enciende. */
  metodoDirecto?: boolean | "ambos" | "EI" | "EA";
  /** Con `metodoDirecto`: a que grupo se aplica. "todo" (defecto) | "acero" (solo barras de acero, no CFT) | "compuesto" (solo CFT). Diagnostico. */
  metodoDirectoGrupo?: "todo" | "acero" | "compuesto";
  /** El peso propio de las BARRAS no va a las cargas nodales: se devuelve en `pesoBarras` (carga por metro y el
   *  tramo que pesa) para repartirlo DESPUÉS de partir las barras por la malla (`coserModelo`). Si se reparte
   *  antes, una viga partida en 12 trozos recibe el peso de la viga entera en sus dos extremos y la flecha a
   *  media luz sale corta (medido: 2.9 % del Uz máximo en Dead contra ETABS en un edificio de acero). */
  pesoBarrasAparte?: boolean;
  /** LOSAS EN UNA DIRECCIÓN como ETABS (2-oct-2026): el área `PROPTYPE "Deck"` o la membrana con `ONEWAYLOADDIST "Yes"`
   *  no manda su carga de área ni su peso propio a sus esquinas: los lleva en el sentido del eje local 1 (+X girado
   *  `ANG`) a la viga más cercana que cruza (la vigueta), como ETABS. Se devuelve en `cargasLosa` (cargas puntuales
   *  sobre cada barra) para repartirlo después de partir las barras. Medido en un centro comercial de acero con deck:
   *  en las esquinas, la inercia polar de la masa salía 6-33 % mayor que la de ETABS y el modo de torsión 7.4 % largo. */
  losaUnaDireccion?: boolean;
}

/**
 * Los tokens de modificadores del .e2k, LEIDOS de ETABS (no inventados):
 * cadenas UTF-16 de ETABS.exe (v19) y ETABS.dll (v22), 4-oct-2026.
 *  - FRAMESECTION: AMOD A2MOD A3MOD JMOD I2MOD I3MOD MMOD WMOD (en .$et reales,
 *    p. ej. `FRAMESECTION "VIGA"  I3MOD 0,5`).
 *  - LINEASSIGN (modificador del OBJETO): PROPMODA PROPMODA2 PROPMODA3 PROPMODT
 *    PROPMODI22 PROPMODI33 PROPMODM PROPMODW.
 *  - AREAASSIGN: PROPMODF11 PROPMODF22 PROPMODF12 PROPMODM11 PROPMODM22
 *    PROPMODM12 PROPMODV13 PROPMODV23 PROPMODM PROPMODW.
 * Orden de barra = el de CSI: [A, As2, As3, J, I22, I33, Masa, Peso].
 */
export const FRAME_SEC_MODS = ["AMOD", "A2MOD", "A3MOD", "JMOD", "I2MOD", "I3MOD", "MMOD", "WMOD"];
export const LINE_ASSIGN_MODS = ["PROPMODA", "PROPMODA2", "PROPMODA3", "PROPMODT",
                                 "PROPMODI22", "PROPMODI33", "PROPMODM", "PROPMODW"];
export const AREA_ASSIGN_MODS = ["PROPMODF11", "PROPMODF22", "PROPMODF12", "PROPMODM11", "PROPMODM22",
                                 "PROPMODM12", "PROPMODV13", "PROPMODV23", "PROPMODM", "PROPMODW"];
/** Lee los tokens `k valor` de una linea; undefined si no hay ninguno. Acepta coma decimal. */
/** «Concrete Tee» (D canto total, B ancho del ala, TF espesor del ala, TW ancho del alma; ala arriba). */
function propsTee(D: number, B: number, TF: number, TW: number) {
  const hw = Math.max(D - TF, 0), Af = B * TF, Aw = TW * hw, A = Af + Aw;
  const yc = A > 0 ? (Af * TF / 2 + Aw * (TF + hw / 2)) / A : 0;                 // desde la cara superior
  const Iz = B * TF ** 3 / 12 + Af * (yc - TF / 2) ** 2 + TW * hw ** 3 / 12 + Aw * (TF + hw / 2 - yc) ** 2;
  const Iy = TF * B ** 3 / 12 + hw * TW ** 3 / 12;
  const roark = (a0: number, b0: number) => { const a = Math.min(a0, b0), b = Math.max(a0, b0); return b * a ** 3 * (1 / 3 - 0.21 * (a / b) * (1 - a ** 4 / (12 * b ** 4))); };
  const J = roark(B, TF) + (hw > 0 ? roark(hw, TW) : 0);
  return { A, Iz, Iy, J, AsY: 5 / 6 * Af, AsZ: TW * D * 5 / 6 };
}

function leerMods(line: string, tokens: string[]): (number | undefined)[] | undefined {
  const v = tokens.map(k => {
    const m = line.match(new RegExp(`(?:^|\\s)${k}\\s+([-\\d.,eE+]+)`));
    return m ? parseFloat(m[1].replace(",", ".")) : undefined;
  });
  return v.some(x => x !== undefined) ? v : undefined;
}

/** C de chapa plegada (linea media, esquinas de radio t/2, labios de longitud LIP−t desde la esquina).
 *  Devuelve A, Iz (eje fuerte, alma vertical = I33), Iy (debil = I22) y J = t³·L/3. Con cache por medidas. */
const _coldCCache = new Map<string, { A: number; Iz: number; Iy: number; J: number }>();
function coldCProps(D: number, B: number, t: number, lip: number) {
  const key = `${D}|${B}|${t}|${lip}`;
  const hit = _coldCCache.get(key); if (hit) return hit;
  const r = t / 2, hw = D / 2 - t / 2, bw = B - t / 2, ll = Math.max(lip - t, 0), n = 48;
  const P: Array<[number, number]> = [];
  const line = (p: [number, number], q: [number, number]) => { for (let i = 0; i < n; i++) P.push([p[0] + (q[0] - p[0]) * i / n, p[1] + (q[1] - p[1]) * i / n]); };
  const arc = (cx: number, cy: number, a0: number, a1: number) => { for (let i = 0; i < n; i++) { const a = a0 + (a1 - a0) * i / n; P.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); } };
  const H = Math.PI / 2;
  if (ll > r) line([bw, hw - ll], [bw, hw - r]);
  arc(bw - r, hw - r, 0, H); line([bw - r, hw], [r, hw]); arc(r, hw - r, H, 2 * H);
  line([0, hw - r], [0, -hw + r]);
  arc(r, -hw + r, 2 * H, 3 * H); line([r, -hw], [bw - r, -hw]); arc(bw - r, -hw + r, 3 * H, 4 * H);
  if (ll > r) line([bw, -hw + r], [bw, -hw + ll]); P.push([bw, -hw + Math.max(ll, r)]);
  let L = 0, sx = 0;
  const seg: Array<[number, number, number, number, number]> = [];
  for (let i = 0; i + 1 < P.length; i++) {
    const dx = P[i + 1][0] - P[i][0], dy = P[i + 1][1] - P[i][1], l = Math.hypot(dx, dy);
    seg.push([l, (P[i][0] + P[i + 1][0]) / 2, (P[i][1] + P[i + 1][1]) / 2, dx, dy]); L += l; sx += l * (P[i][0] + P[i + 1][0]) / 2;
  }
  const cx = sx / L; let Ix = 0, Iy = 0;
  for (const [l, x, y, dx, dy] of seg) { Ix += t * l * (y * y + dy * dy / 12); Iy += t * l * ((x - cx) ** 2 + dx * dx / 12); }
  const out = { A: L * t, Iz: Ix, Iy, J: t ** 3 * L / 3 };
  _coldCCache.set(key, out); return out;
}

export function parseE2k(text: string, opciones: OpcionesE2k = {}): E2kModel {
  const lines = text.split(/\r?\n/);

  // State
  const units = { force: "TONF", length: "M" };
  const stories: E2kModel["stories"] = [];
  const materials: E2kModel["materials"] = new Map();
  const frameSections: E2kModel["frameSections"] = new Map();
  const noPrismaticas = new Map<string, { ini: string; fin: string; vari3: string; vari2: string }>();
  /**
   * name → [x, y, dz] en planta. El TERCER numero de un `POINT` es la CAIDA de
   * ese punto por debajo de la cota de su planta, y hasta el 2026-08-28 se
   * ignoraba.
   *
   *     POINT "227"  12.325 4.064 3.288
   *
   * No daba error: colocaba el punto a la cota de la planta y la barra que
   * nacia ahi se quedaba flotando, porque los demas nudos SI estaban donde
   * tocaba. En el edificio real lo llevan 398 de sus 605 puntos.
   */
  const pointCoords = new Map<string, [number, number, number]>();
  const lineConns: { name: string; type: string; pt1: string; pt2: string; nStories: number }[] = [];
  // ── LAS AREAS ────────────────────────────────────────────────────────
  // `areaConns` guardaba los puntos y NO SE USABA para nada mas que contar
  // (`info.nAreas`): el `.e2k` se escribia con sus 900 losas, el parser las
  // VEIA, y al releerlo salian CERO shells — sin espesor, sin tipo de cascara,
  // sin modificadores y sin un solo aviso. El ciclo
  // Hekatan → .e2k → ETABS → .e2k → Hekatan perdia la losa entera y lo unico
  // que se notaba era un modelo mas flojo. Medido el 2026-08-28 con las 4
  // plantillas que llevan area (`cli/roundtrip_areas.mjs`).
  //
  // `dz` son los numeros del final de cada linea AREA: el SALTO DE PLANTA de
  // cada punto (0 = la del assign, 1 = una arriba). Es lo que distingue un
  // PANEL de muro —dos puntos en planta y dos plantas, `1 1 0 0`— de un FLOOR,
  // que los lleva todos a 0.
  const areaConns: { name: string; tipo: string; pts: string[]; dz: number[] }[] = [];
  // UN AREA puede ir asignada a VARIAS plantas (un AREAASSIGN por planta, como los pisos típicos):
  // por eso es una LISTA. Con un solo valor por nombre la última planta pisaba a las demás y la casa
  // MOD_001 perdía 23 de sus 36 losas nervadas (−474 kN de peso, 22-sep-2026).
  const areaAssigns = new Map<string, Array<{ story: string; section: string; spring?: string;
    diaph?: string; malla?: string; tamMalla?: number; mallaEnVigas?: boolean; ang?: number;
    addRestraint?: boolean; mods?: number[] }>>();
  // ORIFICIOS: `AREAASSIGN "A1" "N1" OPENING "Yes"` no lleva SECTION, así que la regex de arriba no
  // lo leía y el área contaba como «sin AREAASSIGN»: el hueco de la escalera se perdía y la losa
  // quedaba ENTERA (con su carga y su masa). Ahora se guardan por planta y recortan la losa.
  const orificiosAsig = new Map<string, string[]>();
  /** `AUTOMESHOPTIONS … FLOORMESHMAXSIZE`: el tamaño de malla de las losas por defecto (unidades del fichero). */
  let tamMallaPiso = 0;
  const pointDiaph = new Map<string, string>();
  const analisis: AnalisisE2k = { patrones: [], sismos: [], espectros: new Map(), casosRS: [], orificios: { leidos: 0, recortes: 0, areaPorSeccion: {} } };
  const fuentesMasa = new Map<string, { elementos: boolean; cargas: boolean; lateral: boolean; lump: boolean; defecto: boolean; patrones: Array<[string, number]> }>();
  // Modificadores de barra asignados al OBJETO (LINEASSIGN PROPMOD*), por elemento.
  const modsObjeto = new Map<number, number[]>();
  const propertyModifiers = new Map<number, number[]>();
  let avisoMasaPeso = 0;
  /** SHELLPROP: espesor (m), material, tipo de cascara y los 8 modificadores. */
  const shellProps = new Map<string, {
    t: number; material: string; modeling: string; mods?: number[];
    /** cotas del DECK en unidades del fichero (tc, hr, wrt, wrb, sr en L; w en F/L²) */
    deck?: { tc: number; hr: number; wrt: number; wrb: number; sr: number; w: number };
    /** losa nervada/reticular: peso (loseta + nervios) / peso de la loseta sola */
    pesoFactor?: number;
    /** MMOD / WMOD de ETABS: modificadores de MASA y de PESO propio de la propiedad (defecto 1) */
    mmod?: number; wmod?: number;
    /** SLABTYPE "Waffle": los 10 modificadores que ETABS le pasa al solver (losaReticular.ts). */
    reticular?: number[];
    /** reparte su carga en UNA dirección (Deck, o ONEWAYLOADDIST "Yes") */
    unaDir?: boolean;
  }>();
  /**
   * SECTION DESIGNER: una seccion DIBUJADA, hecha de varias piezas.
   *
   * Su `FRAMESECTION` no trae ni una cota — solo `SHAPE "SD Section"` — y las
   * piezas viven en `$ SECTION DESIGNER SECTIONS`, cada una con su forma, su
   * MATERIAL y su posicion `XC`/`YC`. Sin leerlas, esas barras entraban con
   * area e inercia CERO: sin rigidez, y la matriz salia singular. En el modelo
   * real de `estructura-mixta` son 54 barras — entre ellas la que lleva la
   * MADERA (`DOBLE C_250X50X5mm+MADERA`, cuatro piezas: dos C de acero y dos
   * rectangulos, uno de ellos de otro material).
   */
  const sdShapes = new Map<string, Array<{
    shapeType: string; material: string;
    D: number; B: number; TF: number; TW: number; XC: number; YC: number;
  }>>();
  const restraints = new Map<string, string[]>(); // pointName+story → restrained DOFs
  const lineAssigns = new Map<string, { story: string; section: string; rigidZone: number; releases: string[]; angle: number; spring?: string; mallaEnCruces?: boolean; offsets?: [number, number]; luzLibre?: boolean; mods?: number[] }>(); // lineName+story → assignment
  /**
   * Los MUELLES. ETABS los declara como propiedades con nombre y luego los
   * asigna con `SPRINGPROP "..."`. Sin ellos, una cimentación sobre Winkler no
   * llega a ningún apoyo y la matriz sale singular — es lo que le pasaba al
   * edificio real: 45 de sus nudos de cota −1.00 m los sujeta el terreno, no un
   * empotramiento.
   *
   * Las unidades salen del propio fichero (aquí, KGF/M):
   *   POINTSPRING  → fuerza/longitud            (kgf/m)
   *   LINESPRING   → fuerza/longitud POR metro  (kgf/m/m)
   *   AREASPRING   → fuerza/longitud POR m²     (kgf/m/m²)
   *
   * ⚠️ `NONLINEAROPT "Compression Only"` se lee y se IGNORA: esto es un
   * programa lineal, así que el muelle trabaja también a tracción. Es lo que
   * hace ETABS en un caso lineal, y por eso comparan; en no lineal no.
   */
  const springProps = new Map<string, { tipo: "point" | "line" | "area"; k: number[] }>();
  /** `nombreDeNudo@planta` → nombre de la propiedad de muelle asignada. */
  const pointSprings = new Map<string, string>();
  /** Todo joint que el fichero declara con un `POINTASSIGN`, tenga o no apoyo. */
  const puntosDeclarados = new Set<string>();
  /** Seccion → `CONCRETESECTION … TYPE "Beam"|"Column"` con sus recubrimientos (unidades del fichero). */
  const tipoHormigon = new Map<string, { tipo: string; ct: number; cb: number }>();
  /** "linea@planta" → [dxI, dyI, dzI, dxJ, dyJ, dzJ] (globales, unidades del fichero). */
  const desplazaNudoLinea = new Map<string, number[]>();
  // UNIFF: `val` en toda la barra. TRAPF (lo que ETABS escribe para trapecios Y parciales, varias
  // lineas por barra que se suman): FSTART/FEND en RDSTART/RDEND (distancias RELATIVAS).
  const frameLoads: { line: string; story: string; type: string; dir: string; lc: string; val: number;
                      fs?: number; fe?: number; rs?: number; re?: number }[] = [];
  /**
   * Las cargas de LOSA. Son la mayor parte de la carga de un edificio y no se
   * leian: el modelo real entraba con 48 kN en total cuando sus losas llevan
   * cientos de kgf/m2. Con esa carga los desplazamientos no significan nada.
   *
   * ETABS las escribe de DOS maneras y hay que leer las dos:
   *
   *     AREALOAD "F16" "N+7.10m" TYPE "UNIFF" DIR "GRAV" LC "SCP" FVAL 200
   *     AREALOAD "F1"  "N+3.65m" TYPE "UNIFLOADSET" "CARGAS DE OFICINAS"
   *
   * La segunda no lleva valor: apunta a un JUEGO con nombre, declarado aparte,
   * que puede traer varios patrones a la vez.
   *
   *     SHELLUNIFORMLOADSET "CARGA DE CUBIERTA" LOADPAT "SCP" VALUE 30
   *     SHELLUNIFORMLOADSET "CARGA DE CUBIERTA" LOADPAT "CV"  VALUE 70
   */
  const areaLoads: { area: string; story: string; tipo: string; dir: string;
                     lc: string; val: number; set?: string }[] = [];
  const loadSets = new Map<string, { lc: string; val: number }[]>();
  // POINTLOAD "pt" "story" TYPE "FORCE" LC "Dead" FX .. FY .. FZ .. MX .. MY .. MZ ..
  // Hasta el 2-sep-2026 el parser NO las leia: un e2k con cargas nodales (el
  // modo "manual" del exportador, o cualquier ETABS con cargas puntuales)
  // entraba a Hekatan SIN carga y el ciclo e2k -> Hekatan -> e2k las perdia.
  const pointLoads: { pt: string; story: string; lc: string; v: number[] }[] = [];
  // LOADPATTERN "Dead" TYPE "Dead" SELFWEIGHT 1 -> el peso propio lo calcula
  // ETABS. Hasta el 2-sep-2026 el parser lo ignoraba: un e2k en modo "auto"
  // entraba a Hekatan sin el peso de la estructura (mezanine: 2252 de 3473 kN).
  let selfWeightMult = 0;
  // Las cargas POR PATRON, tal cual vienen (16-oct-2026). Para resolver se suman todas
  // en `loads`, pero el exportador las necesita separadas: sin esto el e2k que Struct
  // escribia del TACNA salia con 2 patrones y ΣFZ = 0 (CM, CV, CV TECHO y las LINELOAD
  // fundidas en nudos y luego omitidas como si fueran peso propio).
  const patrones: E2kPatron[] = [];
  const masaFuente: string[] = [];
  const sismoEstatico: string[] = [];
  const grids: E2kGrid[] = [];
  const planosRef: E2kPlanoRef[] = [];
  let title = "";

  let currentSection = "";

  // Capture raw lines for sections we can't reconstruct perfectly
  const rawSections = new Map<string, string[]>();
  const capturedSectionNames = [
    "PROGRAM INFORMATION", "CONTROLS", "STORIES - IN SEQUENCE FROM TOP",
    "GRIDS", "DIAPHRAGM NAMES", "MATERIAL PROPERTIES", "REBAR DEFINITIONS",
    "FRAME SECTIONS", "AUTO SELECT SECTION LISTS", "CONCRETE SECTIONS",
    "WALL/SLAB/DECK SECTIONS", "POINT COORDINATES",
    "LINE CONNECTIVITIES", "AREA CONNECTIVITIES",
    "POINT ASSIGNS", "LINE ASSIGNS", "AREA ASSIGNS",
    "LOAD PATTERNS", "POINT OBJECT LOADS", "FRAME OBJECT LOADS",
    "SHELL OBJECT LOADS", "ANALYSIS OPTIONS", "MASS SOURCE",
    "FUNCTIONS", "LOAD CASES", "LOAD COMBINATIONS",
  ];

  // ETABS con Windows en ESPAÑOL escribe los decimales con COMA: `WEIGHTPERVOLUME 2,40277`,
  // `D 0,6 B 0,3`, `SLABTHICKNESS 0,2` («Analisis modal 1 piso concreto.e2k», 13-sep-2026).
  // parseFloat("0,6") = 0 → secciones de canto 0 y peso 0, sin avisar. Se pasa a punto FUERA
  // de las comillas (los nombres llevan comas legítimas) y solo si el fichero es de ese locale.
  const comaDecimal = /(?:WEIGHTPERVOLUME|SLABTHICKNESS|WALLTHICKNESS|HEIGHT|ELEV|SPACING)\s+-?\d+,\d/.test(text);
  const aPunto = (s: string) => s.split(/("[^"]*")/).map((seg, i) =>
    i % 2 ? seg : seg.replace(/(^|[\s=])(-?\d+),(\d+)(?=[\s]|$)/g, "$1$2.$3")).join("");

  for (const rawLine of lines) {
    const line = comaDecimal ? aPunto(rawLine.trim()) : rawLine.trim();
    if (!line || line.startsWith("$")) {
      // `$ AREA OBJECT CONNECTIVITIES` / `$ AREA OBJECT LOADS` (lo escriben algunos generadores,
      // p. ej. slab_plate6x4.e2k) son los bloques `$ AREA CONNECTIVITIES` / `$ SHELL OBJECT LOADS`:
      // sin el alias entraban 0 áreas y 0 cargas de área.
      if (line.startsWith("$ ")) currentSection = line.substring(2).trim()
        .replace(/^AREA OBJECT CONNECTIVITIES$/, "AREA CONNECTIVITIES")
        .replace(/^AREA OBJECT LOADS$/, "SHELL OBJECT LOADS");
      continue;
    }
    // Capture raw line for current section
    if (currentSection) {
      if (!rawSections.has(currentSection)) rawSections.set(currentSection, []);
      rawSections.get(currentSection)!.push(rawLine);
    }

    { const am = line.match(/AUTOMESHOPTIONS.*FLOORMESHMAXSIZE\s+([\d.eE+-]+)/); if (am) tamMallaPiso = parseFloat(am[1]); }
    // ── CONTROLS ──
    if (currentSection === "CONTROLS") {
      const um = line.match(/UNITS\s+"([^"]+)"\s+"([^"]+)"/);
      if (um) { units.force = um[1]; units.length = um[2]; }
      const tm = line.match(/TITLE2\s+"([^"]+)"/);
      if (tm) title = tm[1];
    }

    // ── STORIES ──
    if (currentSection === "STORIES - IN SEQUENCE FROM TOP") {
      const sm = line.match(/STORY\s+"([^"]+)"\s+(?:HEIGHT\s+([\d.]+)|ELEV\s+([-\d.]+))/);
      if (sm) {
        const name = sm[1];
        const height = sm[2] ? parseFloat(sm[2]) : 0;
        const elev = sm[3] ? parseFloat(sm[3]) : undefined;
        stories.push({ name, height, elev: elev ?? 0 });
      }
    }

    // ── MATERIAL PROPERTIES ──
    if (currentSection === "MATERIAL PROPERTIES") {
      const mm = line.match(/MATERIAL\s+"([^"]+)"\s+(?:TYPE\s+"([^"]+)")?/);
      if (mm) {
        const name = mm[1];
        if (!materials.has(name)) materials.set(name, { type: mm[2] || "", E: 0, G: 0, nu: 0 });
        const mat = materials.get(name)!;
        if (mm[2]) mat.type = mm[2];
        const eMatch = line.match(/\bE\s+([\d.eE+-]+)/);
        if (eMatch) mat.E = parseFloat(eMatch[1]);
        const uMatch = line.match(/\bU\s+([\d.eE+-]+)/);
        if (uMatch) { mat.nu = parseFloat(uMatch[1]); mat.G = mat.E / (2 * (1 + mat.nu)); }
        const fyMatch = line.match(/\bFY\s+([\d.eE+-]+)/);
        if (fyMatch) mat.fy = parseFloat(fyMatch[1]);
        const fcMatch = line.match(/\bFC\s+([\d.eE+-]+)/);
        if (fcMatch) mat.fc = parseFloat(fcMatch[1]);
        const wMatch = line.match(/WEIGHTPERVOLUME\s+([\d.eE+-]+)/);
        if (wMatch) mat.density = parseFloat(wMatch[1]);
      }
    }

    // ── CONCRETE SECTIONS: tipo de diseno (Beam/Column) y recubrimientos ──
    // Cambia el ANALISIS: una «Concrete L/Tee» con IGNOREFLANGEAREA solo pierde el ala si es
    // TYPE "Beam" (medido en ETABS 22: la L 1.0×1.4 del TACNA, A 0.40 como Beam, 0.80 sin el bloque).
    if (currentSection === "CONCRETE SECTIONS" || currentSection === "FRAME SECTIONS") {   // ETABS la escribe en su bloque; otros generadores, junto a FRAMESECTION
      const cs = line.match(/CONCRETESECTION\s+"([^"]+)".*TYPE\s+"([^"]+)"/);
      if (cs) {
        const ct = line.match(/COVERTOP\s+([\d.eE+-]+)/), cb = line.match(/COVERBOTTOM\s+([\d.eE+-]+)/);
        tipoHormigon.set(cs[1], { tipo: cs[2], ct: ct ? parseFloat(ct[1]) : 0, cb: cb ? parseFloat(cb[1]) : 0 });
      }
    }

    // ── FRAME SECTIONS ──
    if (currentSection === "NONPRISMATIC SECTIONS" || currentSection === "FRAME SECTIONS") {
      // «Nonprismatic»: la barra va de STARTSEC a ENDSEC; A, As, J varían lineal y EI33/EI22 con el exponente de VARI3/VARI2.
      const npm = line.match(/NONPRISMATICSECTION\s+"([^"]+)"\s+STARTSEC\s+"([^"]+)"\s+ENDSEC\s+"([^"]+)"/);
      if (npm) {
        const v3 = line.match(/VARI3\s+"([^"]+)"/), v2 = line.match(/VARI2\s+"([^"]+)"/);
        noPrismaticas.set(npm[1], { ini: npm[2], fin: npm[3], vari3: v3 ? v3[1] : "LINEAR", vari2: v2 ? v2[1] : "LINEAR" });
      }
    }
    if (currentSection === "FRAME SECTIONS") {
      const fsm = line.match(/FRAMESECTION\s+"([^"]+)"/);
      if (fsm) {
        const name = fsm[1];
        if (!frameSections.has(name)) frameSections.set(name, { material: "", shape: "", D: 0, B: 0, TF: 0, TW: 0 });
        const sec = frameSections.get(name)!;
        const matM = line.match(/MATERIAL\s+"([^"]+)"/);
        if (matM) sec.material = matM[1];
        const shM = line.match(/SHAPE\s+"([^"]+)"/);
        if (shM) sec.shape = shM[1];
        const dM = line.match(/\bD\s+([\d.eE+-]+)/);
        if (dM) sec.D = parseFloat(dM[1]);
        const bM = line.match(/\bB\s+([\d.eE+-]+)/);
        if (bM) sec.B = parseFloat(bM[1]);
        const tfM = line.match(/\bTF\s+([\d.eE+-]+)/);
        if (tfM) sec.TF = parseFloat(tfM[1]);
        const twM = line.match(/\bTW\s+([\d.eE+-]+)/);
        if (twM) sec.TW = parseFloat(twM[1]);
        const rM = line.match(/\bR\s+([\d.eE+-]+)/);
        if (rM) sec.R = parseFloat(rM[1]);
        const fillM = line.match(/FILLMATERIAL\s+"([^"]+)"/);
        if (fillM) sec.fillMaterial = fillM[1];
        const i2M = line.match(/I2MOD\s+([\d.eE+-]+)/);
        if (i2M) sec.modI2 = parseFloat(i2M[1]);
        const i3M = line.match(/I3MOD\s+([\d.eE+-]+)/);
        if (i3M) sec.modI3 = parseFloat(i3M[1]);
        // Los OCHO modificadores de la seccion, con los tokens que lee ETABS
        // (ETABS.dll, 4-oct-2026): AMOD A2MOD A3MOD JMOD I2MOD I3MOD MMOD WMOD.
        // ETABS escribe una segunda linea FRAMESECTION solo con los que no valen 1.
        const fm = leerMods(line, FRAME_SEC_MODS);
        if (fm) sec.mods = fm.map((v, k) => v ?? sec.mods?.[k] ?? 1);
        // SHAPE "General" (lo que escribe Hekatan y lo que ETABS escribe para
        // Section Designer/CFT): A, As2, As3, I33, I22 y J vienen EN EL FICHERO.
        // Hasta el 2-sep-2026 se ignoraban y la seccion se rehacia como un
        // rectangulo D x B: el COL-CFT del galpon entraba con A = 0.0121 en vez
        // de 0.00979 e I = 6e-5 en vez de 4.8e-5.
        for (const [k, re] of [["AREA", /\bAREA\s+([\d.eE+-]+)/], ["AS2", /\bAS2\s+([\d.eE+-]+)/], ["AS3", /\bAS3\s+([\d.eE+-]+)/],
                               ["I33", /\bI33\s+([\d.eE+-]+)/], ["I22", /\bI22\s+([\d.eE+-]+)/], ["TORSION", /\bTORSION\s+([\d.eE+-]+)/]] as const) {
          const mm = line.match(re);
          if (mm) (sec as any)[k] = parseFloat(mm[1]);
        }
        // ⚠️ Un perfil CONFORMADO EN FRIO no trae `TF`/`TW`: trae un espesor
        // unico `T` y el labio `LIP`. Se leia solo TF/TW, salian 0, y el area
        // y las inercias tambien — la barra entraba en el modelo SIN RIGIDEZ y
        // la matriz salia singular. Medido en el modelo real de
        // `estructura-mixta` (2026-08-28): `TR_100X400X4mm` es
        // `D 0.4 B 0.1 T 0.004 LIP 0.195`.
        const tM = line.match(/\bT\s+([\d.eE+-]+)/);
        if (tM && !sec.TF && !sec.TW) { sec.TF = parseFloat(tM[1]); sec.TW = parseFloat(tM[1]); }
        const lipM = line.match(/\bLIP\s+([\d.eE+-]+)/);
        if (lipM) (sec as any).LIP = parseFloat(lipM[1]);
        // «Concrete L»: `TWB`, `IGNOREFLANGEAREA` y los espejos, para devolverla tal cual.
        const twbM = line.match(/\bTWB\s+([\d.eE+-]+)/);
        if (twbM) (sec as any).TWB = parseFloat(twbM[1]);
        if (/IGNOREFLANGEAREA\s+"Yes"/i.test(line)) (sec as any).sinAla = true;
        if (/MIRROR2\s+"Yes"/i.test(line)) (sec as any).mirror2 = true;
        if (/MIRROR3\s+"Yes"/i.test(line)) (sec as any).mirror3 = true;
        // separación del «Steel Double Angle» (B es el ancho TOTAL)
        const disM = line.match(/\bDIS\s+([\d.eE+-]+)/);
        if (disM) (sec as any).DIS = parseFloat(disM[1]);
      }
    }

    // ── POINT COORDINATES ──
    if (currentSection === "POINT COORDINATES") {
      const pm = line.match(/POINT\s+"([^"]+)"\s+([-\d.eE+]+)\s+([-\d.eE+]+)(?:\s+([-\d.eE+]+))?/);
      if (pm) pointCoords.set(pm[1],
        [parseFloat(pm[2]), parseFloat(pm[3]), parseFloat(pm[4] ?? "0") || 0]);
    }

    // ── LINE CONNECTIVITIES ──
    if (currentSection === "LINE CONNECTIVITIES") {
      const lm = line.match(/LINE\s+"([^"]+)"\s+(COLUMN|BEAM|BRACE)\s+"([^"]+)"\s+"([^"]+)"\s+(\d+)/);
      if (lm) lineConns.push({ name: lm[1], type: lm[2], pt1: lm[3], pt2: lm[4], nStories: parseInt(lm[5]) });
    }

    // ── POINT ASSIGNS ──
    if (currentSection === "POINT ASSIGNS") {
      const rm = line.match(/POINTASSIGN\s+"([^"]+)"\s+"([^"]+)".*RESTRAINT\s+"([^"]+)"/);
      if (rm) restraints.set(`${rm[1]}@${rm[2]}`, rm[3].split(/\s+/));
      // TODO `POINTASSIGN` declara un JOINT, traiga o no un RESTRAINT. La
      // mayoria dicen solo `USERJOINT "Yes"`: son puntos que el proyectista
      // puso a mano y que ETABS tiene en su modelo aunque ningun elemento los
      // nombre todavia. Sin leerlos faltaban 12 de los 787 joints del edificio
      // real — y no por un fallo de geometria, sino porque no existian.
      const pj = line.match(/POINTASSIGN\s+"([^"]+)"\s+"([^"]+)"/);
      if (pj) puntosDeclarados.add(`${pj[1]}@${pj[2]}`);
      const pm = line.match(/POINTASSIGN\s+"([^"]+)"\s+"([^"]+)".*SPRINGPROP\s+"([^"]+)"/);
      if (pm) pointSprings.set(`${pm[1]}@${pm[2]}`, pm[3]);
      // DIAPH "DISCONNECTED" no es un diafragma: con el se ataban juntos los nudos desconectados de cada planta.
      const pd = line.match(/POINTASSIGN\s+"([^"]+)"\s+"([^"]+)".*\bDIAPH(?:RAGM)?\s+"([^"]+)"/);
      if (pd && pd[3].toUpperCase() !== "DISCONNECTED") pointDiaph.set(`${pd[1]}@${pd[2]}`, pd[3]);
    }

    // ── MUELLES: las propiedades, vengan de la seccion que vengan ──
    // Van FUERA de los `if (currentSection === ...)` a proposito: cada tipo
    // esta en su propio bloque del fichero, y la regex ya es especifica.
    {
      const spm = line.match(/(POINTSPRING|LINESPRING|AREASPRING)\s+"([^"]+)"/);
      if (spm) {
        const tipo = spm[1] === "POINTSPRING" ? "point"
                   : spm[1] === "LINESPRING" ? "line" : "area";
        const k = springProps.get(spm[2])?.k ?? [0, 0, 0, 0, 0, 0];
        // UX/UY/UZ en los de punto (GLOBALES); U1/U2/U3 en los de linea y area
        // (LOCALES del elemento). R* para los de giro.
        const gdl: Record<string, number> = { UX: 0, UY: 1, UZ: 2, U1: 0, U2: 1, U3: 2,
                                              RX: 3, RY: 4, RZ: 5, R1: 3, R2: 4, R3: 5 };
        for (const mm of line.matchAll(/(UX|UY|UZ|U1|U2|U3|RX|RY|RZ|R1|R2|R3)\s+([\d.eE+-]+)/g)) {
          const i = gdl[mm[1]];
          if (i !== undefined) k[i] = parseFloat(mm[2]);
        }
        springProps.set(spm[2], { tipo, k });
      }
    }

    // ── LINE ASSIGNS ──
    // Desplazamiento del eje respecto a los nudos (`OFFSETXI 0.5 OFFSETYI -0.3 OFFSETXJ …`, en
    // globales). ETABS lo escribe en una LINEASSIGN APARTE, sin SECTION, que no se leia: el TACNA
    // perdia la excentricidad de 37 columnas y salia 8.4 % mas rigido en torsion (16-oct-2026).
    if (currentSection === "LINE ASSIGNS" && /OFFSET[XYZ][IJ]\s/.test(line)) {
      const lk = line.match(/LINEASSIGN\s+"([^"]+)"\s+"([^"]+)"/);
      if (lk) {
        const v = ["OFFSETXI", "OFFSETYI", "OFFSETZI", "OFFSETXJ", "OFFSETYJ", "OFFSETZJ"]
          .map(k => parseFloat(line.match(new RegExp(`\\b${k}\\s+([-\\d.eE+]+)`))?.[1] ?? "0"));
        desplazaNudoLinea.set(`${lk[1]}@${lk[2]}`, v);
      }
    }
    if (currentSection === "LINE ASSIGNS") {
      const lam = line.match(/LINEASSIGN\s+"([^"]+)"\s+"([^"]+)".*SECTION\s+"([^"]+)"/);
      if (lam) {
        const entry: typeof lineAssigns extends Map<string, infer V> ? V : never = {
          story: lam[2], section: lam[3], rigidZone: 0, releases: [], angle: 0,
        };
        const rzm = line.match(/RIGIDZONE\s+([\d.eE+-]+)/);
        if (rzm) entry.rigidZone = parseFloat(rzm[1]);
        // Punto de insercion y espejos (TACNA: vigas CARDINALPT 8, columnas L 5 + MIRROR3). ETABS
        // transforma la rigidez al punto de insercion por defecto, asi que cambian el analisis.
        // Se guardan tal cual para devolverlos al exportar (el motor aun no los modela).
        const extra = [line.match(/CARDINALPT\s+\d+/)?.[0], line.match(/MIRROR2\s+"Yes"/i)?.[0],
                       line.match(/MIRROR3\s+"Yes"/i)?.[0], line.match(/TRANSFORMSTIFF\s+"Yes"/i)?.[0]].filter(Boolean).join("  ");
        if (extra) (entry as any).extraE2k = extra;
        // LENGTHOFFI/J: las longitudes del brazo (unidades del fichero). Van a
        // `endOffsets` [offI, offJ, rz]: con rz = 0 no rigidizan, pero la viga
        // PESA por su luz libre (ETABS no pesa el brazo rigido).
        const loi = line.match(/LENGTHOFFI\s+([\d.eE+-]+)/); const loj = line.match(/LENGTHOFFJ\s+([\d.eE+-]+)/);
        if (loi || loj) entry.offsets = [loi ? parseFloat(loi[1]) : 0, loj ? parseFloat(loj[1]) : 0];
        const relm = line.match(/RELEASE\s+"([^"]+)"/);
        // `RELEASE "PINNED"`: así escribe ETABS una barra articulada en los dos extremos (M2 y M3 en I y en J;
        // medido: se le dieron esas cuatro liberaciones por la OAPI y ETABS 22 escribió PINNED)
        if (relm) entry.releases = relm[1].split(/\s+/).flatMap((r) => r.toUpperCase() === "PINNED" ? ["M2I", "M3I", "M2J", "M3J"] : [r]);
        const angm = line.match(/ANG\s+([-\d.eE+]+)/);
        if (angm) entry.angle = parseFloat(angm[1]);
        const spr = line.match(/SPRINGPROP\s+"([^"]+)"/);
        if (spr) entry.spring = spr[1];
        // `MESHATINTERSECTIONS "YES"` es la orden de ETABS de crear un nudo
        // donde esta barra cruza a otra. Sin leerla, las vigas secundarias
        // entran enteras y quedan flotando (ver `e2kCoser`).
        entry.mallaEnCruces = /MESHATINTERSECTIONS\s+"?YES/i.test(line);
        // SELFWEIGHTOPTION "Clear Length": la barra pesa su luz LIBRE (sin los brazos), sea viga o columna
        entry.luzLibre = /SELFWEIGHTOPTION\s+"Clear Length"/i.test(line);
        // Modificadores asignados al OBJETO (Assign > Frame > Property Modifiers).
        // Tokens de ETABS (ETABS.exe v19 y ETABS.dll v22): PROPMODA ... PROPMODW.
        const lm = leerMods(line, LINE_ASSIGN_MODS);
        if (lm) entry.mods = lm.map(v => v ?? 1);
        lineAssigns.set(`${lam[1]}@${lam[2]}`, entry);
      }
    }

    // ── GRIDS ──
    if (currentSection === "GRIDS") {
      const gm = line.match(/^\s*GRID\s+"[^"]+"\s+LABEL\s+"([^"]+)"\s+DIR\s+"([XY])"\s+COORD\s+([-\d.eE+]+)/);
      if (gm) {
        grids.push({ label: gm[1], dir: gm[2] as "X" | "Y", coord: parseFloat(gm[3]) });
      }
      // Los NIVELES AUXILIARES. Se leen para poder dibujarlos, y punto: no
      // entran en `stories` a proposito, porque lo que esta en `stories` es lo
      // que parte las columnas.
      const rp = line.match(/^\s*REFERENCEPLANE\s.*\sZ\s+([-\d.eE+]+)/);
      if (rp) planosRef.push({ z: parseFloat(rp[1]) });
    }

    // ── FRAME OBJECT LOADS ──
    if (currentSection === "FRAME OBJECT LOADS") {
      const flm = line.match(/LINELOAD\s+"([^"]+)"\s+"([^"]+)"\s+TYPE\s+"([^"]+)"\s+DIR\s+"([^"]+)"\s+LC\s+"([^"]+)"\s+FVAL\s+([-\d.eE+]+)/);
      if (flm) {
        frameLoads.push({
          line: flm[1], story: flm[2], type: flm[3], dir: flm[4],
          lc: flm[5], val: parseFloat(flm[6]),
        });
      } else {
        // LINELOAD "B195" "Entrepiso" TYPE "TRAPF" DIR "GRAV" LC "GRAV" FSTART 4.6 FEND 4.6 RDSTART 0 RDEND 0.066
        // (gramatica de un $et escrito por ETABS: galpon-bodega-electoral/galpon_scp.$et). Hasta el
        // 24-sep-2026 no se leia: la carga trapecial/parcial entraba a Hekatan como CERO.
        const tm = line.match(/LINELOAD\s+"([^"]+)"\s+"([^"]+)"\s+TYPE\s+"TRAPF"\s+DIR\s+"([^"]+)"\s+LC\s+"([^"]+)"(.*)$/);
        if (tm) {
          const nv = (k: string, d: number) => {
            const m = tm[5].match(new RegExp(`\\b${k}\\s+([-\\d.eE+]+)`)); return m ? parseFloat(m[1]) : d;
          };
          frameLoads.push({ line: tm[1], story: tm[2], type: "TRAPF", dir: tm[3], lc: tm[4], val: 0,
                            fs: nv("FSTART", 0), fe: nv("FEND", 0), rs: nv("RDSTART", 0), re: nv("RDEND", 1) });
        }
      }
    }

    // ── SHELL UNIFORM LOAD SETS ──
    // Los juegos de carga con nombre a los que apunta un AREALOAD UNIFLOADSET.
    {
      const sm = line.match(/SHELLUNIFORMLOADSET\s+"([^"]+)"\s+LOADPAT\s+"([^"]+)"\s+VALUE\s+([-\d.eE+]+)/);
      if (sm) {
        if (!loadSets.has(sm[1])) loadSets.set(sm[1], []);
        loadSets.get(sm[1])!.push({ lc: sm[2], val: parseFloat(sm[3]) });
      }
    }

    // ── LOAD PATTERNS: peso propio ──
    if (currentSection === "LOAD PATTERNS") {
      const lp = line.match(/LOADPATTERN\s+"([^"]+)"\s+TYPE\s+"([^"]+)"\s+SELFWEIGHT\s+([\d.eE+-]+)/);
      if (lp && /dead/i.test(lp[2])) selfWeightMult = Math.max(selfWeightMult, parseFloat(lp[3]));
      if (lp) patrones.push({ name: lp[1], type: lp[2], sw: parseFloat(lp[3]) });
      // Sismo estatico (`SEISMIC "sismo E x-x" "User Coefficient" DIR "X" ... SHEARCOEFF 0.2422`):
      // coeficientes y nombres de planta, sin unidades → se copia tal cual.
      if (/^\s*SEISMIC\s/.test(line)) sismoEstatico.push(line.trim());
      if (lp) {
        const nl = line.match(/NOTIONALLOAD\s+"([^"]+)"\s+NOTIONALFACTOR\s+([-\d.eE+]+)\s+NOTIONALDIR\s+"([XY])"/);
        analisis.patrones.push({ nombre: lp[1], tipo: lp[2], pesoPropio: parseFloat(lp[3]),
          ...(nl ? { nocional: { base: nl[1], factor: parseFloat(nl[2]), dir: nl[3] as "X" | "Y" } } : {}) });
      }
    }
    // ── SEISMIC (sismo estático del patrón): solo «User Coefficient» se calcula; el resto se anota ──
    {
      const sm = line.match(/^SEISMIC\s+"([^"]+)"\s+"([^"]+)"(.*)$/);
      if (sm) {
        const resto = sm[3];
        const dm = resto.match(/DIR\s+"([XY])([+-]ECC)?"/);
        const num = (re: RegExp) => { const q = resto.match(re); return q ? parseFloat(q[1]) : undefined; };
        if (dm) analisis.sismos.push({ nombre: sm[1], tipo: sm[2], dir: dm[1] as "X" | "Y",
          signoEcc: dm[2] === "+ECC" ? 1 : dm[2] === "-ECC" ? -1 : 0, ecc: num(/\bECC\s+([\d.eE+-]+)/) ?? 0,
          coef: num(/SHEARCOEFF\s+([\d.eE+-]+)/), k: num(/HEIGHTEXPONENT\s+([\d.eE+-]+)/) });
      }
    }
    // ── MASS SOURCE ──
    {
      const ms = line.match(/^MASSSOURCE\s+"([^"]+)"(.*)$/);
      if (ms) {
        const si = (k: string) => new RegExp(`${k}\\s+"Yes"`, "i").test(ms[2]);
        fuentesMasa.set(ms[1], { elementos: si("INCLUDEELEMENTS"), cargas: si("INCLUDELOADS"),
          lateral: si("INCLUDELATERALMASS") && !si("INCLUDEVERTICALMASS"), lump: si("LUMPATSTORIES"),
          defecto: si("ISDEFAULT"), patrones: fuentesMasa.get(ms[1])?.patrones ?? [] });
      }
      const ml = line.match(/^MASSSOURCELOAD\s+"([^"]+)"\s+"([^"]+)"\s+([-\d.eE+]+)/);
      if (ml) {
        const fm = fuentesMasa.get(ml[1]) ?? fuentesMasa.set(ml[1], { elementos: true, cargas: true, lateral: true, lump: true, defecto: false, patrones: [] }).get(ml[1])!;
        fm.patrones.push([ml[2], parseFloat(ml[3])]);
      }
    }
    // ── FUNCTION … SPECTRUM (pares T, Sa) ──
    {
      const fn = line.match(/^FUNCTION\s+"([^"]+)"\s+(.*)$/);
      if (fn) {
        if (/FUNCTYPE\s+"SPECTRUM"/i.test(fn[2])) {
          const am = fn[2].match(/DAMPRATIO\s+([\d.eE+-]+)/);
          analisis.espectros.set(fn[1], { T: [], Sa: [], amort: am ? parseFloat(am[1]) : 0.05 });
        }
        const tv = fn[2].match(/TIMEVAL\s+"([^"]+)"/);
        const esp = analisis.espectros.get(fn[1]);
        if (tv && esp) {
          const v = tv[1].trim().split(/\s+/).map(Number);
          for (let k = 0; k + 1 < v.length; k += 2) { esp.T.push(v[k]); esp.Sa.push(v[k + 1]); }
        }
      }
    }
    // ── LOADCASE: modal (nº de modos) y espectro de respuesta ──
    {
      const lc = line.match(/^LOADCASE\s+"([^"]+)"\s+(.*)$/);
      if (lc) {
        const nm = lc[1], r = lc[2];
        const mm = r.match(/MAXMODES\s+(\d+)/);
        if (mm) analisis.nModos = Math.max(analisis.nModos ?? 0, parseInt(mm[1], 10));
        let caso = analisis.casosRS.find((c) => c.nombre === nm);
        if (/TYPE\s+"Response Spectrum"/i.test(r) && !caso) {
          caso = { nombre: nm, dir: "U1", func: "", sf: 1, amort: 0.05, ecc: 0 };
          analisis.casosRS.push(caso);
        }
        if (caso) {
          const ac = r.match(/ACCEL\s+"(U[123])"\s+FUNC\s+"([^"]+)"\s+SF\s+([-\d.eE+]+)/);
          if (ac) { caso.dir = ac[1] as "U1" | "U2" | "U3"; caso.func = ac[2]; caso.sf = parseFloat(ac[3]); }
          const cd = r.match(/CONSTDAMP\s+([\d.eE+-]+)/); if (cd) caso.amort = parseFloat(cd[1]);
          const ec = r.match(/ECCENRATIOTYPICAL\s+([\d.eE+-]+)/); if (ec) caso.ecc = parseFloat(ec[1]);
          const cm = r.match(/MODALCOMBO\s+"([^"]+)"/); if (cm) caso.combModal = cm[1];
        }
      }
    }
    // La fuente de masa: solo nombres de patron y factores, sin unidades → se copia tal cual.
    if (currentSection === "MASS SOURCE" && /MASSSOURCE/.test(line)) masaFuente.push(line.trim());

    // ── POINT OBJECT LOADS ──
    if (currentSection === "POINT OBJECT LOADS") {
      // Las componentes van POR NOMBRE: ETABS solo escribe las que no son cero
      // (`FZ -10793.023  MX -884914.3`). Con las seis obligatorias en su orden,
      // el e2k que exporta ETABS entraba a Hekatan sin UNA sola carga puntual
      // (bóveda, 13-sep-2026: 135 de 135 perdidas).
      // Dos formas: `… TYPE "FORCE" LC "Dead" FX…` (ETABS) y `… "Dead" TYPE "FORCE" FZ…` (el caso
      // en posición, como lo escribían exportadores viejos de Hekatan: benchmark-*-cantilever.e2k
      // entraba con sus 11 cargas perdidas).
      const pl = line.match(/POINTLOAD\s+"([^"]+)"\s+"([^"]+)"\s+TYPE\s+"FORCE"\s+LC\s+"([^"]+)"(.*)$/)
        ?? (() => { const q = line.match(/POINTLOAD\s+"([^"]+)"\s+"([^"]+)"\s+"([^"]+)"\s+TYPE\s+"FORCE"(.*)$/); return q; })();
      if (pl) {
        const comp = (k: string) => {
          const m = pl[4].match(new RegExp(`\\b${k}\\s+([-\\d.eE+]+)`));
          return m ? parseFloat(m[1]) : 0;
        };
        pointLoads.push({ pt: pl[1], story: pl[2], lc: pl[3],
                          v: ["FX", "FY", "FZ", "MX", "MY", "MZ"].map(comp) });
      }
    }

    // ── SHELL OBJECT LOADS ──
    if (currentSection === "SHELL OBJECT LOADS") {
      const au = line.match(/AREALOAD\s+"([^"]+)"\s+"([^"]+)"\s+TYPE\s+"UNIFF"\s+DIR\s+"([^"]+)"\s+LC\s+"([^"]+)"\s+FVAL\s+([-\d.eE+]+)/);
      if (au) {
        areaLoads.push({ area: au[1], story: au[2], tipo: "UNIFF", dir: au[3],
                         lc: au[4], val: parseFloat(au[5]) });
      } else {
        const as2 = line.match(/AREALOAD\s+"([^"]+)"\s+"([^"]+)"\s+TYPE\s+"UNIFLOADSET"\s+"([^"]+)"/);
        if (as2) areaLoads.push({ area: as2[1], story: as2[2], tipo: "UNIFLOADSET",
                                  dir: "GRAV", lc: "", val: 0, set: as2[3] });
      }
    }

    // ── AREA CONNECTIVITIES ──
    if (currentSection === "AREA CONNECTIVITIES") {
      // ETABS: AREA "F1" FLOOR 4 "1" "6" "7" "2" 0 0 0 0  (tipo FLOOR/PANEL/RAMP
      // OPCIONAL entre el nombre y el contador). El regex anterior exigía un dígito
      // justo tras el nombre → no matcheaba NINGÚN área con tipo (losas/muros reales).
      const am = line.match(/AREA\s+"([^"]+)"\s+(?:([A-Za-z]\w*)\s+)?\d+\s+(.+)/);
      if (am) {
        const pts = am[3].match(/"([^"]+)"/g)?.map(s => s.replace(/"/g, "")) || [];
        // Lo que queda DESPUES de las comillas son los saltos de planta, uno
        // por punto y en el mismo orden.
        const dz = (am[3].replace(/"[^"]*"/g, " ").trim().split(/\s+/)
          .filter(Boolean).map(Number).filter(v => Number.isFinite(v)));
        areaConns.push({ name: am[1], tipo: am[2] || "FLOOR", pts,
                         dz: dz.length === pts.length ? dz : pts.map(() => 0) });
      }
    }

    // ── SECTION DESIGNER: las piezas de una seccion dibujada ──
    // La primera linea de cada seccion es la cabecera (`TYPE "FRAME"
    // NUMSHAPES n`) y no lleva `SHAPETYPE`: se salta sola.
    if (line.startsWith("SDSECTION")) {
      const nm = line.match(/SDSECTION\s+"([^"]+)"/)?.[1];
      const st = line.match(/SHAPETYPE\s+"([^"]+)"/)?.[1];
      if (nm && st) {
        const num = (re: RegExp) => { const m = line.match(re); return m ? parseFloat(m[1]) : 0; };
        if (!sdShapes.has(nm)) sdShapes.set(nm, []);
        sdShapes.get(nm)!.push({
          shapeType: st,
          material: line.match(/MATERIAL\s+"([^"]+)"/)?.[1] ?? "",
          D: num(/\bD\s+([\d.eE+-]+)/), B: num(/\bB\s+([\d.eE+-]+)/),
          TF: num(/\bTF\s+([\d.eE+-]+)/), TW: num(/\bTW\s+([\d.eE+-]+)/),
          XC: num(/\bXC\s+(-?[\d.eE+-]+)/), YC: num(/\bYC\s+(-?[\d.eE+-]+)/),
        });
      }
    }

    // ── AREA ASSIGNS: que SECCION lleva cada area, y en que planta ──
    if (currentSection === "AREA ASSIGNS") {
      const aa = line.match(/AREAASSIGN\s+"([^"]+)"\s+"([^"]+)"\s+SECTION\s+"([^"]+)"/);
      if (aa) (areaAssigns.get(aa[1]) ?? areaAssigns.set(aa[1], []).get(aa[1])!).push({ story: aa[2], section: aa[3],
        spring: line.match(/SPRINGPROP\s+"([^"]+)"/)?.[1],
        diaph: line.match(/\bDIAPH\s+"([^"]+)"/)?.[1],
        malla: line.match(/OBJMESHTYPE\s+"([^"]+)"/)?.[1]?.toUpperCase(),
        tamMalla: (() => { const q = line.match(/MAXMESHSIZE\s+([\d.eE+-]+)/); return q ? parseFloat(q[1]) : undefined; })(),
        mallaEnVigas: /MESHAT\s+"BEAMS"/i.test(line),
        ang: (() => { const q = line.match(/\bANG\s+([-\d.eE+]+)/); return q ? parseFloat(q[1]) : undefined; })(),
        // ADDRESTRAINT "Yes": al mallar, ETABS restringe los nudos nuevos del borde que tocan un apoyo.
        addRestraint: /ADDRESTRAINT\s+"Yes"/i.test(line) || undefined,
        mods: leerMods(line, AREA_ASSIGN_MODS)?.map(v => v ?? 1) });
      const ao = line.match(/AREAASSIGN\s+"([^"]+)"\s+"([^"]+)"\s+.*\bOPENING\s+"Yes"/i);
      if (ao && !aa) { (orificiosAsig.get(ao[1]) ?? orificiosAsig.set(ao[1], []).get(ao[1])!).push(ao[2]); analisis.orificios.leidos++; }
    }

    // ── SHELLPROP: las propiedades de losa, muro y deck ──
    // Van en bloques distintos segun el tipo (`$ SLAB PROPERTIES`,
    // `$ WALL PROPERTIES`, `$ DECK PROPERTIES`), asi que se mira la LINEA, no
    // la seccion. Y ETABS escribe DOS lineas con el mismo nombre: la de la
    // propiedad y otra solo con los modificadores, que omite los que valen 1.
    if (line.startsWith("SHELLPROP")) {
      const nm = line.match(/SHELLPROP\s+"([^"]+)"/)?.[1];
      if (nm) {
        const num = (re: RegExp) => {
          const m = line.match(re); return m ? parseFloat(m[1]) : undefined;
        };
        const esp = num(/SLABTHICKNESS\s+([\d.eE+-]+)/) ??
                    num(/WALLTHICKNESS\s+([\d.eE+-]+)/) ??
                    // Un DECK: la membrana es SOLO la loseta tc (DECKSLABDEPTH), sin el
                    // nervio. MEDIDO en ETABS 22 (13-sep-2026): un deck Filled tc 65 /
                    // hr 55 se desplaza en su plano igual que una membrana de 65 mm, y
                    // GetDeck devuelve 0.065. Antes se tomaba tc + hr: más rígido.
                    num(/DECKSLABDEPTH\s+([\d.eE+-]+)/);
        const esDeck = /PROPTYPE\s+"Deck"/.test(line);
        const deck = esDeck ? {
          tc: num(/DECKSLABDEPTH\s+([\d.eE+-]+)/) ?? 0, hr: num(/DECKRIBDEPTH\s+([\d.eE+-]+)/) ?? 0,
          wrt: num(/DECKRIBWIDTHTOP\s+([\d.eE+-]+)/) ?? 0, wrb: num(/DECKRIBWIDTHBOTTOM\s+([\d.eE+-]+)/) ?? 0,
          sr: num(/DECKRIBSPACING\s+([\d.eE+-]+)/) ?? 0, w: num(/DECKUNITWEIGHT\s+([\d.eE+-]+)/) ?? 0,
        } : undefined;
        // LOSA NERVADA / RETICULAR (SLABTYPE "Ribbed" / "Waffle"): SLABTHICKNESS es solo la loseta;
        // los nervios cuelgan OVERALLDEPTH − loseta. El PESO es el de loseta + nervios: se guarda como
        // factor sobre la loseta (adimensional, vale en cualquier unidad del fichero). Sin esto la
        // casa MOD_001 pesaba 2197 kN donde ETABS pesa 2819 (−22 %, 36 losas nervadas, 22-sep-2026).
        //   Ribbed: t_eq = tf + (h − tf)·b̄/s          Waffle: t_eq = tf + (h − tf)·[b̄/s1 + b̄/s2 − b̄²/(s1·s2)]
        const tipoLosa = line.match(/SLABTYPE\s+"([^"]+)"/)?.[1];
        let pesoFactor: number | undefined;
        if (tipoLosa === "Ribbed" || tipoLosa === "Waffle") {
          const tf = num(/SLABTHICKNESS\s+([\d.eE+-]+)/) ?? 0, h = num(/OVERALLDEPTH\s+([\d.eE+-]+)/) ?? 0;
          const b = ((num(/SLABRIBWIDTHTOP\s+([\d.eE+-]+)/) ?? 0) + (num(/SLABRIBWIDTHBOTTOM\s+([\d.eE+-]+)/) ?? 0)) / 2;
          const s1 = num(/SLABRIBSPACING1?\s+([\d.eE+-]+)/) ?? 0, s2 = num(/SLABRIBSPACING2\s+([\d.eE+-]+)/) ?? s1;
          const nervio = tipoLosa === "Ribbed" ? (s1 > 0 ? b / s1 : 0)
                                               : (s1 > 0 && s2 > 0 ? b / s1 + b / s2 - (b * b) / (s1 * s2) : 0);
          if (tf > 0 && h > tf) pesoFactor = (tf + (h - tf) * nervio) / tf;
        }
        // WAFFLE como ETABS (RE de ETABS.dll 22.6, 24-sep-2026): cascara de espesor h (OVERALLDEPTH,
        // membrana = flexion) + 10 modificadores [tv/h, tv/h, tf/h, (tb1/h)^3, (tb2/h)^3, (tt/h)^3,
        // 1, 1, tv/h, tv/h]. Antes: espesor = loseta tf con el peso escalado, o sea una losa de 5 cm
        // donde ETABS pone una rigidez de ~21 cm. La J va por Prandtl (misma malla que mesa_modelo.py),
        // asi que se calcula en METROS: la malla depende de las cotas absolutas.
        let reticular: number[] | undefined, espRet: number | undefined;
        if (tipoLosa === "Waffle") {
          const tf = num(/SLABTHICKNESS\s+([\d.eE+-]+)/) ?? 0, h = num(/OVERALLDEPTH\s+([\d.eE+-]+)/) ?? 0;
          const bt = num(/SLABRIBWIDTHTOP\s+([\d.eE+-]+)/) ?? 0, bb = num(/SLABRIBWIDTHBOTTOM\s+([\d.eE+-]+)/) ?? bt;
          const s1 = num(/SLABRIBSPACING1?\s+([\d.eE+-]+)/) ?? 0, s2 = num(/SLABRIBSPACING2\s+([\d.eE+-]+)/) ?? s1;
          const Lm = ({ MM: 1e-3, CM: 1e-2, M: 1, IN: 0.0254, FT: 0.3048 } as Record<string, number>)[(units.length || "M").toUpperCase()] ?? 1;
          if (tf > 0 && h > tf && bt > 0 && s1 > bt && s2 > bt) {
            reticular = reticularEtabs(h * Lm, tf * Lm, bt * Lm, bb * Lm, s1 * Lm, s2 * Lm).mods;
            espRet = h; pesoFactor = undefined;
          }
        }
        const MODS = ["F11MOD", "F22MOD", "F12MOD", "M11MOD", "M22MOD",
                      "M12MOD", "V13MOD", "V23MOD"];
        const leidos = MODS.map(k => num(new RegExp(k + "\\s+([\\d.eE+-]+)")));
        const prev = shellProps.get(nm);
        // MMOD / WMOD (`SHELLPROP "Stiff1" M11MOD 100 ... MMOD 0 WMOD 0`, e2k real): masa y peso.
        // Pueden venir SOLOS en la linea de modificadores; hasta el 24-sep-2026 esa linea se
        // descartaba entera y la losa pesaba y masaba como si valieran 1.
        const mmodL = num(/\bMMOD\s+([\d.eE+-]+)/), wmodL = num(/\bWMOD\s+([\d.eE+-]+)/);
        if (prev && mmodL !== undefined) prev.mmod = mmodL;
        if (prev && wmodL !== undefined) prev.wmod = wmodL;
        if (leidos.some(v => v !== undefined)) {
          // Linea de modificadores: completa la propiedad ya leida.
          const mods = leidos.map(v => v ?? 1);
          shellProps.set(nm, { t: prev?.t ?? 0, material: prev?.material ?? "",
                               modeling: prev?.modeling ?? "ShellThin", mods, deck: prev?.deck, pesoFactor: prev?.pesoFactor,
                               mmod: prev?.mmod, wmod: prev?.wmod, reticular: prev?.reticular, unaDir: prev?.unaDir });
        } else if (esp !== undefined) {
          shellProps.set(nm, {
            t: espRet ?? esp, mods: prev?.mods, deck: deck ?? prev?.deck, pesoFactor: pesoFactor ?? prev?.pesoFactor,
            mmod: prev?.mmod, wmod: prev?.wmod, reticular: reticular ?? prev?.reticular,
            unaDir: /PROPTYPE\s+"Deck"/.test(line) || /ONEWAYLOADDIST\s+"Yes"/i.test(line) || prev?.unaDir,
            material: line.match(/MATERIAL\s+"([^"]+)"/)?.[1] ??
                      line.match(/CONCMATERIAL\s+"([^"]+)"/)?.[1] ?? "",
            modeling: line.match(/MODELINGTYPE\s+"([^"]+)"/)?.[1] ??
                      (/PROPTYPE\s+"Deck"/.test(line) ? "Membrane" : "ShellThin"),
          });
        }
      }
    }
  }

  // ── Compute story elevations ──
  // Stories are listed top-to-bottom in the file. Each story's HEIGHT is
  // the floor-to-floor distance from the story below to this story.
  // The last story ("Base") has an absolute ELEV.
  // Elevation of story[i] = elevation of story[i+1] + height of story[i]
  const storyElevs = new Map<string, number>();
  if (stories.length > 0) {
    // Base story has its absolute elevation
    const baseIdx = stories.length - 1;
    storyElevs.set(stories[baseIdx].name, stories[baseIdx].elev);
    // Accumulate upward: each story's elev = story_below.elev + this_story.height
    for (let i = baseIdx - 1; i >= 0; i--) {
      const belowElev = storyElevs.get(stories[i + 1].name)!;
      const thisElev = belowElev + stories[i].height;
      stories[i].elev = thisElev;
      storyElevs.set(stories[i].name, thisElev);
    }
  }

  // ── Build 3D nodes & elements ──
  // ETABS POINT COORDINATES are 2D plan (X, Y). 3D position depends on story.
  // For COLUMN/BRACE at story S with nStories N:
  //   bottom node (pt1) at elevation of story N levels below S
  //   top node (pt2) at elevation of story S
  // For BEAM at story S: both nodes at elevation of story S
  const nodes: Node[] = [];
  const nodeNames: string[] = [];
  const nodeNameToIdx = new Map<string, number>();

  const nodeKey = (pt: string, story: string) => `${pt}@${story}`;
  const allNodeKeys = new Set<string>();

  // Build a lookup: line name → lineConn (for nStories access)
  const lineConnMap = new Map<string, typeof lineConns[0]>();
  for (const lc of lineConns) lineConnMap.set(lc.name, lc);

  // índice nombre de línea → sus asignaciones (antes: recorrer TODAS por cada línea, 13846×14745 en el mercado = 4 min)
  const asignDeLinea = new Map<string, Array<typeof lineAssigns extends Map<string, infer V> ? V : never>>();
  for (const [key, la] of lineAssigns) { const n = key.slice(0, key.lastIndexOf("@")); (asignDeLinea.get(n) ?? asignDeLinea.set(n, []).get(n)!).push(la); }
  // Collect all unique (point, story) pairs needed
  for (const lc of lineConns) {
    for (const la of asignDeLinea.get(lc.name) ?? []) {
      const story = la.story;
      const storyIdx = stories.findIndex(s => s.name === story);
      if (storyIdx < 0) continue;

      if (lc.type === "COLUMN" || lc.type === "BRACE" || (lc.pt1 === lc.pt2 && lc.nStories > 0)) {
        // Top node at this story's elevation
        allNodeKeys.add(nodeKey(lc.pt2, story));
        // Bottom node at nStories levels below this story
        // ⚠️ `nStories 0` significa LAS DOS CARAS EN LA MISMA PLANTA, no «una
        // por debajo». Aqui habia un `Math.max(nStories, 1)` que forzaba a
        // bajar un piso entero: la diagonal `D15` acababa en z = -1.83 cuando
        // ETABS la tiene en 1.62 (comprobado joint a joint por OAPI), su nudo
        // inferior no lo compartia nadie y el modelo entero salia SINGULAR por
        // ella. Lo llevan 16 BRACE y 3 COLUMN del edificio real; la diferencia
        // de cota entre las dos caras ya la pone la CAIDA de cada punto.
        const bottomIdx = Math.min(storyIdx + lc.nStories, stories.length - 1);
        allNodeKeys.add(nodeKey(lc.pt1, stories[bottomIdx].name));
        // ── Y las plantas de en medio ──
        //
        // Una `LINE ... COLUMN` puede ser una columna entera de cuatro pisos
        // (`nStories 4`). ETABS NO la analiza asi: la parte en cada planta que
        // atraviesa y pone un joint. Traerla de una pieza deja sin existir los
        // nudos donde acometen las vigas de esos pisos, y ahi es donde se
        // quedaban trozos del modelo flotando.
        //
        // ⚠️ Esto se hace SOLO con las columnas y solo por los pisos que el
        // propio fichero dice que atraviesan (`nStories`). No se corta por
        // «todas las plantas todo lo que suba»: un arco o una cascara curva
        // atraviesan cotas de planta sin que eso sea una union, y cortarlos ahi
        // estropea el modelo en vez de arreglarlo. ETABS tampoco lo hace.
        // Medido en ETABS 22 (mercado.e2k): el objeto sigue ENTERO (14745 frames = 14745 LINEASSIGN) y solo hay joint en la planta
        // intermedia si OTRO objeto lo usa: aquí NO se crean; la cadena de abajo usa solo las claves que otro objeto ya creó.
      } else {
        // BEAM: pt2 en esta planta; pt1 `nStories` plantas MAS ABAJO (igual que las columnas). Medido contra ETABS 22
        // (mercado.e2k): `LINE "B134" BEAM "13" "203" 1` en N6 va de Z=11940 (N5) a 12640-1476.7, no a la misma cota.
        const bi = Math.min(storyIdx + lc.nStories, stories.length - 1);
        allNodeKeys.add(nodeKey(lc.pt1, stories[bi].name));
        allNodeKeys.add(nodeKey(lc.pt2, story));
      }
    }
  }

  // Also from restraints
  for (const [key] of restraints) {
    allNodeKeys.add(key);
  }
  // Y de TODOS los `POINTASSIGN`. Algunos no los toca ningun elemento; se
  // quedan huerfanos y el propio solver los aparta antes de resolver, pero
  // TIENEN que existir: son joints del modelo de ETABS, y sin ellos la
  // comparacion nudo a nudo miente por 12.
  for (const key of puntosDeclarados) allNodeKeys.add(key);

  // ── Nudos de las AREAS ──
  // Cada punto del area vive en la planta del assign MAS su salto `dz`. Las
  // plantas van de arriba abajo en el fichero, asi que subir una planta es
  // RESTAR uno al indice.
  //
  // `dz` cuenta plantas HACIA ABAJO desde la del AREAASSIGN. MEDIDO, no
  // supuesto: el `.e2k` trae
  //     AREA "W901" PANEL 4 "1" "2" "2" "1"  1 1 0 0
  //     AREAASSIGN "W901" "Level_1"            (Level_1 esta en Z = 3.5)
  // y ETABS coloca ese muro entre **Z = 0.0 y 3.5**, o sea que los puntos con
  // `dz = 1` caen en la Base — una planta por DEBAJO.
  //
  // Como `stories` viene de arriba abajo, bajar es SUMAR al indice. Con el
  // signo cambiado los 10 muros de la ultima planta se salian del array y se
  // perdian, y los otros 30 se montaban una planta MAS ARRIBA de donde van.
  const storyDe = (story: string, dz: number) => {
    const i = stories.findIndex(s => s.name === story);
    if (i < 0) return undefined;
    const j = i + (dz || 0);
    if (j < 0 || j > stories.length - 1) return undefined;   // fuera del edificio
    return stories[j].name;
  };
  for (const ac of areaConns) for (const aa of areaAssigns.get(ac.name) ?? []) {
    ac.pts.forEach((pt, k) => {
      const st = storyDe(aa.story, ac.dz[k] ?? 0);
      if (st) allNodeKeys.add(nodeKey(pt, st));
    });
  }

  /** Nudo → nombre de la propiedad de muelle de PUNTO. */
  const nodeSprings = new Map<number, string>();
  // Create nodes — deduplicate by (point, story) key
  for (const nk of allNodeKeys) {
    const [pt, story] = nk.split("@");
    const xy = pointCoords.get(pt);
    const elev = storyElevs.get(story);
    if (xy === undefined || elev === undefined) continue;
    // La caida del punto se RESTA de la cota de su planta.
    nodes.push([xy[0], xy[1], elev - (xy[2] ?? 0)]);
    nodeNames.push(nk);
    nodeNameToIdx.set(nk, nodes.length - 1);
    const ps = pointSprings.get(nk);
    if (ps) nodeSprings.set(nodes.length - 1, ps);
  }

  /** Propiedades (A, I33, I22, J, As2, As3) de un rectángulo o una T de hormigón, en las unidades del fichero. */
  const propsPrismatica = (sec: { shape: string; D: number; B: number; TF: number; TW: number }) => {
    const { D, B, TF, TW } = sec;
    const roark = (a0: number, b0: number) => { const a = Math.min(a0, b0), b = Math.max(a0, b0); return b * a ** 3 * (1 / 3 - 0.21 * (a / b) * (1 - a ** 4 / (12 * b ** 4))); };
    if (sec.shape === "Concrete Tee") return propsTee(D, B, TF, TW);
    const A = D * B;
    return { A, Iz: B * D ** 3 / 12, Iy: D * B ** 3 / 12, J: roark(D, B), AsY: 5 / 6 * A, AsZ: 5 / 6 * A };
  };
  /** Tramo `t` de `N` de una barra Nonprismatic: sección «General» nueva con A, As, J lineales y EI33/EI22 con el exponente de VARI3/VARI2. */
  const seccionNoPrismatica = (nombre: string, np: { ini: string; fin: string; vari3: string; vari2: string }, t: number, N: number) => {
    const clave = `${nombre}#${t + 1}/${N}`;
    if (frameSections.has(clave)) return clave;
    const s0 = frameSections.get(np.ini), s1 = frameSections.get(np.fin);
    if (!s0 || !s1) { console.warn(`[e2k] ${nombre}: STARTSEC/ENDSEC "${np.ini}"/"${np.fin}" no existe`); return np.ini; }
    const a = propsPrismatica(s0), b = propsPrismatica(s1);
    const xi = (t + 0.5) / N, ex = (v: string) => (/PARAB/i.test(v) ? 2 : /CUBIC/i.test(v) ? 3 : 1);
    const lin = (u: number, v: number) => u + (v - u) * xi;
    const pot = (u: number, v: number, n: number) => u + (v - u) * xi ** n;
    frameSections.set(clave, { material: s0.material, shape: "General", D: 0, B: 0, TF: 0, TW: 0, mods: s0.mods,
      AREA: lin(a.A, b.A), AS2: lin(a.AsZ, b.AsZ), AS3: lin(a.AsY, b.AsY), I33: pot(a.Iz, b.Iz, ex(np.vari3)), I22: pot(a.Iy, b.Iy, ex(np.vari2)), TORSION: lin(a.J, b.J) } as any);
    return clave;
  };

  // ── Build elements ──
  const elements: Element[] = [];
  const elementNames: string[] = [];
  const elementTypes: string[] = [];
  const elementStoriesArr: string[] = [];
  const elementSections = new Map<number, string>();
  /**
   * Elemento → nombre de la propiedad de muelle asignada (`SPRINGPROP`).
   *
   * Se guarda el NOMBRE y no la rigidez ya repartida a nudos a proposito: un
   * muelle de linea vale «tanto por metro» y un muelle de area «tanto por m²»,
   * asi que el reparto depende de la LONGITUD o el AREA del elemento — y esos
   * cambian cuando se cose el modelo (`e2kCoser` parte las barras). Repartirlo
   * aqui daria muelles de la geometria vieja.
   */
  const springAssigns = new Map<number, string>();
  /** Elemento → lleva `MESHATINTERSECTIONS "YES"`. Lo usa `e2kCoser`. */
  const mallaEnCruces = new Map<number, boolean>();
  // Declarados ANTES del loop: el loop los puebla (rigidZone/releases). Estaban
  // más abajo y daban TDZ "Cannot access 'rigidOffsets' before initialization"
  // al parsear cualquier e2k con brazos rígidos o liberaciones (ej. BARRIO CENTRAL).
  const rigidOffsets = new Map<number, [number, number]>();
  const zonaRigida = new Map<number, number>();
  const luzLibre = new Set<number>();
  /** Elemento → `CARDINALPT n  MIRROR3 "Yes"` del LINEASSIGN, tal cual. */
  const asignaLineaE2k = new Map<number, string>();
  /** Areas (indice del motor) con `ADDRESTRAINT "Yes"`. */
  const areaConRestriccion = new Set<number>();
  /** Area (indice del motor) → tipo de objeto del fichero: PANEL (muro) o FLOOR. */
  const tipoArea = new Map<number, string>();
  /** Elemento → desplazamiento del eje en sus dos nudos (OFFSETXI…ZJ), ya en m tras el bloque de unidades. */
  const desplazaNudo = new Map<number, number[]>();
  const momentReleases = new Map<number, boolean[]>();
  // `ANG` de la LINEASSIGN: el local axis angle de CSI. Se leia (entry.angle)
  // pero NO se emitia: las 156 barras giradas del galpon (cordones en C,
  // diagonales 2L) entraban sin girar y el modelo importado salia 2x mas rigido.
  const localAngles = new Map<number, number>();
  const endOffsets = new Map<number, [number, number, number]>();

  for (const lc of lineConns) {
    for (const la of asignDeLinea.get(lc.name) ?? []) {
      const story = la.story;
      const storyIdx = stories.findIndex(s => s.name === story);
      if (storyIdx < 0) continue;

      // ── La CADENA de nudos de este objeto, de abajo arriba ──
      //
      // Una viga son dos nudos. Una columna con `nStories 4` **no es una
      // barra**: ETABS la parte en cada planta que atraviesa y pone un joint,
      // que es donde acometen las vigas de esos pisos. Traerla entera dejaba
      // esos nudos sin existir y el modelo con trozos flotando.
      //
      // ⚠️ Solo las COLUMNAS, y solo por los pisos que el fichero dice
      // (`nStories`). Aqui NO se corta «por todas las plantas todo lo que
      // suba»: un arco o una cascara curva atraviesan cotas de planta sin que
      // eso sea una union, y partirlos ahi ESTROPEA el modelo. ETABS tampoco
      // lo hace: sus niveles auxiliares no cortan lo que no es de planta.
      const cadenaKeys: string[] = [];
      if (lc.type === "COLUMN" || lc.type === "BRACE" || (lc.pt1 === lc.pt2 && lc.nStories > 0)) {
        // `nStories 0` = las dos caras en la misma planta (ver arriba).
        const bottomIdx = Math.min(storyIdx + lc.nStories, stories.length - 1);
        // `stories` va de arriba abajo: del indice grande (abajo) al pequeño.
        // Las plantas de en medio solo son joints de una LINEA VERTICAL (pt1 = pt2). Una diagonal `BRACE pt1 pt2 2`
        // va recta de (pt1, planta de abajo) a (pt2, planta de arriba): el punto pt1 de la planta de en medio NO está
        // sobre ella. Partirla ahí la convertía en una vertical + un tramo roto (mercado: la diagonal 1511 de las
        // cerchas, Uz de la cercha 4-5 veces más blanda que ETABS).
        for (let k = bottomIdx; k > storyIdx; k--) {
          if (lc.pt1 !== lc.pt2 && k !== bottomIdx) continue;
          cadenaKeys.push(nodeKey(lc.pt1, stories[k].name));
        }
        // Salto 0: el de abajo cuelga de la MISMA planta (la cota la da su caida). El bucle de
        // arriba no lo mete y la barra se quedaba con un nudo: el TACNA perdia 16 columnas de
        // 2.2 m (`LINE "C2" COLUMN "27" "18" 0`, POINT "27" 0 0 2.2), 16-oct-2026.
        if (bottomIdx === storyIdx) cadenaKeys.push(nodeKey(lc.pt1, story));
        cadenaKeys.push(nodeKey(lc.pt2, story));            // el de arriba
      } else {
        const bi = Math.min(storyIdx + lc.nStories, stories.length - 1);   // ver arriba: pt1 `nStories` plantas debajo
        cadenaKeys.push(nodeKey(lc.pt1, stories[bi].name), nodeKey(lc.pt2, story));
      }
      // Los nudos que no existan (no todas las plantas tienen ese punto) se
      // saltan: la cadena se cierra por los que si estan.
      let cadena = cadenaKeys.map((k) => nodeNameToIdx.get(k))
                               .filter((v): v is number => v !== undefined);
      if (cadena.length < 2) continue;
      // Barra NONPRISMATIC: se parte en N tramos prismáticos con las propiedades interpoladas (nudos interiores nuevos).
      const np = noPrismaticas.get(la.section);
      let seccionTramo = (_t: number) => la.section;
      if (np && cadena.length === 2 && cadena[0] !== cadena[1]) {
        const N = 8, P = nodes[cadena[0]] as unknown as number[], Q = nodes[cadena[1]] as unknown as number[];
        const nueva = [cadena[0]];
        for (let k = 1; k < N; k++) {
          const f = k / N;
          nodes.push([P[0] + f * (Q[0] - P[0]), P[1] + f * (Q[1] - P[1]), P[2] + f * (Q[2] - P[2])] as unknown as Node);
          const nm = `np@${lc.name}@${story}@${k}`;
          nodeNames.push(nm); nodeNameToIdx.set(nm, nodes.length - 1);
          nueva.push(nodes.length - 1);
        }
        nueva.push(cadena[1]);
        cadena = nueva;
        seccionTramo = (t: number) => seccionNoPrismatica(la.section, np, t, N);
      }

      const releaseMap: Record<string, number> = {
        "PI": 0,  "V2I": 1,  "V3I": 2,  "TI": 3,  "M2I": 4,  "M3I": 5,
        "PJ": 6,  "V2J": 7,  "V3J": 8,  "TJ": 9,  "M2J": 10, "M3J": 11,
      };
      for (let t = 0; t < cadena.length - 1; t++) {
        const i1 = cadena[t], i2 = cadena[t + 1];
        if (i1 === i2) continue;
        const elemIdx = elements.length;
        elements.push([i1, i2]);
        elementNames.push(cadena.length > 2 ? `${lc.name}-${t + 1}` : lc.name);
        elementTypes.push(lc.type);
        elementStoriesArr.push(story);
        elementSections.set(elemIdx, seccionTramo(t));
        if (la.spring) springAssigns.set(elemIdx, la.spring);
        if (la.mallaEnCruces) mallaEnCruces.set(elemIdx, true);
        if (la.mods && la.mods.some(v => Math.abs(v - 1) > 1e-12)) modsObjeto.set(elemIdx, la.mods);
        // `RIGIDZONE f` es el FACTOR de zona rigida, no una fraccion de la luz: no va a `rigidOffsets`
        // (el exportador lo escribia como 1 m de brazo flexible, LENGTHOFFI 1000 RIGIDZONE 0), 16-oct-2026.
        if (la.rigidZone > 0) zonaRigida.set(elemIdx, la.rigidZone);
        if (la.luzLibre) luzLibre.add(elemIdx);
        if ((la as any).extraE2k) asignaLineaE2k.set(elemIdx, (la as any).extraE2k);
        const dn = desplazaNudoLinea.get(`${lc.name}@${story}`);
        if (dn) desplazaNudo.set(elemIdx, [...dn]);
        if (la.angle) localAngles.set(elemIdx, la.angle);
        if (la.offsets) endOffsets.set(elemIdx, [la.offsets[0], la.offsets[1], la.rigidZone]);
        // Releases (12: FxI,FyI,FzI,TI,M2I,M3I, FxJ,FyJ,FzJ,TJ,M2J,M3J).
        // ⚠️ El de la cara I va SOLO en el primer tramo y el de la J SOLO en el
        // ultimo: copiarlos a los tres tramos de una columna de cuatro pisos
        // serian dos rotulas internas de mas, o sea un mecanismo.
        if (la.releases.length > 0) {
          const rel: boolean[] = new Array(12).fill(false);
          for (const r of la.releases) {
            const idx = releaseMap[r];
            if (idx === undefined) continue;
            if (idx < 6 && t !== 0) continue;
            if (idx >= 6 && t !== cadena.length - 2) continue;
            rel[idx] = true;
          }
          if (rel.some(Boolean)) momentReleases.set(elemIdx, rel);
        }
      }
    }
  }

  // ── Build element inputs (properties) ──
  const elasticities = new Map<number, number>();
  const shearModuli = new Map<number, number>();
  const areas = new Map<number, number>();
  const shearAreasY = new Map<number, number>();
  const shearAreasZ = new Map<number, number>();
  const momentsOfInertiaZ = new Map<number, number>();
  const momentsOfInertiaY = new Map<number, number>();
  const torsionalConstants = new Map<number, number>();
  const sectionShapes = new Map<number, SectionShape>();
  let sdCompuestas = 0;
  /** Para el tooltip del cursor (hover.ts): nombre de sección + material por elemento. */
  const sectionInfo = new Map<number, any>();
  /** CFT: peso por volumen EFECTIVO sobre el area transformada = (As·γs + Ac·γc)/A. El area que
   *  lleva el solver es la del acero + n·hormigon; con γ del acero solo, el relleno no pesaba
   *  (mercado: −4110 kN en CA1/CB1, Dead 20267 vs 24872 de ETABS). */
  const cftPesoEf = new Map<number, number>();
  const cftRhos = new Map<number, { steelRho: number; fillRho: number }>();   // masa t/m³ (convencion de sectionShapes, la usa el exportador)

  for (const [elemIdx, secName] of elementSections) {
    const sec = frameSections.get(secName);
    if (!sec) continue;
    const mat = materials.get(sec.material);
    if (mat) {
      elasticities.set(elemIdx, mat.E);
      shearModuli.set(elemIdx, mat.G);
    }

    // Compute section properties from dimensions
    const D = sec.D, B = sec.B, tf = sec.TF, tw = sec.TW;
    let A = 0, Iz = 0, Iy = 0, J = 0, AsY = 0, AsZ = 0;
    let shapeType: SectionShape["type"] = "rect";
    let fillE = 0;   // CFT: E del relleno, para que el s2k salga como Section Designer
    let esPipeRelleno = false;
    // ⚠️ Bandera, NO `break`: esto vive dentro de un `for...of` sobre TODAS las
    // secciones, asi que un `break` no saltaria el switch — cortaria el bucle
    // entero y dejaria sin propiedades a todas las barras siguientes.
    let compuesta = false;

    // ── SECTION DESIGNER: la seccion se COMPONE de sus piezas ───────────
    //
    // Cada pieza aporta su area y su inercia trasladadas al centro de la
    // seccion (Steiner), y ponderadas por su modulo: una pieza de madera y una
    // de acero en la misma seccion no cuentan igual. Es la SECCION
    // TRANSFORMADA de toda la vida, con el material de la `FRAMESECTION` de
    // referencia:  n_i = E_i / E_ref.
    //
    // Sin esto esas barras entraban con A = I = 0, o sea SIN RIGIDEZ, y la
    // matriz salia singular. 54 barras del modelo real de `estructura-mixta`.
    const piezas = sdShapes.get(secName);
    if (sec.shape === "SD Section" && piezas?.length) {
      // Se delega en `sectionDesigner`, que es el modulo compartido: las mismas
      // cuentas valen para leer un `.e2k` y para una seccion dibujada a mano.
      // Antes habia aqui una version casera que solo sabia de tres formas.
      const Eref = mat?.E || materials.get(sec.material)?.E || 0;
      const lista: PiezaSD[] = [];
      for (const q of piezas) {
        const forma = formaDesdeE2k(q.shapeType, q.D, q.B, q.TF, q.TW);
        if (!forma) continue;
        lista.push({ forma, xc: q.XC, yc: q.YC, E: materials.get(q.material)?.E || Eref });
      }
      if (lista.length) {
        const pr = propiedadesSD(lista, Eref);
        if (pr.A > 0) {
          A = pr.A; Iz = pr.Iz; Iy = pr.Iy; J = pr.J;
          AsY = pr.As2; AsZ = pr.As3;
          shapeType = "rect";
          compuesta = true;
          sdCompuestas++;
        }
      }
    }

    if (!compuesta) switch (sec.shape) {
      case "Concrete Rectangular":
        A = D * B;
        Iz = B * D ** 3 / 12;
        Iy = D * B ** 3 / 12;
      {
        // Roark: J = b·a³·(1/3 − 0.21·(a/b)·(1 − a⁴/(12·b⁴))) con a = lado CORTO, b = LARGO. Iba con
        // a = D y b = B fijos: bien en losas/vigas chatas, pero con D > B (vigas peraltadas, columnas
        // 0.3×1.0) J salia ×8 a ×277 — el TACNA 8.4 % mas rigido en torsion (T3). Contra ETABS 22
        // (GetSectProps): 0.4×0.8 0.011719 / 0.011729, 0.3×0.8 0.005502 / 0.005508 (−0.1 %), 16-oct-2026.
        const a = Math.min(D, B), b = Math.max(D, B);
        J = (b * a ** 3) * (1/3 - 0.21 * (a/b) * (1 - a**4 / (12 * b**4)));
      }
        AsY = AsZ = 5 / 6 * A; // rectangular shear area factor
        shapeType = "rect";
        break;
      case "Concrete Tee": {
        const r = propsTee(D, B, tf, tw);
        A = r.A; Iz = r.Iz; Iy = r.Iy; J = r.J; AsY = r.AsY; AsZ = r.AsZ;
        shapeType = "rect";
        break;
      }
      case "Concrete Circle":
        A = Math.PI * D ** 2 / 4;
        Iz = Iy = Math.PI * D ** 4 / 64;
        J = Math.PI * D ** 4 / 32;
        AsY = AsZ = 0.9 * A; // circular shear area factor ~0.9
        shapeType = "circ";
        break;
      case "Steel I/Wide Flange": {
        // (14-sep-2026) Fórmulas de SAP2000 «I/Wide Flange» medidas por OAPI (iSectionCsi): J con la
        // corrección 0.63 (el reparto de pared delgada daba +4.9 %) y As2 = tw·D en AsZ (va con I33), As3 =
        // 5/6·2·B·tf en AsY — antes estaban CRUZADAS respecto al resto del lector (AsZ = AS2).
        const c = iSectionCsi(D, B, tf, tw);
        A = c.A; Iz = c.Iz; Iy = c.Iy; J = c.J; AsZ = c.As2; AsY = c.As3;
        // (4-nov-2026) ETABS 22 NO usa la corrección 0.63 de SAP2000: su J de «I/Wide Flange» es la de pared delgada
        // (2·B·TF³ + (D−TF)·TW³)/3, medida por OAPI en el mercado (VP I530x15+I150x6: 374 580 mm⁴, VS: 144 896, exactos).
        // Con la 0.63 la J de VP/VS salía 6 % corta y el Uy de la cubierta (torsión de la cercha) 7 % sobre ETABS.
        J = (2 * B * tf ** 3 + (D - tf) * tw ** 3) / 3;
        shapeType = "I";
        break;
      }
      case "Steel Tube": {
        // TF = paredes paralelas a B, TW = paralelas a D (antes se usaba TW para las cuatro). SAP2000 Box/Tube:
        // Bredt con dos espesores, As2 = 2·TW·D (AsZ), As3 = 2·TF·B (AsY).
        const c = tubeSectionCsi(B, D, tf || tw, tw || tf);
        A = c.A; Iz = c.Iz; Iy = c.Iy; J = c.J; AsZ = c.As2; AsY = c.As3;
        shapeType = "HSS";
        break;
      }
      case "Steel Pipe": {
        // Tubo redondo de acero SIN relleno (D = diámetro exterior, T = espesor). Faltaba: caía en el `default`
        // (exige B > 0) y dejaba A = I = J = 0 → en el mercado 11 683 de 16 125 barras sin rigidez (K singular).
        const t = sec.T || tw || tf || 0;
        const d = Math.max(D - 2 * t, 0);
        A = Math.PI / 4 * (D * D - d * d);
        Iz = Iy = Math.PI / 64 * (D ** 4 - d ** 4);
        J = 2 * Iz;                       // pared de revolución: J = Ip = 2·I
        AsY = AsZ = A / 2;                // cortante de tubo delgado ≈ A/2
        shapeType = "pipe";
        break;
      }
      case "Filled Steel Pipe": {
        // tubo redondo relleno: A e I exactas del circulo transformado, As Timoshenko,
        // J = Js + g·Jc. ETABS poligoniza el circulo (32 lados): su A sale 0.6 % menor.
        const Es = mat?.E || 0;
        const fill = sec.fillMaterial ? materials.get(sec.fillMaterial) : undefined;
        const Ef = fill?.E || Es * 0.125;
        const t = sec.T || tw || tf;
        const c = cftPipeSectionEc(D, t, Es || 1, mat?.nu ?? 0.3, Ef || 0.125, fill?.nu ?? 0.2, 32);   // ETABS poligoniza a 32 lados
        A = c.A; Iz = c.Iz; Iy = c.Iy; J = c.J; AsZ = c.As2; AsY = c.As3;
        fillE = Ef; esPipeRelleno = true;
        if (mat?.density && fill?.density && c.A > 0) cftPesoEf.set(elemIdx, (c.A_steel * mat.density + c.A_conc * fill.density) / c.A);
        if (mat?.density && fill?.density) cftRhos.set(elemIdx, { steelRho: mat.density / 9.80665, fillRho: fill.density / 9.80665 });
        shapeType = "CFT";
        break;
      }
      case "Filled Steel Tube": {
        // Hasta el 2-sep-2026 esto era un RECTANGULO MACIZO de acero (A = D·B con
        // el E del acero: 4 veces el area real) y el As sumaba el hormigon sin
        // transformar. Lo que hace ETABS (medido por OAPI): A e I transformadas al
        // acero con n = E_relleno/E_acero, As por Timoshenko sobre la seccion
        // transformada y J de Saint-Venant del compuesto. Es cftSectionEc.
        const Es = mat?.E || 0;
        const fill = sec.fillMaterial ? materials.get(sec.fillMaterial) : undefined;
        const Ef = fill?.E || Es * 0.125;
        const t = tw || tf;
        const c = cftSectionEc(B, D, t, Es || 1, mat?.nu ?? 0.3, Ef || 0.125, fill?.nu ?? 0.2);
        A = c.A; Iz = c.Iz; Iy = c.Iy; J = c.J; AsZ = c.As2; AsY = c.As3;
        fillE = Ef;
        if (mat?.density && fill?.density && c.A > 0) cftPesoEf.set(elemIdx, (c.A_steel * mat.density + c.A_conc * fill.density) / c.A);
        if (mat?.density && fill?.density) cftRhos.set(elemIdx, { steelRho: mat.density / 9.80665, fillRho: fill.density / 9.80665 });
        shapeType = "CFT";
        break;
      }
      case "Steel Angle": {
        const t = tf || tw;
        A = t * (D + B - t);
        Iz = t * (D ** 3 + B * t ** 2 + t ** 2 * (D - t)) / 12;
        Iy = t * (B ** 3 + D * t ** 2 + t ** 2 * (B - t)) / 12;
        J = (D + B - t) * t ** 3 / 3;
        AsY = D * t; // vertical leg
        AsZ = B * t; // horizontal leg
        shapeType = "L";
        break;
      }
      case "Concrete L": {
        // Columna en L de hormigon: ala B×TF + alma TW×(D−TF). MEDIDO en ETABS 22 (GetSectProps,
        // TACNA, 16-oct-2026): I33 e I22 = los de la L COMPLETA sobre su centroide (0.050033 y
        // 0.136667/0.056667, exactos); el AREA = solo el alma (D−TF)·TW con IGNOREFLANGEAREA "Yes"
        // (0.24 y 0.40, = el peso de su tabla). Antes caia al rectangulo D×B: 1.0 y 1.4 m².
        // ⚠️ J y As son APROXIMADOS (pared delgada): ETABS da J 0.030742 / As 0.4425 en la 1.0×1.0 y
        // aqui salen +11 % y −10 %. El e2k exportado devuelve la «Concrete L» y ETABS pone los suyos.
        const tfl = tf, twl = tw, hw = D - tfl;
        const Af = B * tfl, Aw = twl * hw, At = Af + Aw;
        const yc = (Af * tfl / 2 + Aw * (tfl + hw / 2)) / At;
        const xc = (Af * B / 2 + Aw * twl / 2) / At;
        Iz = B * tfl ** 3 / 12 + Af * (tfl / 2 - yc) ** 2 + twl * hw ** 3 / 12 + Aw * (tfl + hw / 2 - yc) ** 2;
        Iy = tfl * B ** 3 / 12 + Af * (B / 2 - xc) ** 2 + hw * twl ** 3 / 12 + Aw * (twl / 2 - xc) ** 2;
        // ETABS solo quita el ala si la seccion se disena como VIGA (CONCRETESECTION TYPE "Beam").
        A = (sec as any).sinAla && /^beam$/i.test(tipoHormigon.get(secName)?.tipo ?? "") ? Aw : At;
        J = (B + hw) * Math.min(tfl, twl) ** 3 / 3;
        AsZ = D * twl;   // V2 (con I33): el alma entera
        AsY = B * tfl;   // V3 (con I22): el ala
        shapeType = "L";
        break;
      }
      case "Steel Channel": {
        // (14-sep-2026) fórmulas de SAP2000 «Channel» medidas por OAPI (channelSectionCsi). ETABS usa otras para
        // As2/As3/J (C200: As2 −1.1 %, As3 −11 %, J +2.4 %); el juez es SAP2000, como en el I.
        const c = channelSectionCsi(D, B, tf, tw);
        A = c.A; Iz = c.Iz; Iy = c.Iy; J = c.J; AsZ = c.As2; AsY = c.As3;
        shapeType = "C";
        break;
      }
      case "Steel Double Angle": {
        // B = ancho TOTAL, DIS = separación. SAP2000 «Double Angle» (dblAngleSectionCsi); ETABS pone As3 = A.
        const c = dblAngleSectionCsi(D, B, tf, tw, (sec as any).DIS || 0);
        A = c.A; Iz = c.Iz; Iy = c.Iy; J = c.J; AsZ = c.As2; AsY = c.As3;
        shapeType = "2L";
        break;
      }
      case "Cold Formed C": {
        // C de chapa plegada CON labios (LIP) y esquinas de radio medio t/2, como ETABS. Antes: C sin labios y
        // con (D−tf)²/12 en vez de /4 → mercado: A −7 %, I33 −49 %, I22 −73 % contra GetSectProps de ETABS 22.
        // Medido (160x60x15x3): A 886.274 y J 2658.823 exactos; I33 +0.5 %, I22 +2.3 % (ETABS no da su geometria).
        const c = coldCProps(D, B, tf || tw, (sec as any).LIP || 0);
        A = c.A; Iz = c.Iz; Iy = c.Iy; J = c.J;
        AsY = (D - 2 * tf) * tw;        // alma  (ETABS As2 = (D−2t)·t)
        AsZ = 2 * (B - 2 * tf) * tf;    // alas  (ETABS As3 = 2·(B−2t)·t)
        shapeType = sec.shape === "Cold Formed C" ? "coldC" : "C";
        break;
      }
      case "Steel Double Channel":
        A = 2 * (2 * B * tf + (D - 2 * tf) * tw);
        Iz = 2 * (tw * D ** 3 + 2 * B * tf * (D - tf) ** 2) / 12;
        Iy = 2 * (2 * tf * B ** 3 + (D - 2 * tf) * tw ** 3) / 12;
        J = 2 * (2 * B * tf ** 3 + (D - 2 * tf) * tw ** 3) / 3;
        AsY = 2 * (D - 2 * tf) * tw; // two webs
        AsZ = 4 * B * tf * 5/6; // four flanges
        shapeType = "2C";
        break;
      case "General":
        if (sec.AREA && sec.AREA > 0) {
          A = sec.AREA; Iz = sec.I33 ?? 0; Iy = sec.I22 ?? 0; J = sec.TORSION ?? 0;
          AsZ = sec.AS2 ?? 0;   // AS2 -> V2 (con I33)
          AsY = sec.AS3 ?? 0;   // AS3 -> V3 (con I22)
          shapeType = "general";
          break;
        }
        // sin propiedades escritas: cae al rectangulo de abajo
      default:
        if (D > 0 && B > 0) {
          A = D * B; Iz = B * D ** 3 / 12; Iy = D * B ** 3 / 12;
          // Roark con a = lado corto (como «Concrete Rectangular»); era min·max³/3·0.3, al reves.
          const a = Math.min(D, B), b = Math.max(D, B);
          J = (b * a ** 3) * (1/3 - 0.21 * (a/b) * (1 - a**4 / (12 * b**4)));
          AsY = AsZ = 5 / 6 * A;
        }
        break;
    }

    // Modificadores: los de la SECCION por los del OBJETO (CSI los multiplica).
    // Struct no tiene modificadores en el motor: se hornean en A, As, J, I y la
    // densidad; el factor TOTAL (seccion x objeto) se guarda en `propertyModifiers`
    // para que el e2k re-exportado escriba la seccion bruta + PROPMOD* en el
    // LINEASSIGN (ida y vuelta, tambien con formas parametricas que ETABS recalcula).
    const fSec = sec.mods ?? [1, 1, 1, 1, sec.modI2 ?? 1, sec.modI3 ?? 1, 1, 1];
    const fObj = modsObjeto.get(elemIdx);
    const f = fSec.map((v, k) => v * (fObj?.[k] ?? 1));
    A *= f[0]; AsZ *= f[1]; AsY *= f[2]; J *= f[3]; Iy *= f[4]; Iz *= f[5];
    if (f.some(v => Math.abs(v - 1) > 1e-12)) propertyModifiers.set(elemIdx, f);

    areas.set(elemIdx, A);
    momentsOfInertiaZ.set(elemIdx, Iz);
    momentsOfInertiaY.set(elemIdx, Iy);
    torsionalConstants.set(elemIdx, J);
    if (AsY > 0) shearAreasY.set(elemIdx, AsY);
    if (AsZ > 0) shearAreasZ.set(elemIdx, AsZ);

    sectionShapes.set(elemIdx, {
      type: shapeType,
      ...(fillE > 0 ? { fillE } : {}),
      ...(cftRhos.get(elemIdx) ?? {}),
      b: esPipeRelleno ? undefined : (B || undefined),
      h: esPipeRelleno ? undefined : (D || undefined),
      d: (shapeType === "circ" || shapeType === "pipe" || esPipeRelleno) ? D : undefined,   // el tubo redondo relleno va por d
      tw: tw || undefined,
      tf: tf || undefined,
      r: sec.R,
      name: secName,
      clase: (mat?.type ?? "").toLowerCase(),
      ...(tipoHormigon.get(secName) ? { diseno: tipoHormigon.get(secName)!.tipo } : {}),
      ...(sec.shape === "Concrete L" ? { concretoL: { twb: (sec as any).TWB ?? tw, sinAla: !!(sec as any).sinAla,
           mirror2: !!(sec as any).mirror2, mirror3: !!(sec as any).mirror3,
           diseno: tipoHormigon.get(secName) ? { ...tipoHormigon.get(secName)! } : undefined } } : {}),
    } as any);

    sectionInfo.set(elemIdx, {
      name: secName,
      shape: sec.shape,
      D: sec.D > 0 ? sec.D : undefined,
      B: sec.B > 0 ? sec.B : undefined,
      TF: sec.TF > 0 ? sec.TF : undefined,
      TW: sec.TW > 0 ? sec.TW : undefined,
      r: sec.R,
      material: sec.material,
      ...(sec.fillMaterial ? { fillMaterial: sec.fillMaterial } : {}),
    });
  }

  // ── Build node inputs (supports) ──
  const supports = new Map<number, [boolean, boolean, boolean, boolean, boolean, boolean]>();
  for (const [key, dofs] of restraints) {
    const nodeIdx = nodeNameToIdx.get(key);
    if (nodeIdx === undefined) continue;
    const fix: [boolean, boolean, boolean, boolean, boolean, boolean] = [false, false, false, false, false, false];
    for (const d of dofs) {
      if (d === "UX") fix[0] = true;
      if (d === "UY") fix[1] = true;
      if (d === "UZ") fix[2] = true;
      if (d === "RX") fix[3] = true;
      if (d === "RY") fix[4] = true;
      if (d === "RZ") fix[5] = true;
    }
    supports.set(nodeIdx, fix);
  }

  // ── Convert LINELOAD to equivalent nodal loads ──
  // LINELOAD "B120" "N+13.00m" TYPE "UNIFF" DIR "GRAV" LC "SCP" FVAL 0.0148
  // UNIFF = uniform full length, w (force/length)
  // Equivalent nodal: F = w*L/2 at each end node, applied in gravity direction (-Z)
  // Combine all load cases (SCP + CV = total service load)
  const loads = new Map<number, [number, number, number, number, number, number]>();
  /** Las MISMAS cargas, separadas por patrón (Dead, Live, SEx…): `loads` es su suma. */
  const cargasPatron = new Map<string, Map<number, number[]>>();
  const mapaPatron = (lc: string) => cargasPatron.get(lc) ?? cargasPatron.set(lc, new Map()).get(lc)!;
  const sumarPatron = (lc: string, n: number, v: number[]) => {
    const mp = mapaPatron(lc);
    const prev = mp.get(n) ?? [0, 0, 0, 0, 0, 0];
    for (let k = 0; k < 6; k++) prev[k] += v[k] ?? 0;
    mp.set(n, prev);
  };
  const fefDescarte = new Map<number, number[]>();
  /** Empotramiento (12, globales, −eq) de las LINELOAD por patrón y barra. */
  const fixedEndPatron = new Map<string, Map<number, number[]>>();
  /** Las mismas cargas, separadas por patron (unidades del fichero hasta el bloque de unidades). */
  const porPatron: E2kCargasPorPatron = { patrones, masaFuente, sismoEstatico, barras: [], areas: [], puntuales: [] };

  // Build element lookup: "lineName@story" → element index
  const elemLookup = new Map<string, number>();
  for (let ei = 0; ei < elementNames.length; ei++) {
    elemLookup.set(`${elementNames[ei]}@${elementStoriesArr[ei]}`, ei);
  }

  /** Empotramiento de las barras cargadas (12, globales), en las unidades del fichero hasta el
   *  bloque de unidades; lo lee analyze() (`elementInputs.frameFixedEnd`). */
  const frameFixedEnd = new Map<number, number[]>();
  let lineLoadsSinDir = 0;
  for (const fl of frameLoads) {
    const elemIdx = elemLookup.get(`${fl.line}@${fl.story}`);
    if (elemIdx === undefined) continue;

    const [n1, n2] = elements[elemIdx];
    const p1 = nodes[n1], p2 = nodes[n2];
    const L = Math.sqrt((p2[0]-p1[0])**2 + (p2[1]-p1[1])**2 + (p2[2]-p1[2])**2);
    if (L < 1e-10) continue;

    // Direccion GLOBAL de la carga: GRAV/GRAVITY = hacia -Z; X, Y, Z tal cual (Z positivo
    // hacia ARRIBA: antes se leia como -F y una carga hacia arriba entraba hacia abajo).
    // Las direcciones LOCALES (1, 2, 3) no se leen todavia: se cuentan y se avisa.
    const dir = fl.dir === "GRAV" || fl.dir === "GRAVITY" || fl.dir === "GRAVPROJ" ? [0, 0, -1]
      : fl.dir === "X" ? [1, 0, 0] : fl.dir === "Y" ? [0, 1, 0] : fl.dir === "Z" ? [0, 0, 1] : null;
    if (!dir) { lineLoadsSinDir++; continue; }

    // Vector nodal CONSISTENTE (fuerzas Y momentos de empotramiento; UNIFF da w*L/2 y
    // +-L^2/12 (t x w), la formula de antes; sin los momentos el galpon daba -25.1 mm por
    // -29.05) y su opuesto a `frameFixedEnd`, para que analyze() devuelva el esfuerzo real.
    // TRAPF: FSTART..FEND entre RDSTART..RDEND (relativas): trapecios y cargas PARCIALES.
    // (1-dic-2026) con la viga de TIMOSHENKO del solver (φ de la barra): funciones de forma de Timoshenko (una trapecial o
    // parcial no simétrica cambia de empotramiento) y, si la barra tiene RELEASE M2/M3, condensada (una correa articulada
    // no lleva el momento de empotramiento a su extremo suelto; empotrada-articulada: −wL²/(2(4+φ)) / 0, = ETABS)
    const [ph12, ph13] = phiTimoshenkoBarra({ elasticities, shearModuli, areas, momentsOfInertiaY, momentsOfInertiaZ, shearAreasY,
      shearAreasZ, endOffsets }, elemIdx, L);
    const timoFL = { angDeg: localAngles.get(elemIdx) ?? 0, phi12: ph12, phi13: ph13 };
    const eq0 = fl.type === "TRAPF"
      ? cargaBarraConsistente(p1, p2, (fl.rs ?? 0) * L, (fl.re ?? 1) * L, fl.fs ?? 0, fl.fe ?? 0, dir, timoFL)
      : cargaBarraConsistente(p1, p2, 0, L, fl.val, fl.val, dir, timoFL);
    const relFL = releases12(momentReleases.get(elemIdx));
    const eq = relFL ? condensarCargaPorLiberaciones(eq0, p1, p2, relFL, timoFL.angDeg, ph12, ph13) : eq0;
    // PUNTO DE INSERCION (CARDINALPT + TRANSFORMSTIFF "Yes"): la carga actua en el centroide, d2 bajo el nudo; al nudo llega F + r x F
    // (mismo criterio que el peso propio y la losa en e2kAHeks). El empotramiento `frameFixedEnd` queda el del centroide.
    let eqN = eq;
    const dIns = desfaseDeInsercionE2k(asignaLineaE2k.get(elemIdx), sectionShapes.get(elemIdx)?.h ?? 0);
    if (dIns) {
      const T = getTransformationMatrix([p1, p2] as any, localAngles.get(elemIdx) ?? 0) as number[][];
      eqN = trasladarCargaAlNudo(eq, T[1].slice(0, 3), T[2].slice(0, 3), dIns[0], dIns[1]);
    }
    acumularCargaBarra(loads as unknown as Map<number, number[]>, frameFixedEnd, elemIdx, n1, n2, eq);
    if (eqN !== eq) for (const [n, o] of [[n1, 0], [n2, 6]] as const) {
      const a = loads.get(n)!; for (let k = 3; k < 6; k++) a[k] += eqN[o + k] - eq[o + k];
    }
    acumularCargaBarra(mapaPatron(fl.lc), fefDescarte, elemIdx, n1, n2, eqN);
    // (1-dic-2026) y su EMPOTRAMIENTO por patrón (−eq, en el centroide): e2kAHeks lo escribe como `fixedend`. Antes se
    // descartaba y el .heks importado salía con las barras cargadas sin su carga de vano (M = V = 0 en una biempotrada).
    {
      const mpF = fixedEndPatron.get(fl.lc) ?? fixedEndPatron.set(fl.lc, new Map()).get(fl.lc)!;
      const a = mpF.get(elemIdx) ?? new Array(12).fill(0);
      mpF.set(elemIdx, a.map((x, k) => x - eq[k]));
    }
    porPatron.barras.push({ elem: elemIdx, lc: fl.lc, dir: fl.dir, type: fl.type === "TRAPF" ? "TRAPF" : "UNIFF",
      val: fl.val, fs: fl.fs, fe: fl.fe, rs: fl.rs, re: fl.re });
  }
  if (lineLoadsSinDir)
    console.warn(`[e2kParser] ${lineLoadsSinDir} LINELOAD en ejes LOCALES (DIR 1/2/3) no se leen: esa carga se pierde.`);

  // ── Add material densities to element inputs ──
  const densities = new Map<number, number>();
  const deckSections = new Map<number, { tc: number; hr: number; wrt: number; wrb: number; sr: number; w: number }>();
  for (const [elemIdx, secName] of elementSections) {
    const sec = frameSections.get(secName);
    if (!sec) continue;
    const mat = materials.get(sec.material);
    const dens = cftPesoEf.get(elemIdx) ?? mat?.density;
    if (dens) {
      // Masa y peso: Struct tiene UNA densidad (masa y peso propio). Si los
      // factores difieren se toma el de MASA (manda en el modal) y se avisa.
      // El modificador de AREA no toca masa ni peso en CSI (solo rigidez axial),
      // pero Struct calcula masa = rho·A·L con la A ya modificada: se compensa.
      const f = propertyModifiers.get(elemIdx) ?? [1, 1, 1, 1, 1, 1, 1, 1];
      if (Math.abs(f[6] - f[7]) > 1e-9) avisoMasaPeso++;
      densities.set(elemIdx, dens * f[6] / (f[0] > 0 ? f[0] : 1));
    }
  }
  if (avisoMasaPeso) console.warn(`[e2k] ${avisoMasaPeso} barras con modificador de masa distinto del de peso: se usa el de masa`);

  // ── ELEMENTOS DE AREA ────────────────────────────────────────────────
  // Se montan al final, DESPUES de las barras, para no tocar la numeracion
  // que ya usan `elementSections` y compania.
  //
  // `MODELINGTYPE` de ETABS → `plateFormulations` del motor:
  //   ShellThin  → 1  Kirchhoff        ShellThick → 0  Mindlin MITC4
  //   Membrane   → 0  y ademas se anulan los modificadores de FLEXION, que es
  //                lo que hace que no aporte rigidez fuera del plano. Un
  //                `Membrane` que entre como placa seria otra estructura.
  const thicknesses = new Map<number, number>();
  const poissonsRatios = new Map<number, number>();
  /** WMOD / MMOD de la propiedad de cada area (peso propio y masa). */
  const wmodArea = new Map<number, number>(), mmodArea = new Map<number, number>();
  const plateFormulations = new Map<number, number>();
  const shellModifiers = new Map<number, number[]>();
  const areaNames: string[] = [];
  // Se cuenta POR CAUSA: «2 de 79 no se montaron» no dice si falta un dato, si
  // el fichero esta mal o si el motor no tiene ese elemento — y son cosas
  // distintas. En el modelo real de Rio Chico la causa era una sola area de
  // SEIS lados, que no es un fallo de nadie: hekatan-fem tiene Q4 y T3.
  const perdidas = { sinAssign: 0, sinNudo: 0, colapsada: 0, poligono: 0 };
  // ── Diafragmas: un id por (nombre, planta), como los ata ETABS ──
  const diafragmas = new Map<number, number>();
  const idsDiaf = new Map<string, number>();
  /** losas en UNA dirección (ver `losaUnaDireccion`): elemento → ángulo local y diafragma */
  const unaDirArea = new Map<number, { ang: number; diaph?: number; pano: number[] }>();
  /** cargas de esas losas a repartir: q en F/L² del FICHERO (área) o kN/m² (peso propio, `kN`) */
  const pendLosa: Array<{ ei: number; lc: string; q: number; kN?: boolean }> = [];
  const idDiafragma = (nombre: string, planta: string) => {
    const k = `${nombre}@${planta}`;
    let id = idsDiaf.get(k);
    if (id === undefined) { id = idsDiaf.size + 1; idsDiaf.set(k, id); }
    return id;
  };
  for (const [clave, nombre] of pointDiaph) {
    const n = nodeNameToIdx.get(clave);
    if (n !== undefined) diafragmas.set(n, idDiafragma(nombre, clave.split("@")[1]));
  }
  // ── Malla de LOSA con sus ORIFICIOS ──
  // Unidades del FICHERO aquí (la conversión a metros va más abajo).
  const LfLosa = ({ MM: 1e-3, CM: 1e-2, M: 1, IN: 0.0254, FT: 0.3048 } as Record<string, number>)[(units.length || "M").toUpperCase()] ?? 1;
  const tolLosa = 1e-3 / LfLosa;                 // 1 mm, la MERGETOL de ETABS
  const claveNudo = (p: number[]) => `${Math.round(p[0] / tolLosa)}|${Math.round(p[1] / tolLosa)}|${Math.round(p[2] / tolLosa)}`;
  let indiceNudos: Map<string, number> | null = null;
  const nudoEn = (p: number[], nombre: string): number => {
    if (!indiceNudos) { indiceNudos = new Map(); (nodes as unknown as number[][]).forEach((q, i) => indiceNudos!.set(claveNudo(q), i)); }
    const k = claveNudo(p);
    const ya = indiceNudos.get(k);
    if (ya !== undefined) return ya;
    nodes.push([p[0], p[1], p[2]] as unknown as Node);
    nodeNames.push(nombre); nodeNameToIdx.set(nombre, nodes.length - 1);
    indiceNudos.set(k, nodes.length - 1);
    return nodes.length - 1;
  };
  const dentro2d = (P: number[][], q: number[]) => {
    let c = false;
    for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
      const a = P[i], b = P[j];
      if ((a[1] > q[1]) !== (b[1] > q[1]) && q[0] < ((b[0] - a[0]) * (q[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
    }
    return c;
  };
  const sobreBorde2d = (P: number[][], q: number[]) => P.some((a, i) => {
    const b = P[(i + 1) % P.length], dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy;
    const t = L2 > 0 ? Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / L2)) : 0;
    return Math.hypot(q[0] - a[0] - t * dx, q[1] - a[1] - t * dy) < tolLosa;
  });
  /** Los orificios que caen en la losa `nombre@planta` (lazos en 3D, a la cota de la losa). */
  const orificiosEn = (planta: string, contorno: number[][]): number[][][] => {
    const out: number[][][] = [];
    for (const [nom, plantas] of orificiosAsig) {
      if (!plantas.includes(planta)) continue;
      const oc = areaConns.find((q) => q.name === nom);
      if (!oc) continue;
      const lazo = oc.pts.map((pt, k) => {
        const st = storyDe(planta, oc.dz[k] ?? 0);
        const xy = pointCoords.get(pt), z = st !== undefined ? storyElevs.get(st) : undefined;
        return xy && z !== undefined ? [xy[0], xy[1], z - (xy[2] ?? 0)] : undefined;
      });
      if (lazo.some((q) => !q) || lazo.length < 3) continue;
      const L = lazo as number[][];
      const cx = L.reduce((a, q) => a + q[0], 0) / L.length, cy = L.reduce((a, q) => a + q[1], 0) / L.length;
      if (Math.abs(L[0][2] - contorno[0][2]) > tolLosa) continue;
      if (dentro2d(contorno, [cx, cy]) || L.some((q) => dentro2d(contorno, q))) out.push(L);
    }
    return out;
  };
  /** Malla la losa HORIZONTAL `nombre` (nudos `unicos`) si ETABS la malla (AUTOMESH) o si tiene orificios.
   *  Devuelve las celdas (índices de nudo) o null para dejar el camino de siempre. */
  const mallarLosa = (nombre: string, aa: { story: string; section?: string; malla?: string; tamMalla?: number; mallaEnVigas?: boolean },
                      unicos: number[]): number[][] | null => {
    const P = unicos.map((n) => nodes[n] as unknown as number[]);
    if (P.some((q) => Math.abs(q[2] - P[0][2]) > tolLosa)) return null;     // no es horizontal: muro, rampa
    const huecos = orificiosEn(aa.story, P);
    const automesh = aa.malla === "AUTOMESH";
    if (!automesh && !huecos.length) return null;
    const tam = automesh ? (aa.tamMalla ?? (tamMallaPiso > 0 ? tamMallaPiso : 1.25 / LfLosa)) : 1e12;
    // MESHAT "BEAMS": los extremos de las barras que caen sobre la losa son nudos de la malla
    const extras: number[][] = [];
    if (automesh && aa.mallaEnVigas !== false) {
      const vistos = new Set<number>();
      (elements as unknown as number[][]).forEach((el) => {
        if (el.length !== 2) return;
        for (const n of el) {
          if (vistos.has(n)) continue; vistos.add(n);
          const q = nodes[n] as unknown as number[];
          if (Math.abs(q[2] - P[0][2]) > tolLosa) continue;
          if (dentro2d(P, q) || sobreBorde2d(P, q)) extras.push(q);
        }
      });
    }
    let malla;
    try {
      malla = pavimentar({ contorno: P as any, huecos: huecos as any, extras: extras as any }, tam);
    } catch { return null; }
    if (!malla.celdas.length) return null;
    if (huecos.length) {
      analisis.orificios.recortes += huecos.length;
      // el área que se quitó = la del polígono de la losa − la de la malla (unidades del fichero; a m² más abajo)
      const area2 = (Q: number[][]) => Math.abs(Q.reduce((a, q, i) => { const r = Q[(i + 1) % Q.length]; return a + q[0] * r[1] - r[0] * q[1]; }, 0)) / 2;
      const neta = malla.celdas.reduce((a, c) => a + area2(c.map((i) => malla!.nudos[i] as unknown as number[])), 0);
      const k = aa.section ?? "?";
      analisis.orificios.areaPorSeccion[k] = (analisis.orificios.areaPorSeccion[k] ?? 0) + (area2(P) - neta);
    }
    const ids = malla.nudos.map((q, k) => nudoEn(q as unknown as number[], `${nombre}~${k}@${aa.story}`));
    return malla.celdas.map((c) => c.map((i) => ids[i]));
  };
  for (const ac of areaConns) {
    if (!areaAssigns.get(ac.name)?.length && !orificiosAsig.has(ac.name)) perdidas.sinAssign++;
    for (const aa of areaAssigns.get(ac.name) ?? []) {
    const idx = ac.pts.map((pt, k) => {
      const st = storyDe(aa.story, ac.dz[k] ?? 0);
      return st === undefined ? undefined : nodeNameToIdx.get(nodeKey(pt, st));
    });
    // Un area con un nudo sin resolver no es media area: es ninguna.
    if (idx.some(v => v === undefined)) { perdidas.sinNudo++; continue; }
    // Un PANEL de muro se escribe con el punto repetido (pt1 pt2 pt2 pt1) y el
    // salto de planta 1 1 0 0: al resolverlo salen 4 nudos DISTINTOS. Si aun
    // asi quedan repetidos, el Q4 esta colapsado y no es un elemento definido.
    const unicosOrden = (idx as number[]).filter((v, k, a) => a.indexOf(v) === k);
    const unicos = unicosOrden;
    if (unicos.length < 3) { perdidas.colapsada++; continue; }
    // Poligonos de MAS de 4 lados (ETABS los admite; el motor tiene Q4 y T3): se TRIANGULAN
    // por orejas en el plano del poligono (Newell), que vale tambien para no convexos — un
    // abanico desde un vertice da triangulos volteados en una L. Antes se perdian enteros
    // (CIMENTACION: 10 losas de 136; PEDESTAL: 7 de 44) y los trozos quedaban sueltos.
    let trozos: number[][] = unicos.length <= 4
      ? [unicos.length === 3 ? unicos : (idx as number[]).slice(0, 4)]
      : triangularPoligono(unicos, nodes as unknown as number[][]);
    // ── LOSA HORIZONTAL: malla como ETABS (OBJMESHTYPE "AUTOMESH", MESHAT "BEAMS") y ORIFICIOS recortados ──
    {
      const malla = mallarLosa(ac.name, aa, unicos);
      if (malla) trozos = malla;
    }
    if (aa.diaph) for (const tz of trozos) for (const n of tz) diafragmas.set(n, idDiafragma(aa.diaph, aa.story));
    if (!trozos.length) { perdidas.poligono++; continue; }
    for (const nodosArea of trozos) {
    const ei = elements.length;
    elements.push(nodosArea as unknown as Element);
    elementNames.push(ac.name);
    elementTypes.push(ac.tipo);
    elementStoriesArr.push(aa.story);
    areaNames.push(ac.name);
    if (aa.spring) springAssigns.set(ei, aa.spring);
    if (aa.addRestraint) areaConRestriccion.add(ei);
    if (/^(PANEL|FLOOR)$/i.test(ac.tipo)) tipoArea.set(ei, ac.tipo.toUpperCase());

    const sp = shellProps.get(aa.section);
    if (sp) {
      thicknesses.set(ei, sp.t);
      const mat = materials.get(sp.material);
      if (mat?.E) elasticities.set(ei, mat.E);
      if (mat?.G) shearModuli.set(ei, mat.G);
      if (mat?.nu !== undefined) poissonsRatios.set(ei, mat.nu);
      if (mat?.density) densities.set(ei, mat.density * (sp.pesoFactor ?? 1));
      // Waffle: los modificadores de ETABS MULTIPLICAN a los del usuario (apx.af de ETABS.dll)
      const ret = sp.reticular;
      const wm = (sp.wmod ?? 1) * (ret ? ret[9] : 1), mm = (sp.mmod ?? 1) * (ret ? ret[8] : 1);
      if (sp.wmod !== undefined || ret) wmodArea.set(ei, wm);
      if (sp.mmod !== undefined || ret) mmodArea.set(ei, mm);
      if (sp.deck && sp.deck.tc > 0) {
        // El DECK pesa loseta + hormigón de los nervios + lámina, repartido en la membrana
        // de espesor tc: densidad equivalente = [γc·(tc + hr·(wrt+wrb)/2/sr) + w] / tc
        // (MEDIDO en ETABS 22: 39.1842 kN en 16 m² con tc 65, hr 55, wrt 150, wrb 100, sr 200).
        const d = sp.deck;
        const hormigon = d.tc + (d.sr > 0 ? d.hr * (d.wrt + d.wrb) / 2 / d.sr : 0);
        densities.set(ei, ((mat?.density ?? 0) * hormigon + d.w) / d.tc);
        deckSections.set(ei, { ...d });
      }
      if (sp.unaDir && opciones.losaUnaDireccion) {
        // ETABS (medido por OAPI, 6-nov-2026): el reparto en un sentido sigue el eje local solo con pendiente <= 20 grados; por encima va por la linea de
        // maxima pendiente (a los bordes de arriba y de abajo) y las correas horizontales no reciben nada, con cualquier ANG.
        let angU = aa.ang ?? 0;
        const P3 = unicos.map((n) => nodes[n] as unknown as number[]);
        if (P3.length >= 3 && P3.every((q) => q && q.length >= 3)) {
          let nx = 0, ny = 0, nz = 0;
          for (let k = 0; k < P3.length; k++) { const u = P3[k], v = P3[(k + 1) % P3.length]; nx += u[1] * v[2] - u[2] * v[1]; ny += u[2] * v[0] - u[0] * v[2]; nz += u[0] * v[1] - u[1] * v[0]; }
          const nn = Math.hypot(nx, ny, nz);
          if (nn > 1e-12 && Math.acos(Math.min(1, Math.abs(nz) / nn)) * 180 / Math.PI > 20 + 1e-6) angU = Math.atan2(-ny * Math.sign(nz || 1), -nx * Math.sign(nz || 1)) * 180 / Math.PI;
        }
        unaDirArea.set(ei, { ang: angU, diaph: aa.diaph ? idDiafragma(aa.diaph, aa.story) : undefined, pano: unicos });
      }
      const esMembrana = /membrane/i.test(sp.modeling);
      plateFormulations.set(ei, /thick/i.test(sp.modeling) || esMembrana ? 0 : 1);
      const m = sp.mods ? sp.mods.slice(0, 8) : [1, 1, 1, 1, 1, 1, 1, 1];
      if (ret) for (let k = 0; k < 8; k++) m[k] *= ret[k];
      if (esMembrana) { m[3] = 0; m[4] = 0; m[5] = 0; m[6] = 0; m[7] = 0; }
      // Modificadores del OBJETO (AREAASSIGN PROPMODF11 ... PROPMODW): multiplican a
      // los de la propiedad, como en CSI. Masa → densidad (Struct tiene una sola).
      const om = aa.mods;
      if (om) {
        for (let k = 0; k < 8; k++) m[k] *= om[k];
        if (om[8] !== 1 && densities.has(ei)) densities.set(ei, densities.get(ei)! * om[8]);
      }
      if (sp.mods || esMembrana || ret || om) shellModifiers.set(ei, m);
    }
    if (sp) {
      sectionInfo.set(ei, { name: aa.section, shape: sp.modeling, t: sp.t > 0 ? sp.t : undefined, material: sp.material });
    }
    }   // for (trozos del polígono)
    }   // for (cada planta a la que va asignada el área)
  }
  // ⚠️ ESTE BLOQUE VA AQUI Y NO ARRIBA. Las areas se montan mas abajo que
  // las cargas de barra, asi que puesto junto a ellas el `areaLookup` sale
  // VACIO y las 66 cargas de losa se pierden — sin error: el modelo entra con
  // 48 kN cuando sus losas llevan cientos de kgf/m2, y los desplazamientos no
  // significan nada.
  // ── Las cargas de LOSA, repartidas a los nudos del area ──
  //
  // Para un Q4 con carga uniforme, el vector nodal consistente ∫N_i·q·dA da
  // EXACTAMENTE q·A/4 en cada nudo — no hace falta integrar por Gauss para
  // este caso, y decirlo asi evita una funcion que aparenta mas precision de
  // la que hay. Para el T3 es q·A/3.
  //
  // ⚠️ Se suman TODOS los patrones de gravedad (SCP + CV + ...), que es la
  // carga de SERVICIO. Es lo mismo que ya hacia con las cargas de barra, y hay
  // que saberlo: no es una combinacion mayorada.
  // Un área puede ser VARIOS elementos (un polígono triangulado): la carga va a todos.
  const areaLookup = new Map<string, number[]>();
  for (let k = 0; k < elementNames.length; k++)
    if ((elements[k] as unknown as number[]).length > 2) {
      const clave = `${elementNames[k]}@${elementStoriesArr[k]}`;
      if (!areaLookup.has(clave)) areaLookup.set(clave, []);
      areaLookup.get(clave)!.push(k);
    }

  // Cargas PUNTUALES: al nudo (punto@planta), en unidades del fichero; la
  // conversion a kN / kN·m la hace el bloque de unidades de mas abajo junto
  // con las de area y de barra.
  let puntualesSinNudo = 0;
  for (const pl of pointLoads) {
    const ni = nodeNameToIdx.get(nodeKey(pl.pt, pl.story));
    if (ni === undefined) { puntualesSinNudo++; continue; }
    const prev = loads.get(ni) || [0, 0, 0, 0, 0, 0] as [number, number, number, number, number, number];
    for (let k = 0; k < 6; k++) prev[k] += pl.v[k];
    loads.set(ni, prev);
    sumarPatron(pl.lc, ni, pl.v);
    porPatron.puntuales.push({ node: ni, lc: pl.lc, v: [...pl.v] });
  }
  if (pointLoads.length)
    console.log(`[e2kParser] cargas puntuales: ${pointLoads.length - puntualesSinNudo} aplicadas · ${puntualesSinNudo} sin nudo (punto@planta que no existe)`);

  let cargaAreaTotal = 0, sinArea = 0, sinValor = 0, aplicadas = 0;
  for (const al of areaLoads) {
    const ei2 = areaLookup.get(`${al.area}@${al.story}`) ?? areaLookup.get(`${al.area}@`);
    const lista = ei2 !== undefined ? ei2 : [...areaLookup].find(([k]) => k.startsWith(al.area + "@"))?.[1];
    if (lista === undefined) { sinArea++; continue; }
    let contada = false;
    for (const idx of lista) {
    const el = elements[idx] as unknown as number[];
    const p = el.map((n) => nodes[n]).filter(Boolean) as number[][];
    if (p.length < 3) continue;
    // Area del poligono por el modulo del doble producto vectorial acumulado.
    let nx = 0, ny = 0, nz = 0;
    for (let k = 0; k < p.length; k++) {
      const a = p[k], b = p[(k + 1) % p.length];
      nx += a[1] * b[2] - a[2] * b[1];
      ny += a[2] * b[0] - a[0] * b[2];
      nz += a[0] * b[1] - a[1] * b[0];
    }
    const A = Math.hypot(nx, ny, nz) / 2;
    if (!(A > 0)) continue;

    // El valor: directo, o el del juego con nombre (que puede traer varios).
    const trozos = al.tipo === "UNIFLOADSET"
      ? (loadSets.get(al.set ?? "") ?? [])
      : [{ lc: al.lc, val: al.val }];
    let q = 0;
    for (const t of trozos) q += t.val;
    if (!q) { if (!contada) sinValor++; contada = true; break; }
    for (const t of trozos) if (t.val) porPatron.areas.push({ elem: idx, lc: t.lc, dir: al.dir, q: t.val });
    if (!contada) aplicadas++;
    contada = true;

    const F = q * A / p.length;
    cargaAreaTotal += q * A;
    const vertical = al.dir === "GRAV" || al.dir === "GRAVITY" || al.dir === "Z";
    if (vertical && unaDirArea.has(idx)) {   // losa en una dirección: a las viguetas, no a sus esquinas
      for (const t of trozos) if (t.val) pendLosa.push({ ei: idx, lc: t.lc, q: t.val });
      continue;
    }
    let fx = 0, fy = 0, fz = 0;
    if (al.dir === "GRAV" || al.dir === "GRAVITY" || al.dir === "Z") fz = -F;
    else if (al.dir === "X") fx = F;
    else if (al.dir === "Y") fy = F;
    for (const n of el) {
      const prev = loads.get(n) || [0, 0, 0, 0, 0, 0] as [number, number, number, number, number, number];
      prev[0] += fx; prev[1] += fy; prev[2] += fz;
      loads.set(n, prev);
    }
    // por patrón: cada trozo del juego a SU patrón
    for (const t of trozos) {
      const Ft = t.val * A / p.length;
      const d = al.dir === "GRAV" || al.dir === "GRAVITY" || al.dir === "Z" ? [0, 0, -Ft]
        : al.dir === "X" ? [Ft, 0, 0] : al.dir === "Y" ? [0, Ft, 0] : [0, 0, 0];
      for (const n of el) sumarPatron(t.lc, n, d);
    }
    }   // for (trozos del área)
  }
  if (areaLoads.length)
    console.info(`[e2kParser] cargas de losa: ${aplicadas} aplicadas · ${sinArea} sin area que las lleve · ` +
      `${sinValor} sin valor · total ${cargaAreaTotal.toFixed(0)} (unidades del fichero) · ` +
      `${loadSets.size} juegos con nombre`);


  const nPerdidas = perdidas.sinAssign + perdidas.sinNudo + perdidas.colapsada + perdidas.poligono;
  if (nPerdidas) {
    const por = [
      perdidas.poligono && `${perdidas.poligono} son POLIGONOS de mas de 4 lados ` +
        `(ETABS los admite, hekatan-fem tiene Q4 y T3: habria que triangularlos)`,
      perdidas.sinAssign && `${perdidas.sinAssign} sin AREAASSIGN`,
      perdidas.sinNudo && `${perdidas.sinNudo} con algun nudo que no resuelve a planta`,
      perdidas.colapsada && `${perdidas.colapsada} colapsadas (menos de 3 nudos distintos)`,
    ].filter(Boolean).join(" · ");
    console.warn(`[e2kParser] ${nPerdidas} de ${areaConns.length} areas no se montaron: ${por}. ` +
      `Se pierden, y el modelo sale mas flojo sin que la geometria lo delate.`);
  }

  // ── A LAS UNIDADES DEL MOTOR: kN y m ─────────────────────────────────
  //
  // ⚠️ El parser NO convertia NADA: devolvia los numeros tal cual venian del
  // fichero. Y un `.e2k` va en **N y MM** (ETABS ignora el header UNITS y
  // siempre escribe en sus unidades base), asi que un modelo importado entraba
  // con las cotas MIL VECES mas grandes: X de 0 a 18000 donde el modelo tiene
  // 18 m, espesores de 200, y el modulo en N/mm2. Medido el 2026-08-28
  // (`cli/roundtrip_areas.mjs`). No daba error: daba otro edificio.
  //
  // Cada magnitud lleva su potencia: una inercia va en L^4 y un modulo en
  // F/L^2. Convertir solo las coordenadas seria peor que no convertir nada —
  // quedaria un modelo con la geometria en metros y las secciones en mm.
  // ── Reducción de rigidez de ETABS en el acero con DISEÑO asignado (EA y EI × 0.8) ──────────────────────────
  // Medido en un galpón recortado del «mercado» (ETABS 22, Dead, solo barras, sin releases ni punto de inserción):
  // sin tocar E, los desplazamientos de Struct salían 0.817 × los de ETABS en los TRES ejes, con correlación 0.9999
  // — un factor de rigidez global, no un error local. Con E × 0.8 en las barras de acero y los CFT (G SIN reducir:
  // es EA y EI, no GA ni GJ) el peor nudo baja de 18 % a 1–2.5 % del máximo. Los tubos de arriostre dan en ETABS
  // ΔL = 1.2–1.25 · PL/EA (EA efectivo 0.8).
  // ⚠️ CAUSA EN ETABS SIN AISLAR. El e2k dice `STEELPREFERENCE … ANALYSISMETHOD "DIRECT ANALYSIS" … TAU-B FIXED`, pero
  // pasar el método a «Effective Length» por OAPI NO cambia ni un desplazamiento de ETABS, ni el tipo de rigidez del
  // caso, ni la voladiza de prueba en un modelo en blanco (0.4 % de cortante, sin 0.8). Lo que SÍ lo cambia: vaciar la
  // tabla «Steel Frame Design Overwrites» (188 filas `STEELDATA`) mueve todo × 1.23. Y el sintético de orificios
  // (e2k de ETABS con DA pero SIN `STEELDATA`) tiene los periodos de ETABS SIN reducir (0.5 %). Por eso la regla es
  // EMPÍRICA y estrecha: se reduce solo si el e2k trae `DIRECT ANALYSIS` Y líneas `STEELDATA` (acero con diseño asignado).
  // OPT-IN: `opciones.metodoDirecto = true` la enciende (la importación de la app, e2kAHeks, la pasa). Por defecto NO: el .e2k que exporta
  // Hekatan ya lleva el E reducido y el viaje de ida y vuelta (e2k-propmodifiers, riochico) dejaría de ser idempotente (As de CFT 16 %).
  {
    const lee = (sec: string, clave: string) => (rawSections.get(sec) ?? []).filter((l) => l.trim().startsWith(clave)).join(" ");
    const dir = (l: string) => /ANALYSISMETHOD\s+"DIRECT ANALYSIS"/i.test(l);
    const lAcero = lee("STEEL DESIGN PREFERENCES", "STEELPREFERENCE");
    const lComp = lee("COMPOSITE COLUMN DESIGN PREFERENCES", "COMPOSITECOLUMNPREFERENCE");
    const dAcero = dir(lAcero), dComp = dir(lComp);
    const conDiseno = (rawSections.get("STEEL DESIGN OVERWRITES") ?? []).some((l) => /^\s*STEELDATA\s/.test(l));
    // `true`/"ambos" = E × 0.8 (EA y EI, lo medido). "EI" = solo inercias × 0.8 (E, A igual). "EA" = solo EA × 0.8 (E × 0.8 y I ÷ 0.8 para
    // que EI quede igual; la masa y As no se tocan). Variantes de diagnostico contra ETABS (registros/2026-11-04_e2k_etabs_vs_hekatan_mercado.md).
    const modoDA: "ambos" | "EI" | "EA" | undefined = opciones.metodoDirecto === true || opciones.metodoDirecto === "ambos" ? "ambos"
      : opciones.metodoDirecto === "EI" || opciones.metodoDirecto === "EA" ? opciones.metodoDirecto : undefined;
    if ((dAcero || dComp) && conDiseno && modoDA) {
      const tau = (l: string) => (l.match(/STIFFNESSREDUCTIONMETHOD\s+"([^"]+)"/i)?.[1] ?? "");
      let n = 0;
      for (const [elemIdx, secName] of elementSections) {
        const sec = frameSections.get(secName); if (!sec) continue;
        const mat = materials.get(sec.material);
        const compuesta = !!sec.fillMaterial;
        const grupo = opciones.metodoDirectoGrupo ?? "acero";   // defecto "acero" (4-nov-2026): ETABS no aplica el 0.8 a CFT (mercado Dead rms 1.1/4.1/1.7 %)
        const reduce = (compuesta ? dComp : (dAcero && /steel/i.test(mat?.type ?? "")))
          && (grupo === "todo" || (grupo === "compuesto") === compuesta);
        const E = elasticities.get(elemIdx);
        if (reduce && E) {
          if (modoDA !== "EI") elasticities.set(elemIdx, E * 0.8);
          if (modoDA === "EI") {
            for (const mi of [momentsOfInertiaY, momentsOfInertiaZ]) { const v = mi.get(elemIdx); if (v !== undefined) mi.set(elemIdx, v * 0.8); }
          } else if (modoDA === "EA") {
            for (const mi of [momentsOfInertiaY, momentsOfInertiaZ]) { const v = mi.get(elemIdx); if (v !== undefined) mi.set(elemIdx, v / 0.8); }
          }
          n++;
        }
      }
      analisis.metodoDirecto = { barras: n, acero: dAcero ? tau(lAcero) : undefined, compuesto: dComp ? tau(lComp) : undefined, sobre: modoDA };
    }
  }
  const FL: Record<string, number> = { MM: 1e-3, CM: 1e-2, M: 1, IN: 0.0254, FT: 0.3048 };
  const FF: Record<string, number> = { N: 1e-3, KN: 1, KGF: 9.80665e-3, TONF: 9.80665,
                                       LB: 4.44822e-3, KIP: 4.44822 };
  const L = FL[(units.length || "M").toUpperCase()] ?? 1;
  const F = FF[(units.force || "KN").toUpperCase()] ?? 1;
  if (L !== 1 || F !== 1) {
    const esc = (m: Map<number, number> | undefined, k: number) => {
      if (!m) return;
      for (const [i, v] of m) m.set(i, v * k);
    };
    for (const n of nodes) { n[0] *= L; n[1] *= L; n[2] *= L; }   // la caida ya va dentro de z
    for (const s of stories) { s.height *= L; s.elev *= L; }
    for (const g of grids) g.coord *= L;
    for (const r of planosRef) r.z *= L;
    esc(thicknesses, L);
    esc(areas, L * L);
    // Muelles: punto F/L (giros F·L); linea F/L por L; area F/L por L².
    for (const d of springProps.values()) {
      const fT = d.tipo === "point" ? F / L : d.tipo === "line" ? F / (L * L) : F / (L * L * L);
      for (let i = 0; i < 6; i++) d.k[i] *= i < 3 ? fT : (d.tipo === "point" ? F * L : F);
    }
    esc(shearAreasY, L * L); esc(shearAreasZ, L * L);
    esc(momentsOfInertiaY, L ** 4); esc(momentsOfInertiaZ, L ** 4);
    esc(torsionalConstants, L ** 4);
    esc(elasticities, F / (L * L)); esc(shearModuli, F / (L * L));
    esc(densities, F / (L ** 3));
    for (const d of deckSections.values()) {
      d.tc *= L; d.hr *= L; d.wrt *= L; d.wrb *= L; d.sr *= L; d.w *= F / (L * L);
    }
    // ⚠️ `rigidOffsets` es un Map de PARES `[i, j]`, no de numeros. El
    // `as Map<number, number>` que habia aqui callaba al compilador y `esc`
    // hacia `[0.3, 0.3] * 1` = **NaN**. 317 barras del edificio real entraban
    // con el brazo rigido en NaN, y UN solo NaN envenena la factorizacion
    // entera: el solver decia «Matrix decomposition failed» y no habia forma de
    // saber por que, porque la geometria estaba bien.
    //
    // Solo pasaba con ficheros que NO van en kN-m: en kN-m este bloque entero
    // no se ejecuta. Por eso las plantillas y el galpon nunca lo vieron.
    for (const [i, par] of rigidOffsets) rigidOffsets.set(i, [par[0] * L, par[1] * L]);
    for (const [i, v] of endOffsets) endOffsets.set(i, [v[0] * L, v[1] * L, v[2]]);
    for (const [i, v] of desplazaNudo) desplazaNudo.set(i, v.map(x => x * L));
    // Cargas: las fuerzas en F y los momentos en F*L, en el mismo vector.
    for (const [i, v] of loads) {
      loads.set(i, v.map((x, k) => x * (k < 3 ? F : F * L)) as typeof v);
    }
    for (const [i, v] of frameFixedEnd) frameFixedEnd.set(i, v.map((x, k) => x * (k % 6 < 3 ? F : F * L)));
    for (const mp of cargasPatron.values()) for (const [i, v] of mp) mp.set(i, v.map((x, k) => x * (k < 3 ? F : F * L)));
    for (const mp of fixedEndPatron.values()) for (const [i, v] of mp) mp.set(i, v.map((x, k) => x * (k % 6 < 3 ? F : F * L)));
    for (const o of pendLosa) if (!o.kN) { o.q *= F / (L * L); o.kN = true; }
    // el SF del espectro lleva la aceleración (L/s²): 9806.65 mm/s² → 9.80665 m/s²
    for (const c of analisis.casosRS) c.sf *= L;
    for (const k of Object.keys(analisis.orificios.areaPorSeccion)) analisis.orificios.areaPorSeccion[k] *= L * L;
    // Por patron: barra F/L (las RD son relativas, no se tocan), area F/L², puntual F y F·L.
    for (const b of porPatron.barras) {
      b.val *= F / L;
      if (b.fs !== undefined) b.fs *= F / L;
      if (b.fe !== undefined) b.fe *= F / L;
    }
    for (const a of porPatron.areas) a.q *= F / (L * L);
    for (const p of porPatron.puntuales) p.v = p.v.map((x, k) => x * (k < 3 ? F : F * L));
    // Los MUELLES. Cada tipo lleva su potencia de la longitud, porque cada uno
    // vale una cosa distinta:
    //   punto  F/L        (kgf/m)     -> * F / L
    //   linea  F/L por L  (kgf/m/m)   -> * F / L^2
    //   area   F/L por L2 (kgf/m/m2)  -> * F / L^3
    // Y los tres de GIRO van en F*L/rad, o sea * F * L.
    for (const [, sp] of springProps) {
      const pot = sp.tipo === "point" ? 1 : sp.tipo === "line" ? 2 : 3;
      for (let i = 0; i < 6; i++)
        sp.k[i] *= i < 3 ? F / L ** pot : F * L / L ** (pot - 1);
    }
    // Las cotas de la seccion dibujada tambien son longitudes.
    for (const [, sh] of sectionShapes) {
      // `h` faltaba en esta lista: la forma salia con b en metros y h en mm.
      for (const k of ["d", "b", "h", "tf", "tw", "t", "r", "lip", "dis", "D", "B", "TF", "TW"]) {
        const o = sh as unknown as Record<string, number>;
        if (typeof o[k] === "number") o[k] *= L;
      }
      if (typeof sh.fillE === "number") sh.fillE *= F / (L * L);   // el E del relleno del CFT
      for (const k of ["steelRho", "fillRho"]) { const o = sh as any; if (typeof o[k] === "number") o[k] *= F / (L ** 3); }   // masa t/m³ del CFT
      const cl = (sh as any).concretoL;
      if (cl && typeof cl.twb === "number") cl.twb *= L;
      if (cl?.diseno) { cl.diseno.ct *= L; cl.diseno.cb *= L; }
    }
  }

  // El mismo aviso que con las areas: si algo se pierde, que lo DIGA. Un trozo
  // flotante no se ve en el dibujo y hace singular la matriz entera.
  //
  // Y lo mismo con los MECANISMOS, que son peores porque el modelo si resuelve:
  // `deform` elimina los GDL sin rigidez y les pone 0 —igual que ETABS—, asi
  // que si la carga cae en uno de ellos se pierde EN SILENCIO. Medido en una
  // viga con rotulas en cada tramo: 9 de 9 nudos a cero, sin un aviso
  // (`tests/casos/frame_releases.mjs`).
  {
    const fl = piezasFlotantes(elements, supports);
    if (fl.nPiezasFlotantes)
      console.warn(`[e2kParser] ${fl.nPiezasFlotantes} trozos (${fl.nNudosFlotantes} nudos) ` +
        `no llegan a ningun apoyo: la matriz sale SINGULAR y el modelo no resuelve. ` +
        `En ETABS los sujetan links, muelles de pilote o diafragmas, que este lector aun no importa.`);
  }

  /** El PESO PROPIO (SELFWEIGHT del patron Dead), ya en kN y m: barras con el vector
   *  CONSISTENTE (fuerzas + momentos) y rho*t*A/4*WMOD a cada nudo de cascara, hacia -Z. Es lo
   *  que hace ETABS con el patron y lo que hace `apply_selfweight` en Hekatan. */
  const pesoBarras = new Map<number, { q: number; s0: number; s1: number }>();
  const ppLosa: Array<{ ei: number; q: number }> = [];
  const conPesoPropio = () => {
    // Brazos AUTOMÁTICOS de ETABS (si se piden): van ANTES del peso propio, porque las vigas pesan su
    // luz LIBRE («SELFWEIGHTOPTION "Clear Length"»).
    if (opciones.brazosAuto) {
      const secDe = (e: number) => frameSections.get(elementSections.get(e) ?? "");
      const brazos = brazosAutomaticosETABS(nodes as unknown as number[][], elements as unknown as number[][],
        (e) => endOffsets.has(e) ? null : elementTypes[e] === "COLUMN" ? "col" : elementTypes[e] === "BEAM" ? "viga" : null,
        (k, _n, enX) => {
          const sc = secDe(k); if (!sc) return 0;
          const giro = Math.round(((localAngles.get(k) ?? 0) % 180 + 180) % 180);
          const enD = (giro === 90) !== enX;          // ang 0: el canto D va según el eje 2 = X global
          // sección REDONDA (tubo, tubo relleno, círculo): ETABS la define solo por D, B queda en 0; el lado es D en las dos direcciones
          // (sin esto, las vigas que llegan a una columna redonda en el sentido Y no recibían brazo: el reparto de la correa al pilar
          //  perdía el momento R·r y el pilar no flectaba, columna del galpón: Fy 0.000 contra ±0.025 kN de ETABS)
          const redonda = /pipe|circle|round/i.test(sc.shape ?? "");
          return ((enD || redonda) ? sc.D : sc.B) * L;
        },
        (k) => (secDe(k)?.D ?? 0) * L, 0);
      // Barra ARTICULADA en todos los extremos que tienen brazo (correa que llega a un pilar): ETABS pone la rótula en la CARA del brazo
      // (luz libre y reacción a r del eje del pilar → momento R·r en el pilar), también con RIGIDZONE 0. Medido: pilar redondo de 200 mm,
      // correa 1G con RELEASE "TI M2I M2J M3I M3J": M2 del pilar = R·0.1. Se toma factor 1; las barras continuas (vigas) siguen con 0.
      const relB = (e: number) => momentReleases.get(e) as boolean[] | undefined;
      const articulado = (e: number, v: number[]) => {
        const r = relB(e); if (!r) return false;
        return (!(v[0] > 0) || r[4] || r[5]) && (!(v[1] > 0) || r[10] || r[11]) && (v[0] > 0 || v[1] > 0);
      };
      for (const [e, v] of brazos) endOffsets.set(e, [v[0], v[1], zonaRigida.get(e) ?? (articulado(e, v) ? 1 : 0)]);
    }
    if (!(selfWeightMult > 0)) return loads;
    let total = 0;
    // El peso propio se calcula UNA vez con multiplicador 1 y se reparte: × selfWeightMult a `loads` y
    // × su SELFWEIGHT a cada patrón que lo lleva (normalmente solo Dead).
    const pp = new Map<number, number[]>(), ppFef = new Map<number, number[]>();
    const suma = (n: number, fz: number) => {
      const prev = pp.get(n) ?? [0, 0, 0, 0, 0, 0];
      prev[2] += fz; pp.set(n, prev); total += fz * selfWeightMult;
    };
    elements.forEach((el, i) => {
      const rho = densities.get(i);
      if (!rho) return;
      const e = el as unknown as number[];
      if (e.length === 2) {
        const A = areas.get(i) ?? 0; const a = nodes[e[0]], b = nodes[e[1]];
        const off = endOffsets.get(i);
        // Luz LIBRE solo en las VIGAS (< 20 grados con la horizontal): ETABS no
        // pesa el tramo dentro del brazo rigido. Columnas y diagonales, entera.
        // La misma regla del cliModeler y de apply_selfweight.
        const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
        const dh = Math.hypot(dx, dy);
        const esViga = dh > 1e-9 && Math.atan2(Math.abs(dz), dh) * 180 / Math.PI < 20;
        const Lt = Math.hypot(dx, dy, dz);
        // `SELFWEIGHTOPTION "Clear Length"` en la barra: luz libre también en columnas (medido, ETABS 22:
        // el peso de los brazos de columna del edificio de acero, 11.29 kN, es justo lo que faltaba).
        const Lb = Math.max(0, Lt - (off && (esViga || luzLibre.has(i)) ? off[0] + off[1] : 0));
        // CONSISTENTE (24-sep-2026): fuerzas Y momentos de empotramiento (L^2/12)(t x w), con la
        // MISMA formula del peso propio del cliModeler (w·Lb/2 y ±(Lb²/12)(t×w), Lb = luz libre
        // en vigas con brazo): asi un e2k "auto" vuelve a dar lo que da el .heks. Antes era
        // rho*A*L/2 a cada extremo sin momentos: la viga de la mesa de torsion salia con V
        // -6..-10 % y M ~1 % contra mesa_modelo.py. El opuesto va a `frameFixedEnd`.
        if (opciones.pesoBarrasAparte) {
          const libre = !!(off && (esViga || luzLibre.has(i)));
          const s0 = libre ? off![0] : 0, s1 = libre ? Lt - off![1] : Lt;
          if (s1 > s0) { pesoBarras.set(i, { q: rho * A, s0, s1 }); total -= rho * A * (s1 - s0) * selfWeightMult; }
          return;
        }
        const q = rho * A, r = Lt > 0 ? Lb / Lt : 0;
        const eq = cargaBarraConsistente(a, b, 0, Lt, q, q, [0, 0, -1])
          .map((v, k) => v * (k % 6 < 3 ? r : r * r));
        total += (eq[2] + eq[8]) * selfWeightMult;
        acumularCargaBarra(pp, ppFef, i, e[0], e[1], eq);
      } else if (e.length >= 3) {
        const t = thicknesses.get(i) ?? 0; const p = e.map(n => nodes[n]);
        let nx = 0, ny = 0, nz = 0;
        for (let k = 0; k < p.length; k++) {
          const a = p[k], b = p[(k + 1) % p.length];
          nx += a[1] * b[2] - a[2] * b[1]; ny += a[2] * b[0] - a[0] * b[2]; nz += a[0] * b[1] - a[1] * b[0];
        }
        const Ar = Math.hypot(nx, ny, nz) / 2;
        // WMOD de la propiedad (ETABS `SHELLPROP ... WMOD x`): 0 = el area no pesa.
        const w = rho * t * Ar * (wmodArea.get(i) ?? 1);
        if (unaDirArea.has(i)) { ppLosa.push({ ei: i, q: w / Ar }); total -= w * selfWeightMult; return; }
        for (const n of e) suma(n, -w / e.length);
      }
    });
    for (const [n, v] of pp) {
      const prev = loads.get(n) || [0, 0, 0, 0, 0, 0] as [number, number, number, number, number, number];
      for (let k = 0; k < 6; k++) prev[k] += v[k] * selfWeightMult;
      loads.set(n, prev);
    }
    for (const [i, v] of ppFef) {
      const prev = frameFixedEnd.get(i) ?? new Array(12).fill(0);
      frameFixedEnd.set(i, prev.map((x, k) => x + (v[k] ?? 0) * selfWeightMult));
    }
    const conPP = analisis.patrones.filter((p) => p.pesoPropio > 0);
    if (!conPP.length && selfWeightMult > 0) conPP.push({ nombre: "Dead", tipo: "Dead", pesoPropio: selfWeightMult });
    for (const p of conPP) for (const o of ppLosa) pendLosa.push({ ei: o.ei, lc: p.nombre, q: o.q * p.pesoPropio, kN: true });
    for (const p of conPP) for (const [n, v] of pp) sumarPatron(p.nombre, n, v.map((x) => x * p.pesoPropio));
    console.log(`[e2kParser] peso propio (SELFWEIGHT ${selfWeightMult}): ${total.toFixed(3)} kN repartidos a los nudos`);
    return loads;
  };

  const springsDePunto = () => {
    const out: Array<{ node: number; dof: number; k: number }> = [];
    for (const [nd, nm] of nodeSprings) {
      const d = springProps.get(nm);
      if (!d || d.tipo !== "point") continue;
      d.k.forEach((k, dof) => { if (k > 0) out.push({ node: nd, dof, k }); });
    }
    return out.length ? out : undefined;
  };
  const cargasFinales = conPesoPropio();
  const cargasLosa = repartirLosasUnaDireccion(nodes as unknown as number[][], elements as unknown as number[][], unaDirArea,
    pendLosa, diafragmas, sumarPatron);
  // ── CARGAS NOCIONALES: factor × la carga de gravedad del patrón base, en horizontal ──
  for (const p of analisis.patrones) {
    if (!p.nocional) continue;
    const base = cargasPatron.get(p.nocional.base);
    const mp = mapaPatron(p.nombre);
    if (!base) continue;
    for (const [n, v] of base) {
      const h = p.nocional.factor * -(v[2] ?? 0);
      if (!h) continue;
      const prev = mp.get(n) ?? [0, 0, 0, 0, 0, 0];
      prev[p.nocional.dir === "X" ? 0 : 1] += h;
      mp.set(n, prev);
    }
  }
  {
    const fms = [...fuentesMasa.values()];
    const fm = fms.find((q) => q.defecto) ?? fms[0];
    if (fm) analisis.fuenteMasa = { elementos: fm.elementos, cargas: fm.cargas, lateral: fm.lateral, lump: fm.lump, patrones: fm.patrones };
  }
  {
    const usos = new Map<string, Set<string>>();
    for (const [e, inf] of sectionInfo) { if (!usos.has(inf.name)) usos.set(inf.name, new Set()); usos.get(inf.name)!.add(elementTypes[e] ?? "?"); }
    analisis.secciones = [];
    for (const [nombre, sec] of frameSections) {
      const clase = (materials.get(sec.material)?.type ?? "?").toLowerCase();
      const u = [...(usos.get(nombre) ?? [])].sort();
      const diseno = tipoHormigon.get(nombre)?.tipo;
      let aviso: string | undefined;
      if (clase === "concrete") {
        if (!diseno) aviso = "hormigón sin CONCRETESECTION: ETABS no sabe si se diseña como viga o columna";
        else if (u.length === 1 && u[0] === "BEAM" && diseno !== "Beam") aviso = `se usa como VIGA pero su diseño es ${diseno}`;
        else if (u.length === 1 && u[0] === "COLUMN" && diseno !== "Column") aviso = `se usa como COLUMNA pero su diseño es ${diseno}`;
        else if (u.includes("BEAM") && u.includes("COLUMN")) aviso = "la misma sección se usa como viga y como columna";
      } else if (diseno) aviso = `${clase} con CONCRETESECTION (se ignora)`;
      analisis.secciones.push({ nombre, material: sec.material, clase, forma: sec.shape, usos: u, ...(diseno ? { diseno } : {}), ...(aviso ? { aviso } : {}) });
      if (aviso) console.warn(`[e2kParser] sección «${nombre}»: ${aviso}`);
    }
  }
  if (analisis.orificios.leidos)
    console.info(`[e2kParser] orificios: ${analisis.orificios.leidos} leídos (por planta) · ${analisis.orificios.recortes} recortados en las losas`);
  const resultado: E2kModel = {
    ...(opciones.pesoBarrasAparte ? { pesoBarras } : {}),
    ...(opciones.losaUnaDireccion ? { cargasLosa } : {}),
    cargasPatron,
    ...(fixedEndPatron.size ? { fixedEndPatron } : {}),
    diafragmas,
    zonaRigida,
    analisis,
    units,
    stories: stories.reverse(), // bottom to top
    materials,
    frameSections,
    nodes,
    nodeNames,
    nodeNameToIdx,
    elements,
    elementNames,
    elementTypes: elementTypes,
    elementStories: elementStoriesArr,
    elementSections,
    // Los muelles de PUNTO van ya como `springs` (lo que lee el motor); los de
    // linea/area siguen necesitando `muellesDelModelo` (dependen de la malla).
    nodeInputs: { supports, loads: cargasFinales, springNames: nodeSprings,
                  springs: springsDePunto(), diaphragms: diafragmas.size ? diafragmas : undefined },
    elementInputs: {
      elasticities,
      shearModuli,
      areas,
      momentsOfInertiaZ,
      momentsOfInertiaY,
      torsionalConstants,
      shearAreasY,
      shearAreasZ,
      rigidOffsets,
      momentReleases,
      localAngles,
      endOffsets,
      // El e2k trae PESO por volumen (WEIGHTPERVOLUME, kN/m³ tras escalar) y el
      // resto de Hekatan lee `densities` como MASA (t/m³): el solver arma M con
      // ella, e2kExporter escribe WEIGHTPERVOLUME = ρ·9.80665 y csiImporter pone
      // ρ = 2.4. Entregar el peso metía 9.81 veces la masa y el e2k re-exportado
      // pesaba 9.81 veces más (bóveda, 13-sep-2026: 23.536 en vez de 2.4).
      // El peso propio de arriba (conPesoPropio) sí va con el peso.
      // ... y la MASA de las areas con su MMOD (`SHELLPROP ... MMOD x`), 24-sep-2026.
      densities: new Map([...densities].map(([k, w]) => [k, w / 9.80665 * (mmodArea.get(k) ?? 1)] as [number, number])),
      // cotas del deck en m y kN/m² (para volver a escribir la «Deck Section» de ETABS tal cual)
      deckSections,
      sectionShapes,
      thicknesses,
      poissonsRatios,
      plateFormulations,
      shellModifiers,
      frameFixedEnd,
      sectionInfo,
      propertyModifiers,
      springNames: springAssigns,
      mallaEnCruces,
      // Solo si el fichero trae patrones: lo lee e2kExporter para escribirlas por patron.
      cargasPorPatron: patrones.length ? porPatron : undefined,
      // Las plantas del fichero (m): el exportador las reusa en vez de deducirlas de las cotas.
      plantasE2k: stories.map(s => ({ name: s.name, elev: s.elev })),
      zonaRigidaE2k: zonaRigida.size ? zonaRigida : undefined,
      asignaLineaE2k: asignaLineaE2k.size ? asignaLineaE2k : undefined,
      areaConRestriccionE2k: areaConRestriccion.size ? areaConRestriccion : undefined,
      desplazaNudoE2k: desplazaNudo.size ? desplazaNudo : undefined,
      tipoAreaE2k: tipoArea.size ? tipoArea : undefined,
      // Auto edge constraint de ETABS: nudos sobre aristas de muros quedan atados (hekatan-fem utils/atarAristas).
      atarAristas: true,
    },
    sectionShapes,
    grids,
    planosRef,
    springProps,
    info: {
      ...piezasFlotantes(elements, supports),
      nNodes: nodes.length,
      nFrames: elements.length - areaNames.length,
      nAreas: areaConns.length,
      nAreasMontadas: areaNames.length,
      // Cuantas secciones del Section Designer se compusieron. Si el modelo
      // trae `SD Section` y esto sale 0, esas barras entran SIN RIGIDEZ.
      nSDCompuestas: sdCompuestas,
      nSDLeidas: sdShapes.size,
      title,
    },
    rawSections,
  };
  // Foto para detectar ediciones al exportar + secciones preservadas para el camino reconstruido (e2kParche.ts).
  resultado.base = tomarBase(resultado);
  const pres = resumenPreservado(rawSections, units);
  if (pres) (resultado.elementInputs as any).e2kPreservado = pres;
  return resultado;
}


/**
 * Los TROZOS del modelo que no llegan a ningún apoyo.
 *
 * Un trozo suelto flota: sus 6 GDL por nudo no los sujeta nadie, la K sale
 * singular y el solver devuelve cero desplazamientos — y la geometría no lo
 * delata, porque el dibujo se ve entero. Es lo que le pasa al modelo grande de
 * ETABS importado: la planta baja sola resuelve (0 trozos flotantes) y al
 * añadir la siguiente aparecen 47 trozos de 110 nudos y deja de resolver.
 *
 * La causa de fondo no es el grafo: en ETABS esos trozos SÍ están sujetos, pero
 * por cosas que este lector todavía no importa (links, muelles de pilote,
 * diafragmas). Contarlos es lo que convierte «no resuelve» en «faltan estos
 * 110 nudos por sujetar», que ya es un problema con nombre.
 */
/**
 * Triangula un polígono 3D plano (o casi) por ORejas. Se proyecta al plano de mayor
 * componente de la normal de Newell, se orienta CCW y se cortan orejas convexas sin otro
 * vértice dentro. Devuelve [] si no puede (polígono degenerado o que se cruza).
 */
/**
 * Losa en UNA dirección como ETABS (Deck, o membrana con ONEWAYLOADDIST): cada punto de la losa manda su carga en el
 * sentido del vano (eje local 1 = +X girado `ang`, la regla de CSI para un área horizontal) a la viga MÁS CERCANA que
 * cruza esa recta dentro del paño (la vigueta o la viga de borde), o sea el área tributaria por bisectrices. Se muestrea
 * el paño (rejilla de ~400 por lado) y cada muestra es una carga puntual sobre su viga. Si a ningún lado hay viga, la
 * muestra va a las esquinas del paño. Los nudos de esas vigas dentro del paño entran en su diafragma (ETABS los ata: el
 * piso se conecta a todo nudo que toca). Unidades: kN y m (después de convertir).
 */
function repartirLosasUnaDireccion(nodes: number[][], elements: number[][], unaDir: Map<number, { ang: number; diaph?: number; pano: number[] }>,
  pend: Array<{ ei: number; lc: string; q: number }>, diafragmas: Map<number, number>,
  sumarPatron: (lc: string, n: number, v: number[]) => void): Map<number, Array<{ s: number; P: number; lc: string }>> {
  const out = new Map<number, Array<{ s: number; P: number; lc: string }>>();
  if (!pend.length) return out;
  const TOL = 1e-3;
  const dentro = (P: number[][], q: number[]) => {
    let c = false;
    for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
      const a = P[i], b = P[j];
      if ((a[1] > q[1]) !== (b[1] > q[1]) && q[0] < ((b[0] - a[0]) * (q[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
    }
    return c;
  };
  const enBorde = (P: number[][], q: number[]) => P.some((a, i) => {
    const b = P[(i + 1) % P.length], dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy;
    const t = L2 > 0 ? Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / L2)) : 0;
    return Math.hypot(q[0] - a[0] - t * dx, q[1] - a[1] - t * dy) < TOL;
  });
  const enPano = (P: number[][], q: number[]) => dentro(P, q) || enBorde(P, q);
  // la muestra de cada paño se calcula una vez y vale para todos sus patrones
  // Se guarda el AGREGADO por viga (no las ~160 mil muestras del paño): con el mercado (1844 paños) las muestras sueltas
  // pasaban de 3 GB de heap. El resultado es el mismo: P = dP0·Σw y s = media de s ponderada por w.
  const cache = new Map<number, { grupos: Array<{ f: number; s: number; w: number }>; nulas: number; nMuestras: number; esquinas: number[]; A: number }>();
  const preparar = (ei: number) => {
    // las vigas se buscan en el PAÑO de ETABS entero (`pano`); se muestrea solo el trozo `ei` (un polígono de más de
    // 4 lados llega triangulado, y un triángulo solo no contiene las viguetas que lo sostienen)
    const el = elements[ei], P = el.map((n) => nodes[n]), z0 = P[0][2], info = unaDir.get(ei)!;
    const PP = info.pano.map((n) => nodes[n]);
    const a = (info.ang * Math.PI) / 180, u = [Math.cos(a), Math.sin(a)];
    const vigas: Array<{ f: number; a: number[]; b: number[] }> = [];
    // PLANO del paño: una cubierta INCLINADA (el galpón: 3 cm por metro) tiene vigas a otra cota que la de su primer
    // nudo; comparar con z0 descartaba las vigas del lado alto y toda la carga caía en la del lado bajo.
    let zPlano = (_x: number, _y: number) => z0;
    {
      const Pn = PP.length >= 3 ? PP : P;
      let nx = 0, ny = 0, nz = 0;
      for (let i = 0; i < Pn.length; i++) {            // normal de Newell
        const p = Pn[i], q = Pn[(i + 1) % Pn.length];
        nx += (p[1] - q[1]) * (p[2] + q[2]); ny += (p[2] - q[2]) * (p[0] + q[0]); nz += (p[0] - q[0]) * (p[1] + q[1]);
      }
      if (Math.abs(nz) > 1e-9 && Math.abs(nz) > 1e-3 * Math.hypot(nx, ny, nz)) {
        const c = [0, 1, 2].map((k) => Pn.reduce((s, q) => s + q[k], 0) / Pn.length);
        zPlano = (x, y) => c[2] - (nx * (x - c[0]) + ny * (y - c[1])) / nz;
      }
    }
    elements.forEach((e, f) => {
      if (e.length !== 2) return;
      const A = nodes[e[0]], B = nodes[e[1]];
      if (Math.abs(A[2] - zPlano(A[0], A[1])) > TOL || Math.abs(B[2] - zPlano(B[0], B[1])) > TOL) return;
      const dx = B[0] - A[0], dy = B[1] - A[1], Lb = Math.hypot(dx, dy);
      const M = [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2];
      if (!enPano(PP, M) && !(enPano(PP, A) && enPano(PP, B))) return;
      // al diafragma TODA viga del paño (también las paralelas al vano): ETABS ata el piso a todo nudo que toca
      if (info.diaph !== undefined) for (const n of e) if (!diafragmas.has(n) && enPano(PP, nodes[n])) diafragmas.set(n, info.diaph);
      if (Lb < TOL || Math.abs(dx * u[1] - dy * u[0]) / Lb < 0.1) return;          // paralela al vano: no apoya
      vigas.push({ f, a: A, b: B });
    });
    const xs = P.map((q) => q[0]), ys = P.map((q) => q[1]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const h = Math.max(x1 - x0, y1 - y0) / 400, nx = Math.max(1, Math.ceil((x1 - x0) / h)), ny = Math.max(1, Math.ceil((y1 - y0) / h));
    const hx = (x1 - x0) / nx, hy = (y1 - y0) / ny;
    const agr = new Map<string, { f: number; s: number; w: number }>();
    let nulas = 0, nMuestras = 0;
    for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
      const q = [x0 + (i + 0.5) * hx, y0 + (j + 0.5) * hy];
      if (!dentro(P, q)) continue;
      const cand: Array<{ f: number; s: number; t: number }> = [];
      for (const v of vigas) {
        // q + t·u = a + r·(b − a)
        const ex = v.b[0] - v.a[0], ey = v.b[1] - v.a[1], det = -u[0] * ey + u[1] * ex;
        if (Math.abs(det) < 1e-12) continue;
        const rx = v.a[0] - q[0], ry = v.a[1] - q[1];
        const t = (-rx * ey + ry * ex) / det, r = (u[0] * ry - u[1] * rx) / det;
        if (r < -1e-9 || r > 1 + 1e-9) continue;
        cand.push({ f: v.f, s: r * Math.hypot(ex, ey), t });
      }
      // la viga MÁS CERCANA; si dos equidistan (la muestra cae sobre la bisectriz: con un número impar de muestras por
      // paño el de en medio, p.ej. dos correas a 1 m) la carga se parte por mitades. Antes ganaba la primera, y la
      // correa de un borde recibía 1.5 % más que la del otro (columnas simétricas: 4.893 / 4.862 kN contra 4.878 de ETABS).
      const dmin = cand.reduce((mn, c) => Math.min(mn, Math.abs(c.t)), Infinity);
      const empate = cand.filter((c) => Math.abs(c.t) - dmin < 1e-7 * Math.max(1, dmin));
      if (!empate.length) { nulas++; nMuestras += 1; }
      else for (const c of empate) {
        const w = 1 / empate.length, k = `${c.f}|${Math.round(c.s / 0.01)}`;
        const g = agr.get(k) ?? agr.set(k, { f: c.f, s: 0, w: 0 }).get(k)!;
        g.s = (g.s * g.w + c.s * w) / (g.w + w); g.w += w; nMuestras += w;
      }
    }
    // AREA EFECTIVA del paño. Medido en ETABS 22 (vano 6x6, Live): con la pendiente PERPENDICULAR al vano de la losa en una direccion
    // (3 % en y, vano en x) la carga GRAV pesa la superficie inclinada (24.724 = q·A3D); con la pendiente a lo LARGO del vano (3 % en x)
    // pesa la proyeccion en planta (24.713). O sea A = A_planta · √(1 + s_perp²), s_perp = pendiente medida perpendicular al vano.
    const A = (() => {
      const Ap = Math.abs(P.reduce((acc, q, i) => { const w = P[(i + 1) % P.length]; return acc + q[0] * w[1] - w[0] * q[1]; }, 0)) / 2;
      let nx = 0, ny = 0, nz = 0;
      for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length]; nx += a[1] * b[2] - a[2] * b[1]; ny += a[2] * b[0] - a[0] * b[2]; nz += a[0] * b[1] - a[1] * b[0]; }
      if (Math.abs(nz) < 1e-12) return Ap;
      // Por encima de 20 grados el vano pasa a la linea de maxima pendiente, pero el PESO sigue siendo el de la superficie (ETABS 22, OAPI,
      // DIR "GRAV", 3..25 grados: sumFz = q·A/cos en todos, incl. 20.1 y 25; `registros/2026-11-05_sap2000_galpon.md`). Solo cambia el reparto.
      if (Math.acos(Math.min(1, Math.abs(nz) / Math.hypot(nx, ny, nz))) * 180 / Math.PI > 20 + 1e-6) return Ap * Math.hypot(nx, ny, nz) / Math.abs(nz);
      const sPerp = (-nx / nz) * (-u[1]) + (-ny / nz) * u[0];   // gradiente de la cubierta · eje perpendicular al vano
      return Ap * Math.sqrt(1 + sPerp * sPerp);
    })();
    const r = { grupos: [...agr.values()], nulas, nMuestras, esquinas: el, A };
    cache.set(ei, r); return r;
  };
  let sinViga = 0;
  for (const o of pend) {
    const c = cache.get(o.ei) ?? preparar(o.ei);
    // la carga EXACTA del paño (q·A) repartida en sus muestras (un empate cuenta 1 en total: dos mitades)
    const dP0 = (o.q * c.A) / Math.max(1, c.nMuestras);
    if (c.nulas) { sinViga += c.nulas; for (const n of c.esquinas) sumarPatron(o.lc, n, [0, 0, -(dP0 * c.nulas) / c.esquinas.length, 0, 0, 0]); }
    const acum = c.grupos.map((g) => ({ f: g.f, s: g.s, P: dP0 * g.w }));
    for (const g of acum) (out.get(g.f) ?? out.set(g.f, []).get(g.f)!).push({ s: g.s, P: g.P, lc: o.lc });
  }
  console.info(`[e2kParser] losas en una dirección: ${unaDir.size} paños → ${out.size} vigas` + (sinViga ? ` · ${sinViga} muestras sin viga (a las esquinas)` : ""));
  return out;
}

export function triangularPoligono(ids: number[], nodes: number[][]): number[][] {
  const n = ids.length;
  if (n < 3) return [];
  const N = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    const a = nodes[ids[i]], b = nodes[ids[(i + 1) % n]];
    N[0] += (a[1] - b[1]) * (a[2] + b[2]);
    N[1] += (a[2] - b[2]) * (a[0] + b[0]);
    N[2] += (a[0] - b[0]) * (a[1] + b[1]);
  }
  const ax = [Math.abs(N[0]), Math.abs(N[1]), Math.abs(N[2])];
  const k = ax[2] >= ax[0] && ax[2] >= ax[1] ? 2 : ax[1] >= ax[0] ? 1 : 0;
  const [u, v] = k === 2 ? [0, 1] : k === 1 ? [2, 0] : [1, 2];
  const P = ids.map(i => [nodes[i][u], nodes[i][v]]);
  let area2 = 0;
  for (let i = 0; i < n; i++) area2 += P[i][0] * P[(i + 1) % n][1] - P[(i + 1) % n][0] * P[i][1];
  if (Math.abs(area2) < 1e-12) return [];
  const orden = [...Array(n).keys()];
  if (area2 < 0) orden.reverse();
  const cruz = (a: number[], b: number[], c: number[]) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  // INCLUSIVO: un vértice sobre el borde de la oreja también la invalida (si no, en una L la
  // oreja se come el vértice reflejo y salen triángulos solapados: área 4 en vez de 3).
  const igual = (p: number[], q: number[]) => Math.abs(p[0] - q[0]) < 1e-9 && Math.abs(p[1] - q[1]) < 1e-9;
  const dentro = (p: number[], a: number[], b: number[], c: number[]) =>
    !igual(p, a) && !igual(p, b) && !igual(p, c) &&
    cruz(a, b, p) >= -1e-12 && cruz(b, c, p) >= -1e-12 && cruz(c, a, p) >= -1e-12;
  const tris: number[][] = [];
  let guard = 0;
  while (orden.length > 3 && guard++ < 10 * n) {
    let cortada = false;
    for (let i = 0; i < orden.length; i++) {
      const ia = orden[(i + orden.length - 1) % orden.length], ib = orden[i], ic = orden[(i + 1) % orden.length];
      const A = P[ia], B = P[ib], C = P[ic];
      if (cruz(A, B, C) <= 1e-12) continue;                         // reflejo o colineal
      if (orden.some(j => j !== ia && j !== ib && j !== ic && dentro(P[j], A, B, C))) continue;
      tris.push(area2 < 0 ? [ids[ic], ids[ib], ids[ia]] : [ids[ia], ids[ib], ids[ic]]);   // sentido original
      orden.splice(i, 1);
      cortada = true;
      break;
    }
    if (!cortada) return [];
  }
  if (orden.length === 3) {
    const [ia, ib, ic] = orden;
    tris.push(area2 < 0 ? [ids[ic], ids[ib], ids[ia]] : [ids[ia], ids[ib], ids[ic]]);
  }
  return tris;
}

export function piezasFlotantes(
  elements: number[][],
  supports?: Map<number, boolean[]>,
): { nPiezasFlotantes: number; nNudosFlotantes: number } {
  const ady = new Map<number, number[]>();
  for (const el of elements)
    for (const a of el) for (const b of el)
      if (a !== b) { if (!ady.has(a)) ady.set(a, []); ady.get(a)!.push(b); }
  const usado = new Set<number>();
  for (const el of elements) for (const n of el) usado.add(n);
  const apoyo = new Set<number>([...(supports ?? new Map())].map(([k]) => k));

  const visto = new Set<number>();
  let nPiezasFlotantes = 0, nNudosFlotantes = 0;
  for (const s of usado) {
    if (visto.has(s)) continue;
    const pila = [s], comp: number[] = [];
    visto.add(s);
    while (pila.length) {
      const v = pila.pop()!;
      comp.push(v);
      for (const w of ady.get(v) ?? []) if (!visto.has(w)) { visto.add(w); pila.push(w); }
    }
    if (!comp.some((n) => apoyo.has(n))) { nPiezasFlotantes++; nNudosFlotantes += comp.length; }
  }
  return { nPiezasFlotantes, nNudosFlotantes };
}
