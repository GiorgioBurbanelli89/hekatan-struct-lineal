// =============================================================================
// hover.ts — Sistema GLOBAL de hover-highlight para nodos y elementos
//
// Funcionalidad:
//   - Detecta el nodo o elemento más cercano al cursor en TODOS los ejemplos
//   - Resalta visualmente con MISMO TAMAÑO que el marker normal
//   - Tooltip muestra: ID, coordenadas, DESPLAZAMIENTOS y RESULTADOS shell
//   - Click → selección PERSISTENTE (highlight verde queda fijo)
//   - RESPETA UNIDADES del workspace (forceUnit, dispUnit, stressUnit)
//   - Secciones: hormigón en cm, acero/CFT en mm (evita 0.0XX)
//
// Uso: scene.add(setupHover(...)) en getViewer.ts
// =============================================================================
import { shellAveraging } from "../../color-map/getColorMap";
import { hoverPermitido, hoverPrefs } from "../hoverPrefs";
import * as THREE from "three";
import van, { State } from "vanjs-core";
import { Mesh, Element, Node, DeformOutputs, AnalyzeOutputs } from "hekatan-fem";
import { Settings } from "../settings/getSettings";
import { unidades } from "../../unidades";
import { valorEnX } from "./utils/diagramaCSI";

// Lectura de unidades globales del workspace. Estos states se persisten en
// localStorage y se actualizan via el folder "Unidades" de Tweakpane.
// Usamos require dinámico via window para evitar import cíclico hekatan-ui ↔ examples.
function getUnits() {
  const w = window as any;
  return {
    forceUnit: (w.__hekatanForceUnit ?? localStorage.getItem("hk_forceUnit") ?? "tonf") as "kN"|"tonf"|"kip",
    dispUnit:  (w.__hekatanDispUnit  ?? localStorage.getItem("hk_dispUnit")  ?? "mm")   as "mm"|"cm"|"m"|"in",
    stressUnit:(w.__hekatanStressUnit?? localStorage.getItem("hk_stressUnit")?? "tonf/m²") as string,
  };
}
const FORCE_FACTOR: Record<string, number> = { kN: 1, tonf: 1/9.80665, kip: 1/4.4482216 };
const DISP_FACTOR:  Record<string, number> = { mm: 1000, cm: 100, m: 1, in: 39.3700787402, ft: 3.280839895 };
const STRESS_FACTOR: Record<string, number> = {
  "kN/m²": 1, "kPa": 1, "MPa": 1/1000, "GPa": 1/1e6,
  "kgf/cm²": 1/98.0665, "tonf/m²": 1/9.80665, "psi": 1/6.89476,
  "ksi": 1/6894.76, "kip/ft²": 1/47.88026,
};

interface HoverContext {
  scene: THREE.Scene;
  rendererElm: HTMLCanvasElement;
  getActiveCamera: () => THREE.Camera;
  derivedNodes: State<Node[]>;
  derivedDisplayScale?: State<number>;  // mismo scale que usan nodos normales
  mesh?: Mesh & {
    deformOutputs?: State<DeformOutputs>;
    analyzeOutputs?: State<AnalyzeOutputs>;
  };
  settings: Settings;
  render: () => void;
}

// Helper: format number with sensible precision
function fmt(v: number | undefined | null, digits = 4): string {
  if (v === undefined || v === null || !isFinite(v)) return "—";
  if (v === 0) return "0";
  if (Math.abs(v) < 1e-3 || Math.abs(v) > 1e5) return v.toExponential(digits);
  return v.toFixed(digits);
}

const HOVER_COLOR_NODE = 0x7f96b3;     // azul acero de Struct (nada de amarillo en la interfaz, Jorge 11-sep-2026)
const HOVER_COLOR_FRAME = 0x00ddff;    // cyan (hover)
const HOVER_COLOR_SHELL = 0x00ddff;    // cyan (hover)
const HOVER_COLOR_SOLID = 0x00ddff;    // cyan (hover)
// MAGENTA, como la selección del dibujo (drawing.ts): antes verde y no se parecía a la de la ventana (18-oct-2026)
const SELECT_COLOR = 0xff3fd2;
const GRIP_COLOR = 0x3b82f6;           // nudo designado: cuadrado azul de pantalla, el «grip» de AutoCAD

export function setupHover(ctx: HoverContext): THREE.Group {
  const group = new THREE.Group();
  group.name = "__hekatan_hover";
  group.renderOrder = 99; // dibujar siempre encima

  // ── Highlight de NODO: esfera amarillo-naranja brillante ──
  const nodeGeom = new THREE.SphereGeometry(1, 16, 16);
  const nodeMat = new THREE.MeshBasicMaterial({
    color: HOVER_COLOR_NODE,
    transparent: true,
    opacity: 0.85,
    depthTest: false,
  });
  const nodeHL = new THREE.Mesh(nodeGeom, nodeMat);
  nodeHL.visible = false;
  nodeHL.renderOrder = 100;
  group.add(nodeHL);

  // ── Highlight de FRAME: línea cyan gruesa (cilindro fino) ──
  const frameGeom = new THREE.BufferGeometry();
  const frameMat = new THREE.LineBasicMaterial({
    color: HOVER_COLOR_FRAME,
    linewidth: 4,        // limited support, but mejor que default
    transparent: true,
    opacity: 0.9,
    depthTest: false,
  });
  const frameHL = new THREE.LineSegments(frameGeom, frameMat);
  frameHL.visible = false;
  frameHL.renderOrder = 100;
  group.add(frameHL);
  // Adicionalmente, un cilindro/tubo brillante para hacerlo más visible
  // (ya que linewidth es limitado en WebGL)
  const tubeMat = new THREE.MeshBasicMaterial({
    color: HOVER_COLOR_FRAME,
    transparent: true,
    opacity: 0.7,
    depthTest: false,
  });
  const tubeHL = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 12), tubeMat);
  tubeHL.visible = false;
  tubeHL.renderOrder = 100;
  group.add(tubeHL);

  // ── Highlight de SHELL: relleno cyan transparente sobre la cara ──
  const shellGeom = new THREE.BufferGeometry();
  const shellMat = new THREE.MeshBasicMaterial({
    color: HOVER_COLOR_SHELL,
    transparent: true,
    opacity: 0.45,
    side: THREE.DoubleSide,
    depthTest: false,
  });
  const shellHL = new THREE.Mesh(shellGeom, shellMat);
  shellHL.visible = false;
  shellHL.renderOrder = 100;
  group.add(shellHL);

  // ── Highlight de SOLID (H8): wireframe cyan grueso sobre las 12 aristas ──
  const solidGeom = new THREE.BufferGeometry();
  const solidMat = new THREE.LineBasicMaterial({
    color: HOVER_COLOR_SOLID,
    linewidth: 3,
    transparent: true,
    opacity: 0.95,
    depthTest: false,
  });
  const solidHL = new THREE.LineSegments(solidGeom, solidMat);
  solidHL.visible = false;
  solidHL.renderOrder = 100;
  group.add(solidHL);

  let tipCallado: { x: number; y: number } | null = null;   // dónde se hizo el último clic (recuadro callado)
  // ── SELECTION PERSISTENTE (magenta, queda fija al click) ──
  const selNodeMat = new THREE.MeshBasicMaterial({
    color: SELECT_COLOR, transparent: true, opacity: 0.95, depthTest: false,
  });
  const selTubeMat = new THREE.MeshBasicMaterial({
    color: SELECT_COLOR, transparent: true, opacity: 0.85, depthTest: false,
  });
  const selCylGeom = new THREE.CylinderGeometry(1, 1, 1, 12);
  const selShellMat = new THREE.MeshBasicMaterial({
    color: SELECT_COLOR, transparent: true, opacity: 0.55,
    side: THREE.DoubleSide, depthTest: false,
  });
  const selSolidMat = new THREE.LineBasicMaterial({
    color: SELECT_COLOR, linewidth: 4, transparent: true, opacity: 1.0, depthTest: false,
  });

  // ── EL CONJUNTO DE SELECCIÓN, con las reglas de AutoCAD ──────────────────
  // Antes esto era UN solo objeto y cada click reemplazaba al anterior, que es
  // el comportamiento de PICKADD = 0. AutoCAD 2027 viene con PICKADD = 2
  // (comprobado en el registro de la instalación real,
  // HKCU\Software\Autodesk\AutoCAD\R26.0\...\SysvarMonitor): cada designación
  // SUMA al conjunto y Mayús QUITA. Así se selecciona igual que en el visor DWG
  // y que en AutoCAD.
  type SelItem = { type: "node" | "frame" | "shell" | "solid"; idx: number };
  const selSet: SelItem[] = [];
  // Expuesto igual que `__hekatanSelection` de drawing.ts: lo leen las pruebas
  // y quien quiera saber qué hay designado del MODELO (nodos, barras, shells).
  (window as any).__hekatanModelSelection = selSet;
  const selGroup = new THREE.Group();
  selGroup.renderOrder = 101;
  group.add(selGroup);
  // `selected` = el ÚLTIMO designado. Lo leen el panel de propiedades y el
  // re-render de la deformada, que solo necesitan uno.
  let selected: SelItem | null = null;

  // ── Tooltip flotante (DOM, no THREE) ──
  const tooltip = document.createElement("div"); tooltip.id = "hk-hover-tip";
  Object.assign(tooltip.style, {
    position: "absolute",
    pointerEvents: "none",
    padding: "5px 9px",
    fontSize: "11px",
    fontFamily: "Consolas, 'Courier New', monospace",
    background: "rgba(0, 0, 0, 0.88)",
    color: "#d6e2f0",
    border: "1px solid rgba(127, 150, 179, 0.7)",
    borderRadius: "4px",
    whiteSpace: "pre-line",  // soporta \n para multi-line
    zIndex: "9999",
    display: "none",
    transform: "translate(12px, 12px)",  // offset desde el cursor
    lineHeight: "1.35",
    maxWidth: "260px",
    boxShadow: "0 2px 8px rgba(0,0,0,0.4)",
  });
  tooltip.classList.add("hekatan-hover-tooltip");
  // Append al parent del canvas (el viewer container)
  setTimeout(() => {
    if (ctx.rendererElm.parentElement) {
      ctx.rendererElm.parentElement.appendChild(tooltip);
    }
  }, 0);

  // ── Helper: posición del nodo en world coords (con scale derived nodes) ──
  function nodePos(idx: number): THREE.Vector3 | null {
    const ns = ctx.derivedNodes.rawVal;
    if (!ns || idx < 0 || idx >= ns.length) return null;
    return new THREE.Vector3(ns[idx][0], ns[idx][1], ns[idx][2]);
  }

  // ── Detección hover: busca nodo o elemento bajo el mouse ──
  // Usa proyección 2D screen space para nodos (más rápido que raycaster en
  // puntos), y bounding boxes para elementos.
  function findHovered(clientX: number, clientY: number): {
    type: "node" | "frame" | "shell" | "solid";
    idx: number;
    info: string;
  } | null {
    const camera = ctx.getActiveCamera();
    if (!camera || !ctx.mesh) return null;

    const rect = ctx.rendererElm.getBoundingClientRect();
    const mx = clientX - rect.left;
    const my = clientY - rect.top;

    const nodes = ctx.derivedNodes.rawVal;
    const elements = ctx.mesh.elements?.rawVal;
    if (!nodes || !elements) return null;

    // Proyección de un Vector3 a coords pixel del canvas
    const projectedCache = new Map<number, { x: number; y: number; z: number } | null>();
    const projectNode = (idx: number) => {
      if (projectedCache.has(idx)) return projectedCache.get(idx)!;
      const p = nodePos(idx);
      if (!p) { projectedCache.set(idx, null); return null; }
      const v = p.clone().project(camera);
      // NDC -> pixel
      const px = (v.x * 0.5 + 0.5) * rect.width;
      const py = (-v.y * 0.5 + 0.5) * rect.height;
      const out = { x: px, y: py, z: v.z };
      projectedCache.set(idx, out);
      return out;
    };

    // 1) Buscar el NODO más cercano dentro de tolerancia ESTRICTA.
    // 8 px → solo si el cursor está físicamente cerca del marker del nodo.
    // (antes era 12px → muy permisivo, mostraba tooltip muy lejos del nodo)
    // ── FILTRO: solo nodos que pertenecen a algún elemento (Frame/Shell/
    // Solid). Excluye nodos huérfanos del grid, axes helper o readouts —
    // "Ni grids ni puntos sin elementos".
    const usedNodes = new Set<number>();
    for (const el of elements) {
      if (!el) continue;
      for (const n of el) usedNodes.add(n);
    }
    // ✂ Cortes X/Y/Z: lo que el corte oculta no se lee (1-oct-2026: con solo la zapata a la vista el recuadro decía
    // «Shell 398», de la pantalla escondida). Un nudo oculto = del lado del plano que se esconde.
    const clip = (globalThis as any).__hekatanClip;
    const ocultoXYZ = (p: number[] | undefined) => {
      if (!clip || !p) return false;
      const ej: Array<[boolean, number, boolean]> = [[clip.enableX, clip.posX, clip.invertX], [clip.enableY, clip.posY, clip.invertY], [clip.enableZ, clip.posZ, clip.invertZ]];
      return ej.some(([on, pos, inv], d) => on && (inv ? p[d] < pos - 1e-9 : p[d] > pos + 1e-9));
    };
    const N0c = (ctx.mesh?.nodes?.rawVal ?? nodes) as number[][];
    const NODE_TOL = 8;
    let bestNode = -1;
    let bestNodeDist = NODE_TOL;
    for (let i = 0; i < nodes.length; i++) {
      if (!usedNodes.has(i)) continue; // skip nodos sin elemento conectado
      if (ocultoXYZ(N0c[i])) continue;
      const pp = projectNode(i);
      if (!pp || pp.z < -1 || pp.z > 1) continue; // fuera del frustum
      const dx = pp.x - mx;
      const dy = pp.y - my;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d < bestNodeDist) {
        bestNodeDist = d;
        bestNode = i;
      }
    }
    // Unidades globales (usadas en TODAS las secciones — nodo, frame, shell)
    const units = getUnits();
    const dF = DISP_FACTOR[units.dispUnit] ?? 1000;   // m → unidad UI
    const fF = FORCE_FACTOR[units.forceUnit] ?? 1;    // kN → unidad UI (tonf default)
    // Sistema «Fuerza, Longitud» de CSI: momento = F·L; membrana y cortante de placa = F/L (2-oct-2026).
    const U = unidades();
    const fFL = U.porLong(1);   // kN/m → F/L

    // con «info de nudos» apagada el cursor junto a un nudo lee la CARA (si no, no salía nada en las esquinas)
    if (bestNode >= 0 && !hoverPermitido("node")) bestNode = -1;
    if (bestNode >= 0) {
      const n = nodes[bestNode];
      let info = `Nodo ${bestNode}\n(${U.longitud(n[0]).toFixed(3)}, ${U.longitud(n[1]).toFixed(3)}, ${U.longitud(n[2]).toFixed(3)}) ${U.uL}`;
      // Agregar desplazamientos si existen (con UNIDADES del workspace)
      const def = ctx.mesh?.deformOutputs?.rawVal;
      if (def?.deformations) {
        const u = def.deformations.get(bestNode);
        if (u) {
          info += `\n──── Δ desplaz. ────`;
          info += `\nUx = ${fmt(u[0]*dF, 3)} ${units.dispUnit}`;
          info += `\nUy = ${fmt(u[1]*dF, 3)} ${units.dispUnit}`;
          info += `\nUz = ${fmt(u[2]*dF, 3)} ${units.dispUnit}`;
          if (Math.abs(u[3]) > 1e-9 || Math.abs(u[4]) > 1e-9 || Math.abs(u[5]) > 1e-9) {
            info += `\nRx = ${fmt(u[3]*1000, 3)} mrad`;
            info += `\nRy = ${fmt(u[4]*1000, 3)} mrad`;
            info += `\nRz = ${fmt(u[5]*1000, 3)} mrad`;
          }
        }
        // Reactions (si el nodo es soporte) — fuerza en unidad UI (tonf default)
        if (def.reactions) {
          const r = def.reactions.get(bestNode);
          if (r && (Math.abs(r[0]) > 1e-9 || Math.abs(r[1]) > 1e-9 || Math.abs(r[2]) > 1e-9
                    || Math.abs(r[3]) > 1e-6 || Math.abs(r[4]) > 1e-6 || Math.abs(r[5]) > 1e-6)) {
            info += `\n──── R reacciones ────`;
            info += `\nFx = ${fmt(r[0]*fF)} ${units.forceUnit}`;
            info += `\nFy = ${fmt(r[1]*fF)} ${units.forceUnit}`;
            info += `\nFz = ${fmt(r[2]*fF)} ${units.forceUnit}`;
            if (Math.abs(r[3]) > 1e-6 || Math.abs(r[4]) > 1e-6 || Math.abs(r[5]) > 1e-6) {
              info += `\nMx = ${fmt(U.momento(r[3]))} ${U.uM}`;
              info += `\nMy = ${fmt(U.momento(r[4]))} ${U.uM}`;
              info += `\nMz = ${fmt(U.momento(r[5]))} ${U.uM}`;
            }
          }
        }
      }
      return { type: "node", idx: bestNode, info };
    }

    // 2) Buscar el ELEMENTO más cercano.
    // Para frames (líneas): tolerancia = ancho del marker frame + margen
    // (~5 px). El tooltip solo aparece cuando el cursor está FÍSICAMENTE
    // SOBRE la línea del frame, no cerca.
    // Para shells/solids: pointInPolygon — solo si está EXACTAMENTE dentro.
    const ELEM_TOL = 5;
    let bestElem = -1;
    let bestElemDist = ELEM_TOL;
    let bestElemType: "frame" | "shell" | "solid" = "frame";
    let bestT = 0;
    for (let i = 0; i < elements.length; i++) {
      const el = elements[i] as Element;
      if (!el || el.length < 2) continue;
      if (el.every((k: number) => ocultoXYZ(N0c[k]))) continue;   // entero del lado oculto del corte

      if (el.length === 2) {
        // FRAME: distancia punto-segmento en 2D screen
        const p1 = projectNode(el[0]);
        const p2 = projectNode(el[1]);
        if (!p1 || !p2) continue;
        if (p1.z < -1 || p1.z > 1 || p2.z < -1 || p2.z > 1) continue;
        const d = pointToSegmentDist(mx, my, p1.x, p1.y, p2.x, p2.y);
        if (d < bestElemDist) {
          bestElemDist = d;
          bestElem = i;
          bestElemType = "frame";
          // dónde cae el cursor a lo largo de la barra (0 = nudo i, 1 = nudo j), para el valor del diagrama ahí
          const sx = p2.x - p1.x, sy = p2.y - p1.y, s2 = sx * sx + sy * sy;
          bestT = s2 > 0 ? Math.min(1, Math.max(0, ((mx - p1.x) * sx + (my - p1.y) * sy) / s2)) : 0;
          // en PERSPECTIVA lo que es lineal en pantalla es 1/z, no x: t_mundo = (t/z2) / ((1−t)/z1 + t/z2)
          if ((camera as any).isPerspectiveCamera) {
            const a = nodePos(el[0]), b = nodePos(el[1]);
            if (a && b) {
              const z1 = -a.clone().applyMatrix4(camera.matrixWorldInverse).z, z2 = -b.clone().applyMatrix4(camera.matrixWorldInverse).z;
              if (z1 > 0 && z2 > 0) bestT = (bestT / z2) / ((1 - bestT) / z1 + bestT / z2);
            }
          }
        }
      } else if (el.length === 3 || el.length === 4) {
        // SHELL Q4 o triangle: chequear si el punto está dentro del polígono
        const pts: Array<{ x: number; y: number; z: number }> = [];
        let valid = true;
        for (const ni of el) {
          const pp = projectNode(ni);
          if (!pp || pp.z < -1 || pp.z > 1) { valid = false; break; }
          pts.push(pp);
        }
        if (!valid) continue;
        if (pointInPolygon(mx, my, pts)) {
          // Profundidad media para preferir el más cercano
          const avgZ = pts.reduce((s, p) => s + p.z, 0) / pts.length;
          // Para shells preferimos los más cercanos al ojo (z menor = más al frente)
          const d = avgZ * 0.001;  // tiny tiebreaker
          if (d < bestElemDist) {
            bestElemDist = d;
            bestElem = i;
            bestElemType = "shell";
          }
        }
      } else if (el.length === 8) {
        // SOLID H8: chequear si el punto está dentro del bounding polygon
        // (proyectamos las 8 esquinas y tomamos su convex hull simplificado)
        const pts: Array<{ x: number; y: number; z: number }> = [];
        let valid = true;
        for (const ni of el) {
          const pp = projectNode(ni);
          if (!pp || pp.z < -1 || pp.z > 1) { valid = false; break; }
          pts.push(pp);
        }
        if (!valid) continue;
        // Bounding box rapido en screen space
        const minX = Math.min(...pts.map(p => p.x));
        const maxX = Math.max(...pts.map(p => p.x));
        const minY = Math.min(...pts.map(p => p.y));
        const maxY = Math.max(...pts.map(p => p.y));
        if (mx >= minX && mx <= maxX && my >= minY && my <= maxY) {
          const avgZ = pts.reduce((s, p) => s + p.z, 0) / pts.length;
          const d = avgZ * 0.001;
          if (d < bestElemDist) {
            bestElemDist = d;
            bestElem = i;
            bestElemType = "solid";
          }
        }
      }
    }

    if (bestElem >= 0) {
      const el = elements[bestElem];
      const typeLabel = bestElemType === "frame" ? "Frame" :
                       bestElemType === "shell" ? "Shell" : "Solid";
      let info = `${typeLabel} ${bestElem}`;

      // Información de sección — formato e2k de ETABS:
      //   FRAMESECTION "name" MATERIAL "mat" SHAPE "shape" D B TF TW [FILLMATERIAL]
      // Campos esperados en elementInputs (cada uno opcional):
      //   sectionInfo: Map<idx, {name, shape, D, B, TF, TW, material, fillMaterial}>
      //   sectionLabels: Map<idx, string>  ← legacy (compatibilidad atrás)
      //   materialTypes: Map<idx, string>  ← legacy
      const ei = ctx.mesh?.elementInputs?.rawVal as any;
      const sInfo = ei?.sectionInfo?.get?.(bestElem);
      if (sInfo) {
        // Formato e2k completo — nombre de la sección de definición y material
        // (pedido: se ven SIEMPRE en el cursor, en modo "none" sin cálculo).
        if (sInfo.name)  info += `\n  Sección: ${sInfo.name}`;
        if (sInfo.shape) info += `\n  Shape: ${sInfo.shape}`;
        // Dimensiones (D × B × TF × TW) — MM para acero/CFT, CM para hormigón
        // Detección automática:
        //   - shape o material contiene "Concrete"/"Hormigón" → cm
        //   - shape contiene "Steel" / "Tube" / "Filled" → mm
        //   - default → mm
        const isConcrete = /concrete|hormig|conc|rect.*sólida/i.test(
          `${sInfo.shape || ""} ${sInfo.material || ""}`);
        const lenFactor = isConcrete ? 100 : 1000;
        const lenUnit   = isConcrete ? "cm" : "mm";
        // Helper: redondear a 1 decimal si es necesario, sino entero
        const fmtDim = (v: number) => {
          if (!Number.isFinite(v)) return "—";
          const x = v * lenFactor;
          return Math.abs(x - Math.round(x)) < 0.05 ? `${Math.round(x)}` : `${x.toFixed(1)}`;
        };
        const dimParts: string[] = [];
        if (sInfo.D  != null) dimParts.push(`D=${fmtDim(sInfo.D)}`);
        if (sInfo.B  != null) dimParts.push(`B=${fmtDim(sInfo.B)}`);
        if (sInfo.TF != null) dimParts.push(`TF=${fmtDim(sInfo.TF)}`);
        if (sInfo.TW != null) dimParts.push(`TW=${fmtDim(sInfo.TW)}`);
        if (sInfo.t  != null) dimParts.push(`t=${fmtDim(sInfo.t)}`);   // espesor shell
        const dimFinitas = dimParts.filter(p => !p.endsWith("=—"));
        if (dimFinitas.length) info += `\n  Dim: ${dimFinitas.join(" ")} ${lenUnit}`;
        // Material (+ FillMaterial si CFT)
        if (sInfo.material) {
          let matStr = sInfo.material;
          if (sInfo.fillMaterial) matStr += ` + FILL "${sInfo.fillMaterial}"`;
          info += `\n  Material: ${matStr}`;
        }
      } else {
        // Legacy: solo string (sin estructura)
        const secLabel = ei?.sectionLabels?.get?.(bestElem);
        const matType  = ei?.materialTypes?.get?.(bestElem);
        if (secLabel) {
          info += `\n  ${secLabel}`;
          if (matType && !secLabel.includes(matType)) info += `  (${matType})`;
        } else if (matType) {
          info += `\n  Material: ${matType}`;
        }
      }
      info += `\nnodos: [${el.join(", ")}]`;

      // Agregar resultados de análisis para shells (con UNIDADES del workspace)
      // Convención SI base: bending [kN·m/m], membrane [kN/m], shear [kN/m], stress [kN/m²=kPa]
      // Workspace tonf default → mostrar [tonf·m/m], [tonf/m], [tonf/m²]
      if (bestElemType === "shell" && ctx.mesh?.analyzeOutputs) {
        const ao = ctx.mesh.analyzeOutputs.rawVal as any;
        const sF = STRESS_FACTOR[units.stressUnit] ?? 1;
        // [key del Map, label visible, factor de conversión, unidad string]
        // Valor en el JOINT del elemento más cercano al cursor, como SAP2000 (30-sep-2026). Antes: el promediado
        // en el nudo y el mayor de los 4, sin mirar «⊞ Promediado» — en la base de un muro daba la mitad del pico
        // que lee SAP2000 «None» (Fernan: 1 contra 2 tonf·m/m). Ahora sigue el ajuste:
        //   ninguno / por plano → los joints del elemento (= AreaForceShell de CSI) · en todos los nudos → la media.
        const modoP = (shellAveraging?.val ?? "todos");
        let kJ = 0, dJ = Infinity;
        el.forEach((nd: number, k: number) => { const pp = projectNode(nd); if (!pp) return; const dd = Math.hypot(pp.x - mx, pp.y - my); if (dd < dJ) { dJ = dd; kJ = k; } });
        // PUNTO DEL CURSOR dentro de la cara (1-oct-2026, Jorge: «en SAP2000 el valor cambia al mover el cursor dentro de
        // la cara»). CSI calcula los esfuerzos SOLO en los 4 joints y entre ellos los supone LINEALES (manual de SAP2000,
        // «Shell Element Internal Forces», figura (c)). (ξ,η) bilineal solo sirve para ubicar el punto: el VALOR va por
        // 4 triángulos, ver Wq abajo (medido en SAP2000 24 el 30-nov-2026; la bilineal que había aquí no es la de CSI).
        // El rayo del cursor se corta con el plano del elemento (geometría dibujada) y (ξ,η) sale por Newton.
        let Nq: number[] | null = null, Wq: number[] | null = null, ptQ: number[] | null = null, xiQ = 0, etaQ = 0;
        if (el.length === 4) {
          const Pq = el.map((k: number) => nodePos(k));
          if (Pq.every(Boolean)) {
            const P4 = Pq as THREE.Vector3[];
            const rc = new THREE.Raycaster();
            rc.setFromCamera(new THREE.Vector2((mx / rect.width) * 2 - 1, -(my / rect.height) * 2 + 1), camera);
            const nrm = P4[2].clone().sub(P4[0]).cross(P4[3].clone().sub(P4[1])).normalize();
            const c0 = P4.reduce((a, q) => a.add(q), new THREE.Vector3()).multiplyScalar(0.25);
            const hitP = rc.ray.intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(nrm, c0), new THREE.Vector3());
            if (hitP) {
              const u1 = P4[1].clone().sub(P4[0]).normalize(), u2 = nrm.clone().cross(u1).normalize();
              const L = P4.map((q) => [q.clone().sub(c0).dot(u1), q.clone().sub(c0).dot(u2)]);
              const tx = hitP.clone().sub(c0).dot(u1), ty = hitP.clone().sub(c0).dot(u2);
              let a = 0, b = 0;
              for (let it = 0; it < 15; it++) {
                const N = [(1 - a) * (1 - b), (1 + a) * (1 - b), (1 + a) * (1 + b), (1 - a) * (1 + b)].map((v) => v / 4);
                const da = [-(1 - b), (1 - b), (1 + b), -(1 + b)].map((v) => v / 4), db = [-(1 - a), -(1 + a), (1 + a), (1 - a)].map((v) => v / 4);
                const fx = N.reduce((s2, v, i) => s2 + v * L[i][0], 0) - tx, fy = N.reduce((s2, v, i) => s2 + v * L[i][1], 0) - ty;
                const J11 = da.reduce((s2, v, i) => s2 + v * L[i][0], 0), J12 = db.reduce((s2, v, i) => s2 + v * L[i][0], 0);
                const J21 = da.reduce((s2, v, i) => s2 + v * L[i][1], 0), J22 = db.reduce((s2, v, i) => s2 + v * L[i][1], 0);
                const det = J11 * J22 - J12 * J21; if (Math.abs(det) < 1e-14) break;
                const d1 = (J22 * fx - J12 * fy) / det, d2 = (-J21 * fx + J11 * fy) / det; a -= d1; b -= d2;
                if (Math.abs(d1) + Math.abs(d2) < 1e-10) break;
              }
              xiQ = Math.max(-1, Math.min(1, a)); etaQ = Math.max(-1, Math.min(1, b));
              Nq = [(1 - xiQ) * (1 - etaQ), (1 + xiQ) * (1 - etaQ), (1 + xiQ) * (1 + etaQ), (1 - xiQ) * (1 + etaQ)].map((v) => v / 4);
              // REGLA DE SAP2000 (medida 30-nov-2026, cli/shots/sap_hover/): el hover NO es bilineal. CSI parte el Q4 en
              // 4 TRIÁNGULOS por el centro (centroide de los 4 nudos), el valor del centro = media de los 4 joints y es
              // LINEAL en cada triángulo. 13 puntos × M11/M22/M12 × None/At All Joints: 4 triángulos ≤ 0.002 (el redondeo
              // de la coordenada del cursor); bilineal hasta 0.29 (3.9 % del máximo). Pesos por esquina: λᵢ + λc/4.
              const X0 = (ctx.mesh?.nodes?.rawVal ?? []) as number[][];
              if (el.every((k: number) => X0[k])) ptQ = [0, 1, 2].map((c) => Nq!.reduce((s2, w, i) => s2 + w * X0[el[i]][c], 0));
              // los triángulos, en la geometría ORIGINAL (la dibujada puede ir deformada y el plano inclinado)
              let Lw = L, qx = tx, qy = ty;
              if (ptQ) {
                const Q = el.map((k: number) => new THREE.Vector3(X0[k][0], X0[k][1], X0[k][2]));
                const co = Q.reduce((a2, q) => a2.add(q), new THREE.Vector3()).multiplyScalar(0.25);
                const no = Q[2].clone().sub(Q[0]).cross(Q[3].clone().sub(Q[1])).normalize();
                const v1 = Q[1].clone().sub(Q[0]).normalize(), v2 = no.clone().cross(v1).normalize();
                Lw = Q.map((q) => [q.clone().sub(co).dot(v1), q.clone().sub(co).dot(v2)]);
                const pq = new THREE.Vector3(ptQ[0], ptQ[1], ptQ[2]).sub(co); qx = pq.dot(v1); qy = pq.dot(v2);
              }
              Wq = [0, 0, 0, 0];
              for (let k = 0; k < 4; k++) {
                const k2 = (k + 1) % 4, ax = Lw[k][0], ay = Lw[k][1], bx = Lw[k2][0], by = Lw[k2][1];
                const den = ax * by - ay * bx; if (Math.abs(den) < 1e-14) continue;
                const la = (qx * by - qy * bx) / den, lb = (ax * qy - ay * qx) / den, lc = 1 - la - lb;   // centro en (0,0)
                if (la >= -1e-9 && lb >= -1e-9 && lc >= -1e-9) { Wq = [lc / 4, lc / 4, lc / 4, lc / 4]; Wq[k] += la; Wq[k2] += lb; break; }
              }
              if (Wq.every((w) => w === 0)) Wq = Nq;   // fuera de la cara (borde): la bilineal recortada
            }
          }
        }
        const fields: [string, string, number, string][] = [
          ["bendingXX",  "M11", fF, U.uML],
          ["bendingYY",  "M22", fF, U.uML],
          ["bendingXY",  "M12", fF, U.uML],
          ["membraneXX", "F11", fFL, U.uFL],
          ["membraneYY", "F22", fFL, U.uFL],
          ["membraneXY", "F12", fFL, U.uFL],
          ["tranverseShearX", "V13", fFL, U.uFL],
          ["tranverseShearY", "V23", fFL, U.uFL],
          ["vonMises",   "σVM", sF, units.stressUnit],
          ["pressure",   "p",   sF, units.stressUnit],
        ];
        const lines: string[] = [];
        // «Over Objects and Groups» (objeto): la media en cada nudo SOLO entre los elementos del mismo plano que el del
        // cursor (antes el hover daba aquí los joints sin promediar, distinto del colormap)
        const EL0 = (ctx.mesh?.elements?.rawVal ?? []) as number[][], NX = (ctx.mesh?.nodes?.rawVal ?? []) as number[][];
        const plano = (e: number[]): string => {
          const p = e.map((i) => NX[i]); if (p.length < 3 || p.some((q) => !q)) return "x";
          const u = [0, 1, 2].map((c) => p[1][c] - p[0][c]), v = [0, 1, 2].map((c) => p[2][c] - p[0][c]);
          let n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
          const Ln = Math.hypot(n[0], n[1], n[2]) || 1; n = n.map((x) => x / Ln);
          const k = n.findIndex((x) => Math.abs(x) > 1e-6); if (k >= 0 && n[k] < 0) n = n.map((x) => -x);
          return n.map((x) => x.toFixed(3)).join(",") + "|" + (n[0] * p[0][0] + n[1] * p[0][1] + n[2] * p[0][2]).toFixed(3);
        };
        const porPlano = (mJ: Map<number, number[]>): number[] | null => {
          const e0 = EL0[bestElem]; if (!e0) return null; const g0 = plano(e0);
          const s = e0.map(() => 0), c = e0.map(() => 0);
          EL0.forEach((e, ei) => { const vj = mJ.get(ei); if (!vj || !e.some((n) => e0.includes(n)) || plano(e) !== g0) return;
            e.forEach((n, i) => { const k = e0.indexOf(n); if (k >= 0 && Number.isFinite(vj[i])) { s[k] += vj[i]; c[k]++; } }); });
          return s.map((x, k) => (c[k] ? x / c[k] : NaN));
        };
        const enPunto = (key: string): number | null => {
          const mJ = modoP !== "todos" ? ao?.[key + "joint"] : null;
          const m = (mJ instanceof Map && mJ.has(bestElem)) ? mJ : ao?.[key];
          if (!(m instanceof Map)) return null;
          let v = m.get(bestElem); if (v == null) return null;
          if (modoP === "objeto" && m === mJ && Array.isArray(v)) v = porPlano(mJ) ?? v;
          const W = Wq ?? Nq;   // 4 triángulos por el centro (SAP2000); bilineal solo si no hay cara
          const x = typeof v === "number" ? v : Array.isArray(v)
            ? (W && v.length === 4 ? W.reduce((s2: number, w: number, i: number) => s2 + w * (v[i] ?? 0), 0) : (v[kJ] ?? v[0])) : null;
          return x != null && Number.isFinite(x) ? x : null;
        };
        // SOLO el resultado elegido en «Resultados de cáscara» (Jorge, 1-oct-2026: «debería mostrar solo los resultados
        // que pido»); el resto con la casilla «todos los esfuerzos» de 🖱 Al pasar el cursor.
        const campo = ctx.settings?.shellResults?.val ?? "none";
        const verTodos = hoverPrefs.todos.val || campo === "none";
        // y los que el EJEMPLO pide ver siempre (ExampleDef.hoverFields: p. ej. presión, Uz y Von Mises en una placa base)
        const extra = new Set<string>(((globalThis as any).__hekatanHoverExtra as string[] | undefined) ?? []);
        const pedido = (key: string) => verTodos || key === campo || extra.has(key);
        const mohr = (a: number | null, b: number | null, c: number | null, sg: number) => (a == null || b == null || c == null) ? null : (a + b) / 2 + sg * Math.hypot((a - b) / 2, c);
        const derivados: Record<string, [string, () => number | null, number, string]> = {
          membranePrincipalMax: ["FMax", () => mohr(enPunto("membraneXX"), enPunto("membraneYY"), enPunto("membraneXY"), 1), fFL, U.uFL],
          membranePrincipalMin: ["FMin", () => mohr(enPunto("membraneXX"), enPunto("membraneYY"), enPunto("membraneXY"), -1), fFL, U.uFL],
          bendingPrincipalMax: ["MMax", () => mohr(enPunto("bendingXX"), enPunto("bendingYY"), enPunto("bendingXY"), 1), fF, U.uML],
          bendingPrincipalMin: ["MMin", () => mohr(enPunto("bendingXX"), enPunto("bendingYY"), enPunto("bendingXY"), -1), fF, U.uML],
          transverseShearMax: ["VMax", () => { const a = enPunto("tranverseShearX"), b = enPunto("tranverseShearY"); return a == null || b == null ? null : Math.hypot(a, b); }, fFL, U.uFL],
        };
        const desp = (c: number): number | null => {   // desplazamiento en el punto: lineal entre los 4 nudos
          const D = ctx.mesh?.deformOutputs?.rawVal?.deformations as Map<number, number[]> | undefined;
          if (!D) return null;
          const us = el.map((k: number) => D.get(k)?.[c] ?? 0);
          return Nq && us.length === 4 ? Nq.reduce((s2, w, i) => s2 + w * us[i], 0) : us[kJ];
        };
        const dCampos: Record<string, [string, number]> = { displacementX: ["Ux", 0], displacementY: ["Uy", 1], displacementZ: ["Uz", 2] };
        for (const [key, label, fct, unit] of fields) {
          if (!pedido(key)) continue;
          const x = enPunto(key); if (x != null) lines.push(`${label} = ${fmt(x * fct, 6)} ${unit}`);   // 6 decimales, como el de SAP2000
        }
        for (const [key, [label, f, fct, unit]] of Object.entries(derivados)) {
          if (!pedido(key)) continue;
          const x = f(); if (x != null) lines.push(`${label} = ${fmt(x * fct, 6)} ${unit}`);
        }
        for (const [key, [label, c]] of Object.entries(dCampos)) {
          if (!pedido(key)) continue;
          const x = desp(c); if (x != null) lines.push(`${label} = ${fmt(x * dF, 3)} ${units.dispUnit}`);
        }
        const modoTxt = modoP === "todos" ? "At All Joints (promediado)" : modoP === "objeto" ? "Over Objects and Groups (por plano)" : "None (sin promediar)";
        if (lines.length) lines.unshift(Nq
          ? `punto ${ptQ ? `(${ptQ.map((c) => c.toFixed(4)).join(", ")})` : `(ξ ${xiQ.toFixed(2)}, η ${etaQ.toFixed(2)})`} · ${modoTxt}
(4 triángulos por el centro, como SAP2000; nudo más cercano: ${el[kJ]})`
          : `en el nudo ${el[kJ]} · ${modoTxt}`);
        // EJES LOCALES del elemento, la regla de CSI (Area Local Axes, ángulo 0) — la misma de computeQ4ShellStresses
        // en hekatan-fem/src/analyze.ts: eje 3 = normal; horizontal → eje 1 = +X; si no, eje 1 = Z × n (horizontal).
        // Fernan (30-sep-2026): «estoy acostumbrado a leer en función a los ejes locales del elemento».
        const N0 = (ctx.mesh?.nodes?.rawVal ?? []) as number[][];
        if (lines.length && el.length === 4 && el.every((k: number) => N0[k])) {
          const P = el.map((k: number) => N0[k]);
          const d02 = [0, 1, 2].map((c) => P[2][c] - P[0][c]), d13 = [0, 1, 2].map((c) => P[3][c] - P[1][c]);
          const cr = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
          const un = (v: number[]) => { const m = Math.hypot(v[0], v[1], v[2]) || 1; return v.map((x) => x / m); };
          const e3 = un(cr(d02, d13));
          let e1 = Math.abs(e3[2]) > 1 - 1e-6 ? [1, 0, 0] : un([-e3[1], e3[0], 0]);
          const e2 = un(cr(e3, e1)); e1 = un(cr(e2, e3));
          const dir = (v: number[]) => { const k = [0, 1, 2].reduce((b, c) => (Math.abs(v[c]) > Math.abs(v[b]) ? c : b), 0);
            return Math.abs(v[k]) > 0.995 ? `${v[k] > 0 ? "+" : "−"}${"XYZ"[k]}` : `(${v.map((x) => x.toFixed(2)).join(", ")})`; };
          // los VALORES primero (lo que se busca al pasar el cursor) y los ejes debajo (6-oct-2026: con tres campos el último
          // se salía por abajo de la pantalla)
          lines.push(`ejes: 1→${dir(e1)}  2→${dir(e2)}  3→${dir(e3)}`, `(11: cara ⟂ eje 1 · 22: cara ⟂ eje 2)`);
        }
        if (lines.length > 0) {
          info += `\n──── results ────\n` + lines.slice(0, 14).join("\n");
        }
      }

      // DIAGRAMA en el punto del cursor (1-dic-2026): P, V2, M3 (y V3, M2, T si hay) en la estación x, con el signo de
      // ETABS y la parábola de la carga de vano (peso propio, frameload): el centro de una biempotrada da +wL²/24.
      if (bestElemType === "frame" && el.length === 2 && ctx.mesh?.analyzeOutputs) {
        const A = ctx.mesh.analyzeOutputs.rawVal as any;
        const nO = (ctx.mesh.nodes?.rawVal ?? nodes) as number[][];
        const a = nO[el[0]], b = nO[el[1]];
        if (A?.bendingsZ?.get?.(bestElem) && a && b) {
          const Lb = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]), x = bestT * Lb;
          const q = A.cargaVano?.get?.(bestElem);
          const val = (c: string) => valorEnX(c, A[c]?.get?.(bestElem), q, Lb, x);
          const lin: string[] = [];
          const fz = (c: string, nom: string, mom: boolean) => {
            if (!A[c]?.get?.(bestElem)) return;
            const v = val(c);
            if (Math.abs(v) < 1e-9 && (c === "shearsZ" || c === "bendingsY" || c === "torsions")) return;
            lin.push(`${nom} = ${mom ? fmt(U.momento(v)) + " " + U.uM : fmt(U.fuerza(v)) + " " + U.uF}`);
          };
          fz("normals", "P", false); fz("shearsY", "V2", false); fz("shearsZ", "V3", false);
          fz("torsions", "T", true); fz("bendingsY", "M2", true); fz("bendingsZ", "M3", true);
          info += `\n──── diagrama en x = ${fmt(U.longitud(x), 3)} ${U.uL} de ${fmt(U.longitud(Lb), 3)} ────\n` + lin.join("\n");
        }
      }

      // Agregar fuerzas internas para frames (axial, cortante, momento)
      if (bestElemType === "frame" && ctx.mesh?.deformOutputs && ctx.mesh.elementInputs) {
        const dout = ctx.mesh.deformOutputs.rawVal as any;
        const ei = ctx.mesh.elementInputs.rawVal as any;
        const def = dout?.deformations;
        if (def && el.length === 2) {
          const u1 = def.get(el[0]);
          const u2 = def.get(el[1]);
          // L, ε, N y M con la geometría ORIGINAL: `nodes` son los derivados (deformada ×
          // escala) y con «Deformed shape» la columna de 3.5 m salía L = 3.353 m.
          const nOrig = (ctx.mesh.nodes?.rawVal ?? nodes) as number[][];
          const n1 = nOrig[el[0]];
          const n2 = nOrig[el[1]];
          if (u1 && u2 && n1 && n2) {
            const dx = n2[0] - n1[0];
            const dy = n2[1] - n1[1];
            const dz = n2[2] - n1[2];
            const L0 = Math.sqrt(dx*dx + dy*dy + dz*dz);
            if (L0 > 1e-9) {
              const tx = dx / L0, ty = dy / L0, tz = dz / L0;
              // Δ axial (desplazamiento relativo en dirección del frame)
              const dL = (u2[0]-u1[0])*tx + (u2[1]-u1[1])*ty + (u2[2]-u1[2])*tz;
              // Propiedades de sección
              const E  = ei.elasticities?.get(bestElem) ?? 0;
              const A  = ei.areas?.get(bestElem) ?? 0;
              const Iy = ei.momentsOfInertiaY?.get(bestElem) ?? 0;
              const Iz = ei.momentsOfInertiaZ?.get(bestElem) ?? 0;
              const J  = ei.torsionalConstants?.get(bestElem) ?? 0;
              const G  = ei.shearModuli?.get(bestElem) ?? E / 2.6;

              // Axial N = EA·ε
              const N_axial = E * A * (dL / L0);

              // Δ rotación relativa (torsión y flexión)
              // Torsión: Δθ_axial = (θ_j − θ_i) · t̂
              const dRx_a = (u2[3]-u1[3])*tx + (u2[4]-u1[4])*ty + (u2[5]-u1[5])*tz;
              const T_torsion = G * J * (dRx_a / L0);

              // Momentos M_y, M_z: aproximación con Δθ perpendicular
              // (sólo válido para vigas alineadas con ejes principales — diagnóstico)
              const dRy = (u2[4]-u1[4]);  // Δθy global
              const dRz = (u2[5]-u1[5]);  // Δθz global
              const My_approx = E * Iy * dRy / L0;
              const Mz_approx = E * Iz * dRz / L0;

              info += `\n──── frame ────`;
              info += `\nL = ${fmt(U.longitud(L0), 3)} ${U.uL}`;
              info += `\nΔL = ${fmt(dL*dF, 3)} ${units.dispUnit}`;
              info += `\nε = ${fmt(dL/L0, 6)}`;
              if (Math.abs(N_axial) > 1e-6) info += `\nN ≈ ${fmt(N_axial*fF)} ${units.forceUnit}`;
              if (Math.abs(T_torsion) > 1e-6) info += `\nT ≈ ${fmt(U.momento(T_torsion))} ${U.uM}`;
              if (Math.abs(My_approx) > 1e-6) info += `\nMy ≈ ${fmt(U.momento(My_approx))} ${U.uM}`;
              if (Math.abs(Mz_approx) > 1e-6) info += `\nMz ≈ ${fmt(U.momento(Mz_approx))} ${U.uM}`;
            }
          }
        }
      }

      return { type: bestElemType, idx: bestElem, info };
    }

    return null;
  }

  /** El recuadro junto al cursor, ENTERO dentro del visor: si no cabe abajo/derecha se pasa arriba/izquierda
   *  (6-oct-2026: en la placa base la última línea, Uz, quedaba por debajo de la pantalla). */
  function colocarTip(cx: number, cy: number, parentRect: DOMRect) {
    const off = 12;
    tooltip.style.transform = "none";
    let x = cx - parentRect.left + off, y = cy - parentRect.top + off;
    const w = tooltip.offsetWidth, h = tooltip.offsetHeight;
    // abajo están la ventana de comandos y la barra de estado (~90 px): el recuadro no se mete debajo
    const W = ctx.rendererElm.clientWidth || parentRect.width;
    const H = Math.min(ctx.rendererElm.clientHeight || parentRect.height, window.innerHeight - 92 - parentRect.top);
    if (x + w > W - 4) x = Math.max(4, cx - parentRect.left - off - w);
    if (y + h > H - 4) y = Math.max(4, cy - parentRect.top - off - h);
    // ni debajo de un panel flotante que lo taparía (los paneles lo piden con data-hk-obstaculo): el visor está en
    // z-index 1 y su recuadro no puede subir por encima de ellos, así que se pasa al otro lado del cursor
    const tapa = (xx: number, yy: number) => [...document.querySelectorAll<HTMLElement>("[data-hk-obstaculo]")].some((o) => {
      const r = o.getBoundingClientRect(); if (!r.width || o.style.display === "none") return false;
      const L = parentRect.left + xx, T = parentRect.top + yy;
      return L < r.right && L + w > r.left && T < r.bottom && T + h > r.top;
    });
    if (tapa(x, y)) {
      const xi = Math.max(4, cx - parentRect.left - off - w), ya = Math.max(4, cy - parentRect.top - off - h);
      if (!tapa(xi, y)) x = xi; else if (!tapa(x, ya)) y = ya; else { x = xi; y = ya; }
    }
    // DEDO (1-dic-2026): el recuadro va ENCIMA del punto leído (la mira de tactil.ts, ya 64 px sobre el dedo) y centrado:
    // a la derecha-abajo quedaba bajo el dedo y no se leía mientras se arrastra
    if ((window as any).__hkDedoHover) {
      x = Math.max(4, Math.min(W - w - 4, cx - parentRect.left - w / 2));
      y = Math.max(4, cy - parentRect.top - 22 - h);
    }
    tooltip.style.left = `${x}px`;
    tooltip.style.top = `${y}px`;
  }

  // ── Update visual del highlight ──
  function updateHighlight(
    hover: { type: string; idx: number; info: string } | null,
    clientX: number,
    clientY: number
  ) {
    nodeHL.visible = false;
    frameHL.visible = false;
    tubeHL.visible = false;
    shellHL.visible = false;
    solidHL.visible = false;

    if (!hover || !ctx.mesh) {
      tooltip.style.display = "none";
      ctx.render();
      return;
    }

    const elements = ctx.mesh.elements?.rawVal;

    if (hover.type === "node") {
      const p = nodePos(hover.idx);
      if (p) {
        // Tamaño = mismo cálculo que nodes.ts:
        //   nodes.ts: PointsMaterial.size = 0.03 * extent * displayScale  (DIÁMETRO)
        //   highlight Sphere RADIUS = (0.03 * extent * displayScale) / 2 * 1.4
        //   = 0.021 * extent * displayScale  (40% más grande que radio del nodo)
        const ns = ctx.derivedNodes.rawVal ?? [];
        let extent = 1.0;
        if (ns.length >= 2) {
          let mn = [Infinity, Infinity, Infinity];
          let mx = [-Infinity, -Infinity, -Infinity];
          for (const n of ns) {
            for (let i = 0; i < 3; i++) {
              if (n[i] < mn[i]) mn[i] = n[i];
              if (n[i] > mx[i]) mx[i] = n[i];
            }
          }
          extent = Math.max(mx[0]-mn[0], mx[1]-mn[1], mx[2]-mn[2], 0.1);
        }
        // radio FIJO en pantalla (5 px), como el tubo de la barra: con 2.1 % del modelo la esfera tapaba
        // media malla al acercarse (Jorge, 30-sep-2026)
        void extent;
        const sz = Math.max(1e-4, 5 * metrosPorPixel(p));
        nodeHL.position.copy(p);
        nodeHL.scale.setScalar(sz);
        nodeHL.visible = true;
      }
    } else if (hover.type === "frame" && elements) {
      const el = elements[hover.idx];
      const p1 = nodePos(el[0]);
      const p2 = nodePos(el[1]);
      if (p1 && p2) {
        // Posicionar el cilindro como tubo entre p1 y p2
        const mid = p1.clone().add(p2).multiplyScalar(0.5);
        const dir = p2.clone().sub(p1);
        const len = dir.length();
        // Radio de ~3.5 px EN PANTALLA. Antes era `dist * 0.0035` con dist = distancia
        // de la cámara: con la cámara ORTOGRÁFICA (alzados) está a 1000 m y el tubo
        // salía de 3.5 m de radio — el «cuadrado» cian/verde sobre la cercha que vio
        // Jorge (13-sep-2026). metrosPorPixel ya distingue orto/perspectiva.
        const radius = Math.max(1e-4, 3.5 * metrosPorPixel(mid));
        tubeHL.position.copy(mid);
        // Orientar el cilindro alineado con el segmento (eje Y por default)
        const up = new THREE.Vector3(0, 1, 0);
        const axis = up.clone().cross(dir).normalize();
        const angle = up.angleTo(dir);
        tubeHL.quaternion.setFromAxisAngle(axis, angle);
        tubeHL.scale.set(radius, len, radius);
        tubeHL.visible = true;
      }
    } else if (hover.type === "shell" && elements) {
      const el = elements[hover.idx];
      const positions: number[] = [];
      const indices: number[] = [];
      for (const ni of el) {
        const p = nodePos(ni);
        if (!p) return;
        positions.push(p.x, p.y, p.z);
      }
      // Triangular: para 4 vertices [0,1,2] y [0,2,3]; para 3 vertices [0,1,2]
      if (el.length === 4) {
        indices.push(0, 1, 2, 0, 2, 3);
      } else if (el.length === 3) {
        indices.push(0, 1, 2);
      }
      shellGeom.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
      shellGeom.setIndex(indices);
      shellGeom.computeVertexNormals();
      shellHL.visible = true;
    } else if (hover.type === "solid" && elements) {
      const el = elements[hover.idx];
      // 12 aristas de un H8 (vertices ordenados como en deform.cpp)
      const edges: [number, number][] = [
        [0,1],[1,2],[2,3],[3,0],
        [4,5],[5,6],[6,7],[7,4],
        [0,4],[1,5],[2,6],[3,7],
      ];
      const positions: number[] = [];
      for (const [a, b] of edges) {
        const pa = nodePos(el[a]);
        const pb = nodePos(el[b]);
        if (pa && pb) {
          positions.push(pa.x, pa.y, pa.z, pb.x, pb.y, pb.z);
        }
      }
      solidGeom.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
      solidHL.visible = true;
    }

    // Tooltip — suprimir si el "tooltip grande" del shell results está activo
    // (evita doble tooltip cuando el cursor está sobre un shell con results activos)
    const shellTooltipActive = (window as any).__hekatanShellTooltipVisible === true;
    if (shellTooltipActive) {
      tooltip.style.display = "none";
      ctx.render();
      return;
    }
    // tras un CLIC el recuadro no vuelve hasta que el ratón se aleja: tapaba lo que se acababa de seleccionar
    if (tipCallado && Math.hypot(clientX - tipCallado.x, clientY - tipCallado.y) < 12) { tooltip.style.display = "none"; ctx.render(); return; }
    tipCallado = null;
    tooltip.textContent = hover.info;
    tooltip.style.whiteSpace = "pre-line";
    tooltip.style.display = "block";
    const rect = ctx.rendererElm.getBoundingClientRect();
    const parentRect = ctx.rendererElm.parentElement?.getBoundingClientRect() ?? rect;
    colocarTip(clientX, clientY, parentRect);

    ctx.render();
  }

  // ── Listener pointermove ──
  let lastHoverKey = "";
  let rafId = 0;
  let debugCount = 0;
  const DEBUG_HOVER = (window as any).__hekatanHoverDebug ?? false;
  // DEDO dibujando (celular, 1-dic-2026): cada toque de Columna/Viga/Losa sacaba el recuadro «Nodo N (x, y, z)» encima
  // del dibujo. Con el dedo no hay «pasar el cursor»: mientras hay herramienta de dibujo, fuera el recuadro.
  const dibujandoConDedo = (e: PointerEvent) => {
    if (e.pointerType !== "touch") return false;
    const mr = (window as any).__hekatanModoRevit?.estado?.();
    if (mr?.encendido && mr.herr && mr.herr !== "modificar") return true;
    return !sePuedeDesignar();
  };
  const onPointerMove = (e: PointerEvent) => {
    if (rafId) cancelAnimationFrame(rafId);
    if (dibujandoConDedo(e)) { if (lastHoverKey || tooltip.style.display === "block") clearHover(); return; }
    rafId = requestAnimationFrame(() => {
      let hover = findHovered(e.clientX, e.clientY);
      // Settings › 🖱 Al pasar el cursor: el tipo apagado no se resalta ni enseña recuadro (ni tarjeta K)
      if (hover && !hoverPermitido(hover.type)) hover = null;
      if (DEBUG_HOVER && debugCount < 5) {
        const ns = ctx.derivedNodes.rawVal;
        const els = ctx.mesh?.elements?.rawVal;
        console.log(`[hover] pointer (${e.clientX}, ${e.clientY}) nodes=${ns?.length ?? 0} elems=${els?.length ?? 0} hover=`, hover);
        debugCount++;
      }
      const key = hover ? `${hover.type}:${hover.idx}` : "";
      if (key !== lastHoverKey) {
        lastHoverKey = key;
        updateHighlight(hover, e.clientX, e.clientY);
        // quién está bajo el cursor, para quien quiera enseñar algo más que el rótulo
        // (la tarjeta de la matriz local: hekatan-ui/src/cad/kLocalHover.ts)
        window.dispatchEvent(new CustomEvent("hk:hover", {
          detail: hover ? { type: hover.type, idx: hover.idx, x: e.clientX, y: e.clientY } : null,
        }));
      } else if (hover) {
        // Mismo objeto pero mover tooltip al cursor. En una cáscara el VALOR cambia dentro de la cara (lineal entre
        // los 4 nudos, como SAP2000): se reescribe el texto en cada movimiento.
        if ((hover.type === "shell" || hover.type === "frame") && tooltip.style.display === "block") tooltip.textContent = hover.info;
        const parentRect = ctx.rendererElm.parentElement?.getBoundingClientRect()
          ?? ctx.rendererElm.getBoundingClientRect();
        colocarTip(e.clientX, e.clientY, parentRect);
      }
    });
  };

  // ── Limpieza con DEBOUNCE: solo ocultamos si el cursor está fuera del
  // canvas POR MÁS DE 200ms — evita parpadeo por eventos sintéticos.
  let leaveTimer: number | null = null;
  const clearHover = () => {
    lastHoverKey = "";
    nodeHL.visible = false;
    frameHL.visible = false;
    tubeHL.visible = false;
    shellHL.visible = false;
    solidHL.visible = false;
    tooltip.style.display = "none";
    ctx.render();
    window.dispatchEvent(new CustomEvent("hk:hover", { detail: null }));
  };
  // la tarjeta abierta estaba escrita en el sistema anterior: se cierra y la siguiente sale en el nuevo
  window.addEventListener("hk:unidades", () => clearHover());
  const onPointerLeave = (e: PointerEvent) => {
    const rect = ctx.rendererElm.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const reallyOutside = (mx < -2 || my < -2 || mx > rect.width + 2 || my > rect.height + 2);
    if (!reallyOutside) return; // cursor sigue sobre el canvas
    if (leaveTimer) clearTimeout(leaveTimer);
    leaveTimer = window.setTimeout(clearHover, 200);
  };
  const onPointerEnter = () => {
    if (leaveTimer) { clearTimeout(leaveTimer); leaveTimer = null; }
  };

  ctx.rendererElm.addEventListener("pointermove", onPointerMove);
  ctx.rendererElm.addEventListener("pointerleave", onPointerLeave);
  ctx.rendererElm.addEventListener("pointerenter", onPointerEnter);

  // ── Click handler: SELECCIÓN PERSISTENTE ──
  // Click sobre nodo/elemento → se DESIGNA y se suma al conjunto (PICKADD = 2)
  // Mayús+click → lo quita · Click sobre vacío → vacía el conjunto · Esc → igual

  /** ¿Se puede designar ahora mismo?
   *
   *  Este era el bug: el manejador NO miraba qué comando estaba activo, así que
   *  un click seleccionaba también mientras se dibujaba, se borraba o se medía.
   *  Jorge: *"cuando hago click sigue seleccionando sea lo que esté haciendo"*.
   *  La condición es la misma que ya usaba `drawing.ts` para su propia
   *  selección: sólo con la herramienta «select» (o ninguna).
   */
  function sePuedeDesignar(): boolean {
    const tool = ((window as any).__hekatanCadState?.get?.() as any)?.tool ?? "select";
    return tool === "select" || tool === "none" || !tool;
  }

  let pointerDownPos: { x: number; y: number } | null = null;
  ctx.rendererElm.addEventListener("pointerdown", (e: PointerEvent) => {
    if (e.button !== 0) return;  // solo left click
    pointerDownPos = { x: e.clientX, y: e.clientY };
    tipCallado = { x: e.clientX, y: e.clientY }; tooltip.style.display = "none";   // al seleccionar, fuera el recuadro
  });
  ctx.rendererElm.addEventListener("pointerup", (e: PointerEvent) => {
    if (e.button !== 0 || !pointerDownPos) return;
    // Detectar drag (no tratar como click si se movió mucho)
    const dx = e.clientX - pointerDownPos.x;
    const dy = e.clientY - pointerDownPos.y;
    pointerDownPos = null;
    if (dx * dx + dy * dy > 9) return;  // > 3 px = drag, no click
    if (!sePuedeDesignar()) return;     // hay un comando en marcha: no se designa

    const hover = findHovered(e.clientX, e.clientY);
    if (hover) {
      designar({ type: hover.type, idx: hover.idx }, e.shiftKey);
      updateSelection();
    } else {
      limpiarSeleccion();               // click en vacío → conjunto vacío
    }
  });

  // Esc vacía el conjunto, como en AutoCAD.
  //
  // Va en fase de CAPTURA a propósito: la barra de comandos (`hk3-cmd-input`)
  // tiene el foco SIEMPRE —es el sumidero de teclado, igual que la línea de
  // comandos de AutoCAD— y su propio manejador corta la propagación, así que
  // en fase de burbuja este Escape no llegaba nunca y la selección no se
  // vaciaba. La condición de "campo de texto de verdad" es la misma que ya usa
  // `drawing.ts` para el Delete: los dos inputs de comando, si están vacíos,
  // no cuentan como escritura.
  window.addEventListener("keydown", (e: KeyboardEvent) => {
    if (e.key !== "Escape" || !selSet.length) return;
    const ae = document.activeElement as HTMLElement | null;
    const cmdVacio = !!ae && (ae.id === "hk3-cmd-input" || ae.id === "hk-dyn-input")
      && (ae as HTMLInputElement).value === "";
    const escribiendo = !!ae
      && (ae.tagName === "INPUT" || ae.tagName === "TEXTAREA" || ae.isContentEditable)
      && !cmdVacio;
    if (escribiendo) return;
    limpiarSeleccion();
  }, { capture: true });

  // ── API para el MENÚ del clic derecho (workspace) ──
  // `findHovered` no estaba expuesta: el menú adivinaba «¿el modelo tiene
  // áreas?» en vez de mirar qué hay bajo el cursor. Ahora el clic derecho SÍ
  // mira, y sobre una BARRA abre la sección transversal directo (ETABS).
  (window as any).__hekatanFindHovered = findHovered;
  // Designa UNO reemplazando el conjunto: el clic derecho es «esta de acá».
  // Con `designar()` a secas, clickear lo mismo otra vez lo SACABA (toggle
  // PICKADD), y la ventana de sección se quedaría sin barra.
  (window as any).__hekatanDesignarExacto = (type: SelItem["type"], idx: number) => {
    selSet.length = 0;
    selSet.push({ type, idx });
    selected = selSet[selSet.length - 1];
    updateSelection();
    window.dispatchEvent(new CustomEvent("hk:model-selection", { detail: { ultimo: selected } }));
  };
  // El clic derecho sobre un elemento NO debe disparar el «cancel» de
  // drawing.ts (Escape sintético que vacía la selección): esa marca la lee
  // drawing.ts en el pointerup y se la salta, dejando la selección viva
  // para la sección. Con un comando CAD activo se respeta el cancel normal.
  ctx.rendererElm.addEventListener("pointerdown", (e: PointerEvent) => {
    if (e.button !== 2) return;
    (window as any).__hekatanRClickOnElement =
      sePuedeDesignar() && !!findHovered(e.clientX, e.clientY);
  });

  // ── Update visual de la SELECCIÓN PERSISTENTE ──
  /** Borra los resaltados y libera las geometrías propias de cada uno. */
  function limpiarResaltados() {
    for (const o of selGroup.children.slice()) {
      selGroup.remove(o);
      const g = (o as THREE.Mesh).geometry;
      // nodeGeom y selCylGeom son compartidas: esas no se tiran
      if (g && g !== nodeGeom && g !== selCylGeom) g.dispose();
    }
  }

  /** Los metros que mide UN PÍXEL en el punto dado, con la cámara activa.
   *
   * ⚠️ El resaltado del nudo designado se dimensionaba con `0.025 · extensión del
   * MODELO · escala de dibujo`, y la esfera base tiene radio 1 m. O sea que crecía
   * con el edificio: en uno de 5 plantas (extensión 21 m) salía una bola de varios
   * metros que tapaba la estructura — lo vio Jorge en el render del 9-sep-2026.
   * El tamaño de un marcador no depende de lo grande que sea la obra, depende de la
   * pantalla: se pide en píxeles y se convierte aquí, como el cursor y la mirilla.
   */
  const metrosPorPixel = (punto: THREE.Vector3): number => {
    const cam = ctx.getActiveCamera() as any;
    const h = ctx.rendererElm?.clientHeight || 700;
    if (cam.isOrthographicCamera) return (cam.top - cam.bottom) / (cam.zoom || 1) / h;
    const dist = cam.position.distanceTo(punto);
    return (2 * dist * Math.tan(((cam.fov || 50) * Math.PI / 180) / 2)) / h;
  };

  /** Dibuja el resaltado de UN objeto designado. */
  function resaltar(sel: SelItem, extent: number) {
    const elements = ctx.mesh?.elements?.rawVal;
    if (sel.type === "node") {
      const p = nodePos(sel.idx);
      if (!p) return;
      // Tamaño = consistente con nodes.ts (radio = diámetro/2 * 1.7 = más grande
      // que el hover para distinguir selección persistente)
      // cuadrado azul de 11 px fijos en pantalla, IGUAL que el nudo designado con ventana (drawing.ts):
      // antes era una bola verde y el mismo nudo se veía distinto según cómo se seleccionara
      const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute([p.x, p.y, p.z], 3));
      const m = new THREE.Points(g, new THREE.PointsMaterial({ color: GRIP_COLOR, size: 11, sizeAttenuation: false, depthTest: false, transparent: true, opacity: 0.95 }));
      m.renderOrder = 101;
      selGroup.add(m);
    } else if (sel.type === "frame" && elements) {
      const el = elements[sel.idx];
      const p1 = nodePos(el[0]);
      const p2 = nodePos(el[1]);
      if (!p1 || !p2) return;
      const mid = p1.clone().add(p2).multiplyScalar(0.5);
      const dir = p2.clone().sub(p1);
      const len = dir.length();
      const rSel = Math.max(1e-4, 4 * metrosPorPixel(mid));   // ~4 px, orto o perspectiva (ver arriba)
      const m = new THREE.Mesh(selCylGeom, selTubeMat);
      m.position.copy(mid);
      const up = new THREE.Vector3(0, 1, 0);
      m.quaternion.setFromAxisAngle(up.clone().cross(dir).normalize(), up.angleTo(dir));
      m.scale.set(rSel, len, rSel);
      m.renderOrder = 101;
      selGroup.add(m);
    } else if (sel.type === "shell" && elements) {
      const el = elements[sel.idx];
      const positions: number[] = [];
      const indices: number[] = [];
      for (const ni of el) {
        const p = nodePos(ni);
        if (!p) return;
        positions.push(p.x, p.y, p.z);
      }
      if (el.length === 4) indices.push(0, 1, 2, 0, 2, 3);
      else if (el.length === 3) indices.push(0, 1, 2);
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
      g.setIndex(indices);
      g.computeVertexNormals();
      const m = new THREE.Mesh(g, selShellMat);
      m.renderOrder = 101;
      selGroup.add(m);
    } else if (sel.type === "solid" && elements) {
      const el = elements[sel.idx];
      const edges: [number, number][] = [
        [0,1],[1,2],[2,3],[3,0],[4,5],[5,6],[6,7],[7,4],[0,4],[1,5],[2,6],[3,7],
      ];
      const positions: number[] = [];
      for (const [a, b] of edges) {
        const pa = nodePos(el[a]);
        const pb = nodePos(el[b]);
        if (pa && pb) positions.push(pa.x, pa.y, pa.z, pb.x, pb.y, pb.z);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
      const m = new THREE.LineSegments(g, selSolidMat);
      m.renderOrder = 101;
      selGroup.add(m);
    }
  }

  function updateSelection() {
    limpiarResaltados();
    if (!selSet.length || !ctx.mesh) {
      ctx.render();
      return;
    }
    // La extensión del modelo se calcula UNA vez, no por objeto designado
    const ns = ctx.derivedNodes.rawVal ?? [];
    let extent = 1.0;
    if (ns.length >= 2) {
      const mn = [Infinity, Infinity, Infinity];
      const mx = [-Infinity, -Infinity, -Infinity];
      for (const n of ns) {
        for (let i = 0; i < 3; i++) {
          if (n[i] < mn[i]) mn[i] = n[i];
          if (n[i] > mx[i]) mx[i] = n[i];
        }
      }
      extent = Math.max(mx[0]-mn[0], mx[1]-mn[1], mx[2]-mn[2], 0.1);
    }
    for (const s of selSet) resaltar(s, extent);
    ctx.render();
  }

  /** Mete o saca un objeto del conjunto, con las reglas de PICKADD = 2.
   *  Suma; con Mayús quita; volver a pinchar lo mismo también quita (AutoCAD
   *  no admite duplicados en el conjunto). */
  function designar(item: SelItem, conMayus: boolean) {
    const i = selSet.findIndex((s) => s.type === item.type && s.idx === item.idx);
    if (i >= 0) {
      selSet.splice(i, 1);
    } else if (!conMayus) {
      selSet.push(item);
    }
    selected = selSet.length ? selSet[selSet.length - 1] : null;
    // aviso para quien quiera reaccionar a la designación (p. ej. la K local de la barra)
    window.dispatchEvent(new CustomEvent("hk:model-selection", { detail: { ultimo: selected } }));
  }

  function limpiarSeleccion() {
    selSet.length = 0;
    selected = null;
    updateSelection();
  }

  // Re-render selección cuando cambia la cámara o nodos (deformed shape)
  van.derive(() => {
    ctx.derivedNodes.val;  // trigger
    if (selSet.length) updateSelection();
  });

  // El group debe llevar el mismo "onBeforeRender" del scene para garantía de
  // visibilidad sobre los demás elementos: depthTest: false ya lo hace, pero
  // setting renderOrder = 99/100 garantiza que se dibuje al final.

  return group;
}

// ── Helpers de geometría 2D ──
function pointToSegmentDist(
  px: number, py: number,
  x1: number, y1: number,
  x2: number, y2: number
): number {
  const dx = x2 - x1, dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  if (len2 < 1e-9) {
    const ddx = px - x1, ddy = py - y1;
    return Math.sqrt(ddx * ddx + ddy * ddy);
  }
  let t = ((px - x1) * dx + (py - y1) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  const xx = x1 + t * dx;
  const yy = y1 + t * dy;
  const ex = px - xx, ey = py - yy;
  return Math.sqrt(ex * ex + ey * ey);
}

function pointInPolygon(
  px: number, py: number,
  poly: Array<{ x: number; y: number }>
): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x, yi = poly[i].y;
    const xj = poly[j].x, yj = poly[j].y;
    if ((yi > py) !== (yj > py) &&
        px < (xj - xi) * (py - yi) / (yj - yi + 1e-12) + xi) {
      inside = !inside;
    }
  }
  return inside;
}
