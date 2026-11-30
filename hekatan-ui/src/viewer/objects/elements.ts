import * as THREE from "three";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import van, { State } from "vanjs-core";
import { Mesh, Element, Node } from "hekatan-fem";
import { Settings } from "../settings/getSettings";
import { getTheme, onThemeChange } from "../../theme";
import { pielDeSolidos } from "./utils/solidos";
import { versionCorte, mostrarSegunCorte } from "./utils/corteSolidos";

// Colores por tipo (activos cuando settings.colorByType=true)
// Pensados para alto contraste sobre fondo oscuro Y claro.
const COLOR_COLUMN  = new THREE.Color(0xFF8800);  // naranja — frames verticales
const COLOR_BEAM    = new THREE.Color(0x00CCCC);  // cyan — vigas PRINCIPALES (de columna a columna)
const COLOR_SEC     = new THREE.Color(0x7CD650);  // verde claro — vigas SECUNDARIAS (apoyadas en otra viga)
const COLOR_DIAG    = new THREE.Color(0xB07CFF);  // violeta — diagonales / riostras
const COLOR_ZAPATA  = new THREE.Color(0x00CC44);  // verde — shells de cimentación (z≤0)
const COLOR_LOSA    = new THREE.Color(0x3388FF);  // azul — shells de losa (z>0)
const COLOR_MURO    = new THREE.Color(0xE040A0);  // magenta — shells VERTICALES (muros, pantallas)
const COLOR_TRI     = new THREE.Color(0xFFCC00);  // amarillo — elementos triangulares
const COLOR_SOLIDO  = new THREE.Color(0xB07CFF);  // violeta — sólidos H8

// Clasificación por geometría
function isVerticalFrame(n1: Node, n2: Node): boolean {
  const dx = Math.abs(n2[0] - n1[0]);
  const dy = Math.abs(n2[1] - n1[1]);
  const dz = Math.abs(n2[2] - n1[2]);
  // vertical = Z dominante. Antes también contaba «dy dominante» (convención Y-arriba de un visor viejo): las
  // VIGAS en dirección Y salían pintadas como columnas (Jorge, 1-oct-2026: «no se sabe si tiene vigas»).
  return dz > dx && dz > dy;
}
/**
 * Tipo de cada barra, por GEOMETRÍA (sirve para cualquier modelo, también uno importado y mallado):
 *  - columna: a menos de 20° de la vertical; diagonal: ni vertical ni horizontal (más de 20°).
 *  - viga: horizontal. Se recorre la LÍNEA de la viga (los trozos colineales, porque la malla la parte) hasta
 *    llegar a un nudo con columna. Si los DOS extremos de la línea llegan a columna es PRINCIPAL; si algún
 *    extremo acaba en otra viga (o suelto), es SECUNDARIA. Una secundaria continua sobre la viga principal
 *    sigue siendo una sola línea: el nudo de cruce no tiene columna.
 */
export type TipoBarra = "columna" | "viga" | "secundaria" | "diagonal";
export function clasificarBarras(nodes: Node[], elems: Element[]): Map<number, TipoBarra> {
  const tipo = new Map<number, TipoBarra>();
  const dir = new Map<number, number[]>();
  const conCol = new Set<number>();
  const vigasEn = new Map<number, number[]>();
  elems.forEach((e, i) => {
    if (e.length !== 2) return;
    const a = nodes[e[0]], b = nodes[e[1]]; if (!a || !b) return;
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], L = Math.hypot(d[0], d[1], d[2]) || 1;
    const u = d.map((x) => x / L), sz = Math.abs(u[2]);
    if (sz > Math.cos(20 * Math.PI / 180)) { tipo.set(i, "columna"); conCol.add(e[0]); conCol.add(e[1]); }
    else if (sz < Math.sin(20 * Math.PI / 180)) {
      dir.set(i, u);
      for (const n of e) { const l = vigasEn.get(n); if (l) l.push(i); else vigasEn.set(n, [i]); }
    } else tipo.set(i, "diagonal");
  });
  for (const i of dir.keys()) {
    if (tipo.has(i)) continue;
    const u = dir.get(i)!, linea = [i];
    const extremo = (nudo: number, desde: number): boolean => {      // true = la línea llega a una columna
      let n = nudo, prev = desde;
      for (let paso = 0; paso < 100000; paso++) {
        if (conCol.has(n)) return true;
        const sig = (vigasEn.get(n) ?? []).find((j) => j !== prev && !linea.includes(j) &&
          Math.abs(dir.get(j)![0] * u[0] + dir.get(j)![1] * u[1] + dir.get(j)![2] * u[2]) > 0.999);
        if (sig === undefined) return false;
        linea.push(sig);
        const e = elems[sig]; n = e[0] === n ? e[1] : e[0]; prev = sig;
      }
      return false;
    };
    const e = elems[i];
    const t: TipoBarra = extremo(e[0], i) && extremo(e[1], i) ? "viga" : "secundaria";
    for (const j of linea) tipo.set(j, t);
  }
  return tipo;
}
const COLOR_TIPO: Record<TipoBarra, THREE.Color> = { columna: COLOR_COLUMN, viga: COLOR_BEAM, secundaria: COLOR_SEC, diagonal: COLOR_DIAG };

function isVerticalQ4(n0: Node, n1: Node, n2: Node, n3: Node): boolean {
  const v01 = [n1[0]-n0[0], n1[1]-n0[1], n1[2]-n0[2]];
  const v03 = [n3[0]-n0[0], n3[1]-n0[1], n3[2]-n0[2]];
  const nx = v01[1]*v03[2] - v01[2]*v03[1];
  const ny = v01[2]*v03[0] - v01[0]*v03[2];
  const nz = v01[0]*v03[1] - v01[1]*v03[0];
  const len = Math.sqrt(nx*nx + ny*ny + nz*nz);
  if (len < 1e-12) return false;
  return Math.abs(nz / len) < 0.5;
}
function normalDe(ns: Node[]): number[] {
  if (ns.length < 3 || ns.some((n) => !n)) return [0, 0, 1];
  const u = [ns[1][0] - ns[0][0], ns[1][1] - ns[0][1], ns[1][2] - ns[0][2]];
  const v = [ns[ns.length - 1][0] - ns[0][0], ns[ns.length - 1][1] - ns[0][1], ns[ns.length - 1][2] - ns[0][2]];
  const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const l = Math.hypot(n[0], n[1], n[2]) || 1;
  return [n[0] / l, n[1] / l, n[2] / l];
}
function isFooting(zAvg: number): boolean {
  // Cimentación: shell con centro a z ≤ 0 (o muy cerca). Convención Hekatan:
  // los slabs de zapatas se sitúan en z=0 o por debajo (pedestales subiendo).
  // Tolerancia ε para tratar shells exactamente en z=0 (zapatas planas) como
  // cimentación.
  return zAvg <= 1e-3;
}


/**
 * Deformada CURVA de una barra, como la dibuja ETABS con «Cubic Curve».
 *
 * Un nudo de portico no solo se desplaza: tambien GIRA. Con dos nudos hay
 * cuatro datos por plano — desplazamiento y giro en cada extremo — y eso
 * determina un polinomio de TERCER grado, que es la forma que toma una viga
 * elastica. No es una aproximacion para que quede lindo: son las funciones de
 * forma de Hermite, las MISMAS con las que el FEM armo la matriz de rigidez.
 *
 *   N1 = 1 - 3s^2 + 2s^3        N3 = 3s^2 - 2s^3
 *   N2 = L(s - 2s^2 + s^3)      N4 = L(-s^2 + s^3)
 *
 * Uniendo los extremos con una RECTA la columna sale derecha aunque los giros
 * de sus nudos digan otra cosa: se pierde justo lo que se quiere ver.
 */
function curvaHermite(
  pi: Node, pj: Node,
  di: number[] | undefined, dj: number[] | undefined,
  sXY: number, sZ: number, n = 8
): number[][] {
  const P = (p: Node, d: number[] | undefined): [number, number, number] => {
    const u = d ?? [0, 0, 0];
    return [p[0] + (u[0] || 0) * sXY,
            p[1] + (u[1] || 0) * sXY,
            p[2] + (u[2] || 0) * sZ];
  };
  const A = P(pi, di), B = P(pj, dj);
  const rotI = di && di.length >= 6 ? [di[3], di[4], di[5]] : null;
  const rotJ = dj && dj.length >= 6 ? [dj[3], dj[4], dj[5]] : null;
  if (!rotI && !rotJ) return [A, B];          // sin giros no hay curva

  // eje local x de la barra SIN deformar (la curva se monta sobre el)
  const ex = [pj[0] - pi[0], pj[1] - pi[1], pj[2] - pi[2]];
  const L = Math.hypot(ex[0], ex[1], ex[2]);
  if (L < 1e-9) return [A, B];
  ex[0] /= L; ex[1] /= L; ex[2] /= L;
  // dos perpendiculares cualesquiera, estables para barras verticales
  const ref: [number, number, number] =
    Math.abs(ex[2]) > 0.98 ? [0, 1, 0] : [0, 0, 1];
  const cross = (a: number[], b: number[]) =>
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  let ey = cross(ref, ex);
  const ny = Math.hypot(ey[0], ey[1], ey[2]) || 1;
  ey = [ey[0] / ny, ey[1] / ny, ey[2] / ny];
  const ez = cross(ex, ey);

  const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const desp = (d: number[] | undefined) => {
    const u = d ?? [0, 0, 0];
    return [(u[0] || 0) * sXY, (u[1] || 0) * sXY, (u[2] || 0) * sZ];
  };
  const ui = desp(di), uj = desp(dj);
  // componentes transversales y giros alrededor de los ejes perpendiculares
  const vI = dot(ui, ey), vJ = dot(uj, ey);
  const wI = dot(ui, ez), wJ = dot(uj, ez);
  const tzI = rotI ? dot(rotI, ez) * sXY : 0;
  const tzJ = rotJ ? dot(rotJ, ez) * sXY : 0;
  const tyI = rotI ? dot(rotI, ey) * sXY : 0;
  const tyJ = rotJ ? dot(rotJ, ey) * sXY : 0;
  const aI = dot(ui, ex), aJ = dot(uj, ex);       // axial: va lineal

  const pts: number[][] = [];
  for (let k = 0; k <= n; k++) {
    const t = k / n;
    const N1 = 1 - 3 * t * t + 2 * t * t * t;
    const N2 = L * (t - 2 * t * t + t * t * t);
    const N3 = 3 * t * t - 2 * t * t * t;
    const N4 = L * (-t * t + t * t * t);
    const v = N1 * vI + N2 * tzI + N3 * vJ + N4 * tzJ;   // plano x-y:  v' =  θz
    const w = N1 * wI - N2 * tyI + N3 * wJ - N4 * tyJ;   // plano x-z:  w' = -θy
    const a = aI + (aJ - aI) * t;
    const base = [pi[0] + ex[0] * (t * L + a),
                  pi[1] + ex[1] * (t * L + a),
                  pi[2] + ex[2] * (t * L + a)];
    pts.push([base[0] + ey[0] * v + ez[0] * w,
              base[1] + ey[1] * v + ez[1] * w,
              base[2] + ey[2] * v + ez[2] * w]);
  }
  return pts;
}

export function elements(
  mesh: Mesh,
  settings: Settings,
  derivedNodes: State<Node[]>
): THREE.Group {
  const t = getTheme();
  const group = new THREE.Group();

  // Wireframe lines (delimitación visual entre sólidos H8 / áreas Q4)
  const lines = new THREE.LineSegments(
    new THREE.BufferGeometry(),
    // depthTest:false + renderOrder 3: la barra se pinta ENCIMA de la rejilla y de sus ejes.
    // Sin esto, un cordón dibujado en z = 0 caía justo sobre el eje X rojo y no se veía
    // (Jorge, Tutorial 9: «la línea inferior no se ve nada de nada»).
    new THREE.LineBasicMaterial({ color: t.elementLine, vertexColors: false, depthTest: false, transparent: true, opacity: 1 })
  );
  // con «Color por tipo» los colores van por vértice: el color del material tiene que quedar BLANCO (multiplica);
  // con el negro del tema claro las barras salían negras (1-oct-2026)
  onThemeChange((_n, c) => { lines.material.color.setHex(lines.material.vertexColors ? 0xffffff : c.elementLine); });
  lines.frustumCulled = false;
  // Render order alto + sin polygon offset → líneas siempre encima de cualquier
  // fill (incluyendo colormap) sin Z-fighting (las líneas son 1D, no compiten
  // por píxeles con triángulos rellenos).
  lines.renderOrder = 3;
  group.add(lines);

  // Las aristas de la PIEL de los sólidos van aparte y CON prueba de profundidad: en un
  // sólido las aristas de las caras de atrás no se tienen que ver a través del cuerpo. (Las
  // de arriba van sin ella para que una barra no quede tapada por la rejilla.)
  const solidLines = new THREE.LineSegments(
    new THREE.BufferGeometry(),
    new THREE.LineBasicMaterial({ color: t.elementLine, vertexColors: false, depthTest: true, transparent: true, opacity: 1 })
  );
  onThemeChange((_n, c) => { solidLines.material.color.setHex(c.elementLine); });
  solidLines.frustumCulled = false;
  solidLines.renderOrder = 3;
  // En un modelo con sólidos a esta malla no se le aplica el recorte de la tarjeta gráfica:
  // el corte ya viene hecho por elementos (getViewer.applyClipping).
  solidLines.userData.pintaSolidos = true;
  group.add(solidLines);

  // ARTICULACIONES (releases de momento): un punto junto al extremo liberado, como los de ETABS.
  const puntosRel = new THREE.Points(
    new THREE.BufferGeometry(),
    new THREE.PointsMaterial({ color: t.elementLine, size: 8, sizeAttenuation: false, depthTest: false, transparent: true,
      map: (() => {   // punto REDONDO (un Points sin textura es un cuadrado)
        const cv = document.createElement("canvas"); cv.width = cv.height = 32;
        const g = cv.getContext("2d")!; g.fillStyle = "#fff"; g.strokeStyle = "#000"; g.lineWidth = 6;
        g.beginPath(); g.arc(16, 16, 12, 0, 2 * Math.PI); g.fill(); g.stroke();
        return new THREE.CanvasTexture(cv);
      })(), alphaTest: 0.5 }),
  );
  onThemeChange((_n, c) => { (puntosRel.material as THREE.PointsMaterial).color.setHex(c.elementLine); });
  puntosRel.frustumCulled = false;
  puntosRel.renderOrder = 4;
  group.add(puntosRel);

  // Con «Color por tipo» las BARRAS van GRUESAS (3 px): con la línea de 1 px de WebGL no se distinguía el cian de
  // una viga principal del verde de una secundaria sobre el azul de la losa (Jorge, 2-oct-2026).
  const matGruesa = new LineMaterial({ linewidth: 2, vertexColors: true, depthTest: false, transparent: true });
  const barrasGruesas = new LineSegments2(new LineSegmentsGeometry(), matGruesa);
  barrasGruesas.frustumCulled = false;
  barrasGruesas.renderOrder = 3;
  barrasGruesas.onBeforeRender = (rnd) => { const v = rnd.getSize(new THREE.Vector2()); matGruesa.resolution.set(v.x, v.y); };
  group.add(barrasGruesas);

  // Solid faces for shell elements (Q4 = 4 nodes, CST = 3 nodes)
  // Uses vertex colors to differentiate walls (vertical) vs slabs (horizontal)
  const shellMat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    opacity: t.shellOpacity,
    side: THREE.DoubleSide,
    depthWrite: false,
    // ── Polygon offset POSITIVO: empuja el shellMesh LEVÍSIMAMENTE hacia
    // ATRÁS en profundidad, evitando Z-fighting con el colormap (que ocupa
    // los mismos planos Q4). Patrón estándar Three.js: fill atrás, wireframe
    // adelante. Esto elimina los puntitos pixelados que aparecían cuando
    // colormap y shellMesh peleaban por el z-buffer.
    // (2 y no 1: el colormap lleva 1 para dejar delante las aristas de la piel de los
    // sólidos, y estas caras lisas tienen que seguir quedando DETRÁS del colormap.)
    polygonOffset: true,
    polygonOffsetFactor: 2.0,
    polygonOffsetUnits: 2.0,
  });
  const shellMesh = new THREE.Mesh(new THREE.BufferGeometry(), shellMat);
  shellMesh.frustumCulled = false;
  // Marcar para que setupShellHoverTooltip filtre SOLO esto y no cilindros de
  // frames (que tienen muchos vertices y pueden engañar al raycaster).
  shellMesh.userData.isShellArea = true;
  shellMesh.userData.pintaSolidos = true;
  shellMesh.name = "__hekatan_shell_area";
  group.add(shellMesh);

  // Colors from theme (mutable — updated on theme change)
  let wallColor = new THREE.Color(t.shellWall);
  let slabColor = new THREE.Color(t.shellSlab);
  let triColor  = new THREE.Color(t.shellTri);

  // React to theme changes
  onThemeChange((_n, c) => {
    wallColor = new THREE.Color(c.shellWall);
    slabColor = new THREE.Color(c.shellSlab);
    triColor  = new THREE.Color(c.shellTri);
    shellMat.opacity = c.shellOpacity;
    shellMat.needsUpdate = true;
  });

  // on nodes, elements, deformedShape, y todos los toggles de tipo → update
  van.derive(() => {
    settings.deformedShape.val;
    settings.elemColumns.val;
    settings.elemBeams.val;
    settings.elemFrames?.val;
    settings.elemZapatas?.val;
    settings.elemLosas?.val;
    settings.colorByType?.val;
    (settings as any).malla?.val;
    (settings as any).articulaciones?.val;
    mesh.elementInputs?.val;

    if (!settings.elements.val) return;
    // MALLA de áreas (1-oct-2026): apagada por defecto. Sin ella, de cada losa/muro se dibuja solo su CONTORNO
    // (aristas de una sola cáscara o donde cambia el plano), y las barras siempre: se ven vigas, columnas, losas
    // y muros como objetos, sin la rejilla de los elementos. Jorge: «la malla se activa visualmente».
    const verMalla = (settings as any).malla ? (settings as any).malla.rawVal : true;

    const showFrames  = settings.elemFrames  ? settings.elemFrames.rawVal  : true;
    const showCols    = settings.elemColumns.rawVal;
    const showBeams   = settings.elemBeams.rawVal;
    const showZapatas = settings.elemZapatas ? settings.elemZapatas.rawVal : true;
    const showLosas   = settings.elemLosas   ? settings.elemLosas.rawVal   : true;
    const colorByType = settings.colorByType ? settings.colorByType.rawVal : false;
    const nodes = derivedNodes.val;
    const elems = mesh.elements?.val || [];

    // Helper: para cada elemento, decide si se muestra según los toggles.
    const showElement = (e: Element): boolean => {
      if (e.length === 2) {
        // Frame: filtrar por toggle padre Frames + sub-toggle Col/Beam
        if (!showFrames) return false;
        const n1 = nodes[e[0]], n2 = nodes[e[1]];
        if (!n1 || !n2) return true;
        const isCol = isVerticalFrame(n1, n2);
        return isCol ? showCols : showBeams;
      }
      if (e.length === 4) {
        // Q4 shell: filtrar por Zapata (z≤0) vs Losa (z>0)
        const ns = e.map(i => nodes[i]).filter(Boolean) as Node[];
        if (ns.length < 4) return true;
        const zAvg = (ns[0][2] + ns[1][2] + ns[2][2] + ns[3][2]) / 4;
        return isFooting(zAvg) ? showZapatas : showLosas;
      }
      if (e.length === 3) {
        // Triangle (CST): tratar como losa o zapata según z
        const ns = e.map(i => nodes[i]).filter(Boolean) as Node[];
        if (ns.length < 3) return true;
        const zAvg = (ns[0][2] + ns[1][2] + ns[2][2]) / 3;
        return isFooting(zAvg) ? showZapatas : showLosas;
      }
      return true;
    };

    // La PIEL de los sólidos H8: las caras que son de un solo hexaedro. De un sólido se
    // dibuja eso, caras y aristas: con las 12 aristas de CADA elemento y `depthTest: false`
    // el bloque salía como una maraña de alambre en la que no se distinguía el contorno.
    // Con un plano de corte puesto, el sólido se corta por ELEMENTOS (ver corteSolidos.ts).
    versionCorte.val;
    const piel = pielDeSolidos(elems, mostrarSegunCorte(elems, mesh.nodes?.val ?? nodes));

    {
      const verts: number[] = [];
      const hechas = new Set<string>();
      for (const c of piel) {
        for (let k = 0; k < 4; k++) {
          const i = c.nudos[k], j = c.nudos[(k + 1) % 4];
          const clave = i < j ? `${i},${j}` : `${j},${i}`;
          if (hechas.has(clave)) continue;
          hechas.add(clave);
          const a = nodes[i], b = nodes[j];
          if (!a || !b) continue;
          verts.push(...a, ...b);
        }
      }
      solidLines.geometry.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
      (solidLines.material as THREE.LineBasicMaterial).color.copy(
        colorByType ? COLOR_SOLIDO : new THREE.Color(getTheme().elementLine));
      solidLines.visible = verts.length > 0 && (settings.edges ? settings.edges.rawVal : true);
    }

    // Wireframe buffer + colores por edge (cuando colorByType=ON)
    const wireVerts: number[] = [];
    const wireCols: number[] = [];
    const bordes = new Map<string, { a: number; b: number; normales: number[][]; color: THREE.Color | null }>();
    const nodosBase = (mesh.nodes?.rawVal as Node[] | undefined) ?? nodes;
    const tiposBarra = colorByType ? clasificarBarras(nodosBase.length === nodes.length ? nodosBase : nodes, elems) : new Map<number, TipoBarra>();
    const fatVerts: number[] = [], fatCols: number[] = [];
    for (let ie = 0; ie < elems.length; ie++) {
      const e = elems[ie];
      const gruesa = colorByType && e.length === 2;
      const V = gruesa ? fatVerts : wireVerts, C = gruesa ? fatCols : wireCols;
      if (e.length === 8) continue;          // los sólidos ya pusieron las aristas de su piel
      if (!showElement(e)) continue;
      let edgeColor: THREE.Color | null = null;
      if (colorByType) {
        if (e.length === 2) {
          const n1 = nodes[e[0]], n2 = nodes[e[1]];
          if (n1 && n2) edgeColor = COLOR_TIPO[tiposBarra.get(ie) ?? (isVerticalFrame(n1, n2) ? "columna" : "viga")];
        } else if (e.length === 4) {
          const ns = e.map(i => nodes[i]).filter(Boolean) as Node[];
          if (ns.length === 4) {
            const zAvg = (ns[0][2] + ns[1][2] + ns[2][2] + ns[3][2]) / 4;
            edgeColor = isVerticalQ4(ns[0], ns[1], ns[2], ns[3]) ? COLOR_MURO : isFooting(zAvg) ? COLOR_ZAPATA : COLOR_LOSA;
          }
        } else if (e.length === 3) {
          edgeColor = COLOR_TRI;
        }
      }
      // BARRAS con la deformada encendida: se dibujan CURVAS (Hermite), como
      // el «Cubic Curve» de ETABS. Con una recta entre los extremos la columna
      // sale derecha aunque sus nudos hayan girado.
      if (e.length === 2 && settings.deformedShape.val) {
        const orig = mesh.nodes?.val ?? [];
        const defs = mesh.deformOutputs?.val?.deformations;
        const pi = orig[e[0]], pj = orig[e[1]];
        if (pi && pj && defs) {
          const sXY = Number.isFinite(settings.deformScale.val)
            ? settings.deformScale.val : 1;
          const sZ = sXY * (Number.isFinite(settings.deformScaleZ.val)
            ? settings.deformScaleZ.val : 1);
          const pts = curvaHermite(pi, pj, defs.get(e[0]), defs.get(e[1]),
                                   sXY, sZ);
          for (let k = 0; k < pts.length - 1; k++) {
            V.push(...pts[k], ...pts[k + 1]);
            if (colorByType && edgeColor) {
              C.push(edgeColor.r, edgeColor.g, edgeColor.b);
              C.push(edgeColor.r, edgeColor.g, edgeColor.b);
            }
          }
          continue;
        }
      }
      // BARRAS durante la animación modal: el animador mueve los nudos y deja en
      // `settings.__modoAnim` la foto sin deformar + el modo (6 GDL) + la amplitud del
      // cuadro. Con eso la barra sale CURVA como en la deformada estática; sin ello era
      // una recta entre nudos y un pórtico empotrado se veía girando rígido desde la base.
      const anim = (settings as any).__modoAnim as
        { orig: Node[]; shape: number[]; amp: number } | null | undefined;
      if (e.length === 2 && !settings.deformedShape.val && anim && anim.orig.length === nodes.length) {
        const pi = anim.orig[e[0]], pj = anim.orig[e[1]];
        if (pi && pj) {
          const di = anim.shape.slice(e[0] * 6, e[0] * 6 + 6);
          const dj = anim.shape.slice(e[1] * 6, e[1] * 6 + 6);
          const pts = curvaHermite(pi, pj, di, dj, anim.amp, anim.amp);
          for (let k = 0; k < pts.length - 1; k++) {
            V.push(...pts[k], ...pts[k + 1]);
            if (colorByType && edgeColor) {
              C.push(edgeColor.r, edgeColor.g, edgeColor.b);
              C.push(edgeColor.r, edgeColor.g, edgeColor.b);
            }
          }
          continue;
        }
      }
      if (!verMalla && (e.length === 3 || e.length === 4)) {
        // la normal con la geometría SIN deformar: con la deformada encendida cada elemento se quiebra un poco y
        // todas sus aristas pasaban por «cambio de plano» (Malla OFF dibujaba la malla entera; 2-001, 30-nov-2026)
        const geo = nodosBase.length === nodes.length ? nodosBase : nodes;
        const nrm = normalDe(e.map((i) => geo[i]) as Node[]);
        for (const edge of elementToEdges(e)) {
          const k = edge[0] < edge[1] ? `${edge[0]},${edge[1]}` : `${edge[1]},${edge[0]}`;
          const r = bordes.get(k);
          if (r) r.normales.push(nrm); else bordes.set(k, { a: edge[0], b: edge[1], normales: [nrm], color: edgeColor });
        }
        continue;
      }
      for (const edge of elementToEdges(e)) {
        const a = nodes[edge[0]], b = nodes[edge[1]];
        if (!a || !b) continue;
        V.push(...a, ...b);
        if (colorByType && edgeColor) {
          C.push(edgeColor.r, edgeColor.g, edgeColor.b);
          C.push(edgeColor.r, edgeColor.g, edgeColor.b);
        }
      }
    }
    // contorno de las áreas: arista de UNA sola cáscara (borde libre) o entre cáscaras de planos distintos
    // (losa con muro, quiebre de 10° o más)
    for (const r of bordes.values()) {
      const n0 = r.normales[0];
      // quiebre de 20° o más (losa con muro, cumbrera); una cáscara curva malla a malla (hemisferio 8×8: 9° por
      // elemento) es UNA superficie: con 10° salía la malla entera aunque la casilla estuviera apagada
      const quiebre = r.normales.length === 1 || r.normales.some((n) => Math.abs(n[0] * n0[0] + n[1] * n0[1] + n[2] * n0[2]) < 0.94);
      if (!quiebre) continue;
      const a = nodes[r.a], b = nodes[r.b];
      if (!a || !b) continue;
      wireVerts.push(...a, ...b);
      if (colorByType && r.color) { wireCols.push(r.color.r, r.color.g, r.color.b, r.color.r, r.color.g, r.color.b); }
    }
    lines.geometry.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(wireVerts, 3)
    );
    barrasGruesas.visible = fatVerts.length > 0;
    // GROSOR SEGUN DENSIDAD: 3 px fijos van bien con 100-1500 barras, pero con un modelo de ETABS (14 000 barras:
    // viguetas cada 0.4 m) las lineas de 3 px y los puntos de articulacion de 8 px se solapan y la losa se ve como
    // un area maciza (mercado.e2k, 4-nov-2026: 3 px sobre separacion de ~8 px). Se afina con la raiz del numero de
    // barras, nunca por debajo de 1 px; hasta 1500 barras queda igual que antes.
    {
      let nBarras = 0; for (const e of elems) if (e.length === 2) nBarras++;
      const f = Math.min(1, Math.max(0.5, Math.sqrt(400 / Math.max(1, nBarras))));
      matGruesa.linewidth = 2 * f;
      (puntosRel.material as THREE.PointsMaterial).size = Math.max(3, 6 * f);
    }
    if (fatVerts.length) {
      const gg = new LineSegmentsGeometry(); gg.setPositions(fatVerts);
      if (fatCols.length === fatVerts.length) gg.setColors(fatCols);
      barrasGruesas.geometry.dispose(); barrasGruesas.geometry = gg;
    }
    // con «Color por tipo» y barras, la losa más transparente: que se vean las vigas que tiene debajo
    shellMat.opacity = getTheme().shellOpacity * (colorByType && fatVerts.length ? 0.45 : 1);
    shellMat.needsUpdate = true;
    {
      // Extremo I liberado si suelta algún momento (bits 3-5), extremo J (bits 9-11). El punto va a un 30 % del trozo
      // de barra, sin pasar de 0.3 m del nudo: con la malla, el trozo extremo de una viga mide 0.5 m o menos.
      const rel = mesh.elementInputs?.val?.momentReleases as Map<number, boolean[]> | undefined;
      const pts: number[] = [];
      const ver = (settings as any).articulaciones ? (settings as any).articulaciones.val : true;
      if (ver && rel?.size) for (const [ie, b] of rel) {
        const e = elems[ie]; if (!e || e.length !== 2 || !showElement(e)) continue;
        const a = nodes[e[0]], c = nodes[e[1]]; if (!a || !c) continue;
        const L = Math.hypot(c[0] - a[0], c[1] - a[1], c[2] - a[2]); if (L < 1e-9) continue;
        const f = Math.min(0.3, 0.3 / L);
        if (b[3] || b[4] || b[5]) pts.push(a[0] + f * (c[0] - a[0]), a[1] + f * (c[1] - a[1]), a[2] + f * (c[2] - a[2]));
        if (b[9] || b[10] || b[11]) pts.push(c[0] + f * (a[0] - c[0]), c[1] + f * (a[1] - c[1]), c[2] + f * (a[2] - c[2]));
      }
      puntosRel.geometry.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
      puntosRel.visible = pts.length > 0;
    }
    if (colorByType && wireCols.length === wireVerts.length) {
      lines.geometry.setAttribute(
        "color",
        new THREE.Float32BufferAttribute(wireCols, 3)
      );
      (lines.material as THREE.LineBasicMaterial).vertexColors = true;
      (lines.material as THREE.LineBasicMaterial).color.setHex(0xffffff);
      (lines.material as THREE.LineBasicMaterial).needsUpdate = true;
    } else {
      lines.geometry.deleteAttribute("color");
      (lines.material as THREE.LineBasicMaterial).vertexColors = false;
      (lines.material as THREE.LineBasicMaterial).color.setHex(getTheme().elementLine);
      (lines.material as THREE.LineBasicMaterial).needsUpdate = true;
    }

    // Solid shell faces (triangulate Q4 y CST elements) — solo elementos
    // que pasan el filtro de tipo (Zapata/Losa).
    const faceVerts: number[] = [];
    const faceColors: number[] = [];
    // Que elemento es cada triangulo (para el hover): aqui ademas se saltan los ocultos.
    const faceToElem: number[] = [];
    const faceLocal: number[] = [];   // 0 = triangulo [0,1,2], 1 = [0,2,3]

    for (let ei = 0; ei < elems.length; ei++) {
      const e = elems[ei];
      if (!showElement(e)) continue;
      if (e.length === 3) {
        const [a, b, c] = e;
        if (nodes[a] && nodes[b] && nodes[c]) {
          faceToElem.push(ei); faceLocal.push(0);
          faceVerts.push(...nodes[a], ...nodes[b], ...nodes[c]);
          const col = colorByType ? COLOR_TRI : triColor;
          for (let v = 0; v < 3; v++) faceColors.push(col.r, col.g, col.b);
        }
      } else if (e.length === 4) {
        const [a, b, c, d] = e;
        if (nodes[a] && nodes[b] && nodes[c] && nodes[d]) {
          let col: THREE.Color;
          if (colorByType) {
            const zAvg = (nodes[a][2] + nodes[b][2] + nodes[c][2] + nodes[d][2]) / 4;
            col = isVerticalQ4(nodes[a], nodes[b], nodes[c], nodes[d]) ? COLOR_MURO : isFooting(zAvg) ? COLOR_ZAPATA : COLOR_LOSA;
          } else {
            col = isVerticalQ4(nodes[a], nodes[b], nodes[c], nodes[d]) ? wallColor : slabColor;
          }
          faceVerts.push(...nodes[a], ...nodes[b], ...nodes[c]);
          faceVerts.push(...nodes[a], ...nodes[c], ...nodes[d]);
          faceToElem.push(ei, ei); faceLocal.push(0, 1);
          for (let v = 0; v < 6; v++) faceColors.push(col.r, col.g, col.b);
        }
      }
    }
    // Las caras de la piel de los sólidos, después de las cáscaras.
    for (const c of piel) {
      const [a, b, cc, d] = c.nudos;
      if (!(nodes[a] && nodes[b] && nodes[cc] && nodes[d])) continue;
      const col = colorByType ? COLOR_SOLIDO
        : isVerticalQ4(nodes[a], nodes[b], nodes[cc], nodes[d]) ? wallColor : slabColor;
      faceVerts.push(...nodes[a], ...nodes[b], ...nodes[cc]);
      faceVerts.push(...nodes[a], ...nodes[cc], ...nodes[d]);
      faceToElem.push(c.elem, c.elem); faceLocal.push(0, 1);
      for (let v = 0; v < 6; v++) faceColors.push(col.r, col.g, col.b);
    }
    shellMesh.userData.faceToElem = faceToElem;
    shellMesh.userData.faceLocal = faceLocal;
    if (faceVerts.length > 0) {
      shellMesh.geometry.dispose();
      shellMesh.geometry = new THREE.BufferGeometry();
      shellMesh.geometry.setAttribute(
        "position",
        new THREE.Float32BufferAttribute(faceVerts, 3)
      );
      shellMesh.geometry.setAttribute(
        "color",
        new THREE.Float32BufferAttribute(faceColors, 3)
      );
      shellMesh.geometry.computeVertexNormals();
      // Visibilidad final = hay geometria AND toggle faces ON AND no hay un colormap puesto.
      // Sin la tercera condición, al redibujar la malla con un resultado elegido las caras de
      // color liso volvían a salir ENCIMA del colormap y lo dejaban lavado (se vio en la
      // columna CFT con cáscaras y sólidos, 28-sep-2026).
      const conResultado = (settings.shellResults?.rawVal ?? "none") !== "none"
        || (settings.solidResults?.rawVal ?? "none") !== "none";
      shellMesh.visible = (settings.faces ? settings.faces.rawVal : true) && !conResultado;
    } else {
      shellMesh.visible = false;
    }
  });

  // on settings.elements update visibility
  van.derive(() => {
    group.visible = settings.elements.val;
  });

  // ── Toggle independiente para wireframe edges (delim. sólidos/áreas) ──
  // Permite ver el colormap "limpio" sin las líneas de delimitación, o ver
  // sólo las líneas sin el shellMesh fill, etc.
  van.derive(() => {
    if (settings.edges) {
      lines.visible = settings.edges.val;
      solidLines.visible = settings.edges.val && !!solidLines.geometry.attributes.position?.count;
    }
  });

  // ── Toggle independiente para Caras (shellMesh fill) ──
  // Cuando faces=OFF, las superficies coloreadas se ocultan pero edges/nodos
  // siguen visibles. Util para ver lineas frame detras de un shell.
  // CRITICO: leemos `.val` PRIMERO (registra dependencia reactiva) y solo
  // despues chequeamos si hay geometria. Sino la derive nunca re-corre.
  //
  // Cuando el colormap de resultados (shell/solid) está activo, las caras
  // sólidas de color uniforme TAPAN la gradiente. Se ocultan automáticamente
  // para que el colormap sea visible. Los wireframe edges y nodos siguen.
  van.derive(() => {
    if (!settings.faces) return;
    const facesOn = settings.faces.val;
    const shellOn = (settings.shellResults?.val ?? "none") !== "none";
    const solidOn = (settings.solidResults?.val ?? "none") !== "none";
    const resultsActive = shellOn || solidOn;
    if (shellMesh.geometry.attributes.position) {
      shellMesh.visible = facesOn && !resultsActive;
    } else if (!facesOn) {
      shellMesh.visible = false;
    }
  });

  return group;
}

// Utils
function elementToEdges(element: Element): Element[] {
  if (element.length === 2) return [element];
  if (element.length === 8) {
    // hexaedro H8: 12 aristas (cara inferior, cara superior, las 4 verticales)
    const e = element;
    return [[e[0], e[1]], [e[1], e[2]], [e[2], e[3]], [e[3], e[0]], [e[4], e[5]], [e[5], e[6]], [e[6], e[7]], [e[7], e[4]],
            [e[0], e[4]], [e[1], e[5]], [e[2], e[6]], [e[3], e[7]]] as Element[];
  }

  const edges: [number, number][] = [];

  for (let i = 0; i < element.length; i++) {
    edges.push([element[i], element[(i + 1) % element.length]]);
  }

  return edges;
}
