/**
 * CLI Modeler — modelar estructuras con comandos tipo SAP/ETABS.
 *
 * Permite construir un modelo 3D desde cero escribiendo comandos en una
 * textarea (ver workspace/main.ts donde se agrega el folder de comandos).
 *
 * SINTAXIS DE COMANDOS:
 *   node ID X Y Z              (nodo en coordenada X, Y, Z)
 *   frame ID nI nJ E A I       (frame entre nodos nI y nJ)
 *   frame ID nI nJ E A Iz Iy J nu rho    (forma larga, tokens opcionales)
 *       El ORDEN de los tokens NO cambia: el 6º sigue siendo la inercia de la
 *       flexión HORIZONTAL de una viga y el 7º la de la VERTICAL (el canto va
 *       en el 7º). Los .heks ya escritos se leen igual.
 *       En nomenclatura CSI, que es la que usan ahora los ejes locales:
 *       el 6º es I22 (flexión en el plano 1-3: V3 y M2) y el 7º es I33
 *       (plano 1-2: V2 y M3). Antes iban al revés en el motor, no aquí.
 *       Sin los tokens extra: Iy=Iz, J=0.14·(√A)⁴, nu=0.2, rho=2.45 (hormigón).
 *   shell ID n1 n2 n3 n4 t E   (shell Q4 con 4 nodos y espesor t)
 *   shell ID n1 n2 n3 n4 t E q rho   (forma larga, tokens opcionales)
 *       q   = carga de superficie del propio shell, kN/m2 (+z). 0 = ninguna.
 *       rho = densidad, t/m3. Sin el token: 2.45 (hormigón macizo).
 *       Para dar rho sin carga hay que escribir q = 0: los tokens son
 *       posicionales. Un DECK metálico colaborante NO es losa maciza — su
 *       hormigón son la loseta más los nervios, así que pesa menos a igual
 *       canto y se declara con la densidad homogeneizada.
 *   support nodeID DOFs        (DOFs = "fixed" o "pinned" o "uxuyuz")
 *   load nodeID FX FY FZ MX MY MZ
 *   frameload frameID WX WY WZ (carga repartida sobre la barra, kN/m, globales)
 *       Es el `SetLoadDistributed` de ETABS. Se convierte a las fuerzas Y
 *       MOMENTOS de empotramiento de la barra, que es exacto para los
 *       desplazamientos y las reacciones. Usarlo en vez de repartir a mano por
 *       ancho tributario: el tributario ignora que la viga es CONTINUA sobre
 *       sus apoyos y se equivoca al lado de un vano ancho.
 *   shelltype shellID thin|thick  (ShellType de ETABS: Kirchhoff o Mindlin)
 *   deck etabs [oneway]        (los panos MEMBRANA como los pisos de ETABS: se parten en los
 *                               nudos de sus bordes y su peso/areaload va a las barras de
 *                               borde por area tributaria — bidireccional, o en UN sentido
 *                               con `oneway` (eje local 1 = borde 0->1 girado `shellang`,
 *                               el ONEWAYLOADDIST de ETABS); sin esto = SAP2000)
 *   spring nodeID dof k        (Winkler nodal, dof: ux/uy/uz/rx/ry/rz)
 *   release frameID <12 bits>  (end releases, orden ETABS: U1 U2 U3 R1 R2 R3
 *                               en el nudo I y los mismos seis en el J)
 *   release frameID pin fix    (forma corta: articula un extremo, M2 y M3)
 *   solve                      (corre el FEM)
 *   reset                      (limpia todo)
 *
 * EJEMPLO mínimo (cantilever 5m con carga al extremo):
 *   node 1 0 0 0
 *   node 2 5 0 0
 *   support 1 fixed
 *   frame 1 1 2 25e6 0.04 0.001
 *   load 2 0 0 -100
 *   solve
 */
import { recta, arcoPor3Puntos, polilinea, longitudCurva, transfinita, type Curva } from "./transfinito";
import { pavimentar } from "./pavimentador";
import { placaAT } from "hekatan-fem";
import { brazosAutomaticosETABS } from "../shared/brazosAutomaticos";
import { condensarCargaPorLiberaciones } from "../shared/cargaBarraConsistente";
import { FORMULACIONES_PLACA, formulacionPorPalabra } from "../shared/formulacionesPlaca";
import * as THREE from "three";
import { cftSectionEc, cftPipeSectionEc, iSectionCsi, tubeSectionCsi, channelSectionCsi, dblAngleSectionCsi } from "../shared/cadSections";
import { cargasDelCaso, factoresDelCaso, factoresSecuencia } from "../shared/cargasPorCaso";
import { resolverSoloCompresion, pesosAreaNudos } from "../shared/muellesSoloCompresion";
import { hex8Solve, hex8Stress } from "../solid-cube-fem/h8";
import { deform, analyze, secuenciaConstructiva, sumarResultados, modalAnalysis, jointMass, cargaUniformeBarra, cargaUniformeBarraCondensada, desfaseDeInsercionE2k, type Node, type Element } from "hekatan-fem";
import type { ExampleDef } from "../workspace/exampleRegistry";

interface ParsedModel {
  nodes: Map<number, [number, number, number]>;
  frames: Array<{
    id: number; nI: number; nJ: number; E: number; A: number; I: number;
    /** opcionales: sección asimétrica y material distinto al hormigón por defecto */
    Iy?: number; J?: number; nu?: number; rho?: number;
    /** canto y ancho reales; solo para exportar (brazos de ETABS), no para calcular */
    D?: number; B?: number;
    /** nombre de la seccion, del comentario `# VA-250`. Solo para exportar. */
    sec?: string;
  }>;
  shells: Array<{ id: number; pts: number[]; t: number; E: number; rho?: number }>;
  /** Carga de SUPERFICIE por shell, en kN/m2 (+z arriba). Ver areaload. */
  shellLoads: Map<number, number>;
  /** Modificadores de rigidez por shell: [membrana, flexion]. Default 1,1.
   *  Es el «Assign -> Area -> Stiffness Modifiers» de ETABS. Un DECK aporta
   *  poca flexion: con bending 0 trabaja como membrana y entrega la carga a
   *  las secundarias, en vez de rigidizar como losa maciza en dos sentidos. */
  /** Formulacion de placa por cascara: 0 = Mindlin (Shell-Thick, con cortante),
   *  1 = Kirchhoff (Shell-Thin). Es el ShellType de ETABS. Sin declararlo,
   *  Hekatan usa su defecto (Mindlin). */
  shellTypes: Map<number, number>;
  /** `shelldrill`: tipo de drilling (y escala) por shell; `todos` = todos los que no tengan el suyo */
  shellDrill: Map<number, { tipo: number; escala?: number }>;
  shellDrillTodos?: { tipo: number; escala?: number };
  shellMods: Map<number, [number, number]>;
  /** Modificadores DIRECCIONALES por shell, 8 valores en el orden del e2k
   *  de ETABS: F11 F22 F12 M11 M22 M12 V13 V23. Es lo que define un DECK:
   *  rigido en el sentido del nervio y blando cruzado. */
  shellModsDir: Map<number, number[]>;
  /** Angulo del eje local 1 del shell, en grados. En Hekatan no cambia el
   *  calculo (la unidireccionalidad sale del reparto en la malla, no de un
   *  modificador: `shellmod 1 1 1 0 0 0 1 1` es isotropo en membrana), pero
   *  ETABS lo NECESITA — es lo que decide a que vigas les entrega la carga un
   *  deck. Sin declararlo, el e2k exportado sale con ANG 0 y en ETABS el deck
   *  salva al reves. */
  shellAngles: Map<number, number>;
  /** angulo local de cada barra, en grados (comando `ang`) */
  frameAngles: Map<number, number>;
  /** areas de CORTANTE de cada barra: [As2, As3] en m2 (comando `as`).
   *  Sin ellas Hekatan supone 5/6*A, que para un perfil abierto es el doble o
   *  mas de lo real — en una VA-250 el alma son 1170 mm2 y 5/6*A son 2442. Los
   *  programas CSI usan el area real, asi que Hekatan salia sistematicamente
   *  MAS RIGIDO, hasta un 14 % nudo a nudo en el galpon. */
  frameShearAreas: Map<number, [number, number]>;
  /** `cft ID b h t Ec [nuC]`: tubo de acero relleno de hormigon. Pisa A, I22, I33,
   *  J y las areas de cortante con lo que usan SAP2000 (Section Designer) y ETABS
   *  (Filled Steel Tube), y marca la forma para que el s2k salga como SD. */
  frameCft: Map<number, { b: number; h: number; t: number; tw: number; Ec: number; nuC: number; rhoC: number }>;
  /** `cftc ID D t Ec [nuC] [rhoC]`: tubo REDONDO relleno (Filled Steel Pipe de ETABS; Pipe + Solid Circle en el SD de SAP2000) */
  frameCftc: Map<number, { D: number; t: number; Ec: number; nuC: number; rhoC: number }>;
  /** `isec ID d bf tf tw [t2b tfb]`: perfil I PARAMÉTRICO (cotas libres, no catálogo). Propiedades como
   *  SAP2000 «I/Wide Flange»; sale al s2k/e2k como sección paramétrica editable. */
  frameISec: Map<number, { d: number; bf: number; tf: number; tw: number; t2b: number; tfb: number }>;
  /** `tubo ID b h tf tw`: tubo rectangular PARAMÉTRICO (SAP2000 «Box/Tube», ETABS «Steel Tube»). */
  frameTube: Map<number, { b: number; h: number; tf: number; tw: number }>;
  /** `canal ID d bf tf tw`: canal C PARAMÉTRICO (SAP2000 «Channel», ETABS «Steel Channel»). */
  frameCanal: Map<number, { d: number; bf: number; tf: number; tw: number }>;
  /** `dosl ID d t2 tf tw dis`: doble ángulo 2L PARAMÉTRICO (SAP2000 «Double Angle»); t2 = ancho total. */
  frameDosL: Map<number, { d: number; t2: number; tf: number; tw: number; dis: number }>;
  frameEndOffsets: Map<number, [number, number, number]>;   // [offI, offJ, rigidZone]
  /** `rigidzone <f>`: el factor de zona rígida de TODAS las barras con `endoffset`
   *  (0 = ETABS por defecto, no rigidiza). `rigidzone off` = sin brazos (SAP2000). */
  rigidZone?: number | "off";
  /** `rigidzone auto [f]`: brazos AUTOMATICOS de ETABS por conectividad (viga ½ lado de columna, columna
   *  canto de viga arriba) en las barras sin `endoffset`, con factor f (0 por defecto, como ETABS). */
  rigidZoneAuto?: number;
  /** `comportamiento etabs|sap2000|safe`: las reglas POR DEFECTO de ese programa, de una vez (ver
   *  `aplicarComportamiento`). Manda sobre las directivas sueltas que toca. */
  comportamiento?: "etabs" | "sap2000" | "safe";
  /** `origen etabs|sap2000|safe`: de qué programa vino el modelo (lo escribe el importador). Si el usuario no elige
   *  `comportamiento`, manda el origen: el modelo se resuelve y se EXPORTA tal cual lo tenía su programa. */
  origen?: "etabs" | "sap2000" | "safe";
  /** `unionmuro barras`: la unión viga-muro de ETABS como barras «fantasma» (ver aplicarUnionMuroBarras). */
  unionMuroBarras?: boolean;
  unionMuroN?: number;
  /** Líneas del e2k leído que Struct no calcula pero se EXPORTAN tal cual: casos de espectro, funciones, combinaciones. */
  e2kPaso?: { casos: string[]; combos: string[]; funcs: string[]; masa?: string[] };
  /** `concretol id D B TF TW TWB ala m2 m3 [tipo ct cb]`: columna en L de hormigón del e2k leído; el .e2k la devuelve
   *  como `Concrete L` (ETABS no la trata como una General con los mismos números: TACNA UY +9 %). */
  frameConcretoL?: Map<number, { D: number; B: number; TF: number; TW: number; TWB: number; sinAla: boolean; m2: boolean; m3: boolean; tipo?: string; ct?: number; cb?: number }>;
  /** `e2klinea id <tokens>`: punto de inserción y espejos de la barra en el e2k leído (CARDINALPT, MIRROR2/3). */
  e2kLinea?: Map<number, string>;
  /** `tipoarea id PANEL|FLOOR`: tipo de objeto del e2k leído cuando no es el de la geometría (tramos de escalera = PANEL). */
  tipoArea?: Map<number, string>;
  selfWeight: number;                    // multiplicador de peso propio (`selfweight`)
  etabsWallJoint: boolean;               // `etabsjoint 1`: la union viga-muro de ETABS
  /** `meshcross 0/1`: partir con un nudo las barras que se CRUZAN sin compartirlo (las X de
   *  arriostramiento). ETABS lo hace por defecto (MESHATINTERSECTIONS "YES"); SAP2000 no.
   *  Por defecto como ETABS (decision de Jorge, 3-sep-2026). */
  meshCross: boolean;
  /** `deck etabs`: los panos MEMBRANA (shellmod m11=m22=m12=0) se tratan como los pisos
   *  membrana/deck de ETABS: (1) se PARTEN en los nudos que caen sobre dos bordes opuestos
   *  (correas/viguetas partidas en los porticos, vigas que cruzan el pano) — es el cookie-cut
   *  y el edge constraint de ETABS; (2) su peso propio y su `areaload` van a las BARRAS DE
   *  BORDE por area tributaria (bisectrices a 45 grados) como vector nodal consistente de
   *  Hermite, no a las 4 esquinas. SAP2000 no hace ninguna de las dos cosas (4-sep-2026:
   *  galpon 4.5 % y mezanine Dead 75 % explicados con esto). */
  deckEtabs: boolean;
  /** `deck sinpartir` (4-nov-2026): NO partir los paños membrana en los nudos que cuelgan de sus bordes (la correa con nudos
   *  cada 1 m bajo un paño de 6 m). ETABS (OAPI, vano 6x6 con cortante) no ata esos nudos al paño (ADDRESTRAINT "No"): el cortante de la
   *  membrana pasa a las barras SOLO en los nudos de esquina del paño y el axil de la correa de borde es constante. Solo vale con `deck etabs`. */
  deckSinPartir: boolean;
  deckOneWay: boolean;                   // `deck etabs oneway`: reparto en un sentido (eje local 1 del pano)
  /** `decksec ID tc hr wrt wrb sr [w]` (m, kN/m²): la «Deck Section» Filled de ETABS en la cáscara ID.
   *  Membrana de espesor tc y peso γ·(tc + hr·(wrt+wrb)/2/sr) + w — MEDIDO en ETABS 22 (13-sep-2026). */
  deckSecs: Map<number, { tc: number; hr: number; wrt: number; wrb: number; sr: number; w: number }>;
  /** `automesh <tam_m>` (0 = apagado): parte los panos Q4 mas grandes que `tam` en una rejilla,
   *  como el AUTOMESHOPTIONS de ETABS (FLOORMESHMAXSIZE / WALLMESHMAXSIZE, 1.25 m de fabrica).
   *  Hekatan resuelve la malla que se le da: si un `.e2k` de ETABS trae la losa como UN pano,
   *  ETABS la parte y Hekatan no, y no son el mismo modelo. Con la directiva si lo son. */
  autoMesh: number;
  /** `automesh <tam> noinclinados`: los paños inclinados NO se mallan (regla de ETABS, medida en su binario) */
  autoMeshNoInclinados: boolean;
  /** `arco nI nJ X Y Z` / `borde nI nJ k1 [k2 ...]`: el borde nI-nJ de un paño es curvo (clave "nI-nJ") */
  bordesCurvos: Map<string, { arco?: [number, number, number]; nudos?: number[] }>;
  /** `area ID t E n1 n2 ... nk`: paño POLIGONAL (L, hueco, lados oblicuos) que se pavimenta al mallar */
  areasPoligonales: Array<{ id: number; t: number; E: number; pts: number[]; huecos: number[][] }>;
  /** `apoyoborde <areaID> <DOFs>`: apoya cada nudo que caiga sobre el contorno del `area`, tras mallar */
  apoyosBorde: Array<{ area: number; spec: string }>;
  /** `torsion safe` (= 0.1) o `torsion <factor>`: multiplica la J de TODAS las barras. SAFE 20
   *  analiza las vigas con 0.1·J (medido el 5-sep-2026: Hekatan con J×0.1 = giros de SAFE a
   *  4 cifras). Con la directiva, Hekatan reproduce a SAFE; sin ella = SAP2000/ETABS. */
  torsionFactor: number;
  deckTributario: Set<number>;           // ids de shell cuya carga ya fue a las barras de borde
  /** `areaspring <shellID> <ks> [nodal]`: muelle de AREA (Winkler, kN/m3) sobre la cascara.
   *  Por defecto CONSISTENTE, ks·∫NᵀN dA sobre la normal (el de SAFE); con `nodal` se reparte a
   *  los nudos por ∫N_i dA (lo que hacen SAP2000 y ETABS, = `spring` a mano). Viaja al WASM por la
   *  lista de muelles con nudo NEGATIVO (utils/springsExtra.h). */
  areaSprings: Array<{ id: number; ks: number; nodal: boolean; comp?: boolean }>;
  /** `combo NOMBRE patron factor [patron factor ...]`: combinaciones de patrones (para exportar a
   *  SAP2000/SAFE y para el selector de la app). El solver no las usa: resuelve lo que diga el caso. */
  combos: Array<{ name: string; items: Array<[string, number]> }>;
  /** `secuencia NOMBRE patron factor [...]`: caso de SECUENCIA CONSTRUCTIVA automática por niveles (el «Auto Construction
   *  Sequence» de ETABS, lineal). Etapa k = pisos 1..k con la carga de los elementos del piso k; resultado = Σ etapas.
   *  Se usa como un caso más (combos, diagramas, tablas). Ver hekatan-fem/src/secuenciaConstructiva.ts. */
  secuencias: Array<{ name: string; items: Array<[string, number]> }>;
  /** `fc <kN/m2>`: resistencia del hormigon, SOLO para los ficheros de CSI (Fc del material). No entra al calculo. */
  fc?: number;
  /** `vista <campo> [caso]`: con que se abre el modelo (p. ej. `vista pressure SERVICIO`). Solo la usa el
   *  workspace al abrir por enlace; no entra al calculo. campo = pressure | displacementZ | bendingXX | ... */
  vista?: { campo: string; caso?: string };
  /** `edge etabs`: nudos COLGADOS sobre la arista de una cascara (malla no conforme) atados a
   *  la arista como el edge constraint de ETABS con OBJMESHTYPE "NONE": w = Hermite cubica con
   *  los giros de los extremos, in-plano y giros lineales (medido 8-sep-2026, 0.11 %). Sin la
   *  directiva un nudo colgado queda suelto, como en SAP2000. */
  edgeEtabs: boolean;
  /** `edge lineal` (alias safe/sap): el nudo colgado sigue LINEAL a su arista en los 6 GDL, como el
   *  AUTO EDGE CONSTRAINT de SAFE/SAP2000 (Line Constraint `@LC`); ata TODO nudo sobre una arista,
   *  tambien un punto cargado que no toca otro elemento. gdl -4 en utils/springsExtra.h. */
  edgeLineal: boolean;
  /** `edge muros`: como `edge etabs` pero solo con cáscaras CON flexión de anfitrionas (muros); las membranas
   *  (losas, deck) no atan: así lo hace ETABS (TACNA, 16-oct-2026: atar también a losas = el doble de rígido). */
  edgeSoloFlexion: boolean;
  /** `bordeinterpolado` (5-nov-2026): UNION POR INTERPOLACION de los paños MEMBRANA (cubierta/deck) con los nudos que cuelgan de sus aristas.
   *  Es el edge constraint real de ETABS y SAP2000 (LINECONSTRAINT "Yes"): el paño NO se parte en tiras, queda UN Q4, y cada nudo colgado
   *  (extremo de una barra apoyada en la arista) sigue la interpolacion LINEAL de las dos esquinas de su arista. Partir el paño en tiras
   *  (antes) lo ablanda: cordon superior de la cercha -1.4..-1.6 kN contra -0.41 de ETABS/SAP2000 (registros/2026-11-05_union_panel_arista.md).
   *  Implica `deck sinpartir`; los paños con flexion (muros) siguen con `edge muros` (Hermite). */
  bordeInterp: boolean;
  /** `hex ID n1..n8 [E nu rho]`: hexaedros H8 (solidos). Se resuelven con hex8Solve
   *  (Wilson–Taylor por defecto; `incompatible 0` lo quita). */
  solids: Array<{ id: number; pts: number[]; E: number; nu: number; rho: number }>;
  solidIncompatible: boolean;
  /** End releases por barra: 12 banderas [U1 U2 U3 R1 R2 R3]_I + _J, el orden
   *  de ETABS. Una bandera en true libera ese grado LOCAL por condensacion
   *  estatica. Ver el comando `release`. */
  frameReleases: Map<number, boolean[]>;
  /** Objetos de area: el area COMO LA DIBUJO el usuario, antes de mallarla.
   *  Hekatan resuelve con las celdas (`shells`), pero ETABS guarda UN objeto y
   *  lo malla por dentro. Sin esto el e2k exportado saca 90 areas donde ETABS
   *  saca 1: analiza igual, pero el modelo ya no es el mismo, y reimportarlo
   *  deja la malla congelada. `cells` son los IDs de shell que lo implementan. */
  areaObjs: Array<{ id: number; pts: number[]; cells: number[] }>;
  supports: Map<number, [boolean, boolean, boolean, boolean, boolean, boolean]>;
  /** `grounddisp`: desplazamiento impuesto en los GDL restringidos (Ground Displacement de SAP2000) */
  groundDisp: Map<number, [number, number, number, number, number, number]>;
  loads: Map<number, [number, number, number, number, number, number]>;
  /** Carga uniformemente repartida sobre una BARRA, kN/m, en ejes GLOBALES.
   *  Es el `SetLoadDistributed` de ETABS. Hasta ahora solo habia carga nodal,
   *  asi que quien generaba el modelo tenia que repartir la carga a mano por
   *  ancho tributario — y eso IGNORA que la viga es continua sobre sus apoyos:
   *  medido contra ETABS, un tributario simple manda 16 % menos carga al apoyo
   *  interior del vano ancho y 23 % mas al extremo. */
  frameLoads: Map<number, [number, number, number]>;
  /** Cargas de un PATRÓN que no es Dead: `load … [patrón]` y `frameload … [patrón]`.
   *  Sin patrón (y el peso propio y las cargas de área) son Dead. El workspace elige
   *  cuáles entran según «Resultado»: Case = sus patrones, Combo = Σ factor·caso
   *  (Jorge, 14-sep-2026: «case usa dead y combo usa combinaciones»). */
  loadsPat: Map<string, Map<number, [number, number, number, number, number, number]>>;
  frameLoadsPat: Map<string, Map<number, [number, number, number]>>;
  /** `fixedend frameID patron f1..f12`: empotramiento perfecto (globales, kN, kN·m) de la carga de VANO de la barra
   *  (peso propio, losa en una dirección) para que analyze() devuelva los esfuerzos de barra con el vano. Por patrón. */
  fixedEndPat: Map<string, Map<number, number[]>>;
  /** `spring <nudo> <gdl> <k> [compresion|traccion]`: con `compresion` el muelle solo empuja (ley Gap de CSI);
   *  con `traccion` solo tira (perno de anclaje, el Hook de CSI). */
  springs: Array<{ node: number; dof: number; k: number; comp?: boolean; trac?: boolean }>;
  /** `shellnu <id|a-b> <nu>`: coeficiente de Poisson de las cáscaras (defecto 0.2, hormigón; acero 0.3). */
  shellNu: Map<number, number>;
  /** Masa concentrada en un nudo, en toneladas — la que NO sale del peso propio.
   *  En ETABS la fuente de masa son dos interruptores: `INCLUDEELEMENTS`
   *  (rho*A*L) e `INCLUDELOADS` (patrones de carga entre g). El CIMENTAC del GAD
   *  RIOCHICO tiene el primero en "No": alli la masa son las CARGAS, no el peso
   *  propio, y sin poder darla a mano no hay forma de reproducir su modal. */
  masses: Map<number, number>;
  // Diafragma rigido por nudo: id del diafragma al que pertenece (0 = ninguno).
  // Ata Ux, Uy y Rz de todos los nudos con el mismo id, como ETABS.
  diaphragms: Map<number, number>;
  /** `masssource elementos 0|1 lateral 0|1 lump 0|1 [Patrón factor …]`: la fuente de masa de ETABS
   *  (MASSSOURCE). Con patrones, cada nudo recibe Σ factor·(−Fz del patrón)/g de masa; con
   *  `elementos 0` el modal NO usa ρ·A·L (INCLUDEELEMENTS "No"). */
  fuenteMasa?: { elementos: boolean; lateral: boolean; lump: boolean; patrones: Array<[string, number]> };
  pisosZ?: number[];   // `pisos z1 z2 …`: cotas de piso para LUMPATSTORIES (los STORY del e2k)
  /** `alabeo on|off` (alias `warp`): enlace rigido de alabeo de las cascaras Q4 (defecto on; hekatan-fem/src/utils/alabeoShell.ts). */
  shellWarp?: boolean;
  /** `sismocoef NOMBRE X|Y C k [ecc e] [signo +|-]`: el SEISMIC "User Coefficient" de ETABS. V = C·W
   *  (W = peso de la fuente de masa sobre la base), F_x = V·w_x·h_x^k/Σ w·h^k en el CENTRO DE MASA de
   *  cada planta, y la excentricidad accidental ±e·(lado de la planta perpendicular) como torsor. */
  sismosCoef: Array<{ nombre: string; dir: 0 | 1; C: number; k: number; ecc: number; signo: number }>;
  /** `nocional NOMBRE base factor X|Y`: carga NOCIONAL (factor × la gravedad del patrón base, en horizontal). */
  nocionales: Array<{ nombre: string; base: string; factor: number; dir: 0 | 1 }>;
  /** `espectro NOMBRE amort T1 Sa1 T2 Sa2 …` y `casors NOMBRE U1|U2|U3 espectro sf [amort a] [ecc e]`:
   *  espectro de respuesta de ETABS (FUNCTION SPECTRUM + LOADCASE «Response Spectrum»). Se guardan para
   *  el panel sísmico; el estático no los usa. */
  espectros: Map<string, { amort: number; T: number[]; Sa: number[] }>;
  casosRS: Array<{ nombre: string; dir: "U1" | "U2" | "U3"; func: string; sf: number; amort: number; ecc: number }>;
  doSolve: boolean;
  errors: string[];
}

const DOF_NAMES: Record<string, number> = {
  ux: 0, uy: 1, uz: 2, rx: 3, ry: 4, rz: 5,
  fx: 0, fy: 1, fz: 2, mx: 3, my: 4, mz: 5,
};

function parseSupportSpec(spec: string): [boolean, boolean, boolean, boolean, boolean, boolean] {
  const s = spec.toLowerCase().trim();
  if (s === "fixed" || s === "empotrado") return [true, true, true, true, true, true];
  if (s === "pinned" || s === "articulado") return [true, true, true, false, false, false];
  if (s === "roller" || s === "rodillo") return [false, false, true, false, false, false];
  // DOFs explícitos: "uxuyuz" o "ux,uy,uz" o "111000" o "1 1 1 0 0 0"
  const out: [boolean, boolean, boolean, boolean, boolean, boolean] = [false,false,false,false,false,false];
  const tokens = s.split(/[\s,]+/).filter(Boolean);

  // UN BIT POR GDL, separados: "1 1 1 0 0 0" o "1,1,1,0,0,0". Es lo que escribe
  // el importador de ETABS (`edb_a_heks.py`, que copia el Restraint de la OAPI)
  // y lo que NO se entendia: el patron compacto se probaba con /^[01]+$/ sobre
  // la cadena ENTERA, asi que cualquier separador lo tumbaba y el apoyo salia
  // LIBRE en los seis grados, sin un solo aviso.
  //
  // Lo que costo: el CIMENTAC del GAD RIOCHICO tiene 29 apoyos escritos asi.
  // Ninguno llegaba al solver, y el modal daba tres modos de frecuencia ~0 con
  // participacion UX 0.99 / UY 0.99 / RZ 0.79 — el edificio entero trasladando
  // y girando como un solido libre, porque no habia nada que lo sujetara. El
  // estatico tampoco chistaba: los 612 resortes de balasto le daban rigidez
  // vertical suficiente para "resolver" y devolver numeros sin sentido.
  if (tokens.length > 1 && tokens.length <= 6 &&
      tokens.every((t) => t === "0" || t === "1")) {
    tokens.forEach((t, i) => { out[i] = t === "1"; });
    return out;
  }
  for (const t of tokens) {
    if (DOF_NAMES[t] !== undefined) out[DOF_NAMES[t]] = true;
  }
  // patron compacto "111000"
  if (/^[01]+$/.test(s) && s.length <= 6) {
    for (let i = 0; i < s.length; i++) out[i] = s[i] === "1";
  }
  return out;
}

export function parseCliCommands(text: string): ParsedModel {
  const m: ParsedModel = {
    nodes: new Map(),
    frames: [],
    shells: [],
    shellLoads: new Map(),
    shellTypes: new Map(),
    shellDrill: new Map(),
    shellMods: new Map(),
    shellModsDir: new Map(),
    shellAngles: new Map(),
    frameAngles: new Map(),
    frameShearAreas: new Map(),
    frameCft: new Map(),
    frameCftc: new Map(),
    frameISec: new Map(),
    frameTube: new Map(),
    frameCanal: new Map(),
    frameDosL: new Map(),
    frameEndOffsets: new Map(),
    selfWeight: 0,
    meshCross: true,
    sismosCoef: [],
    nocionales: [],
    espectros: new Map(),
    casosRS: [],
    deckEtabs: false,
    deckOneWay: false,
    deckSinPartir: false,
    deckSecs: new Map(),
    torsionFactor: 1,
    deckTributario: new Set(),
    autoMesh: 0,
    autoMeshNoInclinados: false,
    bordesCurvos: new Map(),
    areasPoligonales: [],
    apoyosBorde: [],
    areaSprings: [],
    combos: [],
    secuencias: [],
    edgeEtabs: false,
    edgeLineal: false,
    edgeSoloFlexion: false,
    bordeInterp: false,
    solids: [],
    solidIncompatible: true,
    etabsWallJoint: true,     // por DEFECTO como ETABS (decision de Jorge, 3-sep-2026); `etabsjoint 0` = modo SAP2000
    frameReleases: new Map(),
    areaObjs: [],
    supports: new Map(),
    groundDisp: new Map(),
    loads: new Map(),
    frameLoads: new Map(),
    loadsPat: new Map(),
    frameLoadsPat: new Map(),
    fixedEndPat: new Map(),
    springs: [],
    shellNu: new Map(),
    masses: new Map(),
    diaphragms: new Map(),
    doSolve: false,
    errors: [],
  };
  // Modo BLOQUE (nodes ENCABEZADO, luego solo coords):
  //   nodes
  //   0 0 0
  //   5 0 0
  //   elements         (frames)
  //   0 1
  //   1 2
  //   areas            (shells Q4)
  //   0 1 2 3
  // Mantiene compatibilidad con la sintaxis explicita por linea:
  //   node 1 0 0 0
  //   frame 1 1 2 25e6 0.16 0.001
  let blockMode: "nodes" | "elements" | "areas" | "supports" | "loads" | "springs" | null = null;
  let autoNodeIdx = 0;  // 0-based para modo bloque
  let autoFrameIdx = 0;
  let autoShellIdx = 0;

  const lines = text.split(/\r?\n/);
  for (let lineNo = 0; lineNo < lines.length; lineNo++) {
    let raw = lines[lineNo].trim();
    if (!raw || raw.startsWith("#") || raw.startsWith("//")) continue;
    // COMENTARIO EN LÍNEA (1-dic-2026): un «#» precedido de espacio corta la línea en CUALQUIER orden. Antes solo se
    // saltaban las líneas que EMPIEZAN por #: `frame 1 1 2 E A I # VIGA` (menos de 11 números) leía «#» y «VIGA» como
    // I22/J… → NaN → el modelo daba todo en CERO sin avisar. El texto del comentario se guarda (nombre de sección).
    const mCom = /\s#/.exec(raw);
    const comentario = mCom ? raw.slice(mCom.index + 2).trim() : "";
    if (mCom) raw = raw.slice(0, mCom.index).trim();
    raw = raw.replace(/[;]+$/, "");
    const tokens = raw.split(/\s+/);
    /** número obligatorio u opcional presente que no es número → error con la línea (nunca NaN en silencio) */
    const malos = (desde: number, hasta: number) => tokens.slice(desde, hasta).filter((t) => !isFinite(parseFloat(t)));
    const cmd = tokens[0].toLowerCase();
    // Detectar headers de bloque
    if (cmd === "nodes" && tokens.length === 1) { blockMode = "nodes"; continue; }
    if ((cmd === "elements" || cmd === "frames") && tokens.length === 1) { blockMode = "elements"; continue; }
    if (cmd === "areas" && tokens.length === 1) { blockMode = "areas"; continue; }
    if (cmd === "supports" && tokens.length === 1) { blockMode = "supports"; continue; }
    if (cmd === "loads" && tokens.length === 1) { blockMode = "loads"; continue; }
    if (cmd === "springs" && tokens.length === 1) { blockMode = "springs"; continue; }
    // Modo bloque: linea = solo numeros (coords o índices)
    if (blockMode && /^[\-\d]/.test(tokens[0])) {
      const nums = tokens.map(parseFloat);
      if (blockMode === "nodes" && nums.length >= 3) {
        autoNodeIdx++;
        m.nodes.set(autoNodeIdx, [nums[0], nums[1], nums[2]]);
        continue;
      }
      if (blockMode === "elements" && nums.length >= 2) {
        // En modo bloque los índices son 0-based; los convertimos a IDs 1-based
        autoFrameIdx++;
        m.frames.push({
          id: autoFrameIdx, nI: nums[0]+1, nJ: nums[1]+1,
          E: 25e6, A: 0.16, I: 0.0021,
        });
        continue;
      }
      if (blockMode === "areas" && nums.length >= 4) {
        autoShellIdx++;
        m.shells.push({
          id: autoShellIdx,
          pts: [nums[0]+1, nums[1]+1, nums[2]+1, nums[3]+1],
          t: 0.20, E: 25e6,
        });
        continue;
      }
      if (blockMode === "loads" && nums.length >= 4) {
        // Sintaxis: nodeId FX FY FZ [MX MY MZ]
        m.loads.set(nums[0], [
          nums[1] ?? 0, nums[2] ?? 0, nums[3] ?? 0,
          nums[4] ?? 0, nums[5] ?? 0, nums[6] ?? 0,
        ]);
        continue;
      }
      if (blockMode === "springs" && nums.length >= 3) {
        // Sintaxis: nodeId dof_idx k (dof_idx 0=ux .. 5=rz, default 2=uz)
        m.springs.push({ node: nums[0], dof: nums[1], k: nums[2] });
        continue;
      }
    }
    // Bloque "supports" — sintaxis: "nodeId DOFs" (ej. "1 fixed")
    if (blockMode === "supports" && /^\d/.test(tokens[0])) {
      const nodeId = parseInt(tokens[0], 10);
      const spec = tokens.slice(1).join(" ");
      m.supports.set(nodeId, parseSupportSpec(spec));
      continue;
    }
    // Si la linea no encaja con bloque, salimos del modo bloque y la procesamos
    // como comando explicito (compatibilidad atras).
    if (blockMode && !/^[\-\d]/.test(tokens[0])) blockMode = null;
    try {
      switch (cmd) {
        case "node":
        case "n": {
          const id = parseInt(tokens[1], 10);
          const x = parseFloat(tokens[2]);
          const y = parseFloat(tokens[3]);
          const z = parseFloat(tokens[4]);
          if (!isFinite(id) || !isFinite(x) || !isFinite(y) || !isFinite(z)) {
            m.errors.push(`L${lineNo+1}: node mal formado: ${raw}`);
          } else m.nodes.set(id, [x, y, z]);
          break;
        }
        case "frame":
        case "beam":
        case "column":
        case "f": {
          const id = parseInt(tokens[1], 10);
          const nI = parseInt(tokens[2], 10);
          const nJ = parseInt(tokens[3], 10);
          const E = parseFloat(tokens[4] ?? "25e6");
          const A = parseFloat(tokens[5] ?? "0.16");
          const I = parseFloat(tokens[6] ?? "0.001");
          // Tokens opcionales: una sola I solo sirve para secciones simétricas.
          // Un perfil de acero (2L en cajón: Ix/Iy = 15×) necesita las dos, y
          // el acero no tiene ν=0.2 ni ρ=2.45. Si no vienen, se comporta como
          // antes — los .heks viejos siguen leyéndose igual.
          const Iy = tokens[7] !== undefined ? parseFloat(tokens[7]) : undefined;
          const J = tokens[8] !== undefined ? parseFloat(tokens[8]) : undefined;
          const nu = tokens[9] !== undefined ? parseFloat(tokens[9]) : undefined;
          const rho = tokens[10] !== undefined ? parseFloat(tokens[10]) : undefined;
          // Canto y ancho REALES de la seccion. No entran al calculo — Hekatan
          // resuelve con A, I y J — pero ETABS saca de ahi los BRAZOS de los
          // extremos (el tramo que queda dentro del nudo). Sin declararlos hay
          // que deducir un rectangulo equivalente de A e I, y para un perfil I
          // eso da otro canto: la VA-250 salia con 0.357 m en vez de 0.250, y
          // ETABS le ponia un brazo de 0.357. No cambia la rigidez (el factor
          // de zona rigida es 0 por defecto, medido) pero si donde se reportan
          // momentos y cortantes, o sea el diseno.
          const D = tokens[11] !== undefined ? parseFloat(tokens[11]) : undefined;
          const B = tokens[12] !== undefined ? parseFloat(tokens[12]) : undefined;
          // NOMBRE de la seccion, del comentario de la linea: `... # VA-250`.
          // No entra al calculo, pero sin el, el exportador de e2k no tiene con
          // que nombrar las secciones y las saca como S_G1..S_G7 — un modelo
          // reimportado en ETABS con secciones anonimas, imposible de casar
          // contra el original. El tokenizador no descarta el comentario
          // inline (solo salta las lineas que EMPIEZAN por #), asi que esta ahi.
          // El nombre ENTERO del comentario (16-oct-2026). Se tomaba solo la primera palabra: en el TACNA
          // «C ELE 1.0X1.0 M», «C ELE 1.00X1.40M», «C TEE…» salían TODAS como «C» y el .e2k les daba la misma
          // sección (23 columnas de 1.0×1.0 llegaban a ETABS como 1.0×1.4: UY del techo +7 %).
          // (el comentario ya viene cortado de la línea: `comentario`)
          const bad = [...malos(1, 4).filter((t) => !/^-?\d+$/.test(t)), ...malos(4, 13)];
          if (tokens.length < 4 || bad.length) { m.errors.push(`L${lineNo + 1}: frame mal formado (${tokens.length < 4 ? "faltan ID nI nJ" : "no es número: " + bad.join(", ")}): ${lines[lineNo].trim()}`); break; }
          let sec = comentario ? comentario : undefined;
          // y dos secciones DISTINTAS con el mismo nombre nunca se funden: la segunda lleva sufijo
          if (sec) {
            const firma = [E, A, I, Iy, J, nu, rho].map((v) => (v === undefined ? "-" : Number(v).toPrecision(6))).join("|");
            const vistos = (m as any).__firmasSec ??= new Map<string, string>();
            let nom = sec, k = 2;
            while (vistos.has(nom) && vistos.get(nom) !== firma) nom = `${sec} (${k++})`;
            vistos.set(nom, firma); sec = nom;
          }
          m.frames.push({ id, nI, nJ, E, A, I, Iy, J, nu, rho, D, B, sec });
          break;
        }
        // ── ANGULO LOCAL de una barra: `ang <frameID> <grados>` ──
        // Es el "local axis angle" de CSI: gira la seccion alrededor del eje de
        // la barra. Hace falta para las cerchas de cordon en C — con angulo 0 la
        // hendidura de la C mira fuera del plano de la cercha y el alma no
        // sujeta las diagonales 2L. Sin este comando no habia forma de decirlo
        // en un .heks y el e2k exportado salia con ANG 0 en todas las barras,
        // mientras el de ETABS llevaba 294 con ANG 90.
        // ── AREAS DE CORTANTE de una barra: `as <frameID> <As2> <As3>` ──
        // As2 resiste V2 (plano 1-2, el de I33) y As3 resiste V3 (plano 1-3,
        // el de I22), como en CSI. En m2. Un valor negativo = Bernoulli puro.
        case "cftc": {
          // cftc <frameID> <D> <t> <Ec> [nuC] [rhoC]   (m, kN/m2, t/m3) — tubo redondo relleno
          const fid = parseInt(tokens[1], 10);
          const D = parseFloat(tokens[2] ?? ""), t = parseFloat(tokens[3] ?? "");
          const Ec = parseFloat(tokens[4] ?? "25e6"), nuC = parseFloat(tokens[5] ?? "0.2"), rhoC = parseFloat(tokens[6] ?? "2.4");
          if (isFinite(fid) && D > 0 && t > 0 && t < D / 2 && Ec > 0)
            m.frameCftc.set(fid, { D, t, Ec, nuC: isFinite(nuC) ? nuC : 0.2, rhoC: isFinite(rhoC) && rhoC >= 0 ? rhoC : 2.4 });
          else m.errors.push(`cftc ${tokens[1]}: hace falta D t (m) y Ec (kN/m2), con t < D/2`);
          break;
        }
        case "isec":
        case "perfili": {
          // isec <frameID> <d> <bf> <tf> <tw> [t2b] [tfb]   (m) — perfil I de cotas libres
          const fid = parseInt(tokens[1], 10);
          const v = tokens.slice(2, 8).map((x) => parseFloat(x));
          const [d, bf, tf, tw] = v; const t2b = isFinite(v[4]) ? v[4] : bf, tfb = isFinite(v[5]) ? v[5] : tf;
          if (isFinite(fid) && d > 0 && bf > 0 && tf > 0 && tw > 0 && t2b > 0 && tfb > 0 && tf + tfb < d && tw < Math.min(bf, t2b))
            m.frameISec.set(fid, { d, bf, tf, tw, t2b, tfb });
          else m.errors.push(`isec ${tokens[1]}: hace falta d bf tf tw [t2b tfb] (m), con tf+tfb < d y tw < bf`);
          break;
        }
        case "tubo":
        case "tube": {
          // tubo <frameID> <b> <h> <tf> <tw>   (m) — tubo rectangular hueco de cotas libres
          const fid = parseInt(tokens[1], 10);
          const [b, h, tf, tw] = tokens.slice(2, 6).map((x) => parseFloat(x));
          if (isFinite(fid) && b > 0 && h > 0 && tf > 0 && tw > 0 && tw < b / 2 && tf < h / 2)
            m.frameTube.set(fid, { b, h, tf, tw });
          else m.errors.push(`tubo ${tokens[1]}: hace falta b h tf tw (m), con tw < b/2 y tf < h/2`);
          break;
        }
        case "canal":
        case "channel": {
          // canal <frameID> <d> <bf> <tf> <tw>   (m) — canal C de cotas libres (SAP2000 Channel)
          const fid = parseInt(tokens[1], 10);
          const [d, bf, tf, tw] = tokens.slice(2, 6).map((x) => parseFloat(x));
          if (isFinite(fid) && d > 0 && bf > 0 && tf > 0 && tw > 0 && 2 * tf < d && tw < bf)
            m.frameCanal.set(fid, { d, bf, tf, tw });
          else m.errors.push(`canal ${tokens[1]}: hace falta d bf tf tw (m), con 2·tf < d y tw < bf`);
          break;
        }
        case "dosl":
        case "2l": {
          // dosl <frameID> <d> <t2> <tf> <tw> <dis>   (m) — doble ángulo; t2 = ancho TOTAL, dis = separación
          const fid = parseInt(tokens[1], 10);
          const [d, t2, tf, tw, dis] = tokens.slice(2, 7).map((x) => parseFloat(x));
          const w = (t2 - (dis || 0)) / 2;
          if (isFinite(fid) && d > 0 && t2 > 0 && tf > 0 && tw > 0 && dis >= 0 && w > tw && tf < d)
            m.frameDosL.set(fid, { d, t2, tf, tw, dis });
          else m.errors.push(`dosl ${tokens[1]}: hace falta d t2 tf tw dis (m), con (t2 − dis)/2 > tw`);
          break;
        }
        case "cft": {
          // cft <frameID> <b> <h> <t> <Ec> [nuC] [rhoC]            (un espesor)
          // cft <frameID> <b> <h> <tf> <tw> <Ec> [nuC] [rhoC]      (TF paredes paralelas a b, TW paralelas a h)
          // (m, kN/m2, t/m3). Se distingue por el 5º número: un espesor (< 1 m) o el Ec (kN/m2).
          const fid = parseInt(tokens[1], 10);
          const v = tokens.slice(2).map((x) => parseFloat(x));
          const dosT = v.length >= 5 && v[3] < 1 && v[4] >= 1;
          const b = v[0], h = v[1], t = v[2], tw = dosT ? v[3] : v[2], o = dosT ? 4 : 3;
          const Ec = isFinite(v[o]) ? v[o] : 25e6, nuC = isFinite(v[o + 1]) ? v[o + 1] : 0.2, rhoC = isFinite(v[o + 2]) ? v[o + 2] : 2.4;
          if (isFinite(fid) && b > 0 && h > 0 && t > 0 && tw > 0 && tw < b / 2 && t < h / 2 && Ec > 0)
            m.frameCft.set(fid, { b, h, t, tw, Ec, nuC, rhoC: rhoC >= 0 ? rhoC : 2.4 });
          else m.errors.push(`cft ${tokens[1]}: hace falta b h t [tw] (m) y Ec (kN/m2), con tw < b/2 y t < h/2`);
          break;
        }
        case "as":
        case "shearareas": {
          const fid = parseInt(tokens[1], 10);
          const a2 = parseFloat(tokens[2] ?? "0");
          const a3 = parseFloat(tokens[3] ?? "0");
          if (isFinite(fid) && isFinite(a2) && isFinite(a3))
            m.frameShearAreas.set(fid, [a2, a3]);
          break;
        }
        // ── END RELEASES: `release <frameID> <12 banderas>` ──
        // El orden es el de ETABS: U1 U2 U3 R1 R2 R3 en el nudo I y los mismos
        // seis en el nudo J. Se admite tambien la palabra `pin` en un extremo,
        // que es lo de siempre: libera los tres momentos de ese lado.
        //
        //   release 17 0 0 0 0 1 1 0 0 0 0 1 1     (biarticulada)
        //   release 17 pin pin                      (lo mismo, corto)
        //   release 17 pin fix                      (rotula solo en I)
        case "release":
        case "rel": {
          const fid = parseInt(tokens[1], 10);
          const resto = tokens.slice(2).map((t) => t.toLowerCase());
          if (!isFinite(fid) || resto.length === 0) {
            m.errors.push(`release: se esperaba "release frameID <12 bits> | pin fix"`);
            break;
          }
          const v = new Array<boolean>(12).fill(false);
          if (resto.length === 2 && resto.every((t) => /^(pin|fix|libre|rigido)$/.test(t))) {
            // extremo articulado = los TRES momentos sueltos (R1,R2,R3 no: la
            // torsion se deja tomada, como hace ETABS con "Moment 22/33")
            resto.forEach((t, lado) => {
              if (t === "pin" || t === "libre") {
                v[lado * 6 + 4] = true;   // M2
                v[lado * 6 + 5] = true;   // M3
              }
            });
          } else {
            const bits = resto.filter((t) => t === "0" || t === "1");
            if (bits.length !== 12) {
              m.errors.push(`release ${fid}: hacen falta 12 banderas (U1 U2 U3 R1 R2 R3 en I y en J), llegaron ${bits.length}`);
              break;
            }
            for (let i = 0; i < 12; i++) v[i] = bits[i] === "1";
          }
          if (v.some(Boolean)) m.frameReleases.set(fid, v);
          break;
        }
        // ── PESO PROPIO: `selfweight [mult]` ──
        // El patron `Dead` de ETABS (selfweight x 1). Hekatan NUNCA lo aplicaba
        // en el estatico: habia que meterlo a mano en las cargas, y en el
        // galpon directamente no estaba (faltaban 385.5 kN de acero mas la
        // losa). Las VIGAS con `endoffset` pesan por su LUZ LIBRE, como ETABS.
        case "hex":
        case "solid":
        case "h8": {
          // hex <ID> <n1..n8> [E] [nu] [rho]   — orden del H8 de Hekatan (0-3 abajo antihorario, 4-7 arriba)
          const id = parseInt(tokens[1], 10);
          const pts = tokens.slice(2, 10).map(x => parseInt(x, 10));
          if (!isFinite(id) || pts.length !== 8 || pts.some(x => !isFinite(x))) { m.errors.push(`hex ${tokens[1]}: hacen falta 8 nudos`); break; }
          m.solids.push({ id, pts, E: parseFloat(tokens[10] ?? "25e6"), nu: parseFloat(tokens[11] ?? "0.2"), rho: parseFloat(tokens[12] ?? "2.45") });
          break;
        }
        // ── BLOQUE DE SÓLIDOS (como «Solid Models › Block» de SAP2000), 24-nov-2026 ──
        // bloque ID x0 y0 z0 LX LY H nx ny nz [E] [nu] [rho] [base=fijo|libre] [lados=articulado|rodillo|libre]
        //   (x0, y0, z0) = esquina de abajo; nudos nuevos a partir del mayor ID que ya haya.
        //   base fija por defecto; lados: articulado = Ux Uy Uz (el libro de Serquén), rodillo = solo la normal.
        // bloquecarga ID x1 y1 x2 y2 q [PATRON]   presión q (> 0 hacia abajo) en la cara de arriba, en los cubos
        //   cuyo centro cae en [x1,x2]×[y1,y2]; q·A/4 a cada nudo (vector consistente del H8 con q uniforme).
        // bloquepunto ID x y P [PATRON]          fuerza P (> 0 hacia abajo) en el nudo de arriba más cercano a (x, y).
        case "bloque":
        case "solidblock": {
          const id = tokens[1];
          const v = tokens.slice(2, 11).map(parseFloat);
          if (!id || v.length < 9 || v.some(x => !isFinite(x)) || v.slice(6).some(x => x < 1)) { m.errors.push(`bloque: uso bloque ID x0 y0 z0 LX LY H nx ny nz [E nu rho] [base=fijo] [lados=articulado]`); break; }
          const [x0, y0, z0, LX, LY, H] = v; const [nx, ny, nz] = v.slice(6, 9).map(x => Math.round(x));
          const resto = tokens.slice(11);
          const nums = resto.filter(t => !t.includes("=")).map(parseFloat).filter(isFinite);
          const opt = Object.fromEntries(resto.filter(t => t.includes("=")).map(t => t.toLowerCase().split("=")));
          const E = nums[0] ?? 25e6, nu = nums[1] ?? 0.2, rho = nums[2] ?? 0;
          let base = 0; for (const k of m.nodes.keys()) if (k > base) base = k;
          let sid = 0; for (const s of m.solids) if (s.id > sid) sid = s.id;
          const nid = (i: number, j: number, k: number) => base + 1 + (k * (ny + 1) + j) * (nx + 1) + i;
          for (let k = 0; k <= nz; k++) for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++)
            m.nodes.set(nid(i, j, k), [x0 + LX * i / nx, y0 + LY * j / ny, z0 + H * k / nz]);
          for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++)
            m.solids.push({ id: ++sid, pts: [nid(i, j, k), nid(i + 1, j, k), nid(i + 1, j + 1, k), nid(i, j + 1, k),
              nid(i, j, k + 1), nid(i + 1, j, k + 1), nid(i + 1, j + 1, k + 1), nid(i, j + 1, k + 1)], E, nu, rho });
          const baseFija = (opt.base ?? "fijo") !== "libre";
          const lados = opt.lados ?? "articulado";
          for (let k = 0; k <= nz; k++) for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) {
            const n = nid(i, j, k), enX = i === 0 || i === nx, enY = j === 0 || j === ny;
            if (k === 0 && baseFija) { m.supports.set(n, [true, true, true, false, false, false]); continue; }
            if (!(enX || enY) || lados === "libre") continue;
            if (lados === "rodillo") m.supports.set(n, [enX, enY, false, false, false, false]);
            else m.supports.set(n, [true, true, true, false, false, false]);
          }
          ((m as any).__bloques ??= new Map()).set(id, { nid, x0, y0, z0, LX, LY, H, nx, ny, nz });
          break;
        }
        // bloqueviga ID x1 y1 x2 y2 E A I22 I33 J nu [As2 As3] [w PATRON]
        //   viga recta sobre la cara de ARRIBA del bloque, de (x1,y1) a (x2,y2) (paralela a x o a y), partida en
        //   CADA nudo de la malla que toca (el «Auto Mesh at Intermediate Joints» de SAP2000); w (> 0 hacia abajo)
        //   es carga repartida en ese patrón. Las inercias en el orden del `frame` del .heks (I22 y luego I33).
        case "bloqueviga": {
          const b = (m as any).__bloques?.get(tokens[1]);
          if (!b) { m.errors.push(`bloqueviga ${tokens[1]}: no hay un bloque con ese ID`); break; }
          const v = tokens.slice(2).filter(t => !isNaN(parseFloat(t))).map(parseFloat);
          const pat = tokens.slice(2).find(t => isNaN(parseFloat(t)));
          if (v.length < 10) { m.errors.push(`bloqueviga: uso bloqueviga ID x1 y1 x2 y2 E A I22 I33 J nu [As2 As3] [w PATRON]`); break; }
          const [x1, y1, x2, y2, E, A, I22, I33, J, nu] = v;
          const As2 = v[10], As3 = v[11], w = v.length >= 13 ? v[12] : 0;
          const dx = b.LX / b.nx, dy = b.LY / b.ny;
          const ii = (x: number) => Math.round((x - b.x0) / dx), jj = (y: number) => Math.round((y - b.y0) / dy);
          const [i1, j1, i2, j2] = [ii(x1), jj(y1), ii(x2), jj(y2)];
          if (i1 !== i2 && j1 !== j2) { m.errors.push(`bloqueviga: la viga va paralela a x o a y`); break; }
          const n = Math.max(Math.abs(i2 - i1), Math.abs(j2 - j1)), si = Math.sign(i2 - i1), sj = Math.sign(j2 - j1);
          let fid = 0; for (const f of m.frames) if (f.id > fid) fid = f.id;
          for (let t = 0; t < n; t++) {
            const id = ++fid;
            m.frames.push({ id, nI: b.nid(i1 + si * t, j1 + sj * t, b.nz), nJ: b.nid(i1 + si * (t + 1), j1 + sj * (t + 1), b.nz),
              E, A, I: I22, Iy: I33, J, nu, rho: 0, sec: "viga del bloque" } as any);
            if (isFinite(As2) && isFinite(As3)) m.frameShearAreas.set(id, [As2, As3]);
            if (w) {
              const destinoFL = !pat || /^dead$/i.test(pat) ? m.frameLoads
                : (m.frameLoadsPat.get(pat) ?? (m.frameLoadsPat.set(pat, new Map()), m.frameLoadsPat.get(pat)!));
              destinoFL.set(id, [0, 0, -w]);
            }
          }
          break;
        }
        case "bloquecarga":
        case "bloquepunto": {
          const b = (m as any).__bloques?.get(tokens[1]);
          if (!b) { m.errors.push(`${cmd} ${tokens[1]}: no hay un bloque con ese ID (va DESPUÉS de «bloque»)`); break; }
          const esCarga = cmd === "bloquecarga";
          const v = tokens.slice(2, esCarga ? 7 : 5).map(parseFloat);
          if (v.some(x => !isFinite(x))) { m.errors.push(`${cmd}: faltan números`); break; }
          const pat = tokens[esCarga ? 7 : 5] ?? "Dead";
          const destino = /^dead$/i.test(pat) ? m.loads : (m.loadsPat.get(pat) ?? (m.loadsPat.set(pat, new Map()), m.loadsPat.get(pat)!));
          const sumar = (n: number, fz: number) => { const a = destino.get(n) ?? [0, 0, 0, 0, 0, 0]; a[2] += fz; destino.set(n, a as any); };
          const dx = b.LX / b.nx, dy = b.LY / b.ny;
          if (esCarga) {
            const [x1, y1, x2, y2, q] = v; let caras = 0;
            for (let j = 0; j < b.ny; j++) for (let i = 0; i < b.nx; i++) {
              const cx = b.x0 + dx * (i + 0.5), cy = b.y0 + dy * (j + 0.5);
              if (cx < Math.min(x1, x2) || cx > Math.max(x1, x2) || cy < Math.min(y1, y2) || cy > Math.max(y1, y2)) continue;
              caras++;
              for (const [ii, jj] of [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]]) sumar(b.nid(ii, jj, b.nz), -q * dx * dy / 4);
            }
            if (!caras) m.errors.push(`bloquecarga ${tokens[1]}: ningún cubo tiene el centro dentro del rectángulo`);
          } else {
            const [x, y, P] = v;
            const i = Math.max(0, Math.min(b.nx, Math.round((x - b.x0) / dx))), j = Math.max(0, Math.min(b.ny, Math.round((y - b.y0) / dy)));
            sumar(b.nid(i, j, b.nz), -P);
          }
          break;
        }
        case "incompatible": {
          const v = (tokens[1] ?? "1").toLowerCase();
          m.solidIncompatible = !(v === "0" || v === "no" || v === "off" || v === "false");
          break;
        }
        case "torsion":
        case "jmod": {
          const v = (tokens[1] ?? "safe").toLowerCase();
          const f = v === "safe" ? 0.1 : parseFloat(v);
          m.torsionFactor = isFinite(f) && f > 0 ? f : 1;
          break;
        }
        // decksec <shellID> tc hr wrt wrb sr [w kN/m²]
        case "decksec": {
          const id = parseInt(tokens[1], 10);
          const v = tokens.slice(2).map(parseFloat);
          if (!isFinite(id) || v.length < 5 || v.slice(0, 5).some(x => !isFinite(x) || x < 0) || !(v[0] > 0)) {
            m.errors.push(`decksec ${tokens[1]}: se esperaba ID tc hr wrt wrb sr [w]`);
            break;
          }
          m.deckSecs.set(id, { tc: v[0], hr: v[1], wrt: v[2], wrb: v[3], sr: v[4], w: isFinite(v[5]) ? v[5] : 0 });
          break;
        }
        case "deck":
        case "deckmode": {
          const v = (tokens[1] ?? "etabs").toLowerCase();
          if (/^(sinpartir|nosplit|suelto)$/.test(v)) { m.deckSinPartir = true; break; }   // solo una opcion; no enciende ni apaga el deck
          if (tokens.slice(2).some(t => /^(sinpartir|nosplit|suelto)$/i.test(t))) m.deckSinPartir = true;
          m.deckEtabs = v === "etabs" || v === "1" || v === "on" || v === "si";
          m.deckOneWay = tokens.slice(2).some(t => /^(oneway|1way|unidireccional)$/i.test(t));
          break;
        }
        // areaspring <shellID> <ks kN/m3> [nodal]
        // Los cuatro nombres valen, y en los DOS motores: hasta el 8-sep-2026 el TS solo entendia
        // `areaspring` y el Python solo `springarea`, asi que el MISMO .heks no se leia igual.
        case "areaspring":
        case "winkler":
        case "springarea":
        case "winklerarea": {
          const id = parseInt(tokens[1], 10);
          const ks = parseFloat(tokens[2] ?? "0");
          const nodal = tokens.slice(3).some(t => /^(nodal|lumped|sap|etabs)$/i.test(t));
          // `compresion` (o compression / compressiononly): el terreno no tira, como el «Compression
          // Only» de SAFE/SAP2000. El SOLVER de la CLI es lineal (no lo aplica); viaja a los exportadores.
          const comp = tokens.slice(3).some(t => /^(compresion|compression|compressiononly|solocompresion)$/i.test(t));
          if (isFinite(id) && isFinite(ks) && ks !== 0) m.areaSprings.push({ id, ks, nodal, comp });
          else m.errors.push(`areaspring: uso areaspring <shellID> <ks> [nodal]`);
          break;
        }
        // edge etabs | edge none : nudos colgados en aristas de cascara atados (Hermite) o sueltos
        case "edge":
        case "edgeconstraint": {
          const v = (tokens[1] ?? "etabs").toLowerCase();
          m.edgeEtabs = v === "etabs" || v === "1" || v === "on" || v === "si" || v === "hermite";
          m.edgeLineal = v === "lineal" || v === "linear" || v === "safe" || v === "sap" || v === "linea";
          if (m.edgeLineal) m.edgeEtabs = true;
          m.edgeSoloFlexion = v === "muros" || v === "muro" || v === "walls";
          if (m.edgeSoloFlexion) m.edgeEtabs = true;
          break;
        }
        // bordeinterpolado [off] : union panel-arista por interpolacion lineal (edge constraint de ETABS/SAP2000), sin partir el paño
        case "bordeinterpolado":
        case "interpolado": {
          const v = (tokens[1] ?? "on").toLowerCase();
          m.bordeInterp = !["off", "no", "0", "false", "none"].includes(v);
          break;
        }
        // alabeo [on|off] : enlace rigido nudo real <-> plano medio en las cascaras Q4 alabeadas (MacNeal 1978)
        case "alabeo":
        case "warp": {
          const v = (tokens[1] ?? "on").toLowerCase();
          m.shellWarp = !["off", "no", "0", "false", "none"].includes(v);
          break;
        }
        // automesh [tam_m | off]   — 1.25 m es el defecto de ETABS
        case "automesh":
        case "automallado": {
          const v = (tokens[1] ?? "1.25").toLowerCase();
          if (v === "off" || v === "no" || v === "0") { m.autoMesh = 0; break; }
          const f = parseFloat(v);
          m.autoMesh = isFinite(f) && f > 0 ? f : 1.25;
          if (tokens.slice(2).some((t) => /^(noinclinados|noinclined)$/i.test(t))) m.autoMeshNoInclinados = true;
          break;
        }
        // arco nI nJ X Y Z : el borde nI-nJ es el arco circular que pasa por (X,Y,Z) (interpolación transfinita)
        case "arco": {
          const a = parseInt(tokens[1], 10), b = parseInt(tokens[2], 10);
          const M = [3, 4, 5].map((k) => parseFloat(tokens[k])) as [number, number, number];
          if (!isFinite(a) || !isFinite(b) || M.some((x) => !isFinite(x))) { m.errors.push("arco: uso arco nI nJ X Y Z"); break; }
          m.bordesCurvos.set(a + "-" + b, { arco: M });
          break;
        }
        // borde nI nJ k1 [k2 ...] : el borde nI-nJ pasa por esos nudos ya existentes (polilínea del CAD)
        case "borde": {
          const ids = tokens.slice(1).map((t) => parseInt(t, 10)).filter((x) => isFinite(x));
          if (ids.length < 3) { m.errors.push("borde: uso borde nI nJ k1 [k2 ...]"); break; }
          m.bordesCurvos.set(ids[0] + "-" + ids[1], { nudos: ids.slice(2) });
          break;
        }
        // area ID t E n1 n2 ... nk : paño poligonal (se pavimenta en cuadriláteros al mallar)
        case "area": {
          const id = parseInt(tokens[1], 10), t = parseFloat(tokens[2]), E = parseFloat(tokens[3]);
          const pts = tokens.slice(4).map((x) => parseInt(x, 10)).filter((x) => isFinite(x));
          if (!isFinite(id) || !(t > 0) || !(E > 0) || pts.length < 3) { m.errors.push("area: uso area ID t E n1 n2 n3 [...]"); break; }
          m.areasPoligonales.push({ id, t, E, pts, huecos: [] });
          break;
        }
        // hueco areaID n1 n2 ... : hueco del `area`
        case "hueco": {
          const id = parseInt(tokens[1], 10);
          const pts = tokens.slice(2).map((x) => parseInt(x, 10)).filter((x) => isFinite(x));
          const ar = m.areasPoligonales.find((q) => q.id === id);
          if (!ar || pts.length < 3) { m.errors.push("hueco: uso hueco areaID n1 n2 n3 [...] (el area va antes)"); break; }
          ar.huecos.push(pts);
          break;
        }
        // apoyoborde areaID DOFs : apoya cada nudo del contorno del `area`, después de mallar
        case "apoyoborde": {
          const id = parseInt(tokens[1], 10);
          if (!isFinite(id)) { m.errors.push("apoyoborde: uso apoyoborde areaID DOFs"); break; }
          m.apoyosBorde.push({ area: id, spec: tokens.slice(2).join(" ") || "pinned" });
          break;
        }
        case "comportamiento":
        case "semantica":
        case "behavior": {
          const v = (tokens[1] ?? "").toLowerCase();
          if (v === "etabs") m.comportamiento = "etabs";
          else if (v === "sap" || v === "sap2000") m.comportamiento = "sap2000";
          else if (v === "safe") m.comportamiento = "safe";
          else m.errors.push("comportamiento: uso comportamiento etabs | sap2000 | safe");
          break;
        }
        case "concretol": {
          const id = parseInt(tokens[1], 10), v = tokens.slice(2, 7).map(Number);
          if (!isFinite(id) || v.length < 5 || v.some((x) => !isFinite(x) || x <= 0)) { m.errors.push("concretol: uso concretol id D B TF TW TWB ala m2 m3 [tipo ct cb]"); break; }
          (m.frameConcretoL ??= new Map()).set(id, { D: v[0], B: v[1], TF: v[2], TW: v[3], TWB: v[4], sinAla: tokens[7] === "1", m2: tokens[8] === "1", m3: tokens[9] === "1",
            ...(tokens[10] ? { tipo: tokens[10], ct: parseFloat(tokens[11] ?? "0") || 0, cb: parseFloat(tokens[12] ?? "0") || 0 } : {}) });
          break;
        }
        case "tipoarea": {
          const id = parseInt(tokens[1], 10), tp = (tokens[2] ?? "").toUpperCase();
          if (isFinite(id) && (tp === "PANEL" || tp === "FLOOR")) (m.tipoArea ??= new Map()).set(id, tp);
          else m.errors.push("tipoarea: uso tipoarea id PANEL|FLOOR");
          break;
        }
        case "e2klinea": {
          const id = parseInt(tokens[1], 10);
          if (isFinite(id)) (m.e2kLinea ??= new Map()).set(id, raw.split(/\s+/).slice(2).join(" "));
          break;
        }
        case "e2kcaso":
        case "e2kcombo":
        case "e2kmasa":
        case "e2kfunc": {
          const p = (m.e2kPaso ??= { casos: [], combos: [], funcs: [] });
          const resto = raw.slice(tokens[0].length).trim();
          (cmd === "e2kcaso" ? p.casos : cmd === "e2kcombo" ? p.combos : cmd === "e2kmasa" ? (p.masa ??= []) : p.funcs).push(resto);
          break;
        }
        case "unionmuro": {
          const v = (tokens[1] ?? "barras").toLowerCase();
          m.unionMuroBarras = v === "barras" || v === "1" || v === "si";
          break;
        }
        case "origen": {
          const v = (tokens[1] ?? "").toLowerCase();
          m.origen = v === "etabs" ? "etabs" : v === "sap" || v === "sap2000" ? "sap2000" : v === "safe" ? "safe" : undefined;
          if (!m.origen) m.errors.push("origen: uso origen etabs | sap2000 | safe");
          break;
        }
        case "meshcross":
        case "meshatintersections": {
          const v = (tokens[1] ?? "1").toLowerCase();
          m.meshCross = !(v === "0" || v === "no" || v === "off" || v === "false");
          break;
        }
        case "etabsjoint":
        case "etabswalljoint": {
          // etabsjoint [0|1] -> la penalizacion viga-muro de ETABS (ver data-model.ts)
          const v = (tokens[1] ?? "1").toLowerCase();
          m.etabsWallJoint = !(v === "0" || v === "no" || v === "off" || v === "false");
          break;
        }
        case "selfweight":
        case "peso":
        case "sw": {
          const v = parseFloat(tokens[1] ?? "1");
          m.selfWeight = isFinite(v) ? v : 1;
          break;
        }
        // ── END LENGTH OFFSETS de CSI: `endoffset <frameID> <offI> <offJ> [rz]` ──
        // `rz` es el rigid-zone factor (0-1). ETABS lo trae en 0 por defecto, y
        // con 0 el brazo NO rigidiza: solo descuenta el peso propio de las
        // VIGAS (luz libre) y mueve la estacion de reporte de los esfuerzos.
        //
        //   endoffset 17 0.20 0.20        (brazos de 20 cm, flexibles)
        //   endoffset 17 0.20 0.20 1.0    (y rigidos de verdad)
        // ── FACTOR DE ZONA RÍGIDA de todo el modelo: `rigidzone <f>` | `rigidzone off` ──
        //   rigidzone 0     como ETABS por defecto: los brazos NO rigidizan (solo peso y estación)
        //   rigidzone 0.5   la mitad de cada brazo es rígida
        //   rigidzone 1     brazos rígidos enteros
        //   rigidzone off   sin brazos, como SAP2000: las barras van de nudo a nudo
        // Manda sobre el `rz` de cada `endoffset`, esté escrita antes o después.
        case "rigidzone":
        case "zonarigida": {
          const v = (tokens[1] ?? "").toLowerCase();
          if (["off", "no", "none", "ninguno", "sap", "sap2000"].includes(v)) m.rigidZone = "off";
          else if (["auto", "automatico", "automatic", "etabs"].includes(v)) {
            const f = parseFloat(tokens[2] ?? "0");
            if (isFinite(f) && f >= 0 && f <= 1) m.rigidZoneAuto = f;
            else m.errors.push(`rigidzone auto: el factor va entre 0 y 1 (rigidzone auto 0.5)`);
          } else {
            const f = parseFloat(v);
            if (isFinite(f) && f >= 0 && f <= 1) m.rigidZone = f;
            else m.errors.push(`rigidzone: se esperaba un factor entre 0 y 1, u "off" (sin brazos)`);
          }
          break;
        }
        case "endoffset":
        case "offset":
        case "lengthoff": {
          const fid = parseInt(tokens[1], 10);
          const oI = parseFloat(tokens[2] ?? "0");
          const oJ = parseFloat(tokens[3] ?? "0");
          const rz = parseFloat(tokens[4] ?? "0");
          if (!isFinite(fid) || !isFinite(oI) || !isFinite(oJ)) {
            m.errors.push(`endoffset: se esperaba "endoffset frameID offI offJ [rz]"`);
            break;
          }
          m.frameEndOffsets.set(fid, [oI, oJ, isFinite(rz) ? rz : 0]);
          break;
        }
        case "ang":
        case "localaxis": {
          const fid = parseInt(tokens[1], 10);
          const g = parseFloat(tokens[2] ?? "0");
          if (isFinite(fid) && isFinite(g)) m.frameAngles.set(fid, g);
          break;
        }
        case "shell":
        case "plate":
        case "s": {
          const id = parseInt(tokens[1], 10);
          const pts = [
            parseInt(tokens[2], 10),
            parseInt(tokens[3], 10),
            parseInt(tokens[4], 10),
            parseInt(tokens[5], 10),
          ];
          const t = parseFloat(tokens[6] ?? "0.20");
          const E = parseFloat(tokens[7] ?? "25e6");
          // token opcional 9: densidad. Sin el, hormigon macizo (2.45 t/m3).
          // Hace falta para el DECK colaborante, que a igual canto pesa menos
          // que una losa maciza porque su hormigon son loseta + nervios.
          const rhoTok = tokens[9] !== undefined ? parseFloat(tokens[9]) : undefined;
          const rho = rhoTok !== undefined && isFinite(rhoTok) ? rhoTok : undefined;
          { const bad = malos(1, 10); if (tokens.length < 6 || bad.length) { m.errors.push(`L${lineNo + 1}: shell mal formado (${tokens.length < 6 ? "faltan ID n1 n2 n3 n4" : "no es número: " + bad.join(", ")}): ${lines[lineNo].trim()}`); break; } }
          m.shells.push({ id, pts, t, E, rho });
          // token opcional 8: carga de superficie del propio shell
          if (tokens[8] !== undefined) {
            const q = parseFloat(tokens[8]);
            if (isFinite(q) && q !== 0) m.shellLoads.set(id, q);
          }
          break;
        }
        // ── cascara TRIANGULAR: tri ID n1 n2 n3 t E [q] [rho] ──
        // Hace falta para resolver la malla GENERAL de ETABS (Quad_Build mete triangulos
        // entre los cuadrilateros). El motor ya ensambla la cascara de 3 nudos.
        case "tri": {
          const id = parseInt(tokens[1], 10);
          const pts = [parseInt(tokens[2], 10), parseInt(tokens[3], 10), parseInt(tokens[4], 10)];
          const t = parseFloat(tokens[5] ?? "0.20");
          const E = parseFloat(tokens[6] ?? "25e6");
          const rhoTok = tokens[8] !== undefined ? parseFloat(tokens[8]) : undefined;
          const rho = rhoTok !== undefined && isFinite(rhoTok) ? rhoTok : undefined;
          m.shells.push({ id, pts, t, E, rho });
          if (tokens[7] !== undefined) {
            const q = parseFloat(tokens[7]);
            if (isFinite(q) && q !== 0) m.shellLoads.set(id, q);
          }
          break;
        }
        // ── carga de SUPERFICIE sobre un area: areaload shellID q ──
        // q en kN/m2, positivo hacia +z. Antes solo existia `load` nodal, asi
        // que una losa habia que repartirla a mano entre sus nudos: eso ignora
        // la forma del area, los huecos y a quien le toca cargar.
        // shellmod ID mem bend  — modificadores de rigidez del shell
        // ── FORMULACION DE PLACA: `shelltype <shellID> thin|thick` ──
        // Es el ShellType de ETABS. `thin` = Kirchhoff (Shell-Thin), que
        // desprecia la deformacion por cortante; `thick` = Mindlin
        // (Shell-Thick), que la incluye. Son dos TEORIAS distintas y dan
        // resultados distintos: sin poder declararlo, un modelo importado de
        // ETABS con losas Shell-Thin entraba por el defecto de Hekatan, Mindlin,
        // y la losa salia mas rigida — medido en el peldaño 2 de la escalera,
        // 4 % menos de flecha en los nudos de losa y +1.1 % en el modo 1.
        case "shelltype":
        case "plateform": {
          // `shelltype 12 thin` o un RANGO `shelltype 12-480 thin` (las celdas de una losa mallada)
          const rango = (tokens[1] ?? "").match(/^(\d+)-(\d+)$/);
          const id = parseInt(tokens[1], 10);
          const hasta = rango ? parseInt(rango[2], 10) : id;
          const q = (tokens[2] ?? "").toLowerCase();
          if (!isFinite(id)) break;
          // Las palabras salen de la tabla única `FORMULACIONES_PLACA` (shared/formulacionesPlaca.ts,
          // 2-nov-2026): thick/mitc4 0 · thin/dkq/dke 1 · dkmq 3 · dse/wilson 4 · auricchio 5 · csi 8.
          // El 2 NO se ofrece: es la «Membrane» de los exportadores y en el solver es el MITC4.
          // 5 = Auricchio & Taylor: su carga de área consistente lleva momentos (ver abajo).
          const fp = formulacionPorPalabra(q);
          if (!fp) {
            m.errors.push(`shelltype ${id}: se esperaba ${FORMULACIONES_PLACA.map((f) => f.clave).join(", ")}`);
            break;
          }
          if (!fp.enWasm) {
            // con el WASM viejo caería en el MITC4 callando: mejor decirlo que dar otro número
            m.errors.push(`shelltype ${id} ${q}: «${fp.nombre}» aún no está en el WASM (falta build_wasm.sh)`);
            break;
          }
          const v = fp.pf;
          for (let k = id; k <= hasta; k++) m.shellTypes.set(k, v);
          break;
        }
        case "shelldrill": {
          // `shelldrill 12 13 [escala]` · rango `12-480` · `todos`: tipo de drilling/membrana del solver (drillingTypes):
          // 0 penalización 1e-6 · 1 resorte débil · 2 Hughes-Brezzi · 3..11 ITW (varias recetas) · 13 defecto (ITW 2×2 + proyección) · 14 ITW 1990 publicado.
          // `escala` = γ/μ (ITW) o α (Hughes-Brezzi). Sin esta palabra todo shell usa el 13.
          const rango = (tokens[1] ?? "").match(/^(\d+)-(\d+)$/);
          const todos = /^(todos|all)$/i.test(tokens[1] ?? "");
          const id = parseInt(tokens[1], 10), hasta = rango ? parseInt(rango[2], 10) : id;
          const tipo = parseInt(tokens[2], 10), esc = tokens[3] !== undefined ? parseFloat(tokens[3]) : undefined;
          if ((!todos && !isFinite(id)) || !isFinite(tipo) || tipo < 0 || tipo > 14) { m.errors.push(`shelldrill: se esperaba "shelldrill ID|a-b|todos tipo(0-14) [escala]"`); break; }
          const v = { tipo, escala: esc !== undefined && isFinite(esc) ? esc : undefined };
          if (todos) m.shellDrillTodos = v; else for (let k = id; k <= hasta; k++) m.shellDrill.set(k, v);
          break;
        }
        case "shellmod": {
          // Dos formas:
          //   shellmod ID membrana flexion                       (escalar)
          //   shellmod ID f11 f22 f12 m11 m22 m12 v13 v23        (direccional)
          const id = parseInt(tokens[1], 10);
          if (!isFinite(id)) break;
          const vals = tokens.slice(2).map(parseFloat);
          if (vals.length >= 8) {
            m.shellModsDir.set(id, vals.slice(0, 8).map(v => isFinite(v) ? v : 1));
          } else {
            const mm = vals[0], bb = vals[1];
            m.shellMods.set(id, [isFinite(mm) ? mm : 1, isFinite(bb) ? bb : 1]);
          }
          break;
        }
        case "areaobj": {
          // areaobj ID n1 n2 n3 n4 desdeShell hastaShell
          const v = tokens.slice(1).map(t => parseInt(t, 10));
          if (v.length < 7 || v.some(x => !isFinite(x))) {
            m.errors.push(`areaobj: se esperaba "areaobj ID n1 n2 n3 n4 desdeShell hastaShell"`);
            break;
          }
          const [id, a1, a2, a3, a4, desde, hasta] = v;
          const cells: number[] = [];
          for (let k = desde; k <= hasta; k++) cells.push(k);
          m.areaObjs.push({ id, pts: [a1, a2, a3, a4], cells });
          break;
        }
        case "shellang": {
          // shellang ID grados — angulo del eje local 1 (como SetLocalAxes de ETABS)
          // OJO: `ang` NO es alias de esto. Lo fue, y al añadirse `ang` para el
          // angulo local de BARRA (mas arriba en este mismo switch) el alias
          // quedo inalcanzable — el primer `case` gana. Se quita para que no
          // parezca que sigue existiendo: el angulo de cascara es `shellang`.
          const id = parseInt(tokens[1], 10);
          const deg = parseFloat(tokens[2]);
          if (!isFinite(id) || !isFinite(deg)) {
            m.errors.push(`shellang: se esperaba "shellang shellID grados"`);
            break;
          }
          m.shellAngles.set(id, deg);
          break;
        }
        case "areaload":
        case "qarea": {
          const id = parseInt(tokens[1], 10);
          const q = parseFloat(tokens[2]);
          if (!isFinite(id) || !isFinite(q)) {
            m.errors.push(`areaload: se esperaba "areaload shellID q"`);
            break;
          }
          m.shellLoads.set(id, q);
          break;
        }
        case "support":
        case "fix": {
          const nodeId = parseInt(tokens[1], 10);
          // comentario al final de la linea (`support 52 1 1 0 0 0 0   # 1`): fuera. Con el comentario
          // dentro, "1 1 0 0 0 0 # 1" no era un patron de bits y el apoyo salia LIBRE en los 6 GDL
          // sin aviso (radier MOD_002, 18-sep-2026: Ux = 7 km en la app, deformada fuera de pantalla).
          const iCom = tokens.findIndex((t, k) => k >= 2 && t.startsWith("#"));   // «#1» pegado (sin espacio antes no es comentario de línea)
          const spec = tokens.slice(2, iCom < 0 ? undefined : iCom).join(" ");
          m.supports.set(nodeId, parseSupportSpec(spec));
          break;
        }
        // grounddisp nodeID ux uy uz rx ry rz — desplazamiento IMPUESTO (el «Ground Displacement» de SAP2000,
        // JOINT LOADS - GROUND DISPLACEMENT). Solo actúa en los GDL que `support` restringe, como SAP2000.
        // Giros mano derecha: rx = +dw/dy, ry = -dw/dx. Se resuelve en hekatan-fem/deformCpp.ts (30-nov-2026).
        case "grounddisp":
        case "dispimp": {
          const nodeId = parseInt(tokens[1], 10);
          const v = [2, 3, 4, 5, 6, 7].map((k) => parseFloat(tokens[k] ?? "0") || 0) as [number, number, number, number, number, number];
          if (!isFinite(nodeId)) { m.errors.push("grounddisp: uso grounddisp <nudo> ux uy uz rx ry rz"); break; }
          m.groundDisp.set(nodeId, v);
          break;
        }
        case "load":
        case "l": {
          const nodeId = parseInt(tokens[1], 10);
          const fx = parseFloat(tokens[2] ?? "0");
          const fy = parseFloat(tokens[3] ?? "0");
          const fz = parseFloat(tokens[4] ?? "0");
          const mx = parseFloat(tokens[5] ?? "0");
          const my = parseFloat(tokens[6] ?? "0");
          const mz = parseFloat(tokens[7] ?? "0");
          // 8º token opcional = PATRÓN (Dead, Live, Ex…). Sin él, Dead.
          const patL = tokens[8] && isNaN(parseFloat(tokens[8])) ? tokens[8] : "Dead";
          if (/^dead$/i.test(patL)) m.loads.set(nodeId, [fx, fy, fz, mx, my, mz]);
          else {
            if (!m.loadsPat.has(patL)) m.loadsPat.set(patL, new Map());
            m.loadsPat.get(patL)!.set(nodeId, [fx, fy, fz, mx, my, mz]);
          }
          break;
        }
        case "frameload":
        case "fl": {
          // frameload frameID wx wy wz [patrón]   (kN/m, ejes globales; sin patrón = Dead)
          const fid = parseInt(tokens[1], 10);
          const wx = parseFloat(tokens[2] ?? "0");
          const wy = parseFloat(tokens[3] ?? "0");
          const wz = parseFloat(tokens[4] ?? "0");
          const patF = tokens[5] && isNaN(parseFloat(tokens[5])) ? tokens[5] : "Dead";
          const destinoFL = /^dead$/i.test(patF) ? m.frameLoads
            : (m.frameLoadsPat.get(patF) ?? (m.frameLoadsPat.set(patF, new Map()), m.frameLoadsPat.get(patF)!));
          const ant = destinoFL.get(fid) ?? [0, 0, 0];
          destinoFL.set(fid, [ant[0] + wx, ant[1] + wy, ant[2] + wz]);
          break;
        }
        case "fixedend": {
          // fixedend frameID patron f1..f12  (12 valores globales: Fi(3) Mi(3) Fj(3) Mj(3); se SUMAN)
          const fid = parseInt(tokens[1], 10), pat = tokens[2] ?? "Dead";
          const v = tokens.slice(3, 15).map((t) => parseFloat(t));
          if (!isFinite(fid) || v.length < 12 || v.some((x) => !isFinite(x))) { m.errors.push(`fixedend: se esperan frameID patron y 12 valores`); break; }
          const mp = m.fixedEndPat.get(pat) ?? m.fixedEndPat.set(pat, new Map()).get(pat)!;
          const a = mp.get(fid) ?? new Array(12).fill(0);
          mp.set(fid, a.map((x, k) => x + v[k]));
          break;
        }
        case "spring": {
          const nodeId = parseInt(tokens[1], 10);
          const dofName = (tokens[2] ?? "uz").toLowerCase();
          const dof = DOF_NAMES[dofName] ?? 2;
          const k = parseFloat(tokens[3] ?? "1000");
          const comp = tokens.slice(4).some(t => /^(compresion|compression|compressiononly|solocompresion)$/i.test(t));
          // `traccion` (tension / tensiononly / hook): perno de anclaje, solo tira (u > 0)
          const trac = !comp && tokens.slice(4).some(t => /^(traccion|tension|tensiononly|solotraccion|hook)$/i.test(t));
          m.springs.push({ node: nodeId, dof, k, ...(comp ? { comp: true } : {}), ...(trac ? { trac: true } : {}) });
          break;
        }
        // shellnu <id|a-b> <nu>  — Poisson de las cascaras (defecto 0.2; acero 0.3)
        case "shellnu":
        case "poisson": {
          const rango = (tokens[1] ?? "").match(/^(\d+)-(\d+)$/);
          const id = parseInt(tokens[1], 10), hasta = rango ? parseInt(rango[2], 10) : id;
          const nu = parseFloat(tokens[2] ?? "");
          if (!isFinite(id) || !isFinite(nu) || nu <= -1 || nu >= 0.5) { m.errors.push("shellnu: uso shellnu <id|a-b> <nu>"); break; }
          for (let k = id; k <= hasta; k++) m.shellNu.set(k, nu);
          break;
        }
        // diaph <nudo> <idDiafragma>  — diafragma rigido (ata Ux, Uy, Rz)
        case "diaph":
        case "diaphragm": {
          // diaph <nudo> <grupo>   ·   diaph grupo <G> <n1> <n2> …   (muchos nudos en una línea)
          if ((tokens[1] ?? "").toLowerCase() === "grupo") {
            const d = parseInt(tokens[2] ?? "1", 10);
            if (isFinite(d) && d > 0) for (const t of tokens.slice(3)) {
              const nId = parseInt(t, 10); if (isFinite(nId)) m.diaphragms.set(nId, d);
            }
            break;
          }
          const nodeId = parseInt(tokens[1], 10);
          const d = parseInt(tokens[2] ?? "1", 10);
          if (isFinite(nodeId) && isFinite(d) && d > 0) m.diaphragms.set(nodeId, d);
          break;
        }
        case "pisos":
        case "stories": {
          const z = tokens.slice(1).map(Number);
          if (z.length < 2 || z.some((v) => !isFinite(v))) { m.errors.push("pisos: uso pisos z1 z2 … (cotas en m)"); break; }
          m.pisosZ = z.sort((a, b) => a - b);
          break;
        }
        case "masssource":
        case "fuentemasa": {
          const fm = { elementos: true, lateral: false, lump: false, patrones: [] as Array<[string, number]> };
          for (let k = 1; k + 1 < tokens.length; k += 2) {
            const clave = tokens[k].toLowerCase(), v = parseFloat(tokens[k + 1]);
            if (!isFinite(v)) { m.errors.push(`masssource: «${tokens[k + 1]}» no es un número`); break; }
            if (clave === "elementos" || clave === "elements") fm.elementos = v !== 0;
            else if (clave === "lateral") fm.lateral = v !== 0;
            else if (clave === "lump") fm.lump = v !== 0;
            else fm.patrones.push([tokens[k], v]);
          }
          m.fuenteMasa = fm;
          break;
        }
        case "sismocoef": {
          const nombre = tokens[1], dir = (tokens[2] ?? "").toUpperCase(), C = parseFloat(tokens[3]), kk = parseFloat(tokens[4] ?? "1");
          if (!nombre || (dir !== "X" && dir !== "Y") || !isFinite(C)) { m.errors.push("sismocoef: uso sismocoef NOMBRE X|Y C k [ecc e] [signo +|-]"); break; }
          let ecc = 0, signo = 1;
          for (let k = 5; k + 1 < tokens.length; k += 2) {
            if (tokens[k].toLowerCase() === "ecc") ecc = parseFloat(tokens[k + 1]) || 0;
            if (tokens[k].toLowerCase() === "signo") signo = tokens[k + 1].startsWith("-") ? -1 : 1;
          }
          m.sismosCoef.push({ nombre, dir: dir === "X" ? 0 : 1, C, k: isFinite(kk) ? kk : 1, ecc, signo });
          break;
        }
        case "nocional":
        case "notional": {
          const f = parseFloat(tokens[3]), dir = (tokens[4] ?? "").toUpperCase();
          if (!tokens[1] || !tokens[2] || !isFinite(f) || (dir !== "X" && dir !== "Y")) { m.errors.push("nocional: uso nocional NOMBRE patronBase factor X|Y"); break; }
          m.nocionales.push({ nombre: tokens[1], base: tokens[2], factor: f, dir: dir === "X" ? 0 : 1 });
          break;
        }
        case "espectro": {
          const v = tokens.slice(3).map(Number);
          const am = parseFloat(tokens[2]);
          if (!tokens[1] || !isFinite(am) || v.length < 2 || v.some((x) => !isFinite(x))) { m.errors.push("espectro: uso espectro NOMBRE amort T1 Sa1 T2 Sa2 …"); break; }
          const T: number[] = [], Sa: number[] = [];
          for (let k = 0; k + 1 < v.length; k += 2) { T.push(v[k]); Sa.push(v[k + 1]); }
          m.espectros.set(tokens[1], { amort: am, T, Sa });
          break;
        }
        case "casors": {
          const dir = (tokens[2] ?? "").toUpperCase(), sf = parseFloat(tokens[4]);
          if (!tokens[1] || !/^U[123]$/.test(dir) || !tokens[3] || !isFinite(sf)) { m.errors.push("casors: uso casors NOMBRE U1|U2|U3 espectro sf [amort a] [ecc e]"); break; }
          let amort = 0.05, ecc = 0;
          for (let k = 5; k + 1 < tokens.length; k += 2) {
            if (tokens[k].toLowerCase() === "amort") amort = parseFloat(tokens[k + 1]) || amort;
            if (tokens[k].toLowerCase() === "ecc") ecc = parseFloat(tokens[k + 1]) || 0;
          }
          m.casosRS.push({ nombre: tokens[1], dir: dir as "U1" | "U2" | "U3", func: tokens[3], sf, amort, ecc });
          break;
        }
        case "mass": {
          // mass <nudo> <m>   masa concentrada en toneladas
          const nodeId = parseInt(tokens[1], 10);
          const mm = parseFloat(tokens[2] ?? "0");
          if (Number.isFinite(nodeId) && Number.isFinite(mm))
            m.masses.set(nodeId, (m.masses.get(nodeId) ?? 0) + mm);
          else
            m.errors.push(`L${lineNo+1}: mass necesita <nudo> <toneladas>`);
          break;
        }
        // combo NOMBRE patron factor [patron factor ...]   (p. ej. combo SERVICIO Dead 1 DNE 1 Live 1)
        // vista <campo> [caso]  -> resultados que muestra la app al abrir el enlace (?m= / #h= / ?heks=)
        case "vista": {
          const a = tokens.slice(1).filter(t => !/^resultados?$/i.test(t));
          if (a[0]) m.vista = { campo: a[0], caso: a[1] };
          break;
        }
        case "fc": {
          const v = parseFloat(tokens[1]);
          if (isFinite(v) && v > 0) m.fc = v; else m.errors.push(`fc: uso fc <kN/m2>`);
          break;
        }
        case "combo":
        case "combinacion": {
          const nm = tokens[1];
          const items: Array<[string, number]> = [];
          for (let k = 2; k + 1 < tokens.length; k += 2) {
            const f = parseFloat(tokens[k + 1]);
            if (isFinite(f)) items.push([tokens[k], f]);
          }
          if (nm && items.length) m.combos.push({ name: nm, items });
          else m.errors.push(`combo: uso combo NOMBRE patron factor [patron factor ...]`);
          break;
        }
        // secuencia NOMBRE patron factor [patron factor ...]   (p. ej. secuencia SECCONS Dead 1 SDL 1)
        case "secuencia":
        case "construccion":
        case "stagedauto": {
          const nm = tokens[1];
          const items: Array<[string, number]> = [];
          for (let k = 2; k + 1 < tokens.length; k += 2) {
            const f = parseFloat(tokens[k + 1]);
            if (isFinite(f)) items.push([tokens[k], f]);
          }
          if (nm && !items.length) items.push(["Dead", 1]);
          if (nm) m.secuencias.push({ name: nm, items });
          else m.errors.push(`secuencia: uso secuencia NOMBRE [patron factor ...] (defecto Dead 1)`);
          break;
        }
        case "solve":
        case "run":
        case "analyze": {
          m.doSolve = true;
          break;
        }
        case "reset":
        case "clear":
          m.nodes.clear(); m.frames.length = 0; m.shells.length = 0; m.solids.length = 0;
          m.supports.clear(); m.groundDisp.clear(); m.loads.clear(); m.frameLoads.clear();
          m.springs.length = 0; m.masses.clear(); m.diaphragms.clear();
          break;
        default:
          m.errors.push(`L${lineNo+1}: comando desconocido "${cmd}"`);
      }
    } catch (e: any) {
      m.errors.push(`L${lineNo+1}: error "${raw}" — ${e.message}`);
    }
  }
  return m;
}

const DEFAULT_SCRIPT = `# CLI Modeler — escribí comandos para construir un modelo
# Ejemplo: pórtico 2D con carga lateral

# ── Nodos (ID  X  Y  Z) ──
node 1   0   0   0
node 2   0   0   3
node 3   5   0   3
node 4   5   0   0

# ── Apoyos ──
support 1 fixed
support 4 fixed

# ── Frames (ID  nI  nJ  E  A  I) ──
# E=25e6 kN/m², A=0.16 m², I=0.0021 m⁴ (col 0.40×0.40)
frame 1  1 2  25e6  0.16  0.0021
frame 2  2 3  25e6  0.15  0.0028
frame 3  3 4  25e6  0.16  0.0021

# ── Cargas (ID  FX  FY  FZ  MX  MY  MZ) ──
load 2  10  0  -50  0  0  0
load 3  10  0  -50  0  0  0

solve
`;

// ─────────────────────────────────────────────────────────────────────────────
// `deck etabs` — el deck como lo entiende ETABS (4-sep-2026)
//
// Con la MISMA malla, ETABS y SAP2000 daban distinto en el galpon (4.5 %) y en un mezanine
// (Dead 75 %). No era el elemento: ETABS conecta el pano de piso a TODO nudo que toca (edge
// constraint en los inclinados, cookie-cut en la viga que cruza un piso horizontal) y lleva
// el peso de la membrana a las vigas de borde por area tributaria. SAP2000 y Hekatan solo
// conectan los 4 nudos y pesan en las 4 esquinas. Esta funcion hace lo de ETABS sobre el
// modelo parseado, antes de armar el FEM. Medido: galpon partido ETABS 2e-5 %, mezanines
// Dead 0.003-0.005 %.
// ─────────────────────────────────────────────────────────────────────────────
type V3 = [number, number, number];
const v3sub = (a: V3, b: V3): V3 => [a[0]-b[0], a[1]-b[1], a[2]-b[2]];
const v3dot = (a: V3, b: V3) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
const v3cross = (a: V3, b: V3): V3 => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
const v3norm = (a: V3) => Math.hypot(a[0], a[1], a[2]);
const v3scale = (a: V3, k: number): V3 => [a[0]*k, a[1]*k, a[2]*k];

function esMembranaDeck(m: ParsedModel, id: number): boolean {
  const d = m.shellModsDir.get(id);
  return !!d && Math.abs(d[3]) < 1e-12 && Math.abs(d[4]) < 1e-12 && Math.abs(d[5]) < 1e-12;
}

/** Puntos del pano (rejilla n x n en su plano) asignados al borde mas cercano = regiones
 *  tributarias por bisectrices. Devuelve por borde k (k -> k+1) los puntos 3D y el dA. */
function muestrasTributarias(P: V3[], n = 200, spanDir?: V3): Array<{ pts: V3[]; dA: number }> {
  const c: V3 = [0, 1, 2].map(k => (P[0][k] + P[1][k] + P[2][k] + P[3][k]) / 4) as V3;
  let e1 = v3sub(P[1], P[0]); let nrm = v3cross(e1, v3sub(P[3], P[0]));
  nrm = v3scale(nrm, 1 / v3norm(nrm)); e1 = v3scale(e1, 1 / v3norm(e1)); const e2 = v3cross(nrm, e1);
  const Q = P.map(p => [v3dot(v3sub(p, c), e1), v3dot(v3sub(p, c), e2)] as [number, number]);
  // one-way: solo cuentan los DOS bordes de apoyo (los menos paralelos a la direccion de vano)
  let candidatos = [0, 1, 2, 3];
  if (spanDir) {
    const par = [0, 1, 2, 3].map(i => { const d = v3sub(P[(i + 1) % 4], P[i]); return Math.abs(v3dot(d, spanDir)) / v3norm(d); });
    candidatos = [0, 1, 2, 3].sort((a, b) => par[a] - par[b]).slice(0, 2);
  }
  const xs = Q.map(q => q[0]), ys = Q.map(q => q[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const out = [0, 1, 2, 3].map(() => ({ pts: [] as V3[], dA: 0 }));
  let total = 0;
  for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) {
    const x = x0 + (x1 - x0) * (a + 0.5) / n, y = y0 + (y1 - y0) * (b + 0.5) / n;
    // dentro del cuadrilatero convexo: mismo signo del producto cruzado en los 4 bordes
    let pos = 0, neg = 0;
    for (let i = 0; i < 4; i++) {
      const A = Q[i], B = Q[(i + 1) % 4];
      const cr = (B[0]-A[0]) * (y - A[1]) - (B[1]-A[1]) * (x - A[0]);
      if (cr >= 0) pos++; else neg++;
    }
    if (pos !== 4 && neg !== 4) continue;
    let mejor = candidatos[0], dmin = Infinity;
    for (const i of candidatos) {
      const A = Q[i], B = Q[(i + 1) % 4]; const dx = B[0]-A[0], dy = B[1]-A[1]; const L2 = dx*dx + dy*dy;
      const t = Math.max(0, Math.min(1, ((x-A[0])*dx + (y-A[1])*dy) / L2));
      const d = Math.hypot(x - (A[0] + t*dx), y - (A[1] + t*dy));
      if (d < dmin) { dmin = d; mejor = i; }
    }
    out[mejor].pts.push([c[0] + x*e1[0] + y*e2[0], c[1] + x*e1[1] + y*e2[1], c[2] + x*e1[2] + y*e2[2]]);
    total++;
  }
  const area = 0.5 * v3norm(v3cross(v3sub(P[2], P[0]), v3sub(P[3], P[1])));
  for (const o of out) o.dA = total ? area / total : 0;
  return out;
}

/**
 * `automesh <tam>`: parte cada pano Q4 en una rejilla de celdas de lado <= `tam`, como el
 * automallado de ETABS (`AUTOMESHOPTIONS ... FLOORMESHMAXSIZE 1250`, 1.25 m de fabrica, medido
 * en su `.$et` el 8-sep-2026: una losa de 5x5 sale con 16 elementos y 25 nudos).
 *
 * Por que hace falta: Hekatan resuelve LA MALLA QUE SE LE DA. Al importar un `.e2k` con la losa
 * como un solo pano, ETABS la malla y Hekatan no: no son el mismo modelo y la diferencia es de
 * convergencia de malla, no del elemento.
 *
 * Reparto: la geometria por interpolacion BILINEAL de las 4 esquinas (un pano plano y recto sale
 * exacto; uno alabeado, aproximado, igual que ETABS). Las celdas heredan espesor, material,
 * modificadores, tipo, angulo y la PRESION del `areaload` (que es por unidad de area: la misma en
 * cada trozo). Los nudos que ya existen se reutilizan, no se duplican.
 */
function aplicarAutomesh(m: ParsedModel, tam: number) {
  if (!(tam > 0)) return;
  const TOL = 1e-6;
  const P = (id: number) => m.nodes.get(id) as V3;
  let nextNode = Math.max(0, ...m.nodes.keys()) + 1;
  let nextShell = m.shells.reduce((mx, s) => Math.max(mx, s.id), 0) + 1;
  const nudoEn = (q: V3): number => {
    for (const [id, v] of m.nodes) if (v3norm(v3sub(v as V3, q)) < TOL) return id;
    const id = nextNode++; m.nodes.set(id, [q[0], q[1], q[2]]); return id;
  };
  const hereda = (de: number, a: number) => {
    const d = m.shellModsDir.get(de); if (d) m.shellModsDir.set(a, [...d]);
    const mm = m.shellMods.get(de); if (mm) m.shellMods.set(a, [...mm] as [number, number]);
    const q = m.shellLoads.get(de); if (q !== undefined) m.shellLoads.set(a, q);
    const ty = m.shellTypes.get(de); if (ty !== undefined) m.shellTypes.set(a, ty);
    const an = m.shellAngles.get(de); if (an !== undefined) m.shellAngles.set(a, an);
  };
  const nuevos: typeof m.shells = [];
  let partidos = 0;
  // ── paños POLIGONALES (`area` + `hueco`): pavimentador (rejilla rectilínea, o Delaunay + Catmull-Clark) ──
  for (const ar of m.areasPoligonales) {
    const con = ar.pts.map(P), hue = ar.huecos.map((h) => h.map(P));
    if (con.some((q) => !q) || hue.some((h) => h.some((q) => !q))) { m.errors.push("area " + ar.id + ": algún nudo inexistente"); continue; }
    const malla = pavimentar({ contorno: con as V3[], huecos: hue as V3[][] }, tam);
    const ids = malla.nudos.map((q) => nudoEn(q as V3));
    malla.celdas.forEach((c, k) => {
      const id = k === 0 ? ar.id : nextShell++;
      nuevos.push({ id, pts: c.map((i) => ids[i]), t: ar.t, E: ar.E });
      if (id !== ar.id) hereda(ar.id, id);
    });
    partidos++;
    console.log("[CLI Modeler] area " + ar.id + ": " + malla.celdas.length + " cascaras (" + malla.metodo + ")");
  }
  // borde curvo declarado (`arco`/`borde`) entre dos nudos, recorrido de a -> b (o null)
  const curvaBorde = (a: number, b: number): Curva | null => {
    const dir = m.bordesCurvos.get(a + "-" + b), inv = m.bordesCurvos.get(b + "-" + a);
    const hacer = (d: { arco?: [number, number, number]; nudos?: number[] }, x: number, y: number): Curva | null => {
      if (d.arco) return arcoPor3Puntos(P(x), d.arco as V3, P(y));
      if (d.nudos && d.nudos.every((k) => m.nodes.has(k))) return polilinea([P(x), ...d.nudos.map(P), P(y)]);
      return null;
    };
    if (dir) return hacer(dir, a, b);
    if (inv) { const c = hacer(inv, b, a); return c ? (t: number) => c(1 - t) : null; }
    return null;
  };
  const esInclinado = (Q: V3[]) => {
    const u = v3sub(Q[2], Q[0]), w = v3sub(Q[3], Q[1]);
    const n: V3 = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    const nz = Math.abs(n[2] / v3norm(n)); return nz > 1e-6 && nz < 1 - 1e-6;
  };
  for (const sh of m.shells) {
    if (sh.pts.length !== 4) { nuevos.push(sh); continue; }
    const Q = sh.pts.map(P) as [V3, V3, V3, V3];
    if (Q.some((q) => !q)) { nuevos.push(sh); continue; }
    if (m.autoMeshNoInclinados && esInclinado(Q)) { nuevos.push(sh); continue; }   // regla de ETABS
    const [a, b, c, d] = sh.pts;
    const cb = curvaBorde(a, b), dr = curvaBorde(b, c), ct = curvaBorde(d, c), dl = curvaBorde(a, d);
    const hayCurva = !!(cb || dr || ct || dl);
    const B = { Cb: cb ?? recta(Q[0], Q[1]), Dr: dr ?? recta(Q[1], Q[2]), Ct: ct ?? recta(Q[3], Q[2]), Dl: dl ?? recta(Q[0], Q[3]) };
    // lados medios: 0-1 y 3-2 son "u"; 0-3 y 1-2 son "v" (con borde curvo, la longitud REAL del borde)
    const Lu = hayCurva ? (longitudCurva(B.Cb) + longitudCurva(B.Ct)) / 2 : (v3norm(v3sub(Q[1], Q[0])) + v3norm(v3sub(Q[2], Q[3]))) / 2;
    const Lv = hayCurva ? (longitudCurva(B.Dl) + longitudCurva(B.Dr)) / 2 : (v3norm(v3sub(Q[3], Q[0])) + v3norm(v3sub(Q[2], Q[1]))) / 2;
    const nu = Math.max(1, Math.ceil(Lu / tam - 1e-9));
    const nv = Math.max(1, Math.ceil(Lv / tam - 1e-9));
    if (nu === 1 && nv === 1) { nuevos.push(sh); continue; }
    // sin bordes curvos, la BILINEAL (= transfinita de bordes rectos, y bit a bit la malla de siempre)
    const punto = (u: number, v: number): V3 => hayCurva ? transfinita(B, Q, u, v) as V3 : [0, 1, 2].map((k) =>
      Q[0][k] * (1 - u) * (1 - v) + Q[1][k] * u * (1 - v) + Q[2][k] * u * v + Q[3][k] * (1 - u) * v) as V3;
    const rej: number[][] = [];
    for (let i = 0; i <= nu; i++) {
      const fila: number[] = [];
      for (let j = 0; j <= nv; j++) fila.push(nudoEn(punto(i / nu, j / nv)));
      rej.push(fila);
    }
    for (let i = 0; i < nu; i++)
      for (let j = 0; j < nv; j++) {
        const id = (i === 0 && j === 0) ? sh.id : nextShell++;
        nuevos.push({ ...sh, id, pts: [rej[i][j], rej[i + 1][j], rej[i + 1][j + 1], rej[i][j + 1]] });
        if (id !== sh.id) hereda(sh.id, id);
      }
    partidos++;
  }
  if (partidos || m.areasPoligonales.length) {
    m.shells = nuevos;
    console.log(`[CLI Modeler] automesh ${tam} m: ${partidos} pano(s) partido(s) -> ${m.shells.length} cascaras, ${m.nodes.size} nudos`);
  }
  // `apoyoborde`: cada nudo que cae sobre un lado del contorno del `area` (sin pisar un `support` ya puesto)
  for (const ab of m.apoyosBorde) {
    const ar = m.areasPoligonales.find((q) => q.id === ab.area);
    if (!ar) { m.errors.push("apoyoborde " + ab.area + ": no hay un area con ese id"); continue; }
    const con = ar.pts.map(P);
    for (const [id, q] of m.nodes) {
      if (m.supports.has(id)) continue;
      for (let i = 0; i < con.length; i++) {
        const A = con[i], Bq = con[(i + 1) % con.length], AB = v3sub(Bq, A), L2 = AB[0] ** 2 + AB[1] ** 2 + AB[2] ** 2;
        const t = Math.max(0, Math.min(1, ((q[0] - A[0]) * AB[0] + (q[1] - A[1]) * AB[1] + (q[2] - A[2]) * AB[2]) / L2));
        if (v3norm(v3sub(q as V3, [A[0] + t * AB[0], A[1] + t * AB[1], A[2] + t * AB[2]])) < 1e-6) {
          m.supports.set(id, parseSupportSpec(ab.spec)); break;
        }
      }
    }
  }
}

function aplicarDeckEtabs(m: ParsedModel) {
  const TOL = 1e-4;
  const P = (id: number) => m.nodes.get(id) as V3;
  const ids = [...m.nodes.keys()];
  /** posiciones s en (0,1) de los nudos (no del pano) que caen sobre el segmento a-b */
  const sobreBorde = (a: V3, b: V3, excl: number[]): number[] => {
    const d = v3sub(b, a); const L = v3norm(d); const t = v3scale(d, 1 / L); const out: number[] = [];
    for (const id of ids) {
      if (excl.includes(id)) continue;
      const v = v3sub(P(id), a); const s = v3dot(v, t);
      if (s > 1e-6 && s < L - 1e-6 && v3norm(v3sub(v, v3scale(t, s))) < TOL) out.push(s / L);
    }
    return out.sort((x, y) => x - y);
  };
  const comunes = (a: number[], b: number[]) => {
    const out: number[] = [];
    for (const v of a) if (b.some(w => Math.abs(v - w) < 1e-5) && !out.some(u => Math.abs(v - u) < 1e-5)) out.push(v);
    return out;
  };
  const nudoEn = (p: V3): number | undefined => {
    for (const id of ids) if (v3norm(v3sub(P(id), p)) < TOL) return id;
    return undefined;
  };
  // ── 1) partir los panos membrana en las posiciones comunes a dos bordes opuestos ──
  let nextId = m.shells.reduce((mx, s) => Math.max(mx, s.id), 0) + 1;
  const nuevos: typeof m.shells = [];
  const hereda = (de: number, a: number) => {
    const d = m.shellModsDir.get(de); if (d) m.shellModsDir.set(a, [...d]);
    const mm = m.shellMods.get(de); if (mm) m.shellMods.set(a, [...mm] as [number, number]);
    const q = m.shellLoads.get(de); if (q !== undefined) m.shellLoads.set(a, q);
    const ty = m.shellTypes.get(de); if (ty !== undefined) m.shellTypes.set(a, ty);
    const an = m.shellAngles.get(de); if (an !== undefined) m.shellAngles.set(a, an);
  };
  for (const s of m.shells) {
    if (m.deckSinPartir || m.bordeInterp || !esMembranaDeck(m, s.id) || s.pts.length !== 4 || s.pts.some(id => !m.nodes.has(id))) { nuevos.push(s); continue; }
    const p = s.pts.map(P);
    const s0 = sobreBorde(p[0], p[1], s.pts), s2 = sobreBorde(p[2], p[3], s.pts).map(v => 1 - v);
    const t1 = sobreBorde(p[1], p[2], s.pts), t3 = sobreBorde(p[3], p[0], s.pts).map(v => 1 - v);
    let S = [0, ...comunes(s0, s2), 1], T = [0, ...comunes(t1, t3), 1];
    if (S.length === 2 && T.length === 2) { nuevos.push(s); continue; }
    const bil = (u: number, v: number): V3 => [0, 1, 2].map(k =>
      (1-u)*(1-v)*p[0][k] + u*(1-v)*p[1][k] + u*v*p[2][k] + (1-u)*v*p[3][k]) as V3;
    // los puntos interiores de la rejilla tienen que EXISTIR (no se inventan nudos flotando en
    // la membrana: sin rigidez fuera del plano se disparan). Si falta alguno, se parte solo en
    // la direccion con mas cortes.
    let G = T.map(v => S.map(u => nudoEn(bil(u, v))));
    if (G.some(f => f.some(x => x === undefined))) {
      if (S.length >= T.length) T = [0, 1]; else S = [0, 1];
      G = T.map(v => S.map(u => nudoEn(bil(u, v))));
      if (G.some(f => f.some(x => x === undefined))) { nuevos.push(s); continue; }
    }
    let primero = true;
    for (let a = 0; a < T.length - 1; a++) for (let b = 0; b < S.length - 1; b++) {
      const q = [G[a][b]!, G[a][b+1]!, G[a+1][b+1]!, G[a+1][b]!];
      const id = primero ? s.id : nextId++;
      if (!primero) hereda(s.id, id);
      primero = false;
      nuevos.push({ id, pts: q, t: s.t, E: s.E, rho: s.rho });
    }
  }
  m.shells = nuevos;
  // ── 2) peso propio y areaload de las membranas -> barras de borde, tributario, Hermite ──
  const G0 = 9.80665;
  const acum = (id: number, v: number[]) => {
    const a = m.loads.get(id) ?? [0, 0, 0, 0, 0, 0];
    m.loads.set(id, [a[0]+v[0], a[1]+v[1], a[2]+v[2], a[3]+v[3], a[4]+v[4], a[5]+v[5]] as [number,number,number,number,number,number]);
  };
  const barrasEn = (a: V3, b: V3) => {
    const d = v3sub(b, a); const L = v3norm(d); const t = v3scale(d, 1 / L);
    return m.frames.filter(f => [f.nI, f.nJ].every(id => {
      const pt = m.nodes.get(id); if (!pt) return false;
      const v = v3sub(pt, a); const s = v3dot(v, t);
      return s > -TOL && s < L + TOL && v3norm(v3sub(v, v3scale(t, s))) < TOL;
    }));
  };
  for (const s of m.shells) {
    if (!esMembranaDeck(m, s.id) || s.pts.length !== 4) continue;
    const qsw = m.selfWeight ? (s.rho ?? 2.45) * s.t * G0 * m.selfWeight : 0;   // hacia abajo (magnitud)
    const qa = m.shellLoads.get(s.id) ?? 0;                                       // +z
    const qz = -qsw + qa;                                                         // kN/m2, global z
    if (Math.abs(qz) < 1e-15) continue;
    const p = s.pts.map(P);
    let spanDir: V3 | undefined;
    if (m.deckOneWay) {   // eje local 1 = borde 0->1 girado `shellang` en el plano del pano
      const e1 = v3sub(p[1], p[0]); let nrm = v3cross(e1, v3sub(p[3], p[0]));
      nrm = v3scale(nrm, 1 / v3norm(nrm)); const u1 = v3scale(e1, 1 / v3norm(e1)); const u2 = v3cross(nrm, u1);
      const ang = ((m.shellAngles.get(s.id) ?? 0) * Math.PI) / 180;
      spanDir = [0, 1, 2].map(k => Math.cos(ang) * u1[k] + Math.sin(ang) * u2[k]) as V3;
      // ETABS (medido por OAPI, 6-nov-2026): el reparto en un sentido solo sigue el eje local con pendiente <= 20 grados; por encima, la carga va por la
      // linea de maxima pendiente (a los bordes de arriba y de abajo) y las correas horizontales no reciben nada, con cualquier eje local.
      const inclin = Math.acos(Math.min(1, Math.abs(nrm[2]))) * 180 / Math.PI;
      if (inclin > 20 + 1e-6) {
        const g: V3 = [-nrm[0] * nrm[2], -nrm[1] * nrm[2], 1 - nrm[2] * nrm[2]];   // proyeccion de la vertical al plano = linea de maxima pendiente
        const gn = v3norm(g); if (gn > 1e-9) spanDir = v3scale(g, 1 / gn);
      }
    }
    const regiones = muestrasTributarias(p, 200, spanDir);
    for (let k = 0; k < 4; k++) {
      const { pts, dA } = regiones[k]; if (!pts.length) continue;
      const a = p[k], b = p[(k + 1) % 4];
      const fr = barrasEn(a, b);
      if (!fr.length) {   // borde sin viga: a sus dos esquinas a medias (fuerza sola)
        const W = qz * dA * pts.length;
        acum(s.pts[k], [0, 0, W / 2, 0, 0, 0]); acum(s.pts[(k + 1) % 4], [0, 0, W / 2, 0, 0, 0]);
        continue;
      }
      const d = v3sub(b, a); const Lb = v3norm(d); const tb = v3scale(d, 1 / Lb);
      const sPts = pts.map(q => v3dot(v3sub(q, a), tb));
      for (const f of fr) {
        const pi = P(f.nI), pj = P(f.nJ);
        const si = v3dot(v3sub(pi, a), tb), sj = v3dot(v3sub(pj, a), tb);
        const lo = Math.min(si, sj), hi = Math.max(si, sj); const L = hi - lo;
        if (L < 1e-9) continue;
        const ultimo = hi >= Lb - 1e-6;
        const tv = v3scale(v3sub(pj, pi), 1 / L); const txw = v3cross(tv, [0, 0, 1]);
        let F1 = 0, M1 = 0, F3 = 0, M4 = 0;
        for (const sv of sPts) {
          if (sv < lo - 1e-9 || (ultimo ? sv > hi + 1e-9 : sv >= hi - 1e-9)) continue;
          let x = sv - lo; if (si > sj) x = L - x;   // desde el nudo I de la barra
          const xi = x / L;
          F1 += 1 - 3*xi*xi + 2*xi*xi*xi;  M1 += L * (xi - 2*xi*xi + xi*xi*xi);
          F3 += 3*xi*xi - 2*xi*xi*xi;      M4 += L * (-xi*xi + xi*xi*xi);
        }
        const dP = qz * dA;
        // vector consistente de la barra (globales), condensado por sus releases (una correa articulada no transmite el momento de empotramiento al nudo)
        const w = condensarCargaPorLiberaciones(
          [0, 0, dP * F1, txw[0] * dP * M1, txw[1] * dP * M1, txw[2] * dP * M1, 0, 0, dP * F3, txw[0] * dP * M4, txw[1] * dP * M4, txw[2] * dP * M4],
          pi, pj, m.frameReleases.get(f.id));
        acum(f.nI, w.slice(0, 6)); acum(f.nJ, w.slice(6, 12));
        // (6-nov-2026) la carga es de la BARRA: ademas del equivalente nodal, su opuesto como empotramiento (`fixedend`), igual que e2kAHeks.
        // Sin esto, una correa articulada en sus extremos no recibia la carga (V = M = 0 en la barra, todo a las principales).
        {
          const mp = m.fixedEndPat.get("Dead") ?? m.fixedEndPat.set("Dead", new Map()).get("Dead")!;
          const v = mp.get(f.id) ?? new Array(12).fill(0);
          mp.set(f.id, v.map((x, q) => x - w[q]));
        }
      }
    }
    m.deckTributario.add(s.id);
    m.shellLoads.delete(s.id);   // ya esta en m.loads: que el e2k no la escriba dos veces
  }
}

/**
 * `comportamiento etabs|sap2000|safe` (16-oct-2026): lo que cada programa hace POR DEFECTO, medido contra
 * el propio programa (cada regla con su test). Elegirlo en la lista «Comportamiento» del panel .heks.
 *
 *   ETABS   etabsjoint 1 · deck etabs (paños membrana cosidos y su peso a las vigas) · edge muros (Auto
 *           Edge Constraint) · meshcross 1 · brazos automáticos RZ 0 (rigidzone auto) si no hay endoffset
 *   SAP2000 etabsjoint 0 · sin deck · sin edge · meshcross 0 · sin brazos (barras de nudo a nudo) · la masa
 *           no se agrupa por pisos (SAP no tiene pisos). TACNA: Struct = SAP2000 a 0.044 %.
 *   SAFE    J×0.1 en las barras (torsion safe) · muelle de área NODAL (∫N dA).
 */
function aplicarComportamiento(m: ParsedModel) {
  // lo elegido en la lista manda; si no, el programa del que vino el modelo (tal cual)
  const c = (m.comportamiento ??= m.origen);
  if (!c) return;
  if (c === "etabs") {
    m.etabsWallJoint = true; m.deckEtabs = true; m.meshCross = true;
    m.edgeEtabs = true; m.edgeSoloFlexion = true; m.edgeLineal = false;
    if (m.rigidZone === "off") m.rigidZone = undefined;
    if (!m.frameEndOffsets.size && m.rigidZoneAuto === undefined) m.rigidZoneAuto = 0;
  } else if (c === "sap2000") {
    m.etabsWallJoint = false; m.deckEtabs = false; m.meshCross = false;
    m.edgeEtabs = false; m.edgeSoloFlexion = false; m.edgeLineal = false;
    m.rigidZone = "off"; m.rigidZoneAuto = undefined;
    if (m.fuenteMasa) m.fuenteMasa = { ...m.fuenteMasa, lump: false };
  } else if (c === "safe") {
    m.torsionFactor = 0.1;
    for (const a of m.areaSprings) a.nodal = true;
  }
}

/**
 * `unionmuro barras` (16-oct-2026): la UNIÓN VIGA-MURO de ETABS escrita con elementos que SAP2000 sí tiene.
 *
 * ETABS (etabsWallJoint.h, medido el 2-sep-2026) suma en cada nudo n de un muro al que llega una barra, por cada
 * elemento de muro que lo contiene, c·v·vᵀ con v = (u_h − u_n)·e2 − L·θ_n·e3 y c = E·t·(H/L)³/32 (h = vecino por la
 * arista horizontal, L su largo, H la altura del elemento, e3 = normal del muro). Una barra n→h EMPOTRADA en n y
 * ARTICULADA en h (M3 liberado) tiene exactamente la rigidez (3·EI/L³)·v·vᵀ en el plano del muro, con el mismo v.
 * Con EI = c·L³/3 es la MISMA matriz: la barra «fantasma» (sin área, sin inercia fuera del plano, sin torsión, sin
 * peso ni masa) idealiza la unión monolítica en SAP2000 igual que ETABS. Apaga `etabsjoint` (no se cuenta dos veces).
 */
function aplicarUnionMuroBarras(m: ParsedModel) {
  if (!m.unionMuroBarras) return;
  const conBarra = new Set<number>();
  for (const f of m.frames) { conBarra.add(f.nI); conBarra.add(f.nJ); }
  const sub = (a: number[], b: number[]) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const cruz = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const nrm = (a: number[]) => Math.hypot(a[0], a[1], a[2]);
  const acum = new Map<string, { n: number; h: number; EI: number; E: number }>();
  for (const s of m.shells) {
    if (s.pts.length !== 4 || !(s.E > 0) || !(s.t > 0)) continue;
    if (!s.pts.some((p) => conBarra.has(p))) continue;
    const P = s.pts.map((p) => m.nodes.get(p)) as number[][];
    if (P.some((q) => !q)) continue;
    const nv = cruz(sub(P[2], P[0]), sub(P[3], P[1])), nn = nrm(nv);
    if (nn < 1e-12 || Math.abs(nv[2] / nn) > 1e-6) continue;          // solo muros (verticales), como ETABS
    for (let a = 0; a < 4; a++) {
      const nd = s.pts[a];
      if (!conBarra.has(nd)) continue;
      const iPrev = (a + 3) % 4, iNext = (a + 1) % 4;
      const dp = sub(P[iPrev], P[a]), dn = sub(P[iNext], P[a]);
      const hp = Math.abs(dp[2]) / Math.max(nrm(dp), 1e-12), hn = Math.abs(dn[2]) / Math.max(nrm(dn), 1e-12);
      const ih = hp <= hn ? iPrev : iNext, iv = hp <= hn ? iNext : iPrev;
      const L = nrm(sub(P[ih], P[a])), H = nrm(sub(P[iv], P[a]));
      if (L < 1e-12 || H < 1e-12) continue;
      const c = s.E * s.t * (H / L) ** 3 / 32;
      const h = s.pts[ih], k = `${nd}|${h}`;
      const e = acum.get(k) ?? { n: nd, h, EI: 0, E: s.E };
      e.EI += c * L ** 3 / 3;
      acum.set(k, e);
    }
  }
  let id = Math.max(0, ...m.frames.map((f) => f.id)) + 1;
  for (const { n, h, EI, E } of acum.values()) {
    const fid = id++;
    // token 6 = I22 (fuera del plano), token 7 = I33 (en el plano del muro: eje 2 vertical, eje 3 = normal del muro)
    m.frames.push({ id: fid, nI: n, nJ: h, E, A: 1e-9, I: 1e-12, Iy: EI / E, J: 1e-12, nu: 0.2, rho: 0, sec: "UNION_MURO" });
    m.frameShearAreas.set(fid, [1e3, 1e3]);                         // sin deformación por cortante (Euler-Bernoulli)
    const rel = new Array<boolean>(12).fill(false); rel[11] = true;  // M3 liberado en el extremo h
    m.frameReleases.set(fid, rel);
    m.frameEndOffsets.set(fid, [0, 0, 0]);                           // sin brazos automáticos en la barra fantasma
  }
  m.etabsWallJoint = false;
  m.unionMuroN = acum.size;
}

export const cliModeler: ExampleDef = {
  id: "cli-modeler",
  name: "CLI Modeler (comandos)",
  category: "🧪 Utilidades",
  defaultShellResult: "none",
  // Con `areaspring` (Winkler) se calcula la presión de contacto del suelo, así que
  // el mapa de presión se puede ver aquí también, no solo en los ejemplos param.
  availableShellResults: [
    "none", "pressure",
    "membraneXX", "membraneYY", "membraneXY",
    "membranePrincipalMax", "membranePrincipalMin", "vonMises",
    "tranverseShearX", "tranverseShearY", "transverseShearMax",
    "bendingXX", "bendingYY", "bendingXY",
    "bendingPrincipalMax", "bendingPrincipalMin",
    "displacementX", "displacementY", "displacementZ",
  ],
  params: {},
  // ── MODAL de un .heks ──
  // Masa 3D de los elementos, sin «solo lateral» ni agrupar por pisos: es la de
  // SAP2000, el juez. Medido en la bóveda de la capilla (13-sep-2026): SAP2000
  // T1 0.24784 s · Hekatan 0.24781 s, 12 modos ≤ 0.16 %, masa 130.384 en los dos.
  // (Con la fuente de ETABS — lateral + LUMPATSTORIES — ETABS cuelga la masa en
  // las cotas de SUS pisos del e2k y el .heks no tiene pisos: otro reparto.)
  // Modos: `&modal=N` en el enlace, o 12.
  hasModal: true,
  runModal(_p, states, modalPanel) {
    const n = states.nodes.val, el = states.elements.val;
    if (!n.length || !el.length) return;
    try {
      const nModos = Math.max(1, parseInt((window as any).__hekatanCliModalModes ?? "12", 10) || 12);
      const ni = states.nodeInputs.val as any;
      const muelles = (window as any).__hekatanCliSprings as Array<{ node: number; dof: number; k: number }> | undefined;
      const fm = (states.elementInputs.val as any)?.fuenteMasa as ParsedModel["fuenteMasa"];
      const out = modalAnalysis(n, el, ni, states.elementInputs.val, nModos,
        fm?.lateral ? 1 : 0, fm?.lump ? 1 : 0, fm && !fm.elementos ? 0 : 1,
        ni?.diaphragms instanceof Map && ni.diaphragms.size ? ni.diaphragms : undefined,
        muelles && muelles.length ? muelles : undefined);
      console.log(`[CLI Modeler] Modal OK — ${out.frequencies.length} modos, T1 = ${out.frequencies[0] ? (1 / out.frequencies[0]).toFixed(5) : "—"} s`);
      modalPanel?.render?.(out, { title: "Modal del .heks (masa 3D, como SAP2000)" });
    } catch (e: any) {
      console.error("[CLI Modeler] modal:", e?.message ?? e);
    }
  },
  build(_p, states) {
    // Lee el script de window (lo escribe el folder Tweakpane).
    const script = (window as any).__hekatanCliScript ?? DEFAULT_SCRIPT;
    (window as any).__hekatanCliLastScript = script;
    const m = parseCliCommands(script);
    aplicarComportamiento(m);
    aplicarUnionMuroBarras(m);
    if (m.autoMesh > 0 || m.areasPoligonales.length) aplicarAutomesh(m, m.autoMesh > 0 ? m.autoMesh : 1e9);
    if (m.deckEtabs) aplicarDeckEtabs(m);

    // Ordenar nodos por ID y asignar índices internos
    const idToIdx = new Map<number, number>();
    const shellIdxOf = new Map<number, number>();   // id de shell -> indice de elemento
    const nodes: Node[] = [];
    const sortedIds = Array.from(m.nodes.keys()).sort((a, b) => a - b);
    for (const id of sortedIds) {
      idToIdx.set(id, nodes.length);
      nodes.push(m.nodes.get(id)!);
    }

    // Frames y shells → elements + elementInputs
    const elements: Element[] = [];
    const elasticities = new Map<number, number>();
    const shearModuli = new Map<number, number>();
    const areas = new Map<number, number>();
    // Nombres CSI para que no haya duda de cual va a que plano: I22 es la
    // flexion en el plano 1-3 (V3, M2) y I33 la del plano 1-2 (V2, M3).
    const I22 = new Map<number, number>();
    const I33 = new Map<number, number>();
    const J = new Map<number, number>();
    const densities = new Map<number, number>();
    // Canto y ancho reales de cada barra: NO entran al calculo (mandan A, I y
    // J), solo al e2k — ETABS saca de ahi los brazos de los extremos.
    const cantos = new Map<number, number>();
    const anchos = new Map<number, number>();
    const sectionShapes = new Map<number, any>();
    const asignaLinea = new Map<number, string>();   // `e2klinea`: CARDINALPT / MIRROR del e2k leído
    const localAngles = new Map<number, number>();
    const momentReleases = new Map<number, boolean[]>();
    // `rigidzone`: un solo factor para todo el modelo (u "off" = sin brazos, SAP2000)
    if (m.rigidZone === "off") m.frameEndOffsets.clear();
    else if (m.rigidZone !== undefined)
      for (const [k, v] of m.frameEndOffsets) m.frameEndOffsets.set(k, [v[0], v[1], m.rigidZone]);
    const endOffsets = new Map<number, [number, number, number]>();
    // 0 = Mindlin (defecto del C++), 1 = Kirchhoff Shell-Thin
    const plateFormulations = new Map<number, number>();
    const drillingTypes = new Map<number, number>(), drillingPenaltyScales = new Map<number, number>();
    const deckSections = new Map<number, { tc: number; hr: number; wrt: number; wrb: number; sr: number; w: number }>();
    // Carga de vano por ELEMENTO (globales). No la usa el solver —esa carga
    // entra como fuerzas nodales equivalentes— sino `analyze()`, para poder
    // sumar las fuerzas de empotramiento al recuperar los esfuerzos.
    const frameLoadsElem = new Map<number, [number, number, number]>();
    const idxDeBarra = new Map<number, number>();   // id de barra del .heks -> índice de elemento
    const frameFixedEnd = new Map<number, number[]>();
    const fixedEndPorPatron = new Map<string, Map<number, number[]>>();   // crudo, por patrón (secuencia constructiva)
    // AsY va con Iy (plano 1-3) = As3 de CSI; AsZ va con Iz (plano 1-2) = As2.
    const shearAreasY = new Map<number, number>();
    const shearAreasZ = new Map<number, number>();
    const poissons = new Map<number, number>();
    const thicknesses = new Map<number, number>();

    for (const f of m.frames) {
      const ni = idToIdx.get(f.nI), nj = idToIdx.get(f.nJ);
      if (ni === undefined || nj === undefined) {
        const have = sortedIds.length
          ? `IDs disponibles: ${sortedIds.join(", ")}`
          : "ningún nodo definido";
        const missing: number[] = [];
        if (ni === undefined) missing.push(f.nI);
        if (nj === undefined) missing.push(f.nJ);
        m.errors.push(
          `frame ${f.id}: nodo(s) inexistente(s) [${missing.join(", ")}] — ${have}`
        );
        continue;
      }
      const eIdx = elements.length;
      elements.push([ni, nj]);
      idxDeBarra.set(f.id, eIdx);
      const nu = f.nu ?? 0.2;
      elasticities.set(eIdx, f.E);
      shearModuli.set(eIdx, f.E / (2 * (1 + nu)));
      areas.set(eIdx, f.A);
      I22.set(eIdx, f.I);            // token 6
      I33.set(eIdx, f.Iy ?? f.I);    // token 7 (el del canto)
      J.set(eIdx, f.J ?? 0.14 * Math.pow(Math.sqrt(f.A), 4));
      densities.set(eIdx, f.rho ?? 2.45);
      poissons.set(eIdx, nu);
      if (f.D !== undefined && isFinite(f.D)) cantos.set(eIdx, f.D);
      if (f.B !== undefined && isFinite(f.B)) anchos.set(eIdx, f.B);
      const angF = m.frameAngles.get(f.id);
      if (angF !== undefined && isFinite(angF)) localAngles.set(eIdx, angF);
      const relF = m.frameReleases.get(f.id);
      if (relF) momentReleases.set(eIdx, relF);
      const eoF = m.frameEndOffsets.get(f.id);
      if (eoF) endOffsets.set(eIdx, eoF);
      const wF = m.frameLoads.get(f.id);
      if (wF) frameLoadsElem.set(eIdx, wF);
      // empotramiento de la carga de vano del CASO activo (patrones con su factor, como cargasDelCaso)
      for (const [pat, mp] of m.fixedEndPat) { const v = mp.get(f.id); if (v) (fixedEndPorPatron.get(pat) ?? (fixedEndPorPatron.set(pat, new Map()), fixedEndPorPatron.get(pat)!)).set(eIdx, v); }
      if (m.fixedEndPat.size) {
        const fct = factoresDelCaso();
        for (const [pat, mp] of m.fixedEndPat) {
          const k = fct ? (fct[pat] ?? 0) : 1, v = mp.get(f.id);
          if (!k || !v) continue;
          const a = frameFixedEnd.get(eIdx) ?? new Array(12).fill(0);
          frameFixedEnd.set(eIdx, a.map((x, q) => x + k * v[q]));
        }
      }
      const asF = m.frameShearAreas.get(f.id);
      if (asF) {
        shearAreasZ.set(eIdx, asF[0]);   // As2 -> V2, plano 1-2 (I33)
        shearAreasY.set(eIdx, asF[1]);   // As3 -> V3, plano 1-3 (I22)
      }
      // Forma de la seccion CON SU NOMBRE, para el exportador de e2k. Sin esto
      // sale `S_G1..S_G7` y el modelo reimportado en ETABS no se puede casar
      // contra el original.
      if (f.sec || (f.D !== undefined && f.B !== undefined)) {
        const sh: any = { type: "general" };
        if (f.sec) sh.name = f.sec;
        if (f.D !== undefined && isFinite(f.D)) sh.h = f.D;
        if (f.B !== undefined && isFinite(f.B)) sh.b = f.B;
        sectionShapes.set(eIdx, sh);
      }
      // columna en L del e2k leído: la FORMA para que el .e2k la devuelva como «Concrete L» (no como General)
      const clF = m.frameConcretoL?.get(f.id);
      if (clF) sectionShapes.set(eIdx, { type: "L", name: f.sec, h: clF.D, b: clF.B, tf: clF.TF, tw: clF.TW,
        concretoL: { twb: clF.TWB, sinAla: clF.sinAla, mirror2: clF.m2, mirror3: clF.m3, diseno: clF.tipo ? { tipo: clF.tipo, ct: clF.ct ?? 0, cb: clF.cb ?? 0 } : undefined } });
      const lnF = m.e2kLinea?.get(f.id);
      if (lnF) asignaLinea.set(eIdx, lnF);
      // Perfil I / tubo PARAMÉTRICOS (14-sep-2026, Jorge: «cotas modificables, nada de catálogo»):
      // pisan A, I33, I22, J y As con las fórmulas de SAP2000 (medidas por OAPI) y dejan la FORMA con sus
      // cotas para que el s2k/e2k los escriban como «I/Wide Flange» / «Box/Tube» editables.
      const iF = m.frameISec.get(f.id);
      if (iF) {
        const c = iSectionCsi(iF.d, iF.bf, iF.tf, iF.tw, iF.t2b, iF.tfb);
        areas.set(eIdx, c.A); I33.set(eIdx, c.Iz); I22.set(eIdx, c.Iy); J.set(eIdx, c.J);
        shearAreasZ.set(eIdx, c.As2); shearAreasY.set(eIdx, c.As3);
        cantos.set(eIdx, iF.d); anchos.set(eIdx, Math.max(iF.bf, iF.t2b));
        const mm = (x: number) => Math.round(x * 10000) / 10;
        sectionShapes.set(eIdx, { type: "I", h: iF.d, b: iF.bf, tf: iF.tf, tw: iF.tw, t2b: iF.t2b, tfb: iF.tfb,
          name: f.sec ?? `I${mm(iF.d)}X${mm(iF.bf)}X${mm(iF.tf)}X${mm(iF.tw)}` } as any);
      }
      const tuF = m.frameTube.get(f.id);
      if (tuF) {
        const c = tubeSectionCsi(tuF.b, tuF.h, tuF.tf, tuF.tw);
        areas.set(eIdx, c.A); I33.set(eIdx, c.Iz); I22.set(eIdx, c.Iy); J.set(eIdx, c.J);
        shearAreasZ.set(eIdx, c.As2); shearAreasY.set(eIdx, c.As3);
        cantos.set(eIdx, tuF.h); anchos.set(eIdx, tuF.b);
        const mm = (x: number) => Math.round(x * 10000) / 10;
        sectionShapes.set(eIdx, { type: "HSS", h: tuF.h, b: tuF.b, tf: tuF.tf, tw: tuF.tw,
          name: f.sec ?? `TUBO${mm(tuF.h)}X${mm(tuF.b)}X${mm(tuF.tf)}X${mm(tuF.tw)}` } as any);
      }
      const caF = m.frameCanal.get(f.id);
      if (caF) {
        const c = channelSectionCsi(caF.d, caF.bf, caF.tf, caF.tw);
        areas.set(eIdx, c.A); I33.set(eIdx, c.Iz); I22.set(eIdx, c.Iy); J.set(eIdx, c.J);
        shearAreasZ.set(eIdx, c.As2); shearAreasY.set(eIdx, c.As3);
        cantos.set(eIdx, caF.d); anchos.set(eIdx, caF.bf);
        const mm = (x: number) => Math.round(x * 10000) / 10;
        sectionShapes.set(eIdx, { type: "C", h: caF.d, b: caF.bf, tf: caF.tf, tw: caF.tw,
          name: f.sec ?? `C${mm(caF.d)}X${mm(caF.bf)}X${mm(caF.tf)}X${mm(caF.tw)}` } as any);
      }
      const dlF = m.frameDosL.get(f.id);
      if (dlF) {
        const c = dblAngleSectionCsi(dlF.d, dlF.t2, dlF.tf, dlF.tw, dlF.dis);
        areas.set(eIdx, c.A); I33.set(eIdx, c.Iz); I22.set(eIdx, c.Iy); J.set(eIdx, c.J);
        shearAreasZ.set(eIdx, c.As2); shearAreasY.set(eIdx, c.As3);
        cantos.set(eIdx, dlF.d); anchos.set(eIdx, dlF.t2);
        const mm = (x: number) => Math.round(x * 10000) / 10;
        sectionShapes.set(eIdx, { type: "2L", h: dlF.d, b: dlF.t2, tf: dlF.tf, tw: dlF.tw, dis: dlF.dis,
          name: f.sec ?? `2L${mm(dlF.d)}X${mm(dlF.t2)}X${mm(dlF.tf)}X${mm(dlF.tw)}S${mm(dlF.dis)}` } as any);
      }
      const cftcF = m.frameCftc.get(f.id);
      if (cftcF) {
        // `cftc`: tubo redondo relleno. A e I transformadas exactas, As de Timoshenko
        // sobre la seccion transformada y J = Js + (Gc/Gs)·Jc (exacto en circulos
        // concentricos). OJO: SAP2000 (SD) y ETABS (Filled Steel Pipe) POLIGONIZAN
        // el circulo (48 y 32 lados, medido): su A queda 0.3 / 0.6 % por debajo.
        const c = cftPipeSectionEc(cftcF.D, cftcF.t, f.E, nu, cftcF.Ec, cftcF.nuC);
        areas.set(eIdx, c.A); I33.set(eIdx, c.Iz); I22.set(eIdx, c.Iy); J.set(eIdx, c.J);
        shearAreasZ.set(eIdx, c.As2); shearAreasY.set(eIdx, c.As3);
        cantos.set(eIdx, cftcF.D); anchos.set(eIdx, cftcF.D);
        // MASA REAL (14-sep-2026): ρs·As + ρc·Ac repartida sobre la A transformada (ver `cft` abajo).
        const di = cftcF.D - 2 * cftcF.t, AcC = Math.PI * di * di / 4, AsC = Math.PI * cftcF.D * cftcF.D / 4 - AcC;
        densities.set(eIdx, ((f.rho ?? 7.85) * AsC + cftcF.rhoC * AcC) / c.A);
        sectionShapes.set(eIdx, { type: "CFT", d: cftcF.D, tw: cftcF.t, fillE: cftcF.Ec, fillRho: cftcF.rhoC, steelRho: f.rho ?? 7.85,
          name: f.sec ?? `CFTC ${Math.round(cftcF.D * 1000)}X${Math.round(cftcF.t * 1000)}` });
      }
      const cftF = m.frameCft.get(f.id);
      if (cftF) {
        // `cft`: A e I transformadas al acero, As por Timoshenko sobre la seccion
        // transformada y J de Saint-Venant del compuesto — lo que usan SAP2000
        // (Section Designer) y ETABS (Filled Steel Tube). Pisa lo que dijera `frame`.
        const c = cftSectionEc(cftF.b, cftF.h, cftF.t, f.E, nu, cftF.Ec, cftF.nuC, cftF.tw);
        areas.set(eIdx, c.A); I33.set(eIdx, c.Iz); I22.set(eIdx, c.Iy); J.set(eIdx, c.J);
        shearAreasZ.set(eIdx, c.As2); shearAreasY.set(eIdx, c.As3);
        cantos.set(eIdx, cftF.h); anchos.set(eIdx, cftF.b);
        // MASA y PESO REALES (14-sep-2026): ρs·As + ρc·Ac, repartidos sobre la A transformada.
        // Antes era ρs·A_transformada: el relleno pesaba ρs/n (0.98 t/m³ con n = 8) en vez de
        // 2.4 t/m³ — en un tubo 250x10, 0.127 t/m contra 0.202 t/m reales (−37 %).
        const AcR = (cftF.b - 2 * cftF.tw) * (cftF.h - 2 * cftF.t), AsR = cftF.b * cftF.h - AcR;
        densities.set(eIdx, ((f.rho ?? 7.85) * AsR + cftF.rhoC * AcR) / c.A);
        const mm = (x: number) => Math.round(x * 1000);
        sectionShapes.set(eIdx, { type: "CFT", b: cftF.b, h: cftF.h, tw: cftF.tw, tf: cftF.t, fillE: cftF.Ec, fillRho: cftF.rhoC, steelRho: f.rho ?? 7.85,
          name: f.sec ?? `CFT ${mm(cftF.h)}X${mm(cftF.b)}X${mm(cftF.t)}${cftF.tw !== cftF.t ? `X${mm(cftF.tw)}` : ""}` });
      }
    }
    // `rigidzone auto [f]`: brazos AUTOMATICOS de ETABS («Automatic from Connectivity») en las barras
    // que no traen `endoffset`. Columna = barra vertical (< 20° de la vertical), viga = horizontal
    // (< 20°). Medidas: canto y ancho declarados (tokens D B, perfiles I/tubo) o, si no hay, el
    // rectangulo equivalente de A e I (h = √(12·I33/A), b = √(12·I22/A)).
    if (m.rigidZoneAuto !== undefined && m.rigidZone !== "off") {
      const rzA = typeof m.rigidZone === "number" ? m.rigidZone : m.rigidZoneAuto;
      const inclin = (e: number) => {
        const [a, b] = elements[e]; const d = [0, 1, 2].map((c) => nodes[b][c] - nodes[a][c]);
        return Math.atan2(Math.abs(d[2]), Math.hypot(d[0], d[1])) * 180 / Math.PI;   // 0 horizontal, 90 vertical
      };
      const canto = (e: number) => cantos.get(e) ?? Math.sqrt(12 * (I33.get(e) ?? 0) / (areas.get(e) || 1));
      const ancho = (e: number) => anchos.get(e) ?? Math.sqrt(12 * (I22.get(e) ?? 0) / (areas.get(e) || 1));
      const auto = brazosAutomaticosETABS(nodes as any, elements as any,
        (e) => (elements[e]?.length !== 2 ? null : inclin(e) > 70 ? "col" : inclin(e) < 20 ? "viga" : null),
        // columna con angulo 0: el canto (t3) va por el eje local 2 = X global; girada 90°, por Y
        (e, _n, enX) => { const g = ((localAngles.get(e) ?? 0) % 180 + 180) % 180; const girada = Math.abs(g - 90) < 45;
                          return (enX !== girada) ? canto(e) : ancho(e); },
        (e) => canto(e), rzA);
      let nAuto = 0;
      for (const [e, v] of auto) if (!endOffsets.has(e)) { endOffsets.set(e, v); nAuto++; }
      if (nAuto) console.log(`[CLI Modeler] rigidzone auto: ${nAuto} barras con brazos de ETABS (RZ = ${rzA})`);
    }
    // ── Cruces de barras SIN nudo comun (las X de arriostramiento) ─────────────
    // ETABS parte las dos barras en el cruce y les pone un nudo (MESHATINTERSECTIONS
    // "YES", su defecto); SAP2000 las deja cruzarse sin tocarse. Medido en el galpon
    // (2-sep-2026): con la misma malla Hekatan = SAP2000 exacto y ETABS -0.2 %, y la
    // diferencia era esto. Por defecto se hace como ETABS; `meshcross 0` = SAP2000.
    if (m.meshCross) {
      const dot = (u: number[], v: number[]) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
      const mapas: Map<number, any>[] = [elasticities, shearModuli, areas, I22, I33, J, densities, poissons,
        cantos, anchos, localAngles, shearAreasY, shearAreasZ, sectionShapes, frameLoadsElem];
      const copiar = (de: number, a: number) => { for (const mp of mapas) if (mp.has(de)) mp.set(a, mp.get(de)); };
      const nudoEn = (p: number[]) => {
        for (let i = 0; i < nodes.length; i++)
          if (Math.hypot(nodes[i][0] - p[0], nodes[i][1] - p[1], nodes[i][2] - p[2]) < 1e-6) return i;
        nodes.push([p[0], p[1], p[2]]); return nodes.length - 1;
      };
      const bb = (e: number[]) => { const A = nodes[e[0]], B = nodes[e[1]]; return [Math.min(A[0], B[0]), Math.min(A[1], B[1]), Math.min(A[2], B[2]), Math.max(A[0], B[0]), Math.max(A[1], B[1]), Math.max(A[2], B[2])]; };
      let nCruces = 0;
      for (let a = 0; a < elements.length; a++) {
        if (elements[a].length !== 2) continue;
        const ba = bb(elements[a]);
        for (let b = a + 1; b < elements.length; b++) {
          if (elements[b].length !== 2) continue;
          const [a0, a1] = elements[a], [b0, b1] = elements[b];
          if (a0 === b0 || a0 === b1 || a1 === b0 || a1 === b1) continue;
          const bbB = bb(elements[b]);
          if (ba[0] > bbB[3] + 1e-6 || bbB[0] > ba[3] + 1e-6 || ba[1] > bbB[4] + 1e-6 || bbB[1] > ba[4] + 1e-6 || ba[2] > bbB[5] + 1e-6 || bbB[2] > ba[5] + 1e-6) continue;
          const P = nodes[a0], Q = nodes[a1], R = nodes[b0], S = nodes[b1];
          const d1 = [Q[0] - P[0], Q[1] - P[1], Q[2] - P[2]], d2 = [S[0] - R[0], S[1] - R[1], S[2] - R[2]], r = [P[0] - R[0], P[1] - R[1], P[2] - R[2]];
          const aa = dot(d1, d1), bd = dot(d1, d2), cc = dot(d2, d2), dd = dot(d1, r), ee = dot(d2, r);
          const den = aa * cc - bd * bd;
          if (den < 1e-10 * aa * cc) continue;                       // paralelas
          const sP = (bd * ee - cc * dd) / den, tP = (aa * ee - bd * dd) / den;
          if (sP < 1e-6 || sP > 1 - 1e-6 || tP < 1e-6 || tP > 1 - 1e-6) continue;   // el cruce cae fuera de alguna
          const X = [P[0] + sP * d1[0], P[1] + sP * d1[1], P[2] + sP * d1[2]], Y = [R[0] + tP * d2[0], R[1] + tP * d2[1], R[2] + tP * d2[2]];
          if (Math.hypot(X[0] - Y[0], X[1] - Y[1], X[2] - Y[2]) > 1e-6) continue;    // se cruzan en planta pero no se tocan
          const nx = nudoEn(X);
          for (const e of [a, b]) {
            const [n0, n1] = elements[e]; const nuevo = elements.length;
            elements[e] = [n0, nx]; elements.push([nx, n1]); copiar(e, nuevo);
            const rel = momentReleases.get(e);
            if (rel) { momentReleases.set(e, [...rel.slice(0, 6), ...Array(6).fill(false)]); momentReleases.set(nuevo, [...Array(6).fill(false), ...rel.slice(6)]); }
            const eo = endOffsets.get(e);
            if (eo) { endOffsets.set(e, [eo[0], 0, eo[2]]); endOffsets.set(nuevo, [0, eo[1], eo[2]]); }
          }
          nCruces++;
        }
      }
      if (nCruces > 0) console.log(`[CLI Modeler] ${nCruces} cruces de barras partidos con nudo (como ETABS; meshcross 0 lo apaga)`);
    }
    for (const s of m.shells) {
      const idxs = s.pts.map(id => idToIdx.get(id));
      if (idxs.some(i => i === undefined)) {
        m.errors.push(`shell ${s.id}: algun nodo inexistente`);
        continue;
      }
      const eIdx = elements.length;
      shellIdxOf.set(s.id, eIdx);
      elements.push(idxs as Element);
      elasticities.set(eIdx, s.E);
      shearModuli.set(eIdx, s.E / (2 * 1.2));
      thicknesses.set(eIdx, s.t);
      densities.set(eIdx, s.rho ?? 2.45);
      const nuS = m.shellNu.get(s.id) ?? 0.2;
      poissons.set(eIdx, nuS);
      if (nuS !== 0.2) shearModuli.set(eIdx, s.E / (2 * (1 + nuS)));
      const tipo = m.shellTypes.get(s.id);
      if (tipo !== undefined) plateFormulations.set(eIdx, tipo);
      const dr = m.shellDrill.get(s.id) ?? m.shellDrillTodos;
      if (dr) { drillingTypes.set(eIdx, dr.tipo); if (dr.escala !== undefined) drillingPenaltyScales.set(eIdx, dr.escala); }
      const dk = m.deckSecs.get(s.id);
      if (dk) {
        // DECK: membrana de espesor tc; ρ equivalente con nervios y lámina (w en kN/m² → masa /g)
        const hormigon = dk.tc + (dk.sr > 0 ? dk.hr * (dk.wrt + dk.wrb) / 2 / dk.sr : 0);
        thicknesses.set(eIdx, dk.tc);
        densities.set(eIdx, ((s.rho ?? 2.45) * hormigon + dk.w / 9.80665) / dk.tc);
        // membrana = flexión 0 (abajo, con los modificadores). NO plateFormulations 2: en el solver
        // el 2 es el MITC4 con flexión (solo los exportadores lo leen como Membrane).
        deckSections.set(eIdx, { ...dk });
      }
    }

    // Supports/loads/springs: traducir IDs a indices internos
    const supports = new Map<number, [boolean,boolean,boolean,boolean,boolean,boolean]>();
    for (const [id, sp] of m.supports.entries()) {
      const idx = idToIdx.get(id);
      if (idx !== undefined) supports.set(idx, sp);
    }
    const groundDisplacements = new Map<number, [number,number,number,number,number,number]>();
    for (const [id, gdv] of m.groundDisp.entries()) {
      const idx = idToIdx.get(id);
      if (idx === undefined) { m.errors.push(`grounddisp ${id}: el nudo no existe`); continue; }
      const sp = supports.get(idx);
      if (!sp || gdv.some((v, k) => v !== 0 && !sp[k]))
        m.errors.push(`grounddisp ${id}: hay valores en GDL sin restringir (support); se ignoran, como SAP2000`);
      groundDisplacements.set(idx, [...gdv] as any);
    }
    const loads = new Map<number, [number,number,number,number,number,number]>();
    for (const [id, ld] of m.loads.entries()) {
      const idx = idToIdx.get(id);
      if (idx !== undefined) loads.set(idx, [...ld]);
    }
    const diaphragms = new Map<number, number>();
    for (const [id, d] of m.diaphragms.entries()) {
      const idx = idToIdx.get(id);
      if (idx !== undefined) diaphragms.set(idx, d);
    }
    const masses = new Map<number, number>();
    for (const [id, mm] of m.masses.entries()) {
      const idx = idToIdx.get(id);
      if (idx !== undefined) masses.set(idx, mm);
    }

    // ── frameload -> cargas nodales CONSISTENTES (fuerzas + momentos) ────────
    // Una carga repartida w sobre una barra de longitud L se sustituye por sus
    // fuerzas de empotramiento perfecto:
    //     F_i = F_j = w·L/2
    //     M_i = +(L²/12)·(t × w)      M_j = −(L²/12)·(t × w)
    // con t = versor de la barra. Esto es EXACTO para los desplazamientos y las
    // reacciones nodales, y es lo que distingue una viga continua de un reparto
    // por ancho tributario: sin los MOMENTOS, el apoyo interior de un vano ancho
    // recibe de menos y el extremo de mas (medido: −16 % y +23 % en el galpon).
    // Comprobacion del signo, viga en +x con carga hacia abajo w=(0,0,−q):
    // t×w = (0,+q,0) -> M_i = +qL²/12 alrededor de +y, que es el empotramiento
    // que da la teoria de vigas.
    // Cargas nodales de los patrones que NO son Dead (mismo reparto que las de Dead)
    const loadsOtros = new Map<string, Map<number, [number,number,number,number,number,number]>>();
    for (const [pat, mp] of m.loadsPat) {
      const dst = new Map<number, [number,number,number,number,number,number]>();
      for (const [id, ld] of mp) { const idx = idToIdx.get(id); if (idx !== undefined) dst.set(idx, [...ld] as any); }
      loadsOtros.set(pat, dst);
    }
    // Cargas de USUARIO por patron (antes de sumarles frameload y peso propio): para exportar a
    // SAP2000/SAFE cada patron por separado (el s2k/f2k solo sacaban Dead, y ya con todo sumado).
    const cargasPorPatron: Record<string, Map<number, number[]>> = { Dead: new Map([...loads].map(([k, v]) => [k, [...v]])) };
    for (const [pat, mp] of loadsOtros) cargasPorPatron[pat] = new Map([...mp].map(([k, v]) => [k, [...v]]));
    const tandasFL: Array<[Map<number, [number, number, number]>, Map<number, [number,number,number,number,number,number]>]> =
      [[m.frameLoads, loads]];
    for (const [pat, fl] of m.frameLoadsPat) {
      if (!loadsOtros.has(pat)) loadsOtros.set(pat, new Map());
      tandasFL.push([fl, loadsOtros.get(pat)!]);
    }
    // los mapas de la barra con los nombres de ElementInputs (para φ y releases, como lo verá analyze())
    const eiParaCarga = { elasticities, shearModuli, areas, momentsOfInertiaY: I22, momentsOfInertiaZ: I33,
                          shearAreasY, shearAreasZ, endOffsets, momentReleases, localAngles };
    for (const [frameLoadsTanda, destinoTanda] of tandasFL) if (frameLoadsTanda.size) {
      const acum = (idx: number, v: number[]) => {
        const a = destinoTanda.get(idx) ?? [0, 0, 0, 0, 0, 0];
        destinoTanda.set(idx, [a[0]+v[0], a[1]+v[1], a[2]+v[2],
                        a[3]+v[3], a[4]+v[4], a[5]+v[5]] as
                       [number,number,number,number,number,number]);
      };
      for (const [fid, w] of frameLoadsTanda.entries()) {
        const f = m.frames.find(fr => fr.id === fid);
        if (!f) { m.errors.push(`frameload ${fid}: no existe esa barra`); continue; }
        const iI = idToIdx.get(f.nI), iJ = idToIdx.get(f.nJ);
        if (iI === undefined || iJ === undefined) continue;
        // w·L/2 y ±(L²/12)(t × w); con brazos rigidos de CSI (rz > 0), la parte flexible mas
        // la carga del brazo, que va directa al nudo (hekatan-fem/src/utils/cargaUniformeBarra.ts)
        // (1-dic-2026) condensado por sus RELEASES con la viga de Timoshenko del solver, el MISMO vector que analyze()
        // y la secuencia constructiva restan como empotramiento: una barra articulada no lleva wL²/12 al nudo suelto
        // (empotrada-articulada L = 6, 10 kN/m: antes −30/−30, ahora −wL²/(2(4+φ)) / 0).
        const eIdxFL = idxDeBarra.get(fid);
        const eq = eIdxFL === undefined
          ? cargaUniformeBarra(nodes[iI], nodes[iJ], w, m.frameEndOffsets.get(fid))
          : cargaUniformeBarraCondensada(nodes[iI], nodes[iJ], w, eiParaCarga, eIdxFL, m.frameEndOffsets.get(fid));
        if (!eq) continue;
        acum(iI, eq.slice(0, 6));
        acum(iJ, eq.slice(6, 12));
      }
    }

    // ── CARGA DE SUPERFICIE -> vector de fuerzas nodales CONSISTENTE ────────
    // Una carga de area entra al FEM por un unico camino: su vector de fuerzas
    // nodales equivalente, f_i = integral(N_i * q * dA). No hay otro. Por eso
    // calcularlo aca, antes de llamar al solver, da el MISMO resultado que
    // hacerlo dentro del kernel: es la definicion, no un atajo.
    //
    // Se integra en el cuadrado patron con Gauss 2x2 y el jacobiano REAL. En un
    // rectangulo sale q*A/4 en cada nudo; en un cuadrilatero deformado NO, y ahi
    // esta la diferencia con repartir el area entre 4. Verificado contra ETABS
    // (galpon-bodega-electoral/re_carga_area_etabs.py): la suma da q por el area
    // exacta del poligono, tambien en trapecio y en triangulo.
    const cargaDeArea = new Map<number, number>();
    const G2 = 1 / Math.sqrt(3);
    const GAUSS: Array<[number, number]> = [[-G2, -G2], [G2, -G2], [G2, G2], [-G2, G2]];
    for (const s of m.shells) {
      const q = m.shellLoads.get(s.id);
      if (!q) continue;
      if (m.deckTributario.has(s.id)) continue;   // `deck etabs`: ya fue a las barras de borde
      const idx = s.pts.map((p) => idToIdx.get(p));
      if (idx.some((i) => i === undefined)) {
        m.errors.push(`areaload ${s.id}: algun nodo inexistente`);
        continue;
      }
      const P = idx.map((i) => nodes[i as number]);
      if (idx.length === 3) {
        // triangulo lineal: el vector consistente es exacto, q·A/3 a cada nudo
        const u = [0, 1, 2].map((k) => P[1][k] - P[0][k]), v = [0, 1, 2].map((k) => P[2][k] - P[0][k]);
        const A = Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
        for (const i of idx as number[]) {
          const prev = loads.get(i) ?? [0, 0, 0, 0, 0, 0];
          prev[2] += q * A / 3;
          loads.set(i, prev as [number,number,number,number,number,number]);
          cargaDeArea.set(i, (cargaDeArea.get(i) ?? 0) + q * A / 3);
        }
        continue;
      }
      const f = [0, 0, 0, 0];
      for (const [xi, eta] of GAUSS) {
        const N = [0.25 * (1 - xi) * (1 - eta), 0.25 * (1 + xi) * (1 - eta),
                   0.25 * (1 + xi) * (1 + eta), 0.25 * (1 - xi) * (1 + eta)];
        const dNx = [-0.25 * (1 - eta), 0.25 * (1 - eta), 0.25 * (1 + eta), -0.25 * (1 + eta)];
        const dNe = [-0.25 * (1 - xi), -0.25 * (1 + xi), 0.25 * (1 + xi), 0.25 * (1 - xi)];
        // vectores tangentes: sirven para cualquier plano, no solo el XY
        const a = [0, 1, 2].map((k) => dNx.reduce((s2, d, i) => s2 + d * P[i][k], 0));
        const b = [0, 1, 2].map((k) => dNe.reduce((s2, d, i) => s2 + d * P[i][k], 0));
        const cr = [a[1] * b[2] - a[2] * b[1],
                    a[2] * b[0] - a[0] * b[2],
                    a[0] * b[1] - a[1] * b[0]];
        const detJ = Math.hypot(cr[0], cr[1], cr[2]);   // area diferencial real
        for (let i = 0; i < 4; i++) f[i] += N[i] * q * detJ;
      }
      // Auricchio-Taylor (shelltype 5): el w está LIGADO a los giros, y su carga consistente lleva
      // además MOMENTOS en los nudos (FEAPpv plate2q). Se calculan en un sistema del plano del paño
      // (e1, e2, n con los nudos antihorarios) con la componente normal de la carga, y se pasan a
      // globales como M = Mx·e1 + My·e2. Sin ellos la placa sale 2-3 % más flexible (29-sep-2026).
      const esAT = m.shellTypes.get(s.id) === 5;
      if (esAT) {
        const d1 = [0, 1, 2].map((c) => P[2][c] - P[0][c]), d2 = [0, 1, 2].map((c) => P[3][c] - P[1][c]);
        let n = [d1[1] * d2[2] - d1[2] * d2[1], d1[2] * d2[0] - d1[0] * d2[2], d1[0] * d2[1] - d1[1] * d2[0]];
        const nl = Math.hypot(n[0], n[1], n[2]); n = n.map((v) => v / nl);
        let e1 = [0, 1, 2].map((c) => P[1][c] - P[0][c]); const e1n = e1.reduce((z, v, c) => z + v * n[c], 0);
        e1 = e1.map((v, c) => v - e1n * n[c]); const l1 = Math.hypot(e1[0], e1[1], e1[2]); e1 = e1.map((v) => v / l1);
        const e2 = [n[1] * e1[2] - n[2] * e1[1], n[2] * e1[0] - n[0] * e1[2], n[0] * e1[1] - n[1] * e1[0]];
        const xl = P.map((p) => [0, 1, 2].reduce((z, c) => z + (p[c] - P[0][c]) * e1[c], 0));
        const yl = P.map((p) => [0, 1, 2].reduce((z, c) => z + (p[c] - P[0][c]) * e2[c], 0));
        const Fat = placaAT(xl, yl, 1, 0.2, 1, q * n[2]).F;   // la carga no depende de E, ν ni t
        for (let i = 0; i < 4; i++) {
          const k = idx[i] as number;
          const prev = loads.get(k) ?? [0, 0, 0, 0, 0, 0];
          const Mx = Fat[3 * i + 1], My = Fat[3 * i + 2];
          for (let c = 0; c < 3; c++) prev[3 + c] += Mx * e1[c] + My * e2[c];
          loads.set(k, prev as [number,number,number,number,number,number]);
        }
      }
      for (let i = 0; i < 4; i++) {
        const k = idx[i] as number;
        const prev = loads.get(k) ?? [0, 0, 0, 0, 0, 0];
        prev[2] += f[i];                                 // Fz
        loads.set(k, prev as [number,number,number,number,number,number]);
        // Se anota APARTE cuanto de la carga de ese nudo vino del area. El
        // solver usa `loads` y no le importa, pero el exportador e2k si: ahi
        // la carga se escribe como AREALOAD sobre el objeto, y si ademas
        // saliera como POINTLOAD quedaria contada DOS VECES.
        cargaDeArea.set(k, (cargaDeArea.get(k) ?? 0) + f[i]);
      }
    }
    // PESO PROPIO. Igual que `apply_selfweight` del motor de Python: barras
    // rho*A*L*g repartido a medias, cascaras rho*t*A/4 a cada esquina. La barra
    // con `endoffset` pesa por su luz libre si es VIGA (< 20 grados con la
    // horizontal); columna y diagonal por la longitud entera.
    // Dead SIN el peso propio (usuario + cargas de barra): para exportar en modo «auto», donde el peso lo pone CSI.
    const deadSinPeso = new Map([...loads].map(([k, v]) => [k, [...v]]));
    // vector nodal equivalente del peso propio de cada BARRA (globales, 12): la secuencia constructiva lo pone en su etapa
    const pesoPropioEq = new Map<number, number[]>();
    const fctSW = m.selfWeight ? factoresDelCaso() : null;
    // φ = 12EI/(G·As·L²) de cada plano (1-2: I33 con As2; 1-3: I22 con As3; As = 5/6·A si no se da), para condensar la
    // carga por los releases con la MISMA viga de Timoshenko que el solver
    const phiTimoshenko = (i: number, Lb: number): [number, number] => {
      const E0 = elasticities.get(i) ?? 0, G0e = shearModuli.get(i) ?? E0 / 2.4, A0 = areas.get(i) ?? 0;
      const ph = (I: number, As: number) => (G0e > 0 && As > 0 && Lb > 0 ? (12 * E0 * I) / (G0e * As * Lb * Lb) : 0);
      return [ph(I33.get(i) ?? 0, shearAreasZ.get(i) ?? (5 / 6) * A0), ph(I22.get(i) ?? 0, shearAreasY.get(i) ?? (5 / 6) * A0)];
    };
    if (m.selfWeight) {
      const G = 9.80665;
      const swSkip = new Set<number>();   // `deck etabs`: membranas cuyo peso ya fue a las barras
      for (const [sid, eIdx] of shellIdxOf) if (m.deckTributario.has(sid)) swSkip.add(eIdx);
      const addFz = (k: number, fz: number) => {
        const prev = loads.get(k) ?? [0, 0, 0, 0, 0, 0];
        prev[2] += fz;
        loads.set(k, prev as [number,number,number,number,number,number]);
      };
      elements.forEach((e, i) => {
        const rho = densities.get(i) ?? 0;
        if (!rho) return;
        if (swSkip.has(i)) return;
        if (e.length === 2) {
          const A = areas.get(i) ?? 0;
          const p0 = nodes[e[0]], p1 = nodes[e[1]];
          const d = [p1[0]-p0[0], p1[1]-p0[1], p1[2]-p0[2]];
          let L = Math.hypot(d[0], d[1], d[2]);
          const eo = endOffsets.get(i);
          if (eo) {
            const dh = Math.hypot(d[0], d[1]);
            const esViga = dh > 1e-9 &&
              Math.abs(Math.atan2(Math.abs(d[2]), dh)) * 180 / Math.PI < 20;
            if (esViga) L = Math.max(L - eo[0] - eo[1], 0);
          }
          // CONSISTENTE, como `frameload` y como CSI: fuerzas w·L/2 Y los momentos de
          // empotramiento (L²/12)·(t×w). Solo fuerzas daba 0.66 % en los nudos del
          // mezanine 1x1 contra SAP2000/ETABS con el MISMO peso total (4-sep-2026).
          const Lfull = Math.hypot(d[0], d[1], d[2]);
          const wz = -A * rho * G * m.selfWeight;          // kN/m, global -z
          const t = [d[0] / Lfull, d[1] / Lfull, d[2] / Lfull];
          const c = L * L / 12;
          const txw = [t[1] * wz, -t[0] * wz, 0];        // t × (0,0,wz)
          const acumSW = (k: number, v: number[]) => {
            const prev = loads.get(k) ?? [0, 0, 0, 0, 0, 0];
            loads.set(k, [prev[0]+v[0], prev[1]+v[1], prev[2]+v[2], prev[3]+v[3], prev[4]+v[4], prev[5]+v[5]] as
                      [number,number,number,number,number,number]);
          };
          // condensado por los releases (una barra articulada no lleva wL²/12 al nudo), como `deck` y e2kAHeks, con la
          // MISMA viga de Timoshenko que el solver (φ de su sección)
          const eq = condensarCargaPorLiberaciones(
            [0, 0, wz * L / 2, c * txw[0], c * txw[1], 0, 0, 0, wz * L / 2, -c * txw[0], -c * txw[1], 0],
            p0, p1, momentReleases.get(i), localAngles.get(i) ?? 0, ...phiTimoshenko(i, Lfull));
          acumSW(e[0], eq.slice(0, 6));
          acumSW(e[1], eq.slice(6, 12));
          // (1-dic-2026) ...y su EMPOTRAMIENTO (−eq) para analyze(), en el patrón Dead. Antes solo iban las fuerzas
          // nodales: reacciones y desplazamientos exactos, pero la barra salía sin su wL²/12 (biempotrada: M = 0 en los
          // extremos; voladizo 15.89 en vez de wL²/2 = 19.06). Mismo criterio que `fixedend` del e2k.
          pesoPropioEq.set(i, eq);
          const fe = eq.map((x) => -x);
          const mpD = fixedEndPorPatron.get("Dead") ?? (fixedEndPorPatron.set("Dead", new Map()), fixedEndPorPatron.get("Dead")!);
          const aD = mpD.get(i); mpD.set(i, aD ? aD.map((x, q) => x + fe[q]) : fe);
          const kD = fctSW ? (fctSW.Dead ?? 0) : 1;
          if (kD) { const a = frameFixedEnd.get(i) ?? new Array(12).fill(0); frameFixedEnd.set(i, a.map((x, q) => x + kD * fe[q])); }
        } else if (e.length === 4 || e.length === 3) {
          const t = thicknesses.get(i) ?? 0;
          const P = e.map(n => nodes[n]);
          let area2 = 0;
          for (let k = 1; k < e.length - 1; k++) {
            const u = [P[k][0]-P[0][0], P[k][1]-P[0][1], P[k][2]-P[0][2]];
            const v = [P[k+1][0]-P[0][0], P[k+1][1]-P[0][1], P[k+1][2]-P[0][2]];
            const cr = [u[1]*v[2]-u[2]*v[1], u[2]*v[0]-u[0]*v[2], u[0]*v[1]-u[1]*v[0]];
            area2 += Math.hypot(cr[0], cr[1], cr[2]) / 2;
          }
          const W = area2 * t * rho * G * m.selfWeight;
          for (const n of e) addFz(n, -W / e.length);
        }
      });
    }
    const springsList: Array<{node:number; dof:number; k:number}> = [];
    // Muelles SOLO COMPRESIÓN (suelo que no tira): el solve itera con la ley Gap de CSI sobre
    // `springsComp` (uno por nudo). En `springsList` siguen como siempre (lineales, todos activos):
    // de ahí leen el modal y los exportadores; `sustituidos` son los registros que el solve cambia.
    // (Traído de la rama zapata-levantamiento, ecdcb6059, el 29-sep-2026: en main no estaba y el
    // sitio público resolvía LINEAL las zapatas con `compresion`.)
    const springsComp: Array<{node:number; dof:number; k:number; traccion?: boolean}> = [];
    const sustituidos = new Set<{node:number; dof:number; k:number}>();
    const compPorNudo = new Map<number, number>();         // nudo -> k (uz) de muelles de área comp
    for (const sp of m.springs) {
      const idx = idToIdx.get(sp.node);
      if (idx === undefined) continue;
      const rec = { node: idx, dof: sp.dof, k: sp.k };
      springsList.push(rec);
      if (sp.comp || sp.trac) { springsComp.push({ ...rec, ...(sp.trac ? { traccion: true } : {}) }); sustituidos.add(rec); }
    }
    // Muelles de AREA: registro con nudo negativo = -(elemento+1); gdl -1 consistente, -3 nodal
    const areaSpringsComp = new Set<number>();              // ids de shell con `compresion` ya repartidos
    for (const as of m.areaSprings) {
      const eIdx = shellIdxOf.get(as.id);
      if (eIdx === undefined) { m.errors.push(`areaspring ${as.id}: no existe esa cascara`); continue; }
      if (as.comp) {
        // El Gap de CSI es un muelle POR NUDO (SAP2000/ETABS/SAFE reparten el de área por ∫N_i dA).
        // Solo para cáscaras horizontales (normal ±z), que es el caso de zapatas y losas de cimentación.
        const el = elements[eIdx] as number[];
        const P = el.map((n) => nodes[n] as number[]);
        const horizontal = P.every((q) => Math.abs(q[2] - P[0][2]) < 1e-9);
        if (horizontal) {
          const w = pesosAreaNudos(P);
          el.forEach((n, i) => compPorNudo.set(n, (compPorNudo.get(n) ?? 0) + as.ks * w[i]));
          areaSpringsComp.add(as.id);
          // lineal y nodal (-3) para el modal: el Gap lineal «cerrado» es k (CSI, Linear Effective Stiffness)
          const rec = { node: -(eIdx + 1), dof: -3, k: as.ks };
          springsList.push(rec); sustituidos.add(rec);
          continue;
        }
        m.errors.push(`areaspring ${as.id} compresion: solo en cáscaras horizontales; se toma LINEAL`);
      }
      springsList.push({ node: -(eIdx + 1), dof: as.nodal ? -3 : -1, k: as.ks });
    }
    for (const [n, k] of compPorNudo) springsComp.push({ node: n, dof: 2, k });
    // Todos los muelles de área horizontales repartidos a nudos (∫N_i dA): para exportar a programas que
    // solo tienen resortes de nudo (OpenSees de la zapata).
    {
      const porNudo = new Map<number, { k: number; comp: boolean }>();
      for (const as of m.areaSprings) {
        const eIdx = shellIdxOf.get(as.id); if (eIdx === undefined) continue;
        const el = elements[eIdx] as number[]; const P = el.map((n) => nodes[n] as number[]);
        if (!P.every((q) => Math.abs(q[2] - P[0][2]) < 1e-9)) continue;
        const w = pesosAreaNudos(P);
        el.forEach((n, i) => { const o = porNudo.get(n) ?? { k: 0, comp: !!as.comp }; o.k += as.ks * w[i]; porNudo.set(n, o); });
      }
      (window as any).__hekatanCliMuellesNodales = [...porNudo].map(([node, o]) => ({ node, k: o.k, comp: o.comp }));
    }
    // `edge etabs`: nudos colgados sobre aristas de cascara -> registro gdl -2, k = indice del nudo
    if (m.edgeEtabs || m.bordeInterp) {
      const lin = m.edgeLineal;
      const enShell = new Set<number>();
      const shellsIdx: number[] = [];
      const linDe = new Set<number>();   // cáscaras que atan sus colgados por interpolación lineal (membranas con `bordeinterpolado`)
      elements.forEach((el, e) => { if (el.length === 3 || el.length === 4) { shellsIdx.push(e); for (const n of el) enShell.add(n); } });
      if (m.edgeSoloFlexion || m.bordeInterp) {
        // las membranas (flexión M11 M22 M12 = 0 en `shellmod`): fuera de `edge muros`; con `bordeinterpolado` atan por interpolación lineal
        const idDe = new Map<number, number>(); for (const [id, ix] of shellIdxOf) idDe.set(ix, id);
        for (let q = shellsIdx.length - 1; q >= 0; q--) {
          const d = m.shellModsDir.get(idDe.get(shellsIdx[q]) ?? -1);
          if (d && Math.abs(d[3] ?? 1) + Math.abs(d[4] ?? 1) + Math.abs(d[5] ?? 1) < 1e-9) {
            if (m.bordeInterp) linDe.add(shellsIdx[q]);
            if (m.edgeSoloFlexion || !m.edgeEtabs) shellsIdx.splice(q, 1);
          }
        }
        for (const e of linDe) if (!shellsIdx.includes(e)) shellsIdx.push(e);   // las membranas vuelven, ahora por interpolación lineal
      }
      let nColgados = 0;
      // un nudo colgado de DOS paños (arista compartida): el 2.º solo ata a lo largo de la arista (-9); las dos «perpendiculares» (casi paralelas si
      // la arista es un pliegue) atarian tambien la traslacion normal
      const atadoInterp = new Set<number>();
      for (const e of shellsIdx) {
        const el = elements[e] as number[];
        const P = el.map(n => nodes[n]);
        const bb = [0, 1, 2].map(d => [Math.min(...P.map(q => q[d])), Math.max(...P.map(q => q[d]))]);
        for (let h = 0; h < nodes.length; h++) {
          if (el.includes(h)) continue;
          const X = nodes[h];
          // caja con holgura: 1e-6 m (edge etabs) o tolE * tamano del elemento (edge lineal: SAFE deja ~1e-6 m de ruido)
          const linE = lin || linDe.has(e);
          const tolE = linE ? 1e-4 : 1e-6;
          const hb = linE ? tolE * Math.max(bb[0][1] - bb[0][0], bb[1][1] - bb[1][0], bb[2][1] - bb[2][0]) : 1e-6;
          if (X[0] < bb[0][0] - hb || X[0] > bb[0][1] + hb || X[1] < bb[1][0] - hb || X[1] > bb[1][1] + hb || X[2] < bb[2][0] - hb || X[2] > bb[2][1] + hb) continue;
          // sobre alguna arista (i, j), estrictamente dentro
          let colgado = false;
          for (let k = 0; k < el.length && !colgado; k++) {
            const A = P[k], B = P[(k + 1) % el.length];
            const d = [B[0] - A[0], B[1] - A[1], B[2] - A[2]]; const L2 = d[0] * d[0] + d[1] * d[1] + d[2] * d[2]; if (L2 < 1e-24) continue;
            const q = [X[0] - A[0], X[1] - A[1], X[2] - A[2]]; const t = (q[0] * d[0] + q[1] * d[1] + q[2] * d[2]) / L2;
            if (t <= 1e-6 || t >= 1 - 1e-6) continue;
            const r = [q[0] - t * d[0], q[1] - t * d[1], q[2] - t * d[2]];
            if (Math.hypot(r[0], r[1], r[2]) <= tolE * Math.sqrt(L2)) colgado = true;
          }
          if (!colgado) continue;
          // `edge etabs`: solo si el nudo pertenece a OTRO elemento (si no, esta suelto y no hay que
          // atarlo). `edge lineal` ata todos, como SAFE (un punto cargado sobre una arista va al @LC).
          const usado = lin || elements.some((el2, e2) => e2 !== e && (el2 as number[]).includes(h));
          if (!usado) continue;
          springsList.push({ node: -(e + 1), dof: linDe.has(e) ? (atadoInterp.has(h) ? -9 : -7) : lin ? -4 : -2, k: h }); nColgados++;
          if (linDe.has(e)) atadoInterp.add(h);
        }
      }
      if (nColgados) console.log(`[CLI Modeler] edge ${lin ? "lineal" : "etabs"}: ${nColgados} nudo(s) colgado(s) atado(s) a su arista (${lin ? "lineal" : "Hermite"})`);
    }

    // ── Solidos H8 (`hex`): 8 nudos, 3 GDL por nudo ────────────────────────
    const solidIdx: number[] = [];
    for (const so of m.solids) {
      const idxs = so.pts.map(id => idToIdx.get(id));
      if (idxs.some(i => i === undefined)) { m.errors.push(`hex ${so.id}: algun nodo inexistente`); continue; }
      const eIdx = elements.length;
      elements.push(idxs as unknown as Element);
      elasticities.set(eIdx, so.E); poissons.set(eIdx, so.nu);
      shearModuli.set(eIdx, so.E / (2 * (1 + so.nu))); densities.set(eIdx, so.rho);
      solidIdx.push(eIdx);
      // Peso propio del H8: ρ·g·V a partes iguales en los 8 nudos (el reparto de su masa en el
      // modal). Faltaba: con `selfweight 1` un muro de solidos no pesaba nada (19-sep-2026).
      // V exacto para caras planas: 6 tetraedros sobre la diagonal 0-6.
      if (m.selfWeight && so.rho) {
        const P = (idxs as number[]).map(i => nodes[i]);
        const tet = (a: number, b: number, c: number, d: number) => {
          const u = [0, 1, 2].map(k => P[b][k] - P[a][k]), v = [0, 1, 2].map(k => P[c][k] - P[a][k]), w = [0, 1, 2].map(k => P[d][k] - P[a][k]);
          return Math.abs(u[0] * (v[1] * w[2] - v[2] * w[1]) - u[1] * (v[0] * w[2] - v[2] * w[0]) + u[2] * (v[0] * w[1] - v[1] * w[0])) / 6;
        };
        const V = tet(0, 1, 2, 6) + tet(0, 2, 3, 6) + tet(0, 3, 7, 6) + tet(0, 7, 4, 6) + tet(0, 4, 5, 6) + tet(0, 5, 1, 6);
        const W = V * so.rho * 9.80665 * m.selfWeight;
        for (const n of idxs as number[]) {
          const prev = loads.get(n) ?? [0, 0, 0, 0, 0, 0];
          prev[2] -= W / 8;
          loads.set(n, prev as [number, number, number, number, number, number]);
        }
      }
    }

    states.nodes.val = nodes;
    states.elements.val = elements;
    // Los resortes van DENTRO de nodeInputs. Antes `springsList` era una
    // variable local que solo se le pasaba a `deform`, asi que el modal no podia
    // verlos por mucho que el .heks los trajera: la cimentacion del RIOCHICO se
    // apoya en 612 resortes de balasto y el modal la veia flotando.
    // ── CARGAS NOCIONALES (`nocional`): factor × la gravedad del patrón base, en horizontal ──
    const patronFinal = (p: string) => /^dead$/i.test(p) ? loads : loadsOtros.get(p);
    for (const nc of m.nocionales) {
      const base = patronFinal(nc.base);
      if (!base) { m.errors.push(`nocional ${nc.nombre}: no hay cargas del patrón ${nc.base}`); continue; }
      const dst = loadsOtros.get(nc.nombre) ?? loadsOtros.set(nc.nombre, new Map()).get(nc.nombre)!;
      for (const [n, v] of base) {
        const h = nc.factor * -(v[2] ?? 0);
        if (!h) continue;
        const a = dst.get(n) ?? [0, 0, 0, 0, 0, 0];
        a[nc.dir] += h;
        dst.set(n, a as [number, number, number, number, number, number]);
      }
      cargasPorPatron[nc.nombre] = new Map([...dst].map(([k, v]) => [k, [...v]]));
    }
    // ── FUENTE DE MASA desde las CARGAS (`masssource … Patrón factor`): m = Σ f·(−Fz)/g en cada nudo ──
    if (m.fuenteMasa?.patrones.length) {
      for (const [p, f] of m.fuenteMasa.patrones) {
        const src = patronFinal(p);
        if (!src) { m.errors.push(`masssource: no hay cargas del patrón ${p}`); continue; }
        for (const [n, v] of src) {
          const mm = f * -(v[2] ?? 0) / 9.80665;
          if (mm) masses.set(n, (masses.get(n) ?? 0) + mm);
        }
      }
    }
    // Cada patrón COMPLETO (cargas de barra incluidas; Dead con y sin peso propio): el .e2k lo escribe por patrón
    // para que ETABS y SAP2000 tengan los mismos casos que Struct (16-oct-2026).
    const patronesFinales: Record<string, Map<number, number[]>> = { Dead: new Map([...loads].map(([k, v]) => [k, [...v]])) };
    for (const [p, mp] of loadsOtros) patronesFinales[p] = new Map([...mp].map(([k, v]) => [k, [...v]]));
    states.nodeInputs.val = { supports, groundDisplacements, loads, masses, diaphragms, cargasPorPatron, patronesFinales, deadSinPeso,
                              springs: springsList } as any;
    if ((states as any).springs) (states as any).springs.val = springsList;
    // Modificadores por elemento, indexados como los shells en `elements`
    const membraneModifiers = new Map<number, number>();
    const bendingModifiers = new Map<number, number>();
    const shellModifiers = new Map<number, number[]>();
    // Se guardan para el EXPORTADOR e2k, no para el solver: la carga de area
    // ya se repartio a los nudos arriba, pero ETABS la escribe como AREALOAD
    // sobre el objeto. Si se exporta ya repartida, al reimportar queda clavada
    // en los nudos y deja de redistribuirse al cambiar la malla.
    const shellSurfaceLoads = new Map<number, number>();
    const shellAngles = new Map<number, number>();
    for (const s of m.shells) {
      const eIdx = shellIdxOf.get(s.id);
      if (eIdx === undefined) continue;
      const qs = m.shellLoads.get(s.id);
      if (qs !== undefined) shellSurfaceLoads.set(eIdx, qs);
      const ang = m.shellAngles.get(s.id);
      if (ang !== undefined) shellAngles.set(eIdx, ang);
      const dir = m.shellModsDir.get(s.id);
      if (dir) {
        shellModifiers.set(eIdx, dir);
        // Y ADEMAS el par escalar equivalente. `deform` lee los 8 direccionales,
        // pero el MODAL solo lee membraneModifiers/bendingModifiers: si aqui se
        // hacia `continue`, esos dos mapas quedaban vacios y el modal armaba el
        // deck con flexion 1 (losa maciza) mientras el estatico lo armaba con la
        // flexion 0 declarada. Salian dos rigideces distintas para el MISMO
        // modelo — en el mezanine, +12.6 % en UY y +28 % en el modo vertical.
        // Promediar F11/F22 y M11/M22 es exacto cuando el shell es isotropo
        // (el caso de un `shellmod ID 1 1 1 0 0 0 1 1`) y aproximado solo si es
        // de verdad ortotropo.
        membraneModifiers.set(eIdx, (dir[0] + dir[1]) / 2);
        bendingModifiers.set(eIdx, (dir[3] + dir[4]) / 2);
        continue;
      }
      const mods = m.shellMods.get(s.id);
      if (mods) {
        membraneModifiers.set(eIdx, mods[0]);
        bendingModifiers.set(eIdx, mods[1]);
      } else if (m.deckSecs.has(s.id)) {
        // `decksec` sin shellmod: el deck de ETABS es membrana (ShellType 3 siempre)
        membraneModifiers.set(eIdx, 1);
        bendingModifiers.set(eIdx, 0);
      }
    }

    states.elementInputs.val = {
      elasticities, shearModuli, areas,
      // Con los ejes locales en convencion CSI, momentsOfInertiaY gobierna la
      // flexion en el plano 1-3 (= I22) y momentsOfInertiaZ la del 1-2 (= I33).
      // Antes era al reves, y por eso el mapeo aqui esta cruzado respecto a la
      // version anterior: el token del .heks no cambio, cambio el motor.
      momentsOfInertiaY: I22, momentsOfInertiaZ: I33,
      torsionalConstants: m.torsionFactor !== 1 ? new Map([...J].map(([k, v]) => [k, v * m.torsionFactor])) : J,   // `torsion safe`
      densities, poissonsRatios: poissons, thicknesses,
      membraneModifiers, bendingModifiers, shellModifiers,
      shellSurfaceLoads, shellAngles, cargaDeArea, cantos, anchos, sectionShapes, localAngles,
      shearAreasY, shearAreasZ, momentReleases, endOffsets, plateFormulations, drillingTypes, drillingPenaltyScales,
      // PUNTO DE INSERCION del e2k (`e2klinea … CARDINALPT n`): el motor ya lo modela (insertionPoint.ts, medido contra
      // SAP2000 en el .s2k) pero el e2k solo lo guardaba como texto. Vertical: 1-3 abajo, 4-6 medio, 7-9 arriba; el
      // centroide queda D/2 por debajo del nudo (d2 = -D/2). Lateral y 11 aun no. Mismo criterio que s2kParser.
      insertionOffsets: (() => {
        const ins = new Map<number, [number, number]>();
        asignaLinea.forEach((txt, e) => {
          // Sin `TRANSFORMSTIFF "Yes"` ETABS NO transforma la rigidez al punto de insercion («Don't transform frame stiffness
          // for offsets from centroid»): el CARDINALPT es solo geometria y el analisis es el del centroide. Medido en el mercado
          // (14745 barras, 2714 con CARDINALPT 8, todas NoTransform = Yes): quitar el CARDINALPT no cambia ni un desplazamiento
          // de ETABS (2.8e-15 mm). El e2k escribe TRANSFORMSTIFF "Yes" solo cuando esta activado.
          const d = desfaseDeInsercionE2k(txt, cantos.get(e) ?? 0);
          if (d) ins.set(e, d);
        });
        return ins.size ? ins : undefined;
      })(),
      deckSections,
      frameLoads: frameLoadsElem,
      ...(frameFixedEnd.size ? { frameFixedEnd } : {}),
      // vector nodal del peso propio de cada barra (con su `selfweight` y sus releases): la secuencia constructiva lo usa
      ...(pesoPropioEq.size ? { pesoPropioEq } : {}),
      // por patron y por indice de elemento, para exportar cada patron (s2k/f2k)
      frameLoadsPorPatron: (() => {
        const out: Record<string, Map<number, [number, number, number]>> = { Dead: frameLoadsElem };
        const eDe = new Map<number, number>();
        elements.forEach((el, e) => { if (el.length === 2) { const f = m.frames.find(fr => idToIdx.get(fr.nI) === el[0] && idToIdx.get(fr.nJ) === el[1]); if (f) eDe.set(f.id, e); } });
        for (const [pat, mp] of m.frameLoadsPat) {
          const d = new Map<number, [number, number, number]>();
          for (const [fid, w] of mp) { const e = eDe.get(fid); if (e !== undefined) d.set(e, w); }
          out[pat] = d;
        }
        return out;
      })(),
      combos: m.combos,
      secuencias: m.secuencias,
      fuenteMasa: m.fuenteMasa,
      pisosZ: m.pisosZ,
      ...(m.shellWarp === false ? { shellWarp: false } : {}),
      espectros: m.espectros,
      casosRS: m.casosRS,
      fcExport: m.fc,
      // muelle de AREA por cascara (indice de elemento): ks, nodal, solo compresion
      areaSpringsExport: new Map(m.areaSprings.map(a => [shellIdxOf.get(a.id), { ks: a.ks, nodal: a.nodal, comp: !!a.comp }]).filter(([e]) => e !== undefined) as any),
      meshAtIntersections: m.meshCross,
      comportamiento: m.comportamiento,
      e2kPaso: m.e2kPaso,
      tipoAreaE2k: m.tipoArea?.size ? new Map([...m.tipoArea].map(([sid, tp]) => [shellIdxOf.get(sid), tp]).filter(([e]) => e !== undefined) as [number, string][]) : undefined,
      asignaLineaE2k: asignaLinea.size ? asignaLinea : undefined,   // CARDINALPT / MIRROR por barra, al .e2k tal cual   // casos de espectro, funciones y combinaciones del e2k leído: al .e2k tal cual   // los exportadores escriben las reglas del programa elegido
      solidIncompatible: m.solidIncompatible,
      // El `selfweight` del .heks, para que el exportador e2k en modo "auto"
      // escriba SELFWEIGHT con el multiplicador del MODELO (0 si no lo lleva)
      // y descuente de las cargas nodales lo que ETABS va a calcular solo.
      selfWeight: m.selfWeight,
      etabsWallJoint: m.etabsWallJoint,
      areaObjects: m.areaObjs.map(o => ({
        nodes: o.pts.map(id => idToIdx.get(id)).filter(i => i !== undefined) as number[],
        cells: o.cells.map(id => shellIdxOf.get(id)).filter(i => i !== undefined) as number[],
        q: o.cells.map(id => m.shellLoads.get(id)).find(v => v !== undefined),
        ang: o.cells.map(id => m.shellAngles.get(id)).find(v => v !== undefined),
      })).filter(o => o.nodes.length === 4 && o.cells.length > 0),
    } as any;

    // ── SISMO POR COEFICIENTE (`sismocoef`), el «User Coefficient» de ETABS ──
    if (m.sismosCoef.length) {
      // plantas = cotas con masa por ENCIMA de la base (la cota más baja con apoyos)
      const zApoyo = Math.min(...[...supports.keys()].map((n) => nodes[n][2]));
      // la masa de la FUENTE: la de las cargas (`masses`) más la de los elementos (ρ·A·L, ρ·t·A) si la fuente la incluye
      let masaElem: number[][] | null = null;
      if (!m.fuenteMasa || m.fuenteMasa.elementos) {
        try { masaElem = jointMass(nodes, elements, states.elementInputs.val as any, { incluyeElementos: 1 }); } catch { masaElem = null; }
      }
      const masaN = (n: number) => (masses.get(n) ?? 0) + (masaElem?.[n]?.[0] ?? 0);
      const plantas = new Map<string, number[]>();
      nodes.forEach((p, n) => {
        if (!(masaN(n) > 0) || p[2] <= zApoyo + 1e-6) return;
        const k = (Math.round(p[2] * 1000) / 1000).toFixed(3);
        (plantas.get(k) ?? plantas.set(k, []).get(k)!).push(n);
      });
      const filas = [...plantas.entries()].map(([z, ns]) => {
        const W = ns.reduce((s2, n) => s2 + masaN(n) * 9.80665, 0);
        const M = W / 9.80665;
        const xc = ns.reduce((s2, n) => s2 + masaN(n) * nodes[n][0], 0) / M, yc = ns.reduce((s2, n) => s2 + masaN(n) * nodes[n][1], 0) / M;
        const xs = ns.map((n) => nodes[n][0]), ys = ns.map((n) => nodes[n][1]);
        return { h: parseFloat(z) - zApoyo, ns, W, M, xc, yc, Lx: Math.max(...xs) - Math.min(...xs), Ly: Math.max(...ys) - Math.min(...ys) };
      });
      const Wt = filas.reduce((s2, f) => s2 + f.W, 0);
      for (const sc of m.sismosCoef) {
        const V = sc.C * Wt;
        const den = filas.reduce((s2, f) => s2 + f.W * Math.pow(f.h, sc.k), 0);
        const dst = new Map<number, [number, number, number, number, number, number]>();
        for (const f of filas) {
          const F = den > 0 ? V * f.W * Math.pow(f.h, sc.k) / den : 0;
          // torsor de la excentricidad accidental: la fuerza se corre ±e·(lado perpendicular)
          const e = sc.signo * sc.ecc * (sc.dir === 0 ? f.Ly : f.Lx);
          const T = sc.dir === 0 ? -F * e : F * e;
          // la fuerza en el CM (repartida por masa) y el torsor como PAR (fuerzas ⊥ al radio, por masa)
          let J = 0;
          for (const n of f.ns) J += masaN(n) * ((nodes[n][0] - f.xc) ** 2 + (nodes[n][1] - f.yc) ** 2);
          for (const n of f.ns) {
            const w = masaN(n) / f.M, dx = nodes[n][0] - f.xc, dy = nodes[n][1] - f.yc;
            const a = dst.get(n) ?? [0, 0, 0, 0, 0, 0];
            a[sc.dir] += F * w;
            if (J > 0) { a[0] += -T * masaN(n) * dy / J; a[1] += T * masaN(n) * dx / J; }
            dst.set(n, a);
          }
        }
        loadsOtros.set(sc.nombre, dst);
        cargasPorPatron[sc.nombre] = new Map([...dst].map(([k, v]) => [k, [...v]]));
        console.log(`[CLI Modeler] sismo ${sc.nombre}: V = ${sc.C} × ${Wt.toFixed(2)} = ${V.toFixed(2)} kN en ${filas.length} plantas`);
      }
    }
    if (m.doSolve && solidIdx.length > 0 && solidIdx.length === elements.length && springsList.length === 0) {
      // Un modelo de SOLO solidos va por hex8Solve (da ademas tensiones y von Mises
      // por elemento) — salvo que lleve MUELLES: hex8Solve no los lee y un muro de solidos
      // sobre Winkler flotaba (19-sep-2026); ese va por `deform`, que si los ensambla. Si hay barras o cascaras mezcladas, todo va por `deform`,
      // que desde el 3-sep-2026 ensambla el H8 en la misma K (sin tensiones de solido).
      {
        try {
          const E0 = elasticities.get(solidIdx[0]) ?? 25e6, nu0 = poissons.get(solidIdx[0]) ?? 0.2;
          if (solidIdx.some(i => Math.abs((elasticities.get(i) ?? E0) - E0) > 1e-9 * E0 || Math.abs((poissons.get(i) ?? nu0) - nu0) > 1e-12))
            m.errors.push("hex: hex8Solve lleva UN material; los solidos tienen E o nu distintos y se usa el del primero");
          const sup = new Map<number, [boolean, boolean, boolean]>();
          for (const [n, v] of states.nodeInputs.val.supports ?? []) sup.set(n, [!!v[0], !!v[1], !!v[2]]);
          const ld = new Map<number, [number, number, number]>();
          for (const [n, v] of cargasDelCaso({ Dead: loads, ...Object.fromEntries(loadsOtros) })) ld.set(n, [v[0] ?? 0, v[1] ?? 0, v[2] ?? 0]);
          const r = hex8Solve({ nodes: nodes as any, elements: elements as any, E: E0, nu: nu0, supports: sup, loads: ld, incompatible: m.solidIncompatible });
          const deformations = new Map<number, number[]>();
          r.displacements.forEach(([ux, uy, uz], n) => deformations.set(n, [ux, uy, uz, 0, 0, 0]));
          // reacciones = −PEN·u en los gdl fijos (hex8Cpp.ts); antes salía un Map vacío
          const reactions = new Map<number, number[]>();
          r.reactions?.forEach(([rx, ry, rz], n) => reactions.set(n, [rx, ry, rz, 0, 0, 0]));
          states.deformOutputs.val = { deformations, reactions } as any;
          states.analyzeOutputs.val = { solidStress: r.stressPerElement, solidVonMises: r.vonMisesPerElement } as any;
          console.log(`[CLI Modeler] Solve OK — ${elements.length} solidos H8, ${nodes.length} nodos (${r.elapsedMs.toFixed(0)} ms)`);
        } catch (e: any) { m.errors.push(`hex8Solve: ${e?.message ?? e}`); }
      }
    } else if (m.doSolve && nodes.length && elements.length) {
      try {
        // los mismos muelles que el estatico, para el modal (runModal): sin ellos
        // un modelo sobre balasto flota y da periodos absurdos
        (window as any).__hekatanCliSprings = springsList;
        // LAS CARGAS DEL CASO / COMBO ACTIVO (Jorge, 14-sep-2026: «case usa Dead, combo usa las
        // combinaciones»). Antes se resolvía SIEMPRE con todo: la bóveda daba −6.675 mm en Dead,
        // en Live, en «Servicio D+L» y en «1.4D». `states.nodeInputs.loads` queda sin escalar:
        // de ahí exportan el e2k/s2k las cargas por patrón.
        const porPatronTodo = { Dead: loads, ...Object.fromEntries(loadsOtros) };
        // SECUENCIA CONSTRUCTIVA (1-dic-2026): si el caso/combinación activo lleva un caso «Construction Sequence», sus
        // patrones vienen aparte (__hekatanFactoresSecuencia) y se resuelven por etapas; el resto (p. ej. 1.6·Live de la
        // combinación) va por el camino de siempre y se SUMA (lineal).
        const fSC = factoresSecuencia();
        // parte lineal: `__hekatanFactoresLineal` (el workspace) o `__hekatanFactoresPatron` (CLI/tests: ya sin la parte SC)
        const gF = globalThis as any;
        const fLinCrudo = (fSC ? (gF.__hekatanFactoresLineal ?? gF.__hekatanFactoresPatron) : undefined) as Record<string, number> | undefined;
        const hayLineal = !fSC || (!!fLinCrudo && Object.values(fLinCrudo).some((v) => v));
        const cargasCaso = cargasDelCaso(porPatronTodo, fSC ? (hayLineal ? fLinCrudo! : {}) : undefined);
        // carga de VANO del caso para analyze(): Σ factor·w de cada patrón. Antes iba SIEMPRE la de Dead (frameLoadsElem)
        // a factor 1, también en Live o en 1.2D+1.6L: los momentos de extremo de las vigas cargadas salían mal (1-dic-2026).
        const eiBase: any = states.elementInputs.val;
        const frameLoadsDe = (f: Record<string, number> | null) => {
          const out = new Map<number, [number, number, number]>();
          for (const [pat, mp] of Object.entries((eiBase.frameLoadsPorPatron ?? { Dead: frameLoadsElem }) as Record<string, Map<number, [number, number, number]>>)) {
            const k = f ? (f[pat] ?? 0) : 1;
            if (!k) continue;
            for (const [e, w] of mp) { const a = out.get(e) ?? [0, 0, 0]; out.set(e, [a[0] + k * w[0], a[1] + k * w[1], a[2] + k * w[2]]); }
          }
          return out;
        };
        const fixedEndDe = (f: Record<string, number> | null) => {
          const out = new Map<number, number[]>();
          for (const [pat, mp] of fixedEndPorPatron) {
            const k = f ? (f[pat] ?? 0) : 1;
            if (!k) continue;
            for (const [e, v] of mp) { const a = out.get(e) ?? new Array(12).fill(0); out.set(e, a.map((x: number, q: number) => x + k * v[q])); }
          }
          return out;
        };
        const fLin = fSC ? (hayLineal ? fLinCrudo! : {}) : factoresDelCaso();
        const eiLin = { ...eiBase, frameLoads: frameLoadsDe(fLin), ...(fixedEndPorPatron.size ? { frameFixedEnd: fixedEndDe(fLin) } : {}) };
        const resolverCon = (sp: Array<{node:number; dof:number; k:number}>) => deform(
          nodes, elements, { ...states.nodeInputs.val, loads: cargasCaso } as any, states.elementInputs.val,
          sp.length ? sp : undefined,
        );
        (window as any).__hekatanCliContacto = null;
        (window as any).__hekatanCliContactoIter = null;
        if (springsComp.length) {
          // ley Gap: resolver, apagar los muelles en tracción, volver a resolver hasta que el contacto no cambie
          const fijos = springsList.filter((s) => !sustituidos.has(s));
          // cada vuelta queda guardada (uz de todos los nudos + qué muelles estaban activos) para el Tutor FEM
          const vueltas: Array<{ activo: boolean[]; uz: Float64Array }> = [];
          const r = resolverSoloCompresion(resolverCon, fijos, springsComp, 60, (_it, out, activo) => {
            const uz = new Float64Array(nodes.length);
            for (let i = 0; i < nodes.length; i++) uz[i] = out.deformations?.get(i)?.[2] ?? 0;
            vueltas.push({ activo: [...activo], uz });
          });
          (window as any).__hekatanCliContactoIter = { nodos: springsComp.map((s) => s.node), k: springsComp.map((s) => s.k), vueltas };
          states.deformOutputs.val = r.deformOutputs;
          // compresión (suelo/hormigón) y tracción (pernos) se cuentan aparte
          const nTrac = springsComp.filter((s) => s.traccion).length;
          const nAct = r.activo.filter((v, i) => v && !springsComp[i].traccion).length;
          const nPern = r.activo.filter((v, i) => v && springsComp[i].traccion).length;
          (window as any).__hekatanCliContacto = { convergio: r.convergio, iteraciones: r.iteraciones,
            historial: r.historial, nudosEnContacto: nAct, nudosConMuelle: springsComp.length - nTrac,
            pernosActivos: nPern, pernos: nTrac, activo: [...r.activo], mensaje: r.mensaje ?? null };
          console.log(`[CLI Modeler] suelo solo compresión: ${nAct}/${springsComp.length - nTrac} nudos en contacto` +
                      (nTrac ? `, pernos solo tracción: ${nPern}/${nTrac} activos` : "") +
                      `, ${r.iteraciones} iteraciones (${r.historial.join(" → ")})${r.convergio ? "" : " — " + r.mensaje}`);
          if (!r.convergio) m.errors.push(`suelo solo compresión: ${r.mensaje}`);
        } else {
          states.deformOutputs.val = resolverCon(springsList);
        }
        // Y los RESULTADOS: momentos, cortantes, tensiones. El CLI solo corria
        // `deform` (desplazamientos), asi que `analyzeOutputs` quedaba vacio y
        // los paneles de «Frame results» y «Shell results» no tenian nada que
        // dibujar — parecian rotos cuando en realidad nadie los habia
        // calculado.
        try {
          states.analyzeOutputs.val = analyze(
            nodes, elements, eiLin,
            states.deformOutputs.val,
          );
        } catch (e: any) {
          console.warn("[CLI Modeler] analyze:", e?.message ?? e);
        }
        (globalThis as any).__hekatanSecuenciaInfo = null;
        if (fSC) {
          try {
            const t0 = Date.now();
            const sc = secuenciaConstructiva(nodes, elements, states.nodeInputs.val as any, eiBase, {
              cargas: cargasDelCaso(porPatronTodo, fSC), factores: fSC,
              frameLoads: frameLoadsDe(fSC), frameFixedEnd: fixedEndPorPatron.size ? fixedEndDe(fSC) : undefined,
              springs: springsList, pisosZ: m.pisosZ,
            });
            const scOut = { d: { deformations: sc.deformations, reactions: sc.reactions } as any, an: sc.analyze };
            const tot = hayLineal ? sumarResultados({ d: states.deformOutputs.val as any, an: states.analyzeOutputs.val as any }, scOut) : scOut;
            states.deformOutputs.val = tot.d as any;
            states.analyzeOutputs.val = tot.an as any;
            (globalThis as any).__hekatanSecuenciaInfo = { etapas: sc.etapas, niveles: sc.niveles, factores: fSC, lineal: hayLineal ? fLinCrudo : null };
            if (springsComp.length) m.errors.push("secuencia constructiva: los muelles solo-compresión se toman LINEALES en las etapas");
            console.log(`[CLI Modeler] secuencia constructiva: ${sc.etapas.length} etapas (${Date.now() - t0} ms)` + (hayLineal ? " + parte lineal" : ""));
          } catch (e: any) { m.errors.push(`secuencia constructiva: ${e?.message ?? e}`); }
        }
        // ── Presión de contacto del suelo (Winkler): σ = ks·Uz por nudo ──────
        // Para los shells con `areaspring`. Así una zapata escrita a mano en la
        // ventana de comandos muestra el mismo mapa de presión que los ejemplos
        // parametrizados (Jorge, 11-sep-2026: «arréglalo, para eso son los videos»).
        if (m.areaSprings.length > 0) {
          try {
            const U = states.deformOutputs.val.deformations;
            const ao: any = states.analyzeOutputs.val ?? {};
            const pressure: Map<number, number[]> = ao.pressure instanceof Map ? ao.pressure : new Map();
            let pmin = 0, pmax = 0;
            for (const asr of m.areaSprings) {
              const eIdx = shellIdxOf.get(asr.id);
              if (eIdx === undefined) continue;
              const el = elements[eIdx] as number[];
              const vals = el.map((n) => {
                const uz0 = U.get(n)?.[2] ?? 0;
                // solo compresión: donde la zapata se levanta (uz > 0) el suelo no empuja, p = 0
                const uz = asr.comp && areaSpringsComp.has(asr.id) ? Math.min(0, uz0) : uz0;
                const p = asr.ks * uz;              // kN/m³ · m = kN/m² (compresión < 0)
                if (p < pmin) pmin = p;
                if (p > pmax) pmax = p;
                return p;
              });
              pressure.set(eIdx, vals);
            }
            if (pressure.size > 0) {
              ao.pressure = pressure;
              ao.colorMapRanges = { ...(ao.colorMapRanges ?? {}), pressure: [pmax, pmin] };
              states.analyzeOutputs.val = ao;
              console.log(`[CLI Modeler] presión Winkler: ${pressure.size} shells, σ ${pmin.toFixed(0)}..${pmax.toFixed(0)} kN/m²`);
            }
          } catch (e: any) { console.warn("[CLI Modeler] presión:", e?.message ?? e); }
        }
        // Tensiones de los solidos MEZCLADOS (analyze no sabe de H8): la misma
        // recuperacion que hex8Solve, elemento a elemento, con sus desplazamientos.
        if (solidIdx.length > 0) {
          try {
            const U = states.deformOutputs.val.deformations;
            const solidStress = new Map<number, number[][]>(), solidVonMises = new Map<number, number[]>();
            for (const i of solidIdx) {
              const el = elements[i];
              const coords = el.map(n => nodes[n]) as [number, number, number][];
              const u = el.flatMap(n => { const d = U.get(n) ?? [0, 0, 0]; return [d[0], d[1], d[2]]; });
              const r = hex8Stress(coords, elasticities.get(i) ?? 25e6, poissons.get(i) ?? 0.2, u, m.solidIncompatible);
              solidStress.set(i, r.stress); solidVonMises.set(i, r.vonMises);
            }
            states.analyzeOutputs.val = { ...(states.analyzeOutputs.val ?? {}), solidStress, solidVonMises } as any;
          } catch (e: any) {
            console.warn("[CLI Modeler] tensiones de solidos:", e?.message ?? e);
          }
        }
        console.log("[CLI Modeler] Solve OK —", elements.length, "elementos,", nodes.length, "nodos");
      } catch (e: any) {
        m.errors.push(`solve falló: ${e.message}`);
      }
    }

    // El viewer dibuja nodos/elementos automaticamente desde states.nodes
    // y states.elements (mismo render que zapata-aislada, plate, etc.).
    // No agregamos objects3D extra — ese campo se reserva para overlays
    // específicos de cada ejemplo (zigzag springs, cotas, labels).
    states.objects3D.val = [];

    // Reportar errores en consola
    if (m.errors.length) {
      console.warn("[CLI Modeler] Errores:");
      for (const e of m.errors) console.warn("  -", e);
    }
    (window as any).__hekatanCliErrors = m.errors;
    // Resultado en las stats: sin esto, abrir un .heks solo dice cuántas
    // barras entraron, y uno no sabe si el modelo se resolvió BIEN. Con la
    // flecha y la suma de reacciones a la vista, un modelo flojo o mal
    // apoyado se nota de una (ΣRz debe dar la carga aplicada).
    let maxUz = 0, sumRz = 0;
    const dOut = states.deformOutputs.val;
    if (dOut?.deformations?.size) {
      for (const [, v] of dOut.deformations) {
        if (Math.abs(v[2]) > Math.abs(maxUz)) maxUz = v[2];
      }
    }
    if (dOut?.reactions?.size) {
      for (const [, v] of dOut.reactions) sumRz += v[2] || 0;
    }
    (window as any).__hekatanCliVista = m.vista ?? null;
    (window as any).__hekatanCliStats = {
      nodes: nodes.length, frames: m.frames.length, shells: m.shells.length,
      supports: supports.size, loads: loads.size, springs: springsList.length,
      solved: m.doSolve, errors: m.errors.length,
      maxUzMm: +(maxUz * 1000).toFixed(3), sumRz: +sumRz.toFixed(1),
    };
  },
};
