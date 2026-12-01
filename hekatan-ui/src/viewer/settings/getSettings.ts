import { hoverPrefs } from "../hoverPrefs";
import van, { State } from "vanjs-core";
import { Pane } from "tweakpane";
import { Mesh } from "hekatan-fem";
import { colorMapPalette, colorMapScope, shellAveraging, contornosContinuos } from "../../color-map/getColorMap";

import "./styles.css";

// Todo: Remove this duplicated Settings type (might not be possible to remove it)
export type Settings = {
  gridSize: State<number>;
  /** Master toggle del grid completo. Cuando OFF oculta los 3 planos sin
   *  perder la configuración de cuáles (XY/XZ/YZ) estaban activos. Útil
   *  para alternar rápido entre "ver grid" y "vista limpia". */
  gridVisible: State<boolean>;
  /** Opacidad global del grid — multiplica las opacidades base (mayor=0.40,
   *  menor=0.12) por este factor. Range 0..1. Default 1 (visible normal).
   *  Permite ajustar visibilidad sin tocar los toggles. */
  gridOpacity: State<number>;
  /** Separación VISUAL de las líneas MENORES del grid (en metros).
   *  SOLO afecta cómo se ve el grid — no toca el snap del cursor.
   *  Range 0.05 a 5. Default 0.5. Las líneas MAYORES se dibujan cada
   *  5×gridStep para destacar la graduación principal. */
  gridStep: State<number>;
  /** Separación EN METROS de las líneas MAYORES del grid (las resaltadas).
   *  INDEPENDIENTE de gridStep — el usuario puede tener menores cada 0.5m
   *  y mayores cada 2m, o cualquier otra combinación. Default 1m.
   *  Range 0.1..50. Para que las mayores se vean alineadas con las menores,
   *  conviene que gridMajor sea múltiplo entero de gridStep. */
  gridMajor: State<number>;
  /** Paso de adherencia del CURSOR al grid (en metros). Independiente
   *  de gridStep — el usuario puede tener un grid visual cada 0.5m pero
   *  el cursor saltando cada 0.1m, o viceversa. Default 0.5.
   *  Escribe a window.__hekatanSnap2D que lee drawing.ts. */
  cursorSnap: State<number>;
  /** Plataformas de grid en cada plano principal (XY/XZ/YZ). Por default
   *  solo XY (vista de planta CAD). Toggles permiten activar XZ y YZ también
   *  para trabajar en 3D iso desde cualquier plano. Centrados en (0,0,0). */
  gridXY: State<boolean>;
  gridXZ: State<boolean>;
  gridYZ: State<boolean>;
  displayScale: State<number>;
  nodes: State<boolean>;
  elements: State<boolean>;
  /** Wireframe edges (delim. visual entre sólidos H8 / áreas Q4). Independiente
   *  de `elements` — útil para ver el colormap sin las líneas de delimitación. */
  edges: State<boolean>;
  /** Caras de áreas/shells/sólidos (shellMesh fill). Cuando se desactiva, se
   *  ocultan SOLO las superficies coloreadas dejando edges + nodos visibles
   *  (modo wireframe puro). Útil para ver vigas/lineas frame que están dentro
   *  o detrás de un shell sin que el colormap las tape. */
  faces: State<boolean>;
  elemColumns: State<boolean>;
  elemBeams: State<boolean>;
  /** Toggle padre: show/hide TODOS los frames (cols + vigas) de un golpe.
   *  Default true. Si false, ignora elemColumns/elemBeams. */
  elemFrames: State<boolean>;
  /** Toggle: shells de cimentación (zapatas, losas a z ≤ 0). Default true. */
  elemZapatas: State<boolean>;
  /** Toggle: shells de losa superior (z > 0). Default true. */
  elemLosas: State<boolean>;
  /** Master toggle: cuando ON, pinta cada tipo de elemento de un color fijo
   *  (columnas naranja, vigas cyan, zapatas verde, losas azul). Cuando OFF,
   *  todos usan el color neutro del tema. Útil para distinguir visualmente
   *  qué es qué cuando hay muchos elementos. Default false. */
  colorByType: State<boolean>;
  /** Malla de las áreas (todas las aristas de cada cáscara). Default false: solo el contorno de losas y muros. */
  malla: State<boolean>;
  /** Punto en cada extremo ARTICULADO de una barra (release de momento), como ETABS. Default true. */
  articulaciones: State<boolean>;
  nodesIndexes: State<boolean>;
  elementsIndexes: State<boolean>;
  orientations: State<boolean>;
  sections: State<boolean>;
  /** Vista EXTRUIDA: barras con su seccion real y cascaras con su espesor. */
  extruded: State<boolean>;
  /** Toggle independiente para los chips de texto "30x50" / "40x40" que se dibujan
   *  sobre las secciones celestes. Si false, las formas siguen visibles pero los
   *  textos se ocultan. Solo aplica si `sections` también es true. */
  sectionLabels: State<boolean>;
  secColumns: State<boolean>;
  secBeams: State<boolean>;
  secFloor: State<number>;  // -1=all, 0=piso1, 1=piso2...
  supports: State<boolean>;
  loads: State<boolean>;
  /** Las flechas de carga (puntuales y distribuidas) se dibujan sobre la geometría DEFORMADA (true) o sobre la original (false). */
  loadsOnDeformed: State<boolean>;
  deformedShape: State<boolean>;
  nodeResults: State<string>;
  frameResults: State<string>;
  shellResults: State<string>;
  /** Resultados sólidos H8 (columna+viga, cubo, etc.) — vonMises / σ / τ / desp. */
  solidResults: State<string>;
  solids: State<boolean>;
  flipAxes: State<boolean>;
  /** Resortes/objetos custom 3D (zigzags Winkler en zapatas, etc.) on/off */
  custom3D: State<boolean>;
  /** Cotas / dimensiones anotadas sobre el modelo (5.00 m, 40×40, etc.) */
  showCotas: State<boolean>;
  /** Escala de la deformada visible (independiente de displayScale que afecta
   *  flechas de cargas y soportes). Se auto-computa para que max ≈ 5% del modelo.
   *  Aplica uniformemente a las 3 componentes si deformScaleZ está a 1 (default
   *  legacy). Si el usuario divide XY y Z vía el Tweakpane workspace, entonces
   *  este actúa como el scale en el plano (X, Y) y deformScaleZ como multiplicador
   *  adicional para el eje vertical (Z). */
  deformScale: State<number>;
  /** Multiplicador adicional del scale Z (vertical) respecto a XY. Default 1.
   *  Útil en edificios para bajar la amplificación axial (compresión columnas,
   *  sag de losas) sin afectar el sway lateral. Ejemplo: deformScaleZ=0.2 hace
   *  que Uz visible sea 20% del que saldría con deformScale plano. */
  deformScaleZ: State<number>;
};

export type SettingsObj = {
  gridSize?: number;
  gridVisible?: boolean;
  gridOpacity?: number;
  gridStep?: number;
  gridMajor?: number;
  cursorSnap?: number;
  gridXY?: boolean;
  gridXZ?: boolean;
  gridYZ?: boolean;
  displayScale?: number;
  nodes?: boolean;
  elements?: boolean;
  edges?: boolean;
  faces?: boolean;
  elemColumns?: boolean;
  elemBeams?: boolean;
  elemFrames?: boolean;
  elemZapatas?: boolean;
  elemLosas?: boolean;
  colorByType?: boolean;
  malla?: boolean;
  articulaciones?: boolean;
  nodesIndexes?: boolean;
  elementsIndexes?: boolean;
  orientations?: boolean;
  sections?: boolean;
  extruded?: boolean;
  sectionLabels?: boolean;
  secColumns?: boolean;
  secBeams?: boolean;
  secFloor?: number;
  supports?: boolean;
  loads?: boolean;
  loadsOnDeformed?: boolean;
  deformedShape?: boolean;
  nodeResults?: string;
  frameResults?: string;
  shellResults?: string;
  solidResults?: string;
  flipAxes?: boolean;
  solids?: boolean;
  custom3D?: boolean;
  showCotas?: boolean;
  deformScale?: number;
  deformScaleZ?: number;
};

export function getSettings(
  settings: Settings,
  mesh?: Mesh,
  solids?: State<object>
): HTMLElement {
  // init
  const container = document.createElement("div");
  const pane = new Pane({
    title: "Settings",
    expanded: true,
    container,
  });

  // ── REGISTRO GLOBAL DE PANES ──
  // Para que window.__hekatanClipApply() pueda llamar pane.refresh() en TODOS
  // los panes que bindean a window.__hekatanClip cuando se modifica vía CLI.
  // Sin esto los checkboxes/sliders del DOM no reflejan los cambios externos.
  (window as any).__hekatanPanes = (window as any).__hekatanPanes ?? [];
  (window as any).__hekatanPanes.push(pane);

  // update
  container.setAttribute("id", "settings");

  // ── Hacer el panel Settings ARRASTRABLE ──
  // Igual que el panel Workspace (paneHost en main.ts). El usuario puede
  // mover este panel desde la barra de título "Settings" (.tp-rotv_b).
  // Posición persistida en localStorage.
  const SETTINGS_POS_KEY = "hk_settingsPos";
  // Posicionar como flotante con la posición guardada (o default top-left)
  let savedPos: { left: number; top: number } | null = null;
  try {
    const raw = localStorage.getItem(SETTINGS_POS_KEY);
    if (raw) savedPos = JSON.parse(raw);
  } catch { /* default */ }
  container.style.cssText = [
    "position:fixed",
    savedPos ? `left:${savedPos.left}px` : "left:8px",
    savedPos ? `top:${savedPos.top}px` : "top:8px",
    "z-index:50",
    "max-height:calc(100vh - 32px)",
    "overflow-y:auto",
    "box-shadow:0 4px 16px rgba(0,0,0,0.35)",
    "border-radius:6px",
  ].join(";") + ";";

  const setupDrag = () => {
    const handle = container.querySelector(".tp-rotv_b") as HTMLElement | null;
    if (!handle) {
      setTimeout(setupDrag, 200);
      return;
    }
    handle.style.cursor = "move";
    handle.style.userSelect = "none";
    let dragging = false;
    let startX = 0, startY = 0, origLeft = 0, origTop = 0;
    handle.addEventListener("mousedown", (e: MouseEvent) => {
      dragging = true;
      startX = e.clientX;
      startY = e.clientY;
      const r = container.getBoundingClientRect();
      origLeft = r.left;
      origTop = r.top;
      container.style.left = `${origLeft}px`;
      container.style.top = `${origTop}px`;
    });
    window.addEventListener("mousemove", (e: MouseEvent) => {
      if (!dragging) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      const newLeft = Math.max(0, Math.min(window.innerWidth - 40, origLeft + dx));
      const newTop = Math.max(0, Math.min(window.innerHeight - 40, origTop + dy));
      container.style.left = `${newLeft}px`;
      container.style.top = `${newTop}px`;
    });
    window.addEventListener("mouseup", () => {
      if (!dragging) return;
      dragging = false;
      try {
        localStorage.setItem(SETTINGS_POS_KEY, JSON.stringify({
          left: parseFloat(container.style.left),
          top: parseFloat(container.style.top),
        }));
      } catch { /* localStorage unavailable */ }
    });
  };
  setupDrag();

  if (mesh?.nodes) {
    pane.addBinding(settings.displayScale, "val", {
      label: "Tamaño de los símbolos",
      min: -10,
      max: 10,
      step: 0.5,   // permite valores fraccionales (-1.5, -2.5, etc.)
    });
    // ── Folder "Grid" agrupa todas las opciones del grid ──
    // Tamaño, paso, visibilidad, opacidad, planos XY/XZ/YZ — son varios
    // controles relacionados, así que viven en un folder colapsable para
    // no ocupar espacio en el panel principal. Default colapsado para vista
    // limpia; el usuario lo expande cuando quiere ajustar.
    const gridFolder = pane.addFolder({ title: "📐 Rejilla", expanded: false });
    // Etiquetas claras:
    //  - Dimensión   = tamaño TOTAL del grid (cuántos metros mide cada lado)
    //  - Separación  = distancia entre LÍNEAS (cada cuánto se dibuja una)
    //  - Paso cursor = a cuánto SALTA el cursor (independiente del visual)
    // ── Lo que se usa, a la vista; el ajuste fino, recogido ──────────────────
    // Estaban los SIETE mandos sueltos (dimensión, separación menor, separación
    // mayor, paso del cursor, mostrar, opacidad y los tres planos) y Jorge:
    // «nos está complicando un montón». AutoCAD, Revit y ETABS no enseñan eso:
    // enseñan encender/apagar y en qué plano se dibuja, y el resto vive en un
    // cuadro aparte que casi nadie abre. Aquí igual.
    //
    // 26-sep-2026: el enganche a la rejilla vuelve ENCENDIDO (con ORTO). El paso del
    // imán es «Separación» (minorStep); «Radio de captura» (cursorSnap) solo mide a
    // qué distancia se pegan las referencias a objetos.
    gridFolder.addBinding(settings.gridVisible, "val", { label: "Mostrar la rejilla" });
    gridFolder.addBinding(settings.gridXY, "val", { label: "Plano XY (planta)" });
    gridFolder.addBinding(settings.gridXZ, "val", { label: "Plano XZ (frontal)" });
    gridFolder.addBinding(settings.gridYZ, "val", { label: "Plano YZ (lateral)" });
    // 17-oct-2026, Jorge: «una grid debe ser exacta… hay sliders de más, elimínalos; si los necesitamos
    // los agregamos». Fuera Separación, Dimensión, Separación mayores, Radio de captura y Opacidad: la
    // rejilla va cada 1 m con la mayor cada 5 m, y su tamaño lo pone el dibujo (getViewer, rectDeseado).

    // NOTA: deformScale XY/Z se bindean en Analysis Outputs JUNTO al toggle
    // "Deformed shape" para evitar duplicacion y mantener UX coherente.
    // ── QUE SE VE ──
    // Estos 20 interruptores colgaban SUELTOS del panel y lo dejaban
    // kilometrico: Jorge, 2026-08-12, "no me gusta que el tweakpane se vea
    // enorme". Van en su propio folder y CERRADO: se abren cuando hacen falta.
    const verFolder = pane.addFolder({ title: "👁 Ver", expanded: false });
    verFolder.addBinding(settings.nodes, "val", { label: "Nudos" });
    verFolder.addBinding(settings.elements, "val", {
      label: "Elementos",
    });
    verFolder.addBinding(settings.edges, "val", {
      label: "  Aristas (delim.)",
    });
    verFolder.addBinding(settings.malla, "val", {
      label: "  Malla / bordes de elementos",
    });
    verFolder.addBinding(settings.faces, "val", {
      label: "  Caras (fill)",
    });
    verFolder.addBinding(settings.elemFrames, "val", {
      label: "  Frames (todos)",
    });
    verFolder.addBinding(settings.elemColumns, "val", {
      label: "    Columnas",
    });
    verFolder.addBinding(settings.elemBeams, "val", {
      label: "    Vigas",
    });
    verFolder.addBinding(settings.elemZapatas, "val", {
      label: "  Zapatas (verde)",
    });
    verFolder.addBinding(settings.elemLosas, "val", {
      label: "  Losas (azul) · muros (magenta)",
    });
    verFolder.addBinding(settings.colorByType, "val", {
      label: "  🎨 Color por tipo",
    });
    verFolder.addBinding(settings.articulaciones, "val", {
      label: "  ● Articulaciones (releases)",
    });
    verFolder.addBinding(settings.nodesIndexes, "val", {
      label: "Nº de nudo",
    });
    verFolder.addBinding(settings.elementsIndexes, "val", {
      label: "Nº de elemento",
    });
    verFolder.addBinding(settings.orientations, "val", {
      label: "Ejes locales",
    });
    verFolder.addBinding(settings.sections, "val", {
      label: "Secciones",
    });
    // La vista EXTRUIDA (secciones barridas y cascaras con espesor). Va aqui y
    // no solo por consola: un ajuste sin mando no lo usa nadie.
    verFolder.addBinding(settings.extruded, "val", {
      label: "Extruido (3D)",
    });
    verFolder.addBinding(settings.sectionLabels, "val", {
      label: "  Sec. Labels (30x50)",
    });
    verFolder.addBinding(settings.secColumns, "val", {
      label: "  Sec. Columnas",
    });
    verFolder.addBinding(settings.secBeams, "val", {
      label: "  Sec. Vigas",
    });
    verFolder.addBinding(settings.secFloor, "val", {
      label: "  Sec. Piso",
      options: { 'Todos': -1, 'Piso 1': 0, 'Piso 2': 1, 'Piso 3': 2, 'Piso 4': 3, 'Piso 5': 4 },
    });
  }

  if (mesh?.nodeInputs || mesh?.elementInputs) {
    const inputs = pane.addFolder({ title: "📌 Datos de entrada", expanded: false });

    inputs.addBinding(settings.supports, "val", { label: "Apoyos" });
    inputs.addBinding(settings.loads, "val", { label: "Cargas" });
    inputs.addBinding(settings.loadsOnDeformed, "val", { label: "Cargas sobre la deformada" });
    inputs.addBinding(settings.custom3D, "val", { label: "Resortes (Winkler)" });
    inputs.addBinding(settings.showCotas, "val", { label: "Cotas" });
  }

  if (mesh?.deformOutputs || mesh?.analyzeOutputs) {
    // El folder donde vive TODO lo de analizar: los resultados por tipo
    // (node / frame / shell), el caso activo, las tablas y el modal. Antes el
    // modal estaba en otro panel y habia que buscarlo.
    const outputs = pane.addFolder({ title: "🔬 Resultados", expanded: true });
    // Exponer el folder para que el workspace inyecte "Case results" (Dead/Live/Modal)
    // junto a Node/Frame/Shell results — los selectores de resultado quedan juntos.
    (window as any).__hekatanOutputsFolder = outputs;

    outputs.addBinding(settings.nodeResults, "val", {
      options: {
        none: "none",
        "U (deformations)": "deformations",   // SAP: U1 U2 U3 + R1 R2 R3 = 6 DOF
        "R (reactions)":    "reactions",      // SAP: F1 F2 F3 + M1 M2 M3 en restraints
      },
      label: "Resultados de nudo",
    });

    outputs.addBinding(settings.frameResults, "val", {
      // Componentes del "Member Force Diagram for Frames" de ETABS (ejes locales 1-2-3).
      options: {
        none: "none",
        "Axial Force": "normals",   // P (eje longitudinal 1)
        "Torsion": "torsions",      // T (sobre eje 1)
        "Shear 2-2": "shearsY",     // V2 (eje local 2)
        "Shear 3-3": "shearsZ",     // V3 (eje local 3)
        "Moment 2-2": "bendingsY",  // M2 (eje fuerte vigas)
        "Moment 3-3": "bendingsZ",  // M3 (eje débil vigas)
        // Diagramas tipo contour (envolvente sobre la viga)
        "Axial Force (diagram)":  "contour:normals",
        "Shear 2-2 (diagram)":    "contour:shearsY",
        "Shear 3-3 (diagram)":    "contour:shearsZ",
        "Torsion (diagram)":      "contour:torsions",
        "Moment 2-2 (diagram)":   "contour:bendingsY",
        "Moment 3-3 (diagram)":   "contour:bendingsZ",
      },
      label: "Resultados de barra",
    });
    // La vista 2D: el plano de la barra designada (o el primer alzado XZ) con SOLO
    // el diagrama elegido arriba, sin perspectiva y con sus valores. También se abre
    // con doble clic sobre una barra.
    outputs.addButton({ title: "📐 Ver diagrama en 2D (alzado / planta)" }).on("click", () => {
      (window as any).__hekatanDiagrama2D?.();
    });
    // El «Diagram for Frame Object» de ETABS: axil, cortante y momento a lo largo de
    // la barra designada, de nudo a nudo del pórtico (aunque la malla la parta).
    outputs.addButton({ title: "📈 Gráfico de la barra designada" }).on("click", () => {
      (window as any).__hekatanDiagramaBarra?.();
    });

    outputs.addBinding(settings.shellResults, "val", {
      // Componentes del diálogo "Shell Forces/Stresses" de ETABS, en su mismo orden:
      // F11 F22 F12 FMax FMin FVM · V13 V23 VMax · M11 M22 M12 MMax MMin.
      options: {
        none: "none",
        "F11": "membraneXX",
        "F22": "membraneYY",
        "F12": "membraneXY",
        "FMax": "membranePrincipalMax",
        "FMin": "membranePrincipalMin",
        "FVM": "vonMises",
        "V13": "tranverseShearX",
        "V23": "tranverseShearY",
        "VMax": "transverseShearMax",
        "M11": "bendingXX",
        "M22": "bendingYY",
        "M12": "bendingXY",
        "MMax": "bendingPrincipalMax",
        "MMin": "bendingPrincipalMin",
        // Extras de Hekatan (no en el diálogo ETABS): presión de suelo + desplazamientos.
        "Pressure (suelo)": "pressure",
        "Ux": "displacementX",
        "Uy": "displacementY",
        "Uz": "displacementZ",
      },
      label: "Resultados de cáscara",
    });

    // Selector de PALETA de colores del colormap. safe/etabs/sap2000 son la MISMA tabla
    // Contour1..15 de "OPTIONS - COLORS - OUTPUT" (idéntica bit a bit en los 3 programas,
    // ver getColorMap.ts) — 15 bandas DISCRETAS, no degradado, igual que la barra real de
    // cada programa. Por defecto SAFE (cimentaciones).
    outputs.addBinding(colorMapPalette, "val", {
      options: {
        "SAFE (cimentación)": "safe",
        "ETABS": "etabs",
        "SAP2000": "sap2000",
        "Jet_r (rojo→azul)": "jet_r",
        "Jet (azul→rojo)": "jet",
        "Viridis": "viridis",
      },
      label: "🎨 Paleta colores",
    });
    // Rango del colormap por familia: un muro flojo junto a otro fuerte se ve solo con SU escala.
    outputs.addBinding(colorMapScope, "val", {
      // "muros X" = los del plano x = cte (se extienden en Y); "muros Y" = plano y = cte. En el dual
      // el muro y = 0 trabaja a 5 kN/m² y el x = L a 30: ni con "solo muros" se ve el flojo.
      options: { "todas las cáscaras": "auto", "todas, recortando picos (p1–p99)": "robusto", "todas, min/max real": "real", "solo muros": "muros", "muros X (plano x=cte)": "murosX", "muros Y (plano y=cte)": "murosY", "solo losas": "losas" },
      label: "📐 Rango colormap",
    });
    // 🖱 Lo que sale al pasar el cursor: cada cosa se apaga por separado (tapaban el modelo)
    {
      const fh = outputs.addFolder({ title: "🖱 Al pasar el cursor", expanded: false });
      fh.addBinding(hoverPrefs.nudos, "val", { label: "info de nudos" });
      fh.addBinding(hoverPrefs.barras, "val", { label: "info de barras" });
      fh.addBinding(hoverPrefs.areas, "val", { label: "info de áreas" });
      fh.addBinding(hoverPrefs.kBarras, "val", { label: "matriz K de barras" });
      fh.addBinding(hoverPrefs.kAreas, "val", { label: "matriz K de áreas" });
      fh.addBinding(hoverPrefs.todos, "val", { label: "todos los esfuerzos (no solo el elegido)" });
    }
    // «Stress Averaging» de SAP2000/ETABS: en la unión muro–losa promediar mezcla planos distintos.
    // Mismos nombres que el diálogo «Display Shell Stresses» de SAP2000 (F9): Stress Averaging y Show Continuous Contours
    outputs.addBinding(shellAveraging, "val", {
      options: { "None (sin promediar)": "ninguno", "At All Joints (en todos los nudos)": "todos", "Over Objects and Groups (por plano)": "objeto" },
      label: "⊞ Stress Averaging",
    });
    outputs.addBinding(contornosContinuos, "val", { label: "Show Continuous Contours" });

    // Solid results (elementos H8 sólidos: columna+viga, cubos, etc.)
    // Unidades se muestran en el LEGEND del colorbar (kN/m² para σ/τ/vM, m para u).
    outputs.addBinding(settings.solidResults, "val", {
      options: {
        none: "none",
        vonMises: "vonMises",
        σxx: "sigmaXX",
        σyy: "sigmaYY",
        σzz: "sigmaZZ",
        τxy: "tauXY",
        τyz: "tauYZ",
        τxz: "tauXZ",
        ux: "ux",
        uy: "uy",
        uz: "uz",
      },
      label: "Resultados de sólido",
    });

    outputs.addBinding(settings.deformedShape, "val", {
      label: "Deformada",
    });
    // Sliders de escala JUNTO al toggle de deformada — en TODOS los
    // ejemplos que tengan deformOutputs/analyzeOutputs. Bindings extra
    // a las mismas State que los sliders top-level: vanjs sincroniza
    // ambos bindings automaticamente (mover uno mueve el otro).
    outputs.addBinding(settings.deformScale, "val", {
      label: "  Escala XY",
      min: 0.1,
      max: 50000,   // el automatico llega a 50000 (placas delgadas, edificios casi rigidos)
      step: 0.1,
    });
    outputs.addBinding(settings.deformScaleZ, "val", {
      label: "  Escala Z",
      min: 0.01,
      max: 10,
      step: 0.01,
    });
    // ESCALA y COLORES FIJOS (1-dic-2026): al cambiar la carga se VE el cambio (deformada ×2, colores más intensos con la
    // misma leyenda). El 1.er cálculo los fija; al cambiar de ejemplo/modelo o con el botón se reajustan.
    const fijos = ((window as any).__hkFijos ??= { escala: true, colores: true });
    outputs.addBinding(fijos, "escala", { label: "  Escala fija" });
    outputs.addBinding(fijos, "colores", { label: "  Colores fijos" }).on("change", () => { try { (window as any).__hkReiniciarColoresFijos?.(); } catch { /* no-op */ } });
    outputs.addButton({ title: "↺ Reajustar escala y colores" }).on("click", () => { window.dispatchEvent(new CustomEvent("hk:reajustar-escala")); });
  }

  if (solids) pane.addBinding(settings.solids, "val", { label: "Sólidos" });

  // ── Folder PLANOS DE CORTE X/Y/Z (universal — para sólidos H8) ──
  // Disponible en TODOS los viewers. Modifica window.__hekatanClip y dispara
  // window.__hekatanClipApply() (definido en getViewer al inicializar).
  const clip = pane.addFolder({ title: "✂️ Cortes X/Y/Z", expanded: false });
  // Estado global compartido (inicializado por getViewer)
  const clipState: any = (window as any).__hekatanClip ?? ((window as any).__hekatanClip = {
    enableX: false, enableY: false, enableZ: false,
    posX: 0, posY: 0, posZ: 0,
    invertX: false, invertY: false, invertZ: false,
  });
  const triggerApply = () => {
    const f = (window as any).__hekatanClipApply;
    if (typeof f === "function") f();
  };
  // ⚠️ El deslizador iba fijo a ±50 m y Tweakpane RECORTA al refrescar: un IFC
  // que está en Y = 115…137 no se podía cortar (pos Y volvía a 50 sola). El
  // rango se arma en una función y `window.__hekatanClipRango(mn, mx)` lo
  // rehace con la caja del modelo (lo llama el lienzo al poner un IFC de fondo).
  let mandosCorte: any[] = [];
  const armarCortes = (mn: number[], mx: number[]) => {
    for (const b of mandosCorte) { try { b.dispose(); } catch {} }
    mandosCorte = [];
    const pos = (k: "X" | "Y" | "Z", i: number) => {
      const lo = Math.floor(Math.min(mn[i], -50)), hi = Math.ceil(Math.max(mx[i], 50));
      const paso = hi - lo > 400 ? 0.5 : 0.1;
      clipState["pos" + k] = Math.max(lo, Math.min(hi, clipState["pos" + k]));
      return clip.addBinding(clipState, "pos" + k, { min: lo, max: hi, step: paso, label: `  pos ${k} (m)` }).on("change", triggerApply);
    };
    mandosCorte.push(
      clip.addBinding(clipState, "enableX", { label: "Cortar X" }).on("change", triggerApply), pos("X", 0),
      clip.addBinding(clipState, "invertX", { label: "  invertir X" }).on("change", triggerApply),
      clip.addBinding(clipState, "enableY", { label: "Cortar Y" }).on("change", triggerApply), pos("Y", 1),
      clip.addBinding(clipState, "invertY", { label: "  invertir Y" }).on("change", triggerApply),
      clip.addBinding(clipState, "enableZ", { label: "Cortar Z" }).on("change", triggerApply), pos("Z", 2),
      clip.addBinding(clipState, "invertZ", { label: "  invertir Z" }).on("change", triggerApply),
    );
  };
  armarCortes([-50, -50, -50], [50, 50, 50]);
  (window as any).__hekatanClipRango = (mn: number[], mx: number[]) => { armarCortes(mn, mx); };

  return container;
}

// Utils
export function getDefaultSettings(settingsObj: SettingsObj): Settings {
  return {
    // ── El grid por defecto, pensado para ESTRUCTURAS ────────────────────────
    // Antes: 20 m de lado, menores cada 0.5 y mayores cada 1, con los planos
    // XY y XZ encendidos. Tres cosas que estorbaban:
    //
    //  · Mayor = 2× menor no es una jerarquía: se ve una malla uniforme y
    //    densa, no una cuadrícula que se pueda contar. La convención CAD de
    //    toda la vida es 1 y 5 — cuentas de cinco en cinco y un vano de 6 m se
    //    lee de un vistazo. Y 0.5 m es paso de detalle de armadura, no de
    //    estructura: con 20 m de lado son 80 líneas por eje, que de lejos se
    //    funden en una plancha gris (se ve en cli/shots/ctl_ribbon/frame_07).
    //  · `gridXZ: true` mete un segundo plano VERTICAL sin pedirlo, que en
    //    isométrica corta el modelo por la mitad. Los planos se encienden
    //    cuando se dibuja en ellos (teclas 1/2/3 del ribbon), no de entrada.
    //  · 20 m no cubren una planta corriente: la rejilla de ejemplo mide
    //    24×15 y la estructura se salía de la plataforma.
    gridSize: van.state(settingsObj?.gridSize ?? 30),
    gridVisible: van.state(settingsObj?.gridVisible ?? true),
    gridOpacity: van.state(settingsObj?.gridOpacity ?? 1.0),
    gridStep: van.state(settingsObj?.gridStep ?? 1),
    gridMajor: van.state(settingsObj?.gridMajor ?? 5),
    cursorSnap: van.state(settingsObj?.cursorSnap ?? 0.5),
    gridXY: van.state(settingsObj?.gridXY ?? true),
    gridXZ: van.state(settingsObj?.gridXZ ?? false),
    gridYZ: van.state(settingsObj?.gridYZ ?? false),
    displayScale: van.state(settingsObj?.displayScale ?? 1),
    nodes: van.state(settingsObj?.nodes ?? true),
    elements: van.state(settingsObj?.elements ?? true),
    edges: van.state(settingsObj?.edges ?? true),
    faces: van.state(settingsObj?.faces ?? true),
    elemColumns: van.state(settingsObj?.elemColumns ?? true),
    elemBeams: van.state(settingsObj?.elemBeams ?? true),
    elemFrames: van.state(settingsObj?.elemFrames ?? true),
    elemZapatas: van.state(settingsObj?.elemZapatas ?? true),
    elemLosas: van.state(settingsObj?.elemLosas ?? true),
    colorByType: van.state(settingsObj?.colorByType ?? true),   // 1-oct-2026: de serie (columnas, vigas, muros, losas)
    malla: van.state(settingsObj?.malla ?? false),
    articulaciones: van.state(settingsObj?.articulaciones ?? true),
    nodesIndexes: van.state(settingsObj?.nodesIndexes ?? false),
    elementsIndexes: van.state(settingsObj?.elementsIndexes ?? false),
    orientations: van.state(settingsObj?.orientations ?? false),
    sections: van.state(settingsObj?.sections ?? true),
    // Apagada por defecto: una extrusion por barra cuesta memoria y en un
    // modelo grande se nota. Se enciende cuando se quiere MIRAR la seccion.
    extruded: van.state((settingsObj as any)?.extruded ?? false),
    sectionLabels: van.state(settingsObj?.sectionLabels ?? true),
    secColumns: van.state(settingsObj?.secColumns ?? true),
    secBeams: van.state(settingsObj?.secBeams ?? true),
    secFloor: van.state(settingsObj?.secFloor ?? -1),
    supports: van.state(settingsObj?.supports ?? true),
    loads: van.state(settingsObj?.loads ?? false),
    loadsOnDeformed: van.state(settingsObj?.loadsOnDeformed ?? true),
    deformedShape: van.state(settingsObj?.deformedShape ?? false),
    nodeResults: van.state(settingsObj?.nodeResults ?? "none"),
    frameResults: van.state(settingsObj?.frameResults ?? "none"),
    shellResults: van.state(settingsObj?.shellResults ?? "none"),
    solidResults: van.state(settingsObj?.solidResults ?? "none"),
    flipAxes: van.state(settingsObj?.flipAxes ?? false),
    solids: van.state(settingsObj?.solids ?? true),
    custom3D: van.state(settingsObj?.custom3D ?? true),
    showCotas: van.state(settingsObj?.showCotas ?? true),
    deformScale: van.state(settingsObj?.deformScale ?? 1),
    // Default 1.0 = Z amplificado igual que XY (legacy). El workspace auto-setea
    // 0.15-0.30 cuando detecta edificio (Δz > 1.1·Δxy) para respetar que el
    // concreto/acero son axialmente RÍGIDOS (compresión ~1/500 de h_piso real,
    // no se deben ver como alfeñique en la visualización).
    deformScaleZ: van.state(settingsObj?.deformScaleZ ?? 1),
  };
}
