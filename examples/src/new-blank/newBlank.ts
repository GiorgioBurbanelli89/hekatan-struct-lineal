/**
 * NewBlank — lienzo en blanco para dibujar estructuras 2D / 3D con CAD.
 *
 * Patrón:
 *   1. El usuario abre el ejemplo y obtiene un viewer vacío con plano de
 *      trabajo XY (planta) o XZ (elevación) a Z=0.
 *   2. El folder Tweakpane "📐 Herramientas CAD" del workspace ya provee:
 *      tools (select/node/line/area), planos (XY/XZ/YZ), snap, cota Z,
 *      plantas de pisos, copiar a CLI.
 *   3. El usuario dibuja con mouse en el viewer. drawingPoints +
 *      drawingPolylines del workspace se sincronizan automáticamente al
 *      script CLI (van.derive en main.ts) y este ejemplo los lee para
 *      construir el FEM model.
 *   4. Tweakpane params expuestos aquí: secciones (b, h, E, material),
 *      modo dim (2D/3D), tipo de apoyo, cargas default verticales y
 *      laterales. Todo en Tweakpane.
 *
 * Diferencia con cad-draw: este ejemplo lee directo de drawingPoints +
 * drawingPolylines (Hekatan-native simple), expone params físicos
 * en Tweakpane (secciones/cargas/apoyos) y permite alternar 2D/3D con
 * un toggle. Es el "nuevo proyecto en blanco" de Hekatan.
 */
import { brazosAutomaticosETABS } from "../shared/brazosAutomaticos";
import * as THREE from "three";
import { deform, analyze, cargaUniformeBarraCondensada, type Node, type Element } from "hekatan-fem";
import type { ExampleDef } from "../workspace/exampleRegistry";
import { mallasIfc, cajaIfc } from "../ifc-viewer/ifcViewer";
import { FORMULACIONES_PLACA, formulacionPorPf } from "../shared/formulacionesPlaca";

const Ec = 25e6, nu_c = 0.2, Gc = Ec / (2 * (1 + nu_c)), rho_c = 24;
const Es = 200e6, nu_s = 0.3, Gs = Es / (2 * (1 + nu_s)), rho_s = 78;

// Helpers para params con folder
const P = (folder: string, label: string, def: number, min: number, max: number, step: number) =>
  ({ default: def, min, max, step, label, folder });
// Área 3D de un cuadrilátero (dos triángulos por el producto cruz).
function quadArea(nodes: number[][], q: number[]): number {
  const P0 = nodes[q[0]], P1 = nodes[q[1]], P2 = nodes[q[2]], P3 = nodes[q[3]];
  const cr = (a: number[], b: number[], c: number[]) => {
    const u = [b[0]-a[0], b[1]-a[1], b[2]-a[2]], v = [c[0]-a[0], c[1]-a[1], c[2]-a[2]];
    return 0.5 * Math.hypot(u[1]*v[2]-u[2]*v[1], u[2]*v[0]-u[0]*v[2], u[0]*v[1]-u[1]*v[0]);
  };
  return cr(P0, P1, P2) + cr(P0, P2, P3);
}

const PE = (folder: string, label: string, def: number, options: Record<string, number>) =>
  ({ default: def, label, folder, options });

// ── Formulación de placa elegible (2-nov-2026): menú = tabla única de shared/formulacionesPlaca ──
// Valor del menú: 0 Thick (MITC4) · 1 Thin (DKQ) · 2 Membrana · 3 Deck (los de siempre) y
// 10 + pf para las demás. `pfDeForma` devuelve el plateFormulations del solver (o null = membrana/deck).
const OPCIONES_FORMA_PLACA: Record<string, number> = (() => {
  const o: Record<string, number> = {};
  for (const f of FORMULACIONES_PLACA) {
    if (!f.enWasm) continue;   // la del WASM viejo caería en MITC4 sin avisar
    o[`${f.nombre} — ${f.fuente.split(/[;(]/)[0].trim()}`] = f.pf <= 1 ? f.pf : 10 + f.pf;
  }
  o["Membrana (sin flexión)"] = 2;
  o["Deck (losa colaborante, como ETABS)"] = 3;
  return o;
})();
// DEFECTO = Shell-Thin (DKQ = DKE de Wilson): las losas de entrepiso son delgadas (h/L << 1/10) y es lo que
// ETABS/SAP2000 recomiendan para ellas. Zapatas gruesas: elegir Shell-Thick (MITC4) en el menú (Jorge, 2-nov-2026).
const FORMA_PLACA_DEFECTO = 1;
const pfDeForma = (forma: number): number | null =>
  forma === 0 || forma === 1 ? forma : forma >= 10 ? forma - 10 : null;

/** Mallas del IFC de fondo (marcadas para la mirilla), o [] si no toca. Con el
 *  IFC puesto, los deslizadores de ✂ Cortes se rehacen a la caja del IFC (iban
 *  fijos a ±50 m y una iglesia a Y = 125 no se podía cortar). */
const referenciaIfc = (p: Record<string, number>) => {
  if (Math.round(p.refIfc ?? 1) !== 1) return [];
  const modo = Math.round(p.refModo ?? 0);
  const op = modo === 1 ? 0.12 : modo === 2 ? 0.04 : (p.refOpac ?? 35) / 100;
  const objs = mallasIfc(op, true);
  if (modo === 2) { (window as any).__hekatanRefIfcBordes = true; try { (window as any).__hekatanRefIfcBordesRefrescar?.(); } catch {} }
  const M = (window as any).__hekatanIfcMesh;
  if (objs.length && M?.bbox) try { (window as any).__hekatanClipRango?.(M.bbox[0], M.bbox[1]); } catch {}
  return objs;
};

export const newBlank: ExampleDef = {
  id: "new-blank",
  name: "📄 Archivo nuevo (lienzo CAD 2D/3D)",
  category: "🧪 Utilidades",
  defaultShellResult: "none",
  availableShellResults: [
    "none", "pressure",
    "membraneXX", "membraneYY", "membraneXY",
    "membranePrincipalMax", "membranePrincipalMin", "vonMises",
    "tranverseShearX", "tranverseShearY", "transverseShearMax",
    "bendingXX", "bendingYY", "bendingXY",
    "bendingPrincipalMax", "bendingPrincipalMin",
    "displacementX", "displacementY", "displacementZ",
  ],
  hasModal: false,
  params: {
    // ── Modo dimensión ──
    mode: PE("Modo", "Espacio de trabajo", 1, {
      "2D (plano XZ — elevación)": 0,
      "3D (espacial)":              1,
    }),

    // ── Sección por defecto para frames dibujados ──
    mat:   PE("Sección frames", "Material", 0, { "Hormigón": 0, "Acero": 1 }),
    bCol:  P("Sección frames", "b columna (m)", 0.40, 0.10, 1.00, 0.05),
    hCol:  P("Sección frames", "h columna (m)", 0.40, 0.10, 1.00, 0.05),
    bViga: P("Sección frames", "b viga (m)", 0.30, 0.10, 0.80, 0.05),
    hViga: P("Sección frames", "h viga (m)", 0.50, 0.10, 1.00, 0.05),
    // Brazos rígidos AUTOMÁTICOS de ETABS (regla medida: viga ½ lado de columna por extremo, columna el
    // canto de la viga arriba). Ninguno = SAP2000 (defecto: SAP2000 es el juez). RZ = 0 como ETABS.
    brazos: PE("Sección frames", "Brazos rígidos", 0, { "Ninguno (SAP2000)": 0, "ETABS (automáticos)": 1 }),
    rz:     P("Sección frames", "Factor de zona rígida RZ (0 ETABS)", 0, 0, 1, 0.05),

    // ── Sección por defecto para shells dibujados ──
    tShell: P("Sección shells", "Espesor shell (m)", 0.20, 0.05, 1.00, 0.01),
    matShell: PE("Sección shells", "Material shell", 0, { "Hormigón": 0, "Acero": 1 }),
    // Formulación del elemento de placa (como en ETABS/SAP): Shell-Thick (Mindlin,
    // con cortante — apto para zapatas gruesas), Shell-Thin (Kirchhoff, losas delgadas),
    // o Membrana (solo en su plano).
    // 0-3 son los de siempre (los .heks/enlaces viejos no cambian); 10+pf = el resto de la tabla
    // única FORMULACIONES_PLACA (DKMQ, DSE de Wilson, Auricchio-Taylor…), solo las que el WASM tiene.
    formaPlaca: PE("Sección shells", "Formulación placa", FORMA_PLACA_DEFECTO, OPCIONES_FORMA_PLACA),
    // ── DECK (la «Deck Section» de ETABS 22, cotas por defecto de su diálogo): Filled Deck ──
    // Membrana de espesor tc (sin nervio) y peso γc·(tc + hr·(wrt+wrb)/2/sr) + lámina — MEDIDO
    // en ETABS (13-sep-2026). Solo se usa con «Formulación placa = Deck».
    deckTc:  P("🧱 Deck (ETABS)", "Slab Depth tc (m)", 0.065, 0.03, 0.25, 0.005),
    deckHr:  P("🧱 Deck (ETABS)", "Rib Depth hr (m)", 0.055, 0.02, 0.20, 0.005),
    deckWrt: P("🧱 Deck (ETABS)", "Rib Width Top wrt (m)", 0.15, 0.02, 0.40, 0.005),
    deckWrb: P("🧱 Deck (ETABS)", "Rib Width Bottom wrb (m)", 0.10, 0.02, 0.40, 0.005),
    deckSr:  P("🧱 Deck (ETABS)", "Rib Spacing sr (m)", 0.20, 0.05, 0.60, 0.005),
    deckW:   P("🧱 Deck (ETABS)", "Peso lámina (kN/m²)", 0.11, 0, 0.5, 0.01),
    deckDir: PE("🧱 Deck (ETABS)", "Nervios paralelos a", 0, { "X": 0, "Y": 1 }),

    // ── Zapata: mallar el área dibujada + suelo Winkler ──
    // Dibujas un rectángulo (área) y aquí lo conviertes en zapata: se subdivide
    // en nx×ny celdas y, con ks>0, se ponen resortes de suelo (Winkler) nodales
    // k=ks·A_trib → sale el mapa de presión de contacto.
    mallaZapata: P("🧰 Zapata / Suelo", "Malla del área (nx = ny)", 1, 1, 12, 1),
    ksSuelo:     P("🧰 Zapata / Suelo", "Suelo ks (tonf/m³, 0 = off)", 0, 0, 8000, 50),

    // ── Apoyos automáticos en nodos del nivel más bajo ──
    // Default = "Sin apoyo automático" — el lienzo arranca limpio. El
    // usuario configura los apoyos cuando termine de dibujar.
    apoyo: PE("Apoyos", "Tipo apoyo en Z mínimo", 3, {
      "Empotrado (6 DOFs)":         0,
      "Articulado (3 trans.)":      1,
      "Rótula (Ux,Uz, libre Uy/R)": 2,
      "Sin apoyo automático":       3,
    }),

    // ── Cargas por defecto en nodos del nivel más alto ──
    // Default OFF — el lienzo arranca limpio. El usuario activa cargas
    // explícitamente cuando ya tenga geometría dibujada.
    aplicarCargas: PE("Cargas", "Aplicar cargas auto", 0, { "Sí": 1, "No": 0 }),
    // A que PATRON pertenecen las cargas de este modelo. Sin esto, el selector
    // "Case results" solo apagaba el peso propio y las cargas se aplicaban en
    // TODOS los casos por igual: poner Live no cambiaba nada salvo quitar el
    // peso, y el modelo aparecia casi vacio.
    patronCargas: PE("Cargas", "Pertenecen al patron", 0, { "Dead": 0, "Live": 1 }),
    Fz: P("Cargas", "Fz vertical/nodo (kN)", -10, -200, 0, 1),
    Fx: P("Cargas", "Fx lateral/nodo (kN)", 0, -100, 100, 1),

    // ── Solver ──
    autoSolve: PE("Solver", "Auto-resolver", 1, { "Sí": 1, "No": 0 }),

    // ── Referencia IFC de fondo (el DWG de fondo de Revit) ──
    // Con un IFC importado (📥 Importar IFC), sus mallas se pintan tenues y la
    // mirilla del CAD las toca: te acercas al arco del IFC, hace clic y ahí va
    // el nudo. Los cortes (✂ Cortes X/Y/Z) dejan una elevación limpia.
    refIfc:  PE("🏛 Referencia IFC", "Mostrar IFC de fondo", 1, { "Sí": 1, "No": 0 }),
    refOpac: P("🏛 Referencia IFC", "Opacidad (%)", 35, 10, 100, 5),
    refModo: PE("🏛 Referencia IFC", "Ver como", 0, { "Sólido tenue": 0, "Transparente (ver por dentro)": 1, "Solo bordes (líneas)": 2 }),
  },

  build(p, states) {
    // ── Leer puntos, polilíneas y áreas dibujadas (workspace native drawing) ──
    // Ambos están en window globals (escritos por van.derive en
    // workspace/main.ts cada vez que el usuario hace click).
    const drawPoints: number[][] =
      ((window as any).__hekatanDrawingPoints?.val) ??
      ((window as any).__hekatanDrawingPoints) ??
      [];
    const drawPolylines: number[][] =
      ((window as any).__hekatanDrawingPolylines?.val) ??
      ((window as any).__hekatanDrawingPolylines) ??
      [];
    // drawingAreas: índices de polylines marcadas como ÁREA (shell Q4)
    // por el tool "area" explícito. NO inferido de geometría — una
    // polilínea cerrada con tool "polyline" sigue siendo una cadena
    // de frames (cercha/truss).
    const drawAreasArr: number[] =
      ((window as any).__hekatanDrawingAreas?.val) ??
      ((window as any).__hekatanDrawingAreas) ??
      [];
    const drawAreas = new Set<number>(drawAreasArr);

    // ── Si no hay nada dibujado, mostrar viewer vacío ──
    if (!drawPoints.length) {
      // Con el IFC de fondo y nada dibujado, los dos nudos de su caja sirven
      // para que el encuadre automático lo enfoque (igual que en Ver IFC).
      const caja = Math.round(p.refIfc ?? 1) === 1 ? cajaIfc() : null;
      states.nodes.val = (caja ? [caja[0], caja[1]] : []) as any;
      states.elements.val = [];
      states.nodeInputs.val = { supports: new Map(), loads: new Map() };
      states.elementInputs.val = {} as any;
      states.objects3D.val = referenciaIfc(p);
      console.log("[NewBlank] Lienzo vacío — usá el folder 📐 Herramientas CAD para dibujar.");
      return;
    }

    // ── Construir nodes ──
    // Modo 2D: aplastamos Y a 0 (todos los puntos en plano XZ).
    const is2D = Math.round(p.mode ?? 1) === 0;
    const nodes: Node[] = drawPoints.map((pt) =>
      is2D ? [pt[0], 0, pt[2]] : [pt[0], pt[1], pt[2]]
    );

    // ── SOLDAR los puntos que caen en el mismo sitio ────────────────────────
    //
    // Cada trazo guarda sus propios extremos: el pórtico de 3 líneas dejaba 6
    // puntos donde hay 4 nudos, y replicado ocho veces, 72 donde hay 16. Las
    // barras se TOCABAN en la pantalla y en el modelo estaban sueltas: 36
    // voladizos flotando, no un edificio. Es el «merge joints» de ETABS.
    //
    // Se sueldan los ÍNDICES, no el array: `nodes` sigue siendo 1:1 con los
    // puntos dibujados (los apoyos y las cargas entran por ese índice directo,
    // y `pt:i` de la selección también). El punto repetido queda huérfano, sin
    // ninguna barra, y `getZerosIndices` del solver le quita los GDL.
    const TOL_SOLDAR = 1e-4;                       // 0.1 mm
    const canon = new Int32Array(nodes.length);
    {
      const donde = new Map<string, number>();
      for (let i = 0; i < nodes.length; i++) {
        const k = nodes[i].map((v) => Math.round(v / TOL_SOLDAR)).join(",");
        const ya = donde.get(k);
        if (ya === undefined) { donde.set(k, i); canon[i] = i; } else canon[i] = ya;
      }
    }
    const sold = (i: number) => (i >= 0 && i < canon.length ? canon[i] : i);

    // ── Construir elements según tipo de polilínea ──
    // Polilínea NO marcada como área → cadena de frames (1D, columnas/vigas)
    // Polilínea marcada como área → shell Q4 (4 vértices, elemento 2D)
    const elements: Element[] = [];
    const colIdx = new Set<number>();
    const beamIdx = new Set<number>();
    const shellIdx = new Set<number>();
    // Malla de la zapata dibujada + qué shells/nudos forman zapata (para Winkler).
    const nMalla = Math.max(1, Math.round(p.mallaZapata ?? 1));
    const zapataShells = new Set<number>();
    const shellPolyOf = new Map<number, number>();      // elemento shell → índice de su polilínea (propiedades por área)
    const zMinDraw = nodes.length ? Math.min(...nodes.map((n) => n[2])) : 0;   // nivel más bajo dibujado = el de las zapatas
    const zapataNodes = new Set<number>();
    // Mapa posición→índice para SOLDAR los nudos de malla que caen sobre un nudo
    // ya dibujado (p. ej. el nudo central donde va la carga de la columna).
    const TOL_MESH = 1e-3;
    const posKey = (q: Node) => `${Math.round(q[0]/TOL_MESH)},${Math.round(q[1]/TOL_MESH)},${Math.round(q[2]/TOL_MESH)}`;
    const nodeAt = new Map<string, number>();
    for (let i = 0; i < nodes.length; i++) nodeAt.set(posKey(nodes[i]), sold(i));
    // Mapeo segId ("polyIdx:segIdx") → elementIdx para que el listener del
    // Properties Pane pueda resolver qué frame FEM corresponde a cada
    // segmento dibujado. Necesario para asignar sec manuales por segId.
    const segIdToElemIdx = new Map<string, number>();
    for (let pi = 0; pi < drawPolylines.length; pi++) {
      const poly = drawPolylines[pi];
      if (drawAreas.has(pi)) {
        const e0 = elements.length;                       // los shells que salgan de ESTA polilínea (para sus propiedades propias)
        // ─ ÁREA → shell Q4 ─
        // El click handler cierra la polilínea agregando poly[0] al final,
        // así que poly = [v0, v1, v2, v3, v0]. Tomamos los 4 vértices únicos.
        // cerrada = el último repite el primero: [v0 v1 v2 v3 v0] (cuadrilátero) o [v0 v1 v2 v0] (TRIÁNGULO)
        const abierta = poly.length > 1 && poly[poly.length - 1] === poly[0] ? poly.slice(0, -1) : poly;
        const verts = abierta.slice(0, 4).map(sold);
        if (verts.length !== 4 && verts.length !== 3) continue;
        if (verts.some(v => nodes[v] === undefined)) continue;
        if (verts.length === 3) {          // cáscara triangular (DKT + membrana de Allman en el motor)
          const eIdx = elements.length;
          elements.push(verts as unknown as Element);
          shellIdx.add(eIdx); zapataShells.add(eIdx);
          for (const v of verts) zapataNodes.add(v);
        } else if (nMalla <= 1 || !verts.every((v) => Math.abs(nodes[v][2] - zMinDraw) < 1e-6)) {
          // la malla del área es para las ZAPATAS (nivel más bajo): una cubierta mallada tendría nudos sueltos, sin barras
          // que los sostengan, y una membrana no tiene rigidez fuera de su plano → mecanismo (LDLT falla).
          const eIdx = elements.length;
          elements.push(verts as unknown as Element);
          shellIdx.add(eIdx); zapataShells.add(eIdx);
          for (const v of verts) zapataNodes.add(v);
        } else {
          // Subdividir el quad en nMalla×nMalla celdas (interpolación bilineal),
          // reutilizando las 4 esquinas. Igual que automallar la losa dibujada.
          const [c0, c1, c2, c3] = verts;
          const P0 = nodes[c0], P1 = nodes[c1], P2 = nodes[c2], P3 = nodes[c3];
          const bil = (s: number, t: number): Node => [
            (1-s)*(1-t)*P0[0] + s*(1-t)*P1[0] + s*t*P2[0] + (1-s)*t*P3[0],
            (1-s)*(1-t)*P0[1] + s*(1-t)*P1[1] + s*t*P2[1] + (1-s)*t*P3[1],
            (1-s)*(1-t)*P0[2] + s*(1-t)*P1[2] + s*t*P2[2] + (1-s)*t*P3[2],
          ];
          const grid: number[][] = [];
          for (let gi = 0; gi <= nMalla; gi++) {
            const fila: number[] = [];
            for (let gj = 0; gj <= nMalla; gj++) {
              if (gi === 0 && gj === 0) fila.push(c0);
              else if (gi === nMalla && gj === 0) fila.push(c1);
              else if (gi === nMalla && gj === nMalla) fila.push(c2);
              else if (gi === 0 && gj === nMalla) fila.push(c3);
              else {
                const pos = bil(gi/nMalla, gj/nMalla);
                const key = posKey(pos);
                let ni = nodeAt.get(key);
                if (ni === undefined) { ni = nodes.length; nodes.push(pos); nodeAt.set(key, ni); }
                fila.push(ni);
              }
            }
            grid.push(fila);
          }
          for (let gi = 0; gi < nMalla; gi++) for (let gj = 0; gj < nMalla; gj++) {
            const q = [grid[gi][gj], grid[gi+1][gj], grid[gi+1][gj+1], grid[gi][gj+1]];
            const eIdx = elements.length;
            elements.push(q as unknown as Element);
            shellIdx.add(eIdx); zapataShells.add(eIdx);
            for (const v of q) zapataNodes.add(v);
          }
        }
        for (let e = e0; e < elements.length; e++) shellPolyOf.set(e, pi);
      } else {
        // ─ POLILÍNEA o LÍNEA → cadena de frames ─
        for (let i = 0; i < poly.length - 1; i++) {
          const a = sold(poly[i]), b = sold(poly[i + 1]);
          if (a === b || nodes[a] === undefined || nodes[b] === undefined) continue;
          const eIdx = elements.length;
          elements.push([a, b]);
          segIdToElemIdx.set(`${pi}:${i}`, eIdx);
          // Heurística: frame vertical (Δz dominante) → columna; horizontal → viga
          const dx = nodes[b][0] - nodes[a][0];
          const dy = nodes[b][1] - nodes[a][1];
          const dz = nodes[b][2] - nodes[a][2];
          const isVert = Math.abs(dz) > Math.max(Math.abs(dx), Math.abs(dy));
          if (isVert) colIdx.add(eIdx);
          else beamIdx.add(eIdx);
        }
      }
    }

    // ── Properties por elemento (frames: I/J/A; shells: thickness) ──
    const matIdx = Math.round(p.mat ?? 0);
    const E_frm = matIdx === 0 ? Ec : Es;
    const G_frm = matIdx === 0 ? Gc : Gs;
    const nu_frm = matIdx === 0 ? nu_c : nu_s;
    const rho_frm = matIdx === 0 ? rho_c : rho_s;

    const matShellIdx = Math.round(p.matShell ?? 0);
    const E_sh = matShellIdx === 0 ? Ec : Es;
    const G_sh = matShellIdx === 0 ? Gc : Gs;
    const nu_sh = matShellIdx === 0 ? nu_c : nu_s;
    const rho_sh = matShellIdx === 0 ? rho_c : rho_s;

    const elasticities = new Map<number, number>();
    const shearModuli = new Map<number, number>();
    const areas = new Map<number, number>();
    const Iz = new Map<number, number>();
    const Iy = new Map<number, number>();
    const J = new Map<number, number>();
    const densities = new Map<number, number>();
    const poissons = new Map<number, number>();
    const thicknesses = new Map<number, number>();
    const plateFormulations = new Map<number, number>();   // 0 Thick · 1 Thin (por shell)
    // ⚠️ MEMBRANA = modificador de flexión 0 (como `shellmod ID 1 0`), NO plateFormulations = 2:
    // en el WASM el 2 es la placa DKMQ (getLocalStiffnessMatrix.cpp), con flexión. La opción
    // «Membrana» de este panel armaba una placa DKMQ sin que se notara (13-sep-2026).
    const membraneModifiers = new Map<number, number>();
    const bendingModifiers = new Map<number, number>();
    const deckSections = new Map<number, { tc: number; hr: number; wrt: number; wrb: number; sr: number; w: number }>();
    const esDeck = Math.round(p.formaPlaca ?? FORMA_PLACA_DEFECTO) === 3;
    const deck = { tc: p.deckTc ?? 0.065, hr: p.deckHr ?? 0.055, wrt: p.deckWrt ?? 0.15, wrb: p.deckWrb ?? 0.10, sr: p.deckSr ?? 0.20, w: p.deckW ?? 0.11 };
    // peso equivalente repartido en la membrana de espesor tc (kN/m³, como rho_c)
    const rhoDeck = (rho_c * (deck.tc + (deck.sr > 0 ? deck.hr * (deck.wrt + deck.wrb) / 2 / deck.sr : 0)) + deck.w) / deck.tc;

    for (let i = 0; i < elements.length; i++) {
      if (shellIdx.has(i)) {
        // Shell Q4 — solo necesita E, G, nu, density y espesor
        elasticities.set(i, E_sh);
        shearModuli.set(i, G_sh);
        densities.set(i, rho_sh);
        poissons.set(i, nu_sh);
        if (esDeck) {
          // DECK: membrana de espesor tc con el peso de loseta + nervios + lámina
          thicknesses.set(i, deck.tc);
          densities.set(i, rhoDeck);
          membraneModifiers.set(i, 1); bendingModifiers.set(i, 0);
          deckSections.set(i, { ...deck });
        } else {
          thicknesses.set(i, (p.tShell ?? 0.20) as number);
          const f = Math.round(p.formaPlaca ?? FORMA_PLACA_DEFECTO);
          const pf = pfDeForma(f);
          if (f === 2) { membraneModifiers.set(i, 1); bendingModifiers.set(i, 0); }   // Membrana
          else if (pf !== null) plateFormulations.set(i, pf);                        // pf del solver
        }
      } else {
        // Frame 1D — propiedades de sección rectangular
        const isCol = colIdx.has(i);
        const b = isCol ? p.bCol : p.bViga;
        const h = isCol ? p.hCol : p.hViga;
        const A = b * h;
        const Iz_ = (h * Math.pow(b, 3)) / 12;
        const Iy_ = (b * Math.pow(h, 3)) / 12;
        const J_ = 0.14 * Math.pow(Math.min(b, h), 4);
        elasticities.set(i, E_frm);
        shearModuli.set(i, G_frm);
        areas.set(i, A);
        Iz.set(i, Iz_);
        Iy.set(i, Iy_);
        J.set(i, J_);
        densities.set(i, rho_frm);
        poissons.set(i, nu_frm);
      }
    }
    // ── Propiedades POR ÁREA (kind:"areas"): espesor, material y tipo de cada paño ──
    // Así la cubierta de lámina (0.5 mm, acero, membrana) y la zapata de hormigón (0.4 m) conviven en un modelo.
    const manualArea = (window as any).__hekatanManualArea as Map<number, { thickness?: number; material?: string; shellType?: string }> | undefined;
    if (manualArea && manualArea.size > 0 && !esDeck) {
      const db = (window as any).__hekatanMaterialDB as Record<string, { E: number; nu: number; rho: number; G?: number }> | undefined;
      for (const [e, pi] of shellPolyOf) {
        const a = manualArea.get(pi); if (!a) continue;
        if (a.thickness && a.thickness > 0) thicknesses.set(e, a.thickness);
        const m = a.material ? db?.[a.material] : undefined;
        if (m) { elasticities.set(e, m.E); shearModuli.set(e, m.G ?? m.E / (2 * (1 + m.nu))); poissons.set(e, m.nu); densities.set(e, m.rho); }
        if (a.shellType === "Plane stress") { membraneModifiers.set(e, 1); bendingModifiers.set(e, 0); plateFormulations.delete(e); }
        else if (a.shellType === "Kirchhoff (CPT)") { membraneModifiers.delete(e); bendingModifiers.delete(e); plateFormulations.set(e, 1); }
        else if (a.shellType === "Mindlin (FSDT)") { membraneModifiers.delete(e); bendingModifiers.delete(e); plateFormulations.set(e, 0); }
      }
    }
    // ── Secciones manuales (kind:"segs" prop:"section") ──
    type SectionProps = { A: number; Iz: number; Iy: number; J: number; name?: string };
    const manualSecs: Map<string, SectionProps> | undefined =
      (window as any).__hekatanManualSections;
    if (manualSecs && manualSecs.size > 0) {
      for (const [segKey, sec] of manualSecs.entries()) {
        const eIdx = segIdToElemIdx.get(segKey);
        if (eIdx === undefined || shellIdx.has(eIdx)) continue;
        if (sec.A != null) areas.set(eIdx, sec.A);
        if (sec.Iz != null) Iz.set(eIdx, sec.Iz);
        if (sec.Iy != null) Iy.set(eIdx, sec.Iy);
        if (sec.J != null) J.set(eIdx, sec.J);
      }
    }
    // ── Articulaciones de extremo (kind:"segs" prop:"releases"): el panel las guardaba y NADIE las pasaba al solver ──
    // Orden del solver (forma corta): [TI, M2I, M3I, TJ, M2J, M3J] = [Mx My Mz del extremo I, Mx My Mz del J].
    const momentReleases = new Map<number, boolean[]>();
    const manualRel = (window as any).__hekatanManualReleases as Map<string, { i: boolean[]; j: boolean[] }> | undefined;
    if (manualRel && manualRel.size > 0) {
      for (const [segKey, r] of manualRel.entries()) {
        const eIdx = segIdToElemIdx.get(segKey);
        if (eIdx === undefined || shellIdx.has(eIdx)) continue;
        const f = [!!r.i[0], !!r.i[1], !!r.i[2], !!r.j[0], !!r.j[1], !!r.j[2]];
        if (f.some(Boolean)) momentReleases.set(eIdx, f);
      }
    }
    // ── Material override por segmento (prop:"material") ──
    // El nombre se busca en window.__hekatanMaterialDB. Override E, G, ν, ρ.
    const matDB: Record<string, { E: number; nu: number; rho: number }> | undefined =
      (window as any).__hekatanMaterialDB;
    const manualMat: Map<string, string> | undefined =
      (window as any).__hekatanManualMaterial;
    if (manualMat && manualMat.size > 0 && matDB) {
      for (const [segKey, matName] of manualMat.entries()) {
        const eIdx = segIdToElemIdx.get(segKey);
        if (eIdx === undefined || shellIdx.has(eIdx)) continue;
        const m = matDB[matName];
        if (!m) continue;
        elasticities.set(eIdx, m.E);
        const G_ = m.E / (2 * (1 + m.nu));
        shearModuli.set(eIdx, G_);
        densities.set(eIdx, m.rho);
        poissons.set(eIdx, m.nu);
      }
    }
    // ── Property Modifiers (prop:"modifiers") ──
    // Multipliers sobre A, Iz, Iy, J (estilo ETABS section property modifiers).
    type FrameMods = { A: number; Iz: number; Iy: number; J: number };
    const manualMods: Map<string, FrameMods> | undefined =
      (window as any).__hekatanManualModifiers;
    if (manualMods && manualMods.size > 0) {
      for (const [segKey, mods] of manualMods.entries()) {
        const eIdx = segIdToElemIdx.get(segKey);
        if (eIdx === undefined || shellIdx.has(eIdx)) continue;
        const A0 = areas.get(eIdx); if (A0 != null) areas.set(eIdx, A0 * mods.A);
        const Iz0 = Iz.get(eIdx); if (Iz0 != null) Iz.set(eIdx, Iz0 * mods.Iz);
        const Iy0 = Iy.get(eIdx); if (Iy0 != null) Iy.set(eIdx, Iy0 * mods.Iy);
        const J0 = J.get(eIdx); if (J0 != null) J.set(eIdx, J0 * mods.J);
      }
    }

    // ── Apoyos automáticos en nodos del Z mínimo ──
    const apoyoMode = Math.round(p.apoyo ?? 0);
    const supports = new Map<number, [boolean,boolean,boolean,boolean,boolean,boolean]>();
    if (nodes.length > 0 && apoyoMode !== 3) {
      const zMin = Math.min(...nodes.map(n => n[2]));
      const sDofs: [boolean,boolean,boolean,boolean,boolean,boolean] =
        apoyoMode === 0 ? [true, true, true, true,  true,  true]  : // empotrado
        apoyoMode === 1 ? [true, true, true, false, false, false] : // articulado
                          [true, false, true, false, false, false]; // rótula
      for (let i = 0; i < nodes.length; i++) {
        if (Math.abs(nodes[i][2] - zMin) < 1e-6) supports.set(i, [...sDofs]);
      }
    }
    // ── Apoyos manuales (vía Properties Pane → "hk:property-applied") ──
    // window.__hekatanManualSupports es un Map<drawingPtIdx, [Ux,Uy,Uz,Rx,Ry,Rz]>.
    // `nodes = drawPoints.map(...)` es 1:1 (mismo índice y orden), así que el
    // drawIdx ES directamente el índice del nodo FEM. Usamos índice DIRECTO —
    // NO matchear por coordenadas (fallaba con Y≠0 en modo 2D, donde el nodo se
    // aplasta a Y=0, y con cualquier diferencia > 1 mm).
    const manualSup: Map<number, [boolean,boolean,boolean,boolean,boolean,boolean]> | undefined =
      (window as any).__hekatanManualSupports;
    if (manualSup && manualSup.size > 0) {
      for (const [drawIdx, dofs] of manualSup.entries()) {
        if (drawIdx >= 0 && drawIdx < nodes.length) supports.set(sold(drawIdx), [...dofs]);
      }
    }

    // ── ¿Este caso incluye el patrón al que pertenecen las cargas? ──────────
    //
    // El selector "Case results" (Settings → Analyze) elegia el caso, pero las
    // cargas no pertenecian a ningun patron: se aplicaban SIEMPRE. Poner Live
    // solo quitaba el peso propio, asi que el modelo salia sin nada — que es
    // justo lo que se veia.
    //
    // Ahora las cargas declaran su patron y se aplican solo si el caso activo
    // lo usa. Con "Case results = Live" y cargas de patron Live, se ven; con
    // cargas de Dead, no, que es lo correcto: una sobrecarga de uso no actua en
    // el caso de peso propio.
    const patronDeLasCargas = Math.round(p.patronCargas ?? 0) === 1 ? "Live" : "Dead";
    const casoActivo = (window as any).__hekatanActiveCase as string | undefined;
    const patronesDelCaso: string[] = (() => {
      const cs = (states as any).loadCases?.val ?? [];
      const c = cs.find((x: any) => x.name === casoActivo);
      if (!c) return [];                       // sin casos definidos: no se filtra
      return (c.patterns ?? []).map((pp: any) => pp.pattern);
    })();
    // Si el modelo no define casos, se comporta como siempre (aplicar cargas).
    const cargasActivas = patronesDelCaso.length === 0
      || patronesDelCaso.includes(patronDeLasCargas);

    // ── Cargas automáticas en nodos del Z máximo ──
    const loads = new Map<number, [number,number,number,number,number,number]>();
    if (cargasActivas && Math.round(p.aplicarCargas ?? 1) === 1 && nodes.length > 0) {
      const zMax = Math.max(...nodes.map(n => n[2]));
      const Fx = (p.Fx ?? 0) as number;
      const Fz = (p.Fz ?? -10) as number;
      for (let i = 0; i < nodes.length; i++) {
        if (Math.abs(nodes[i][2] - zMax) < 1e-6) loads.set(i, [Fx, 0, Fz, 0, 0, 0]);
      }
    }
    // ── Cargas manuales (vía Properties Pane) — índice DIRECTO (ver apoyos) ──
    const manualLoads: Map<number, [number,number,number,number,number,number]> | undefined =
      (window as any).__hekatanManualLoads;
    if (cargasActivas && manualLoads && manualLoads.size > 0) {
      for (const [drawIdx, lds] of manualLoads.entries()) {
        if (drawIdx >= 0 && drawIdx < nodes.length) loads.set(sold(drawIdx), [...lds]);
      }
    }

    // ── Cargas DISTRIBUIDAS por barra (kind:"segs" prop:"distLoad", kN/m globales) ──
    // Vector de empotramiento perfecto, como `frameload` en cliModeler: q·L/2 en cada
    // extremo y momentos ±(L²/12)·(t × q) (t = versor de la barra). Se SUMAN a las
    // cargas nodales que hubiera.
    const manualDist: Map<string, [number, number, number]> | undefined =
      (window as any).__hekatanManualDistLoads;
    // `loadsSolver` = nodales + empotramiento de las distribuidas: es lo que resuelve deform().
    // `loads` (lo que pinta el visor con su etiqueta) se queda con las nodales PURAS: si no, un
    // nudo con −10 kN y dos tramos de −5 kN/m enseñaba «−20» y parecía otra carga (Tutorial 9).
    const loadsSolver = new Map<number, [number, number, number, number, number, number]>();
    for (const [k, v] of loads) loadsSolver.set(k, [...v] as any);
    const frameLoadsElem = new Map<number, [number, number, number]>();   // → e2k FRAMELOAD
    const flechasDist: THREE.Object3D[] = [];
    if (cargasActivas && manualDist && manualDist.size > 0) {
      const acum = (idx: number, v: number[]) => {
        const a = loadsSolver.get(idx) ?? [0, 0, 0, 0, 0, 0];
        loadsSolver.set(idx, [a[0] + v[0], a[1] + v[1], a[2] + v[2], a[3] + v[3], a[4] + v[4], a[5] + v[5]]);
      };
      for (const [segKey, w] of manualDist.entries()) {
        const eIdx = segIdToElemIdx.get(segKey);
        if (eIdx === undefined || shellIdx.has(eIdx)) continue;
        const e = elements[eIdx] as number[];
        const a = nodes[e[0]], b = nodes[e[1]];
        const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
        const L = Math.hypot(d[0], d[1], d[2]); if (L < 1e-9) continue;
        // q·L/2 y ±(L²/12)(t × q), CONDENSADO por las articulaciones de la barra (1-dic-2026): el mismo vector que
        // analyze() resta como empotramiento; antes una barra articulada daba wL²/12 en su extremo suelto
        const eqD = cargaUniformeBarraCondensada(a, b, w, { elasticities, shearModuli, areas, momentsOfInertiaY: Iz,
          momentsOfInertiaZ: Iy, momentReleases }, eIdx, null);
        if (!eqD) continue;
        acum(sold(e[0]), eqD.slice(0, 6));
        acum(sold(e[1]), eqD.slice(6, 12));
        frameLoadsElem.set(eIdx, [w[0], w[1], w[2]]);
        // ── Las flechas, como ETABS: una cada ~0.5 m, del largo de la carga, y una línea que
        //    une las colas. Apuntan EN el sentido de la carga y acaban en la barra. ──
        const q = Math.hypot(w[0], w[1], w[2]); if (q < 1e-9) continue;
        const u = [w[0] / q, w[1] / q, w[2] / q];
        const t = [d[0] / L, d[1] / L, d[2] / L];   // eje de la barra (abre la punta de flecha); lo quitó 2e50faa9a → «t is not defined» en cada rebuild con carga
        const hFl = Math.min(1.2, Math.max(0.25, 0.08 * q)) * ((p.escalaCargaQ ?? 1) as number);   // alto de la flecha (m)
        const nFl = Math.max(2, Math.round(L / 0.5)) + 1;
        const color = 0xf97316;
        const mat = new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true, opacity: 0.95 });
        const pts: THREE.Vector3[] = []; const colas: THREE.Vector3[] = [];
        for (let k = 0; k < nFl; k++) {
          const s0 = k / (nFl - 1);
          const P = new THREE.Vector3(a[0] + d[0] * s0, a[1] + d[1] * s0, a[2] + d[2] * s0);          // punta, en la barra
          const C = new THREE.Vector3(P.x - u[0] * hFl, P.y - u[1] * hFl, P.z - u[2] * hFl);          // cola
          pts.push(C, P); colas.push(C);
          // cabeza: dos trazos a 25°
          const lat = new THREE.Vector3(t[0], t[1], t[2]).multiplyScalar(hFl * 0.18);
          const back = new THREE.Vector3(u[0], u[1], u[2]).multiplyScalar(-hFl * 0.3);
          pts.push(P.clone(), P.clone().add(back).add(lat), P.clone(), P.clone().add(back).sub(lat));
        }
        const g1 = new THREE.BufferGeometry().setFromPoints(pts);
        const flechas = new THREE.LineSegments(g1, mat); flechas.renderOrder = 998; flechas.frustumCulled = false;
        const g2 = new THREE.BufferGeometry().setFromPoints(colas);
        const linea = new THREE.Line(g2, mat); linea.renderOrder = 998; linea.frustumCulled = false;
        flechasDist.push(flechas, linea);
      }
    }
    // ── Carga de ÁREA (kN/m², vertical, con signo de Z: −5 = hacia abajo) por paño dibujado: __hekatanManualAreaLoads
    //    Map<polilínea, q>. Antes el «⬇ Carga superficial» del panel se disparaba y nadie la leía (auditoría
    //    1-dic-2026: «la carga no se dibuja… afecta el análisis» y NO lo afectaba). Reparto q·A/4 por esquina de
    //    cada celda (exacto para la resultante; lo mismo que el `areaload` uniforme en un Q4 rectangular). Se dibuja
    //    con una flecha por celda. ──
    const flechasArea: THREE.Object3D[] = [];
    const manualAreaQ = (window as any).__hekatanManualAreaLoads as Map<number, number> | undefined;
    if (cargasActivas && manualAreaQ && manualAreaQ.size > 0) {
      const pf: THREE.Vector3[] = [];
      for (const [e, pi] of shellPolyOf) {
        const q = manualAreaQ.get(pi); if (!q) continue;
        const el = elements[e] as number[]; const A = quadArea(nodes, el); if (!(A > 0)) continue;
        const f = q * A / el.length;                       // q con signo de Z: −5 = 5 kN/m² hacia abajo
        for (const n of el) { const a = loadsSolver.get(n) ?? [0, 0, 0, 0, 0, 0]; loadsSolver.set(n, [a[0], a[1], a[2] + f, a[3], a[4], a[5]]); }
        const c = el.reduce((s, n) => [s[0] + nodes[n][0] / el.length, s[1] + nodes[n][1] / el.length, s[2] + nodes[n][2] / el.length], [0, 0, 0]);
        const h = Math.min(0.8, Math.max(0.25, Math.sqrt(A) * 0.35));
        const P = new THREE.Vector3(c[0], c[1], c[2]), C = new THREE.Vector3(c[0], c[1], c[2] + h);
        pf.push(C, P, P.clone(), P.clone().add(new THREE.Vector3(h * 0.15, 0, h * 0.3)), P.clone(), P.clone().add(new THREE.Vector3(-h * 0.15, 0, h * 0.3)));
      }
      if (pf.length) {
        const ls = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pf), new THREE.LineBasicMaterial({ color: 0xf472b6, depthTest: false, transparent: true, opacity: 0.9 }));
        ls.renderOrder = 998; ls.frustumCulled = false; ls.name = "hk-cargas-area"; flechasArea.push(ls);
      }
    }

    // Con modelo por ENLACE (?heks= / ?m=) el lienzo tiene que quedarse VACIO.
    // `new-blank` dibuja un modelo de demostracion (4 nodos, 2 columnas, 1
    // viga) y se veia aparecer ese primero y despues el de verdad: parecian
    // dos cargas. Limpiarlo desde fuera no alcanza porque este derive vuelve a
    // correr y lo repone — hay que cortarlo aca, en el origen.
    if (new URLSearchParams(window.location.search).get("heks") ||
        new URLSearchParams(window.location.search).get("m")) {
      states.nodes.val = [];
      states.elements.val = [];
      states.nodeInputs.val = { supports: new Map(), loads: new Map() };
      return;
    }

    // ── Brazos rígidos automáticos (ETABS): medidas de la sección = rectángulo equivalente de A e I
    //    (las secciones a mano solo traen A, I). La viga no pesa ni masa el tramo dentro del brazo, como
    //    ETABS; SAP2000 no descuenta (el s2k lleva esta densidad rebajada, el e2k la completa).
    let endOffsets: Map<number, [number, number, number]> | undefined;
    const densidadesSinBrazos = new Map<number, number>();
    if (Math.round(p.brazos ?? 0) === 1) {
      const lado = (e: number, I: Map<number, number>) => Math.sqrt(12 * (I.get(e) ?? 0) / (areas.get(e) || 1));
      endOffsets = brazosAutomaticosETABS(nodes as any, elements as any,
        (e) => (shellIdx.has(e) ? null : colIdx.has(e) ? "col" : beamIdx.has(e) ? "viga" : null),
        (e, _n, enX) => lado(e, enX ? Iy : Iz),      // columna: I33 (Iy aquí) = lado en X; I22 = lado en Y
        (e) => lado(e, Iy),                           // viga: canto = √(12·I33/A)
        Math.min(1, Math.max(0, p.rz ?? 0)));
      for (const [e, [oI, oJ]] of endOffsets) {
        if (!beamIdx.has(e)) continue;
        const [a, b] = elements[e] as number[];
        const L = Math.hypot(...[0, 1, 2].map((c) => nodes[b][c] - nodes[a][c]));
        const rho = densities.get(e) ?? 0;
        if (L > 1e-9 && rho) { densidadesSinBrazos.set(e, rho); densities.set(e, rho * Math.max(0, L - oI - oJ) / L); }
      }
    }

    states.nodes.val = nodes;
    states.elements.val = elements;
    states.nodeInputs.val = { supports, loads };
    states.elementInputs.val = {
      ...(endOffsets?.size ? { endOffsets } : {}),
      ...(densidadesSinBrazos.size ? { densidadesSinBrazos } : {}),
      elasticities, shearModuli, areas,
      momentsOfInertiaY: Iz, momentsOfInertiaZ: Iy,
      torsionalConstants: J, densities, poissonsRatios: poissons,
      thicknesses, plateFormulations, membraneModifiers, bendingModifiers,
      deckSections,                // cotas del deck (m, kN/m²) → e2k «Deck Section» de ETABS
      frameLoads: frameLoadsElem,   // cargas distribuidas por elemento (kN/m, globales) → e2k FRAMELOAD
      ...(momentReleases.size ? { momentReleases } : {}),
    } as any;
    // las flechas de las cargas distribuidas las dibuja el visor (objects/loads.ts) sobre la geometría deformada
    states.objects3D.val = [...referenciaIfc(p), ...flechasArea];

    // ── El modelo dibujado, en texto .heks (lo que «💾 Guardar .heks» descarga cuando el cuadro
    //    CLI está vacío). Nudos, barras (E A I22 I33 J ν ρ), cáscaras, apoyos, cargas nodales
    //    PURAS, cargas distribuidas por barra y muelles: lo mismo que lee cliModeler. ──
    (window as any).__hekatanModeloAHeks = () => {
      const n6 = (v: number) => String(+(+v).toFixed(6));
      const g6 = (v: any) => (typeof v === "number" ? String(+v.toPrecision(6)) : String(v));
      // ρ aquí está en kN/m³ (24); el .heks la lleva en t/m³ (2.45 por defecto): se divide por g
      // En un DECK va la ρ del HORMIGÓN: los nervios y la lámina los suma `decksec` al leer.
      const rhoT = (i: number) => g6((deckSections.has(i) ? rho_sh : (densities.get(i) ?? 0)) / 9.80665);
      const L: string[] = ["# Hekatan Struct · modelo dibujado (" + new Date().toISOString().slice(0, 10) + ")", "# unidades: m, kN, kN/m"];
      nodes.forEach((q, i) => L.push(`node ${i + 1} ${n6(q[0])} ${n6(q[1])} ${n6(q[2])}`));
      elements.forEach((e, i) => {
        const ns = (e as number[]).map((k) => k + 1).join(" ");
        if (shellIdx.has(i)) L.push(`shell ${i + 1} ${ns} ${g6(thicknesses.get(i))} ${g6(elasticities.get(i))} 0 ${rhoT(i)}`);
        else L.push(`frame ${i + 1} ${ns} ${g6(elasticities.get(i))} ${g6(areas.get(i))} ${g6(Iz.get(i))} ${g6(Iy.get(i))} ${g6(J.get(i))} ${g6(poissons.get(i))} ${rhoT(i)}`);
      });
      // la palabra de la tabla única (thin, dkmq, dse, auricchio…); thick es el defecto y no se escribe
      for (const [i, f] of plateFormulations) { const fp = formulacionPorPf(f); if (fp && f !== 0) L.push(`shelltype ${i + 1} ${fp.clave}`); }
      // membrana = sin flexión (el .heks no tenía cómo decirlo: la membrana se perdía al guardar)
      for (const [i, b] of bendingModifiers) if (b === 0) L.push(`shellmod ${i + 1} ${g6(membraneModifiers.get(i) ?? 1)} 0`);
      if (deckSections.size) {
        // DECK: reparto en un sentido (eje local 1 del paño = dirección del nervio)
        for (const [i, d] of deckSections) L.push(`decksec ${i + 1} ${g6(d.tc)} ${g6(d.hr)} ${g6(d.wrt)} ${g6(d.wrb)} ${g6(d.sr)} ${g6(d.w)}`);
        L.push("deck etabs oneway");
        if (Math.round(p.deckDir ?? 0) === 1) for (const i of deckSections.keys()) L.push(`shellang ${i + 1} 90`);
      }
      for (const [nd, d] of supports) L.push(`support ${nd + 1} ${d.map((v: any) => (v ? 1 : 0)).join(" ")}`);
      for (const [nd, f] of loads) if (f.some((v: number) => v !== 0)) L.push(`load ${nd + 1} ${f.join(" ")}`);
      for (const [i, w] of frameLoadsElem) L.push(`frameload ${i + 1} ${w.join(" ")}`);
      if (endOffsets) for (const [i, [oI, oJ, rz]] of endOffsets) L.push(`endoffset ${i + 1} ${n6(oI)} ${n6(oJ)} ${g6(rz)}`);
      for (const sp of springsList) L.push(`spring ${sp.node + 1} ${["ux", "uy", "uz", "rx", "ry", "rz"][sp.dof]} ${sp.k}`);
      L.push("solve");
      return L.join("\n") + "\n";
    };

    // ── Auto-solve si hay apoyos + cargas + elementos ──
    // ── Springs joint (prop:"springs") → springsList Array<{node, dof, k}> ──
    // Mapeo desde drawingPtIdx → coords → fem nodeIdx (mismo método que supports)
    const springsList: Array<{ node: number; dof: number; k: number }> = [];
    const manualSprings: Map<number, [number, number, number, number, number, number]> | undefined =
      (window as any).__hekatanManualSprings;
    if (manualSprings && manualSprings.size > 0) {
      for (const [drawIdx, kArr] of manualSprings.entries()) {
        if (drawIdx < 0 || drawIdx >= nodes.length) continue; // índice DIRECTO (ver apoyos)
        // dof: 0=Ux, 1=Uy, 2=Uz, 3=Rx, 4=Ry, 5=Rz
        for (let dof = 0; dof < 6; dof++) {
          if (kArr[dof] !== 0) springsList.push({ node: sold(drawIdx), dof, k: kArr[dof] });
        }
      }
    }
    // ── Suelo Winkler bajo la zapata dibujada: k = ks·A_trib por nudo (dof Uz) ──
    const ks_kNm3 = (p.ksSuelo ?? 0) * 9.80665;   // tonf/m³ → kN/m³
    // El suelo solo toca los paños que descansan en el nivel MÁS BAJO del modelo (las zapatas): una cubierta o una
    // losa en altura dibujadas en el mismo modelo NO llevan resortes de suelo.
    const zMinModel = nodes.length ? Math.min(...nodes.map((n) => n[2])) : 0;
    const zapSoil = new Set<number>([...zapataShells].filter((e) => (elements[e] as number[]).every((n) => Math.abs(nodes[n][2] - zMinModel) < 1e-6)));
    if (ks_kNm3 > 0 && zapSoil.size > 0) {
      const aTrib = new Map<number, number>();
      for (const eIdx of zapSoil) {
        const e = elements[eIdx] as number[];
        const A = quadArea(nodes, e);
        for (const n of e) aTrib.set(n, (aTrib.get(n) ?? 0) + A / 4);
      }
      for (const [n, A] of aTrib) {
        const kv = ks_kNm3 * A;
        springsList.push({ node: n, dof: 2, k: kv });         // vertical (Winkler)
        springsList.push({ node: n, dof: 0, k: kv * 0.5 });   // lateral X (fricción del suelo)
        springsList.push({ node: n, dof: 1, k: kv * 0.5 });   // lateral Y — evita que la zapata quede suelta
      }
    }

    if (
      Math.round(p.autoSolve ?? 1) === 1 &&
      nodes.length > 0 &&
      elements.length > 0 &&
      (supports.size > 0 || springsList.length > 0) &&   // una zapata se sostiene por sus resortes, sin apoyo rígido
      loadsSolver.size > 0
    ) {
      try {
        states.deformOutputs.val = deform(
          nodes, elements,
          { supports, loads: loadsSolver },
          states.elementInputs.val,
          springsList.length > 0 ? springsList : undefined,
        );
        // Los DIAGRAMAS (teclas A S D) leen `analyzeOutputs`, no las flechas:
        // sin esta llamada la tecla cambiaba el rótulo y la barra seguía pelada.
        states.analyzeOutputs.val = analyze(
          nodes, elements, states.elementInputs.val, states.deformOutputs.rawVal,
        );
        // ── Presión de contacto del suelo (Winkler): σ = ks·Uz por nudo ──
        if (ks_kNm3 > 0 && zapSoil.size > 0) {
          try {
            const U = states.deformOutputs.rawVal.deformations;
            const ao: any = states.analyzeOutputs.rawVal ?? {};
            const pressure = new Map<number, number[]>();
            let pmin = 0, pmax = 0;
            for (const eIdx of zapSoil) {
              const e = elements[eIdx] as number[];
              const vals = e.map((n) => {
                const uz = U.get(n)?.[2] ?? 0;
                const pp = ks_kNm3 * uz;        // kN/m² (compresión < 0)
                if (pp < pmin) pmin = pp;
                if (pp > pmax) pmax = pp;
                return pp;
              });
              pressure.set(eIdx, vals);
            }
            ao.pressure = pressure;
            ao.colorMapRanges = { ...(ao.colorMapRanges ?? {}), pressure: [pmax, pmin] };
            states.analyzeOutputs.val = ao;
          } catch (e: any) { console.warn("[NewBlank] presión:", e?.message ?? e); }
        }
        const nud = new Set<number>();
        for (const e of elements) for (const n of e as number[]) nud.add(n);
        console.log(`[NewBlank] Solve OK — ${nud.size} nudos (de ${nodes.length} puntos), ${elements.length} elementos, ${supports.size} apoyos, ${loads.size} cargas, ${springsList.length} springs`);
      } catch (e: any) {
        console.warn(`[NewBlank] Solver falló: ${e.message}`);
      }
    } else {
      console.log(
        `[NewBlank] mode=${is2D ? "2D" : "3D"} | nodes=${nodes.length} elem=${elements.length} ` +
        `cols=${colIdx.size} vigas=${beamIdx.size} shells=${shellIdx.size} ` +
        `apoyos=${supports.size} cargas=${loads.size} springs=${springsList.length}`,
      );
    }
  },

  computedLabels(p, states) {
    const out: Record<string, string> = {};
    const ns = states.nodes.val.length;
    const es = states.elements.val.length;
    let frames = 0, shells = 0;
    for (const e of states.elements.val) {
      if ((e as number[]).length === 4 || (e as number[]).length === 3) shells++;
      else frames++;
    }
    out["Stats"] = `${ns} nodos · ${frames} frames · ${shells} shells`;
    // la línea de «qué es y de dónde viene» de la formulación elegida
    const pfSel = pfDeForma(Math.round(p.formaPlaca ?? FORMA_PLACA_DEFECTO));
    const fSel = pfSel !== null ? formulacionPorPf(pfSel) : undefined;
    if (fSel) out["Placa"] = `${fSel.nombre}: ${fSel.que}. Fuente: ${fSel.fuente}`;
    if (ns === 0) {
      out["💡 Tip"] = "Línea = 2 clicks · Polilínea = N clicks + click derecho · Área = 4 clicks";
    }
    return out;
  },
};
