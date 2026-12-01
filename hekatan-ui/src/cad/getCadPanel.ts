/**
 * Panel CAD (Tweakpane) — herramientas de dibujo, OSnap, planos de trabajo.
 *
 * ANTES: este código vivía en `examples/src/workspace/main.ts` (líneas
 * 1153–1448). Era inviable porque cada ejemplo (zapata, edificio, pórtico,
 * etc.) que cargaba el workspace recibía la misma UI hardcodeada en main.ts.
 *
 * AHORA: vive en hekatan-ui — cualquier consumidor del viewer
 * (workspace, ejemplo standalone, otra app) puede invocar `addCadPanel(...)`
 * y recibir el folder completo. La UI es agnóstica del ejemplo.
 *
 * Dependencias inyectadas (no podemos hardcodearlas porque viven en
 * el caller):
 *   - parentPane: Tweakpane Pane donde insertar el folder "✏ Herramientas CAD"
 *   - viewerElm:  para leer/mutar __settings.gridSize del viewer
 *   - drawing.*:  van.State<…> con puntos/polylines/areas/auxLines/gridTarget
 *   - hooks.setView / splitState / refreshSplit: cámara + vista doble
 *   - hooks.onRebuild: opcional, se llama cuando hay que recomputar el modelo
 */
import * as THREE from "three";
import type { State } from "vanjs-core";
import {
  buildAxisGridMesh, buildLevelMesh,
  nextAxisLabel, nextLevelLabel,
  type AxisGrid, type Level,
} from "./axisLevels";
import {
  PROVIDERS, getProvider, aiStorage, blobToBase64,
  listOllamaModels, isOllamaRunning, HEKATAN_SYSTEM_PROMPT,
  type AIImage,
} from "./aiAssistant";
import { abrirAgenteIA, montarLanzadorAgente } from "./aiAgent";

export type GridTargetVal = {
  position: [number, number, number];
  rotation: [number, number, number];
};

export interface CadPanelOptions {
  /** Tweakpane Pane (o Folder) padre donde se injertará el folder CAD. */
  parentPane: any;
  /** Si el folder CAD arranca expandido. Default true para new-blank/cad-draw. */
  expanded?: boolean;
  /** Elemento del viewer (con `__settings`) — se necesita para mutar gridSize. */
  viewerElm: HTMLElement;
  /** Van states del modelo de dibujo (puntos + polilíneas + áreas + aux). */
  drawing: {
    points: State<number[][]>;
    polylines: State<number[][]>;
    areas: State<number[]>;
    auxLines: State<number[][]>;
    gridTarget: State<GridTargetVal>;
  };
  /** Hooks al workspace para vista/cámara/rebuild. */
  hooks: {
    setView: (k: "iso" | "plan" | "elevX" | "elevY") => void;
    splitState: { enabled: boolean; secondary: number };
    refreshSplit: () => void;
    onRebuild?: () => void;
  };
}

/**
 * Aviso HONESTO: escribe en la barra de estado del CAD si existe, y si no,
 * en un `alert`. Regla de Jorge (18-sep-2026): **ningún control puede decir
 * que hizo algo sin comprobar que lo hizo** — antes «📋 Copiar comandos a CLI»
 * avisaba «Comandos copiados» aunque hubiera copiado la cadena vacía.
 */
function avisarCad(msg: string, forzarAlert = false): void {
  const el = document.getElementById("hk-cad-status");
  if (el && !forzarAlert) {
    el.textContent = msg;
    (window as any).__hekatanCadStatusText = msg;
    try { (window as any).__hekatanRefreshStatus?.(); } catch { /* no-op */ }
    return;
  }
  alert(msg);
}

export function addCadPanel(opts: CadPanelOptions): { fCad: any } {
  const { parentPane, expanded = true, viewerElm, drawing, hooks } = opts;
  const fCad = parentPane.addFolder({ title: "✏ Herramientas CAD", expanded });

  const proxyTool = { v: "node" };
  const toolInstructions: Record<string, string> = {
    // ⚠️ `select` estaba DOS veces en este objeto (aquí y al final): la segunda
    // pisaba a la primera y el compilador avisaba en cada arranque. Se deja una
    // sola, la que explica además que sin herramienta activa no se crean nodos.
    select:   "🖱 Seleccionar — click sobre un elemento. Sin herramienta activa no se crean nodos.",
    node:     "● Nodo — click crea nodo. Tipear: 5,3,2 (abs) | @1,0,0 (rel) | Enter",
    line:     "／ Línea — click 2 puntos. Tipear: 5 (DDE) | 5,3,2 (abs) | @5,3,2 (rel) | @5<45 (polar) | @5<45<30 (esférico) | Enter",
    polyline: "⌒ Polilínea — click sucesivos. Tipear: 5 | 5,3 | @5,3 | @5<45. Right-click para terminar.",
    area:     "▭ Área — 4 clicks (CCW). Tipear: x,y o @dx,dy o @L<ang. Enter para confirmar coord.",
    col:      "▌ Columna 3D — tipeá altura (ej: 3) + Enter, después 1 click en la base.",
    wall:     "▥ Pared Q4 3D — tipeá altura + Enter, después 2 clicks. Crea shell Q4 vertical.",
    circle:   "○ Círculo — click 1=centro, click 2=radio. Tipear radio: 5 + Enter (en vez del 2do click).",
    arc:      "⌒ Arco (3 ptos) — click 1=inicio, 2=medio, 3=fin.",
    parabola: "∪ Parábola — 3 clics en el plano de la vista; pasa por los tres (eje vertical). Tramos: «Segmentos arc/círc».",
    cubica:   "∿ Cúbica — 4 clics en el plano de la vista; el polinomio de 3er grado que pasa por los cuatro.",
    loft:     "⟲ Barrido en alzado — seleccioná el contorno de planta (polilínea cerrada) y el perfil de alzado; 1 clic en el centro de la planta → la piel en paños Q4 (Allianz Arena).",
    revolve:  "⟳ Revolución — seleccioná antes el meridiano (segmentos); 1 clic en un punto del eje vertical Z y gira en «Sectores (revolución)» tramos → paños Q4 (cúpula).",
    rect:     "▭ Rectángulo — click 2 esquinas. Tipear @5,3 para esquina opuesta relativa.",
    aux:      "┊ Línea auxiliar — referencia visual (no genera FEM). Mismo input que línea.",
    auxp:     "✦ Punto auxiliar — 1 click crea un punto cyan (no genera nodo FEM, sirve para OSnap).",
    extend:   "↦ Alargar — clic en el contorno, luego en la línea a alargar (cerca del extremo).",
    divide:   "⫶ Dividir — clic en la barra (el extremo más cercano al clic es el de referencia) y teclea 2,3,4 (longitudes de los tramos) · 4 (partes iguales) · «s» pegada al final (2,3s) = simétrico. Pone un nudo en cada corte.",
    chaflan:  "▱ Losa con chaflanes — click 2 esquinas. Radio en slider 'Chaflán r'.",
    "delete": "🗑 Borrar — hover sobre línea/área (se resalta en rojo) + click para eliminar.",
    ifcface: "▦ Área desde cara del IFC — pasá el cursor por una cara (se ilumina en cian; naranja = curva) y hacé clic. La malla va donde diga «Malla del área IFC».",
    ifcline: "⟋ Copiar línea del IFC — acercá el cursor a un borde o al perfil del corte (se ilumina en azul) y hacé clic.",
  };
  const setActiveTool = (tool: string) => {
    proxyTool.v = tool;
    try { (window as any).__hekatanCadState?.setTool?.(tool); } catch {}
    try { (window as any).__hekatanCadResetPending?.(); } catch {}
    // Window/crossing rect-drag selection: opt-in. Sólo activa si el
    // usuario hace click EXPLÍCITO en "🖱 Seleccionar". El estado
    // default `tool: "select"` (de cadDrawTypes.emptyState) NO la
    // activa — sino cualquier touch-drag en móvil dibuja un rectángulo
    // verde en lugar de orbitar la cámara.
    (window as any).__hekatanRectSelectExplicit = (tool === "select");
    const instr = toolInstructions[tool] ?? `Tool ${tool} activo`;
    const statusEl = document.getElementById("hk-cad-status");
    if (statusEl) {
      statusEl.textContent = instr;
      (window as any).__hekatanCadStatusText = instr;
      (window as any).__hekatanRefreshStatus?.();
    }
    console.log(`[CAD] Tool activo: ${tool} — ${instr}`);
  };
  // ── Las herramientas, AGRUPADAS por lo que hacen ───────────────────────────
  // Antes eran 19 botones sueltos colgando de "Herramientas CAD", y debajo
  // seguian los sliders de snap, las carpetas de planos, ejes, niveles y
  // seleccion: una lista plana que no cabia en la pantalla, con "▭ Área
  // rectangular" y "▭ Rectángulo" a diez botones de distancia aunque hagan
  // cosas distintas. Cuatro cajones, y solo el primero abierto: lo que se usa
  // el 90 % del tiempo (nudo, linea, polilinea) queda a un clic, y lo demas
  // esta donde uno lo va a buscar.
  const fDib = fCad.addFolder({ title: "✏ Dibujar", expanded: true });
  fDib.addButton({ title: "● Nodo" }).on("click", () => setActiveTool("node"));
  fDib.addButton({ title: "／ Línea (frame)" }).on("click", () => setActiveTool("line"));
  fDib.addButton({ title: "⌒ Polilínea" }).on("click", () => setActiveTool("polyline"));
  fDib.addButton({ title: "▭ Rectángulo" }).on("click", () => setActiveTool("rect"));
  fDib.addButton({ title: "○ Círculo" }).on("click", () => setActiveTool("circle"));
  fDib.addButton({ title: "⌒ Arco (3 ptos)" }).on("click", () => setActiveTool("arc"));
  fDib.addButton({ title: "⌒ Arco (2 ptos + altura)" }).on("click", () => setActiveTool("arc2h"));
  // Curvas por puntos (Jorge, 13-sep-2026: «una parábola, una parábola de 3er grado,
  // todo con el mouse»): el polinomio que pasa por los clics, en N tramos rectos.
  fDib.addButton({ title: "∪ Parábola (3 ptos)" }).on("click", () => setActiveTool("parabola"));
  fDib.addButton({ title: "∿ Cúbica (4 ptos)" }).on("click", () => setActiveTool("cubica"));
  // «Elegir líneas» de Revit: la línea del IFC (borde o perfil del corte) se
  // ilumina al pasar el cursor y un clic la copia como barras discretizadas.
  fDib.addButton({ title: "⟋ Copiar línea del IFC (elegir líneas)" }).on("click", () => setActiveTool("ifcline"));
  fDib.addButton({ title: "┊ Línea auxiliar" }).on("click", () => setActiveTool("aux"));
  fDib.addButton({ title: "✦ Punto auxiliar" }).on("click", () => setActiveTool("auxp"));
  fDib.addButton({ title: "📏 Medir / acotar (regla)" }).on("click", () => setActiveTool("medir"));

  const fArea = fCad.addFolder({ title: "▦ Áreas (shells)", expanded: false });
  fArea.addButton({ title: "▦ Área 4-clics (shell Q4)" }).on("click", () => setActiveTool("area"));
  fArea.addButton({ title: "▭ Área rectangular (2 clics)" }).on("click", () => setActiveTool("rectarea"));
  fArea.addButton({ title: "⬡ Área libre (polígono → malla)" }).on("click", () => setActiveTool("polyarea"));
  fArea.addButton({ title: "▦ Rellenar área (clic dentro de 4 barras)" }).on("click", () => setActiveTool("fillarea"));
  // Cúpula: el meridiano seleccionado (dibujado con Arco en el alzado) girado
  // alrededor del eje Z que pasa por el punto que se clica.
  const proxyRev = { sectores: 16 };
  (window as any).__hekatanRevSectores = 16;
  fArea.addBinding(proxyRev, "sectores", { min: 4, max: 64, step: 2, label: "Sectores (revolución)" }).on("change", (ev: any) => { (window as any).__hekatanRevSectores = ev.value; });
  fArea.addButton({ title: "⟳ Revolución de la selección (cúpula, 1 clic = eje)" }).on("click", () => setActiveTool("revolve"));
  // Allianz Arena: contorno de planta (rectángulo redondeado) + perfil de alzado
  // (la panza) seleccionados → la piel en paños Q4.
  fArea.addButton({ title: "⟲ Barrido en alzado (contorno × perfil, 1 clic = eje)" }).on("click", () => setActiveTool("loft"));
  fArea.addButton({ title: "▦▦ Llenar TODAS las celdas cerradas" }).on("click", () => {
    // `__hekatanCadUpdateStatus` NO existe en el workspace (medido 18-sep-2026):
    // el botón trabajaba en silencio y parecía muerto. Ahora informa de verdad,
    // incluido el caso «no había ninguna celda cerrada».
    const n = (window as any).__hekatanFillClosedAreas?.() ?? 0;
    avisarCad(n > 0
      ? `▦▦ ${n} área(s) creada(s) en las celdas cerradas.`
      : "▦▦ No se creó ninguna: no hay celdas cerradas por 4 barras en el dibujo.");
  });
  fArea.addButton({ title: "▱ Losa con chaflanes (rect + arcos)" }).on("click", () => setActiveTool("chaflan"));
  // Cara del IFC de fondo → área (la cara se ilumina al pasar el cursor).
  fArea.addButton({ title: "▦ Área desde cara del IFC (se ilumina)" }).on("click", () => setActiveTool("ifcface"));
  // Punto de inserción del área, como ETABS: en un e2k REAL (Mesa torsiónT.e2k)
  // ETABS escribe `AREAASSIGN … CARDINALPOINT "TOP" TRANSFORMSTIFFNESSFOROFFSETS
  // "No"`: la losa se dibuja por su cara SUPERIOR (el nivel de piso), el espesor
  // cuelga hacia abajo, y la malla de ANÁLISIS se queda en el plano dibujado (no
  // hay brazos rígidos al plano medio). Así la losa y la viga (CARDINALPT 8, top
  // center) comparten nudo en el nivel. Defecto aquí: SUPERIOR = la cara tocada.
  const proxyCara = { pos: "auto" };
  (window as any).__hekatanIfcCaraPos = "auto";
  fArea.addBinding(proxyCara, "pos", { label: "Punto de inserción (ETABS)", options: { "Automático: hormigón TOP / acero BOTTOM / muro MIDDLE": "auto", "Superior: cara tocada (TOP)": "exterior", "Medio: plano medio (t/2)": "media", "Inferior: cara de atrás": "interior" } }).on("change", (ev: any) => { (window as any).__hekatanIfcCaraPos = ev.value; });

  const f3D = fCad.addFolder({ title: "🧊 En 3D", expanded: false });
  f3D.addButton({ title: "▌ Columna 3D (1 click + altura)" }).on("click", () => setActiveTool("col"));
  f3D.addButton({ title: "▥ Pared Q4 3D (2 clicks + altura)" }).on("click", () => setActiveTool("wall"));
  f3D.addButton({ title: "◣ Plano inclinado (3 puntos)" }).on("click", () => setActiveTool("plane3"));
  // OJO: este NO es el "Plano XY (planta)" de la carpeta Plano de trabajo. Este
  // solo endereza el plano de dibujo; aquel ademas pone la camara en planta.
  // Con los dos empezando por "Plano XY" se agarraba uno creyendo el otro.
  f3D.addButton({ title: "⬛ Enderezar plano a XY (sin mover camara)" }).on("click", () => (window as any).__hekatanResetPlaneXY?.());

  // ── 🧊 BLOQUE DE SUELO (sólidos) — el «Solid Models › Block» de SAP2000, SOLO con botones y cotas
  // editables (24-nov-2026, Jorge). Escribe las órdenes `bloque`/`bloquecarga`/`bloquepunto`/`bloqueviga`
  // del .heks y las corre por cli-modeler. Cambiar una cota regenera el bloque; «Calcular» lo resuelve.
  // Por defecto: el ejemplo del libro de Serquén («El SAP2000 aplicado al suelo»), tonf y m.
  const B: any = ((window as any).__hekatanBloque ??= {
    LX: 20, LY: 20, H: 10, nx: 40, ny: 40, nz: 20, E: 2000, nu: 0.42, incomp: true,
    base: "fijo", lados: "articulado",
    q: 10, qx: 5, qy: 3, P: 100, vigas: false, lv: 10, w: 1, xN: 3,
  });
  // el panel se rehace al pasar a cli-modeler: la carpeta recuerda si estaba abierta
  const fBlk = fCad.addFolder({ title: "🧊 Bloque de suelo (sólidos, como SAP2000)", expanded: !!(window as any).__hekatanBloqueAbierto });
  fBlk.on("fold", (ev: any) => { (window as any).__hekatanBloqueAbierto = ev.expanded; });
  const guion = (calcular: boolean) => {
    const x0 = -B.LX / 2, y0 = -B.LY / 2;
    const L = [
      "# Bloque de suelo (panel 🧊): el ejemplo de Serquén, «El SAP2000 aplicado al suelo»",
      "comportamiento sap2000", `incompatible ${B.incomp ? 1 : 0}`,
      `bloque S ${x0} ${y0} 0 ${B.LX} ${B.LY} ${B.H} ${B.nx} ${B.ny} ${B.nz} ${B.E} ${B.nu} 0 base=${B.base} lados=${B.lados}`,
    ];
    if (B.q) L.push(`bloquecarga S ${-B.qx / 2} ${-B.qy / 2} ${B.qx / 2} ${B.qy / 2} ${B.q} RECTANGULAR`);
    if (B.P) L.push(`bloquepunto S 0 0 ${B.P} PUNTUAL`);
    if (B.vigas && B.lv > 0) {
      // perfil FSEC1 de SAP2000 (A992), en tonf y m: E A I22 I33 J nu As2 As3
      const s = "20389019.158 0.0042645076 3.301257173e-06 6.57241747e-05 9.651176781e-08 0.3 0.00193548 0.00204300667";
      const a = B.lv / 2;
      for (const [x1, y1, x2, y2] of [[-a, -a, a, -a], [a, -a, a, a], [a, a, -a, a], [-a, a, -a, -a]])
        L.push(`bloqueviga S ${x1} ${y1} ${x2} ${y2} ${s} ${B.w} LINEAL`);
    }
    const pats = [B.q ? "RECTANGULAR 1" : "", B.P ? "PUNTUAL 1" : "", B.vigas ? "LINEAL 1" : ""].filter(Boolean);
    if (pats.length > 1) L.push(`combo COMB1 ${pats.map((p) => p.split(" ")[0] + " 1").join(" ")}`);
    if (B.q && B.xN && B.xN !== 1) L.push(`combo RECT_x${B.xN} RECTANGULAR ${B.xN}`);
    if (calcular) L.push("solve");
    const w = window as any;
    w.__hekatanCliScript = L.join("\n") + "\n";
    if (w.__hekatanExample?.() === "cli-modeler") w.__hekatanRebuild?.();
    else w.__hekatanLoadExampleById?.("cli-modeler");
    if (calcular) setTimeout(() => w.__hekatanAbrirResultados?.(), 400);
    const nGdl = 3 * (B.nx + 1) * (B.ny + 1) * (B.nz + 1);
    avisarCad(`🧊 Bloque ${B.LX}×${B.LY}×${B.H} m, ${B.nx * B.ny * B.nz} sólidos, ${nGdl} GDL` + (calcular ? " — calculado" : " — pulsa ▶ Calcular"));
  };
  let blkTimer: any = null;
  const regenerar = () => { clearTimeout(blkTimer); blkTimer = setTimeout(() => guion(false), 350); };
  const fDim = fBlk.addFolder({ title: "Cotas (m) y divisiones", expanded: true });
  const cotaDim = (k: string, label: string, o: any = {}) => fDim.addBinding(B, k, { label, ...o }).on("change", regenerar);
  cotaDim("LX", "Largo X", { min: 0.5, step: 0.5 }); cotaDim("LY", "Ancho Y", { min: 0.5, step: 0.5 }); cotaDim("H", "Alto Z", { min: 0.5, step: 0.5 });
  cotaDim("nx", "Divisiones X", { min: 1, step: 1 }); cotaDim("ny", "Divisiones Y", { min: 1, step: 1 }); cotaDim("nz", "Divisiones Z", { min: 1, step: 1 });
  const fMat = fBlk.addFolder({ title: "Suelo y apoyos", expanded: false });
  fMat.addBinding(B, "E", { label: "E (tonf/m²)", min: 1 }).on("change", regenerar);
  fMat.addBinding(B, "nu", { label: "ν", min: 0, max: 0.499, step: 0.01 }).on("change", regenerar);
  fMat.addBinding(B, "incomp", { label: "Modos incompatibles (SAP)" }).on("change", regenerar);
  fMat.addBinding(B, "base", { label: "Base", options: { "Fija": "fijo", "Libre": "libre" } }).on("change", regenerar);
  fMat.addBinding(B, "lados", { label: "Caras laterales", options: { "Articuladas (libro)": "articulado", "Rodillos (geotecnia)": "rodillo", "Libres": "libre" } }).on("change", regenerar);
  const fCar = fBlk.addFolder({ title: "Cargas", expanded: false });
  fCar.addBinding(B, "q", { label: "Presión q (tonf/m²)", min: 0 }).on("change", regenerar);
  fCar.addBinding(B, "qx", { label: "Área cargada X (m)", min: 0 }).on("change", regenerar);
  fCar.addBinding(B, "qy", { label: "Área cargada Y (m)", min: 0 }).on("change", regenerar);
  fCar.addBinding(B, "P", { label: "Puntual P (tonf)", min: 0 }).on("change", regenerar);
  fCar.addBinding(B, "vigas", { label: "Cuadrado de vigas (LINEAL)" }).on("change", regenerar);
  fCar.addBinding(B, "lv", { label: "Lado del cuadrado (m)", min: 0 }).on("change", regenerar);
  fCar.addBinding(B, "w", { label: "w lineal (tonf/m)", min: 0 }).on("change", regenerar);
  fCar.addBinding(B, "xN", { label: "Combo q × (sobrecarga)", min: 1, step: 0.5 }).on("change", regenerar);
  fBlk.addButton({ title: "🧊 Crear / actualizar bloque" }).on("click", () => guion(false));
  fBlk.addButton({ title: "▶ Calcular bloque" }).on("click", () => guion(true));

  const fMod = fCad.addFolder({ title: "✂ Modificar", expanded: false });
  fMod.addButton({ title: "🖱 Seleccionar" }).on("click", () => setActiveTool("select"));
  fMod.addButton({ title: "↦ Alargar hasta un contorno" }).on("click", () => setActiveTool("extend"));
  fMod.addButton({ title: "⫶ Dividir (nodos: 2,3,4 · n · 2,3s)" }).on("click", () => setActiveTool("divide"));
  fMod.addButton({ title: "📏 Cotas auto (activar / apagar)" }).on("click", () => { const w = window as any; w.__hekatanCotasAuto = w.__hekatanCotasAuto === false; w.__hekatanCotasRefrescar?.(); });
  fMod.addButton({ title: "🗑 Borrar (hover + click)" }).on("click", () => setActiveTool("delete"));

  // ── PRECISION: todo lo que decide DONDE cae el clic, en un solo sitio ──────
  // ORTO, OSNAP y los tres snaps estaban repartidos entre dos carpetas y cuatro
  // sliders sueltos al final del panel. Son lo mismo —como se pone un punto
  // exacto— y a escala de plano un pixel puede ser medio centimetro.
  const fPrec = fCad.addFolder({ title: "🎯 Precisión (snap, orto, osnap)", expanded: false });

  // ── Modos de dibujo (ORTO/POLAR/segs) ──
  const fModes = fPrec.addFolder({ title: "Modos de dibujo", expanded: true });
  // 26-sep-2026: estas dos casillas escribían `__hekatanOrtho` / `__hekatanPolar`, que NADIE lee
  // (el dibujo lee `__hekatanOrthoMode` y `__hekatanPolarTrack`): marcarlas no hacía nada y
  // mostraban «ORTO apagado» con ORTO encendido. Ahora mandan el mismo estado que F8/F10 y los
  // botones de la barra, y se ponen al día cuando se cambia desde otro sitio.
  const proxyModes = { ortho: !!(window as any).__hekatanOrthoMode, polar: (window as any).__hekatanPolarTrack !== false, segs: 12, aux: false };
  const bOrto = fModes.addBinding(proxyModes, "ortho", { label: "ORTO (F8)" }).on("change", (ev: any) => {
    if (!!ev.value !== !!(window as any).__hekatanOrthoMode) (window as any).__hekatanToggleOrtho?.();
  });
  const bPolar = fModes.addBinding(proxyModes, "polar", { label: "POLAR (F10)" }).on("change", (ev: any) => {
    if (!!ev.value !== ((window as any).__hekatanPolarTrack !== false)) (window as any).__hekatanTogglePolar?.();
  });
  setInterval(() => {
    const o = !!(window as any).__hekatanOrthoMode, pl = (window as any).__hekatanPolarTrack !== false;
    if (proxyModes.ortho !== o) { proxyModes.ortho = o; try { bOrto.refresh(); } catch {} }
    if (proxyModes.polar !== pl) { proxyModes.polar = pl; try { bPolar.refresh(); } catch {} }
  }, 400);
  // Jorge, 13-sep-2026: «necesitamos crear líneas auxiliares que luego se borran».
  // Con esto Arco/Círculo/Parábola/Cúbica/Losa con chaflanes salen como líneas
  // auxiliares (cian): son la guía de la Revolución o el Barrido, que las borran al
  // terminar. Apagado, salen como barras (frames), como siempre.
  (window as any).__hekatanCurvasAux = false;
  fModes.addBinding(proxyModes, "aux", { label: "Curvas como guía auxiliar (se borran al usarlas)" }).on("change", (ev: any) => {
    (window as any).__hekatanCurvasAux = !!ev.value;
  });
  fModes.addBinding(proxyModes, "segs", { min: 4, max: 64, step: 1, label: "Segmentos arc/círc" }).on("change", (ev: any) => {
    (window as any).__hekatanArcSegs = ev.value;
  });
  // Cómo se reparten los tramos del arco: a ángulo igual (cuerdas iguales) o a
  // saltos iguales de X, Y o Z — como parte los arcos el EDB de la capilla
  // (Δx constante) y como divide Dynamo. ETABS no admite curvas: el arco SIEMPRE
  // sale como tramos rectos, y aquí se elige la regla.
  const proxyArco = { reparto: "angulo" };
  fModes.addBinding(proxyArco, "reparto", {
    label: "Reparto del arco",
    options: { "Ángulo igual (cuerdas)": "angulo", "X igual": "x", "Y igual": "y", "Z igual": "z" },
  }).on("change", (ev: any) => { (window as any).__hekatanArcModo = ev.value; });
  // La referencia IFC de fondo (📄 Archivo nuevo › 🏛 Referencia IFC) se puede
  // tocar con la mirilla: cara del objeto o su eje (entrada/salida del rayo).
  const proxyRef = { ifc: true, bordes: true };
  fModes.addBinding(proxyRef, "ifc", { label: "Enganchar a la referencia IFC" }).on("change", (ev: any) => {
    (window as any).__hekatanRefIfcSnap = !!ev.value;
  });
  fModes.addBinding(proxyRef, "bordes", { label: "Ver bordes del IFC" }).on("change", (ev: any) => {
    (window as any).__hekatanRefIfcBordes = !!ev.value;
    try { (window as any).__hekatanRefIfcBordesRefrescar?.(); } catch {}
  });
  const proxyChaflan = { r: 1.0 };
  fModes.addBinding(proxyChaflan, "r", { min: 0.1, max: 5, step: 0.1, label: "Chaflán r (m)" }).on("change", (ev: any) => {
    (window as any).__hekatanChaflanR = ev.value;
  });
  (window as any).__hekatanChaflanR = 1.0;

  // ── Object Snap (OSNAP) — estilo AutoCAD ──
  const fOsnap = fPrec.addFolder({ title: "Object Snap (OSNAP)", expanded: false });
  const osnapState = (window as any).__hekatanOsnap ?? {
    end: true, mid: true, node: true, cen: true,
    per: false, nea: false, int: false,
  };
  (window as any).__hekatanOsnap = osnapState;
  fOsnap.addBinding(osnapState, "end",  { label: "🔴 Endpoint" });
  fOsnap.addBinding(osnapState, "mid",  { label: "🟡 Midpoint" });
  fOsnap.addBinding(osnapState, "node", { label: "🔵 Node" });
  fOsnap.addBinding(osnapState, "cen",  { label: "🟢 Center" });
  fOsnap.addBinding(osnapState, "per",  { label: "🟣 Perpendicular" });
  fOsnap.addBinding(osnapState, "nea",  { label: "🌸 Nearest" });
  fOsnap.addBinding(osnapState, "int",  { label: "🟠 Intersection" });

  // ── Plano de trabajo + vistas + planos de referencia ──
  const fPlane = fCad.addFolder({ title: "📐 Plano de trabajo", expanded: true });
  const proxyPlane = { workZ: 0 };
  // ── Marcador del PUNTO DE REFERENCIA ──────────────────────────────────────
  //
  // Una cruz de tres brazos (X rojo, Y verde, Z azul) sobre el punto que ancla
  // el plano de trabajo, con el tamaño medido en pantalla para que se vea
  // igual de cerca que de lejos. Sin esto, cambiar de plano es a ciegas: el
  // programa sabía por dónde cortaba y no lo enseñaba en ninguna parte.
  const refGroup = new THREE.Group();
  refGroup.name = "punto-referencia";
  refGroup.visible = false;
  const mkBrazo = (dir: [number, number, number], color: number) => {
    const g = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(...dir),
    ]);
    return new THREE.Line(g, new THREE.LineBasicMaterial({
      color, transparent: true, opacity: 0.95, depthTest: false,
    }));
  };
  // ── Rotulo del plano de trabajo, PEGADO al punto de referencia ───────────
  // «¿Qué es eso, una plataforma vertical?» — es el grid del plano de trabajo
  // puesto de canto, o sea la pared donde van a caer los clics. Sin un rotulo
  // es un panel enorme que aparece sin explicacion. Ahora dice lo que es y por
  // donde corta.
  const rotulo = new THREE.Sprite(new THREE.SpriteMaterial({
    depthTest: false, sizeAttenuation: false,
  }));
  // 0.09 = 9 % del alto del viewport, ~90 px de ancho. Con 0.17 el rotulo salia
  // de 400 px y tapaba media pantalla — el mismo error de escala que ya habian
  // dado las etiquetas de nivel. Se ve en cli/shots/ctl_ribbon/frame_09.png.
  rotulo.scale.set(0.09, 0.015, 1);
  const pintarRotulo = (txt: string) => {
    const c = document.createElement("canvas");
    c.width = 512; c.height = 84;
    const x = c.getContext("2d")!;
    x.fillStyle = "rgba(15,23,42,0.94)";
    x.fillRect(0, 0, 512, 84);
    x.strokeStyle = "#fbbf24"; x.lineWidth = 4; x.strokeRect(2, 2, 508, 80);
    x.fillStyle = "#fbbf24";
    x.font = "bold 34px Consolas, monospace";
    x.textAlign = "center"; x.textBaseline = "middle";
    x.fillText(txt, 256, 46);
    const t = new THREE.CanvasTexture(c);
    t.minFilter = THREE.LinearFilter;
    (rotulo.material as THREE.SpriteMaterial).map?.dispose();
    (rotulo.material as THREE.SpriteMaterial).map = t;
    (rotulo.material as THREE.SpriteMaterial).needsUpdate = true;
  };

  const brazoX = mkBrazo([1, 0, 0], 0xff5566);
  const brazoY = mkBrazo([0, 1, 0], 0x4ade80);
  const brazoZ = mkBrazo([0, 0, 1], 0x60a5fa);
  refGroup.add(brazoX, brazoY, brazoZ, rotulo);
  refGroup.renderOrder = 999;
  /** Coloca el marcador y ajusta su tamaño a la escala del modelo. */
  const marcarRef = (kind: "xy" | "xz" | "yz", p: [number, number, number]) => {
    // Acceso directo al ctx, sin pasar por los helpers `getScene`/`getRender`:
    // se declaran mas abajo con `const` y esto correria en su zona muerta.
    const ctx = (viewerElm as any).__ctx;
    const sc = ctx?.scene as THREE.Scene | undefined;
    if (!sc) return;
    if (!refGroup.parent) sc.add(refGroup);
    refGroup.position.set(p[0], p[1], p[2]);
    // Modo Revit: el nivel activo ya está en el navegador; el rótulo «PLANTA Z = …» aquí decía la cota
    // del último punto, no la del nivel (Z = 0.00 con el plano en 3), y confundía.
    refGroup.visible = !document.body.classList.contains("hk-revit-on");
    // Los brazos miden ~1/12 del grid: bastante para verse, poco para estorbar.
    const gs = ((viewerElm as any).__settings?.gridSize?.rawVal ?? 30) / 12;
    refGroup.scale.set(gs, gs, gs);
    // Se resalta el brazo NORMAL al plano: es el que dice por dónde corta.
    brazoX.visible = true; brazoY.visible = true; brazoZ.visible = true;
    // El rotulo dice QUE plano es y POR DONDE corta, que es la pregunta.
    const txt = kind === "xy" ? `PLANTA  Z = ${p[2].toFixed(2)}`
              : kind === "xz" ? `ALZADO X-Z  Y = ${p[1].toFixed(2)}`
              :                 `ALZADO Y-Z  X = ${p[0].toFixed(2)}`;
    pintarRotulo(txt);
    // Justo encima del punto, en unidades del grupo (que va escalado).
    rotulo.position.set(0, 0, 1.35);
    // En perspectiva (iso) el marcador del plano sobra: se quedaba flotando sobre la
    // cercha en el 3D del Tutorial 9 aunque la cinta lo escondía (setView es asíncrono).
    const enRevit = () => document.body.classList.contains("hk-revit-on");
    refGroup.visible = !(ctx?.camera as any)?.isPerspectiveCamera && !enRevit();
    // 26-sep-2026: al pulsar «Plano XZ» desde el 3D la cámara aún es perspectiva en este instante
    // (setView es asíncrono) y el marcador quedaba OCULTO para siempre, ya con la vista de alzado
    // puesta: la barra decía «pasa por Y = 15» y en el lienzo no había nada (lo cazó ctl_ribbon).
    // Se vuelve a mirar cuando la cámara ya cambió; si sigue en perspectiva, sigue oculto.
    setTimeout(() => {
      const c2 = (viewerElm as any).__ctx?.camera as any;
      if ((window as any).__hekatanPlanoRef !== kind) return;      // ya se cambió de plano
      refGroup.visible = !c2?.isPerspectiveCamera && !enRevit();
      try { (viewerElm as any).__ctx?.render?.(); } catch {}
    }, 700);
    (window as any).__hekatanPuntoRef = p;
    (window as any).__hekatanPlanoRef = kind;
    ctx?.render?.();
  };
  (window as any).__hekatanMarcarRef = marcarRef;
  // Ocultar el marcador del plano («ALZADO X-Z Y = …»): lo llama la cinta al ir a 3D.
  (window as any).__hekatanOcultarRef = () => { refGroup.visible = false; try { (viewerElm as any).__ctx?.render?.(); } catch {} };

  /**
   * El PUNTO DE REFERENCIA: el último punto dibujado, o el origen si no hay
   * nada. Es lo que ancla el plano de trabajo.
   */
  const puntoRef = (): [number, number, number] => {
    const pts = (drawing.points.rawVal ?? []) as [number, number, number][];
    const p = pts[pts.length - 1];
    if (!p) return [0, 0, 0];
    // ⚠️ …salvo que ese último punto sea un DESCUELGUE. En isométrica el rayo del
    // ratón llega al plano de trabajo casi rasante: unos píxeles valen decenas de
    // metros, y un clic perdido deja un punto lejísimos que no se ve porque queda
    // fuera de cuadro. Si ese punto ancla el alzado, te pone a dibujar donde no hay
    // nada. Medido en el deploy el 17-sep-2026: 24 puntos, los dos últimos en
    // Y = 101.45, y el rótulo anunciando «ALZADO X-Z  Y = 101.45» con el modelo
    // entero en Y = 0. Los clics de la cercha curva se perdían por esto.
    //
    // Se compara contra los DEMÁS puntos: si el último se sale de lo que abarcan
    // por más de una rejilla, no es «donde me quedé», es un accidente → al origen.
    const resto = pts.slice(0, -1);
    if (!resto.length) return [p[0], p[1], p[2]];
    const g = ((viewerElm as any).__settings?.gridSize?.rawVal ?? 20) as number;
    for (let k = 0; k < 3; k++) {
      let lo = Infinity, hi = -Infinity;
      for (const q of resto) { if (q[k] < lo) lo = q[k]; if (q[k] > hi) hi = q[k]; }
      if (p[k] < lo - g || p[k] > hi + g) {
        console.warn(`[CAD] el último punto (${p.map((v) => (+v).toFixed(2))}) cae fuera ` +
                     `de lo dibujado: el plano de trabajo se ancla en el origen.`);
        return [0, 0, 0];
      }
    }
    return [p[0], p[1], p[2]];
  };

  const setPlane = (kind: "xy" | "xz" | "yz", z?: number, syncCam = true) => {
    const st = (window as any).__hekatanCadState?.get?.();
    if (st) st.workPlane = kind;
    // ── El plano se ANCLA al último punto dibujado, no al origen ────────────
    //
    // «Dibujo en el plano XY y luego en Z y no se entiende por dónde dibujar.»
    // Pasaba esto: los planos verticales se colocaban SIEMPRE en [0,0,0], o
    // sea que el alzado cortaba por y = 0. Si la planta se dibujó de y = 0 a
    // y = 15, al cambiar a alzado te ponías a dibujar en un plano que no toca
    // casi nada de lo dibujado, y sin ninguna señal de por dónde cortaba.
    //
    // Ahora el alzado frontal pasa por la Y del último punto y el lateral por
    // su X, que es lo que uno espera: "sigo desde donde estaba". La cota Z de
    // la planta se puede seguir fijando a mano con el slider.
    const r = puntoRef();
    const wz = z ?? proxyPlane.workZ;
    if (kind === "xy") {
      drawing.gridTarget.val = { position: [0, 0, wz], rotation: [Math.PI/2, 0, 0] };
    } else if (kind === "xz") {
      drawing.gridTarget.val = { position: [0, r[1], 0], rotation: [0, 0, 0] };
    } else {
      drawing.gridTarget.val = { position: [r[0], 0, 0], rotation: [0, 0, Math.PI/2] };
    }
    marcarRef(kind, kind === "xy" ? [r[0], r[1], wz] : r);
    if (syncCam) {
      if (kind === "xy") hooks.setView("plan");
      else if (kind === "xz") hooks.setView("elevX");
      else hooks.setView("elevY");
    }
  };
  // Acciones para el menú rápido del clic derecho (menuRapido.ts)
  (window as any).__hekatanAcciones = { herramienta: setActiveTool, plano: (k: "xy" | "xz" | "yz") => setPlane(k) };
  fPlane.addButton({ title: "Plano XY (planta)" }).on("click", () => setPlane("xy"));
  fPlane.addButton({ title: "Plano XZ (elevación frontal)" }).on("click", () => setPlane("xz"));
  fPlane.addButton({ title: "Plano YZ (elevación lateral)" }).on("click", () => setPlane("yz"));
  // DUPLICADOS QUITADOS (18-sep-2026, revisión de la interfaz para el vídeo 0): aquí había
  // «🧊 Vista isométrica (3D)» (= «🏗 Isométrica» de la carpeta Vista y el botón 3D del ribbon) y
  // «🔀 Vista doble (planta + iso)» (= «Vista doble (split) › Activar»). Un mando por función.
  // Lo que hacían de más se reparte: Vista › Isométrica esconde el marcador del plano
  // (`__hekatanOcultarRef`, como ya hace el ribbon) y `Activar` pone la planta como plano de
  // trabajo al encender, a través de `__hekatanSetPlane`.
  (window as any).__hekatanSetPlane = setPlane;
  // PLANO DE TRABAJO a una cota dada SIN mover la cámara (para dibujar en la isométrica, como el
  // plano de trabajo de Revit/AutoCAD): xy a z = cota · xz a y = cota · yz a x = cota. El clic
  // del ratón cae en ese plano; los ejes rojo/verde/azul y las flechas siguen sirviendo para salir de él.
  (window as any).__hekatanPlanoTrabajo = (kind: "xy" | "xz" | "yz", cota: number) => {
    const c = Number(cota) || 0;
    const st = (window as any).__hekatanCadState?.get?.();
    if (st) st.workPlane = kind;
    if (kind === "xy") {
      proxyPlane.workZ = c; if (st) st.workZ = c;
      drawing.gridTarget.val = { position: [0, 0, c], rotation: [Math.PI / 2, 0, 0] };
      marcarRef("xy", [0, 0, c]);
    } else if (kind === "xz") {
      drawing.gridTarget.val = { position: [0, c, 0], rotation: [0, 0, 0] };
      marcarRef("xz", [0, c, 0]);
    } else {
      drawing.gridTarget.val = { position: [c, 0, 0], rotation: [0, 0, Math.PI / 2] };
      marcarRef("yz", [c, 0, 0]);
    }
    try { (fPlane as any).refresh?.(); } catch { /* sin panel */ }
    return `${kind.toUpperCase()} ${kind === "xy" ? "Z" : kind === "xz" ? "Y" : "X"} = ${c}`;
  };

  // Planos de referencia horizontales (Z=0,3,6,9,12)
  // Interruptor CON LUZ: el botón dice en qué estado está. Antes el estado vivía
  // solo en esta variable y el botón se veía igual puesto que quitado.
  let refPlanesVisible = false;
  const bRefPlanes = fPlane.addButton({ title: "📐 Planos de referencia (Z=0,3,6,9,12): OFF" });
  bRefPlanes.on("click", () => {
    refPlanesVisible = !refPlanesVisible;
    if (refPlanesVisible) (window as any).__hekatanShowRefPlanes?.([0, 3, 6, 9, 12], 20, 0, 0);
    else (window as any).__hekatanHideRefPlanes?.();
    (bRefPlanes as any).title = `📐 Planos de referencia (Z=0,3,6,9,12): ${refPlanesVisible ? "ON" : "OFF"}`;
  });

  // Planos ortogonales del último punto (XY/XZ/YZ rubber band guide)
  // Default OFF. Venian encendidos, y en un lienzo vacio aparecen tres planos
  // de color atravesando la pantalla sin que nadie los haya pedido: lo primero
  // que se ve al entrar es un adorno que no se sabe que es ni como se quita.
  // Son una guia para afinar un punto — se encienden con este boton cuando
  // hagan falta.
  //
  // ⚠️ El default hay que ponerlo AQUI. En main.ts hay una copia de esta misma
  // carpeta dentro de un `if (false && currentExample)` —el bloque legacy— y
  // cambiarlo alli no hace absolutamente nada: se edito, se reconstruyo, y los
  // planos seguian saliendo.
  (window as any).__hekatanShowOrthoPlanes = false;
  let orthoPlanesVisible = false;
  fPlane.addButton({ title: "▦ Planos ref. ortogonales (XY/XZ/YZ del último pto)" }).on("click", () => {
    orthoPlanesVisible = !orthoPlanesVisible;
    const fn = (window as any).__hekatanSetOrthoPlanes;
    if (typeof fn === "function") fn(orthoPlanesVisible);
    else (window as any).__hekatanShowOrthoPlanes = orthoPlanesVisible;
    (window as any).__hekatanRefreshStatus?.();
  });

  // Tamaños visuales (orthoExt + gridSize del viewer)
  const proxySizes = { orthoExt: 8 };
  fPlane.addBinding(proxySizes, "orthoExt", {
    // min 0.1 m (antes 1) para permitir trabajar en piezas chicas (zapatas,
    // conexiones, columnas finas). step 0.1 da resolución fina en el rango bajo.
    min: 0.1, max: 50, step: 0.1, label: "Tamaño área planos ref. (m)",
  }).on("change", (ev: any) => {
    const fn = (window as any).__hekatanSetOrthoExt;
    if (typeof fn === "function") fn(ev.value);
    else (window as any).__hekatanOrthoExt = ev.value;
  });
  // «Dimensión grid» vivía aquí Y en Settings › Rejilla › Ajuste fino; esta copia era estática
  // (mostraba 10 aunque el visor tuviera otro) y no seguía al valor real. Queda solo la de Settings.

  // ── El enganche a la REJILLA viene APAGADO (9-sep-2026, decisión de Jorge) ──
  // Venía encendido con paso de 0.5 m, y eso ata cada punto a un módulo invisible:
  // se pedía ORTO y el punto caía igual en el 0.5 más próximo, así que el trazo no
  // salía recto y parecía que el ORTO no funcionaba. Ninguno de los tres programas
  // de referencia hace eso de fábrica: AutoCAD trae SNAP apagado (la rejilla es solo
  // visual), Revit no tiene módulo y engancha a puntos y alineaciones, y ETABS
  // engancha a los EJES definidos, no a un múltiplo. Lo que sujeta aquí es lo mismo:
  // las referencias a objetos (nudos, extremos, medios, intersecciones y el cruce de
  // los ejes de replanteo), el ORTO/POLAR y las coordenadas tecleadas. El botón sigue
  // ahí, y F9 lo enciende para quien lo quiera.
  // ── 26-sep-2026 (Jorge): VUELVE a encenderse, junto con ORTO. Probado contra el lienzo de
  // Hekatan LISP (LispCad.js, forzc + refent de fábrica): los mismos 4 clics daban
  // (2,3)(2,10)(18,10)(18,3) allí y (-9.673,-11.201)(-6.84,0.72)… aquí, con el pilar
  // torcido. El paso ya NO es 0.5 fijo: es la separación de la rejilla (`minorStep`),
  // que era lo que ataba los ejes a 4.60. F9 / F8 lo apagan.
  (window as any).__hekatanSnapEnabled = true;
  (window as any).__hekatanOrthoMode = true;   // sin el marco cian de pantalla: solo el estado
  const proxySnapToggle = { snapEnabled: true };
  const snapToggleBinding = fPrec.addBinding(proxySnapToggle, "snapEnabled", { label: "🧲 Grid snap (F9)" }).on("change", (ev: any) => {
    (window as any).__hekatanSnapEnabled = !!ev.value;
  });
  // ── Atajo F9 = togglear grid snap (estándar AutoCAD) ──
  // Con snap ON el cursor se PEGA al paso de grilla (0.5m) → no podés poner
  // nodos entre líneas, y a veces el punto cae sobre un nodo existente y el
  // segmento se vuelve degenerado ("no se puede dibujar"). F9 lo apaga/enciende
  // al vuelo, con cartel en pantalla. OSnap (endpoint/etc.) sigue funcionando.
  (window as any).__hekatanToggleSnap = () => {
    const next = !((window as any).__hekatanSnapEnabled !== false);
    (window as any).__hekatanSnapEnabled = next;
    proxySnapToggle.snapEnabled = next;
    try { snapToggleBinding.refresh(); } catch {}
    let toast = document.getElementById("hk-snap-toast");
    if (!toast) {
      toast = document.createElement("div");
      toast.id = "hk-snap-toast";
      toast.style.cssText = "position:fixed;top:14px;left:50%;transform:translateX(-50%);z-index:99999;padding:8px 18px;border-radius:8px;font:600 14px system-ui;color:#fff;pointer-events:none;transition:opacity .25s;box-shadow:0 4px 16px rgba(0,0,0,.4)";
      document.body.appendChild(toast);
    }
    toast.textContent = next ? "🧲 Grid snap ON — el cursor se pega a la grilla" : "🆓 Grid snap OFF — dibujo libre (cualquier punto)";
    toast.style.background = next ? "rgba(37,99,235,0.95)" : "rgba(16,185,129,0.95)";
    toast.style.opacity = "1";
    const w = window as any;
    clearTimeout(w.__hekatanSnapToastT);
    w.__hekatanSnapToastT = setTimeout(() => { if (toast) toast.style.opacity = "0"; }, 1600);
  };
  if (!(window as any).__hekatanF9Bound) {
    (window as any).__hekatanF9Bound = true;
    window.addEventListener("keydown", (e) => {
      if (e.key === "F9") { e.preventDefault(); (window as any).__hekatanToggleSnap?.(); }
    }, true);
  }
  // Selector discreto de paso de snap
  const proxySnapStep = { step: 0.5 };
  fPrec.addBinding(proxySnapStep, "step", {
    label: "Paso snap (m)",
    options: {
      "0.01 m (mm)":  0.01,
      "0.05 m (5cm)": 0.05,
      "0.10 m":       0.1,
      "0.20 m":       0.2,
      "0.25 m":       0.25,
      "0.50 m":       0.5,
      "1.00 m":       1.0,
      "2.00 m":       2.0,
      "5.00 m":       5.0,
    },
  }).on("change", (ev: any) => {
    const v = Number(ev.value);
    (window as any).__hekatanSnap2D = v;
    const st = (window as any).__hekatanCadState?.get?.();
    if (st) st.snap = v;
  });
  // Snap fino + 3D + cota Z
  const proxyCAD = { snap2D: 0.5, snap3D: 0.25, workZ: 0 };
  fPrec.addBinding(proxyCAD, "snap2D", { min: 0, max: 5, step: 0.05, label: "Snap 2D fino (m)" }).on("change", (ev: any) => {
    const st = (window as any).__hekatanCadState?.get?.();
    if (st) st.snap = ev.value;
    (window as any).__hekatanSnap2D = ev.value;
  });
  fPrec.addBinding(proxyCAD, "snap3D", { min: 0, max: 5, step: 0.05, label: "Snap 3D (m)" }).on("change", (ev: any) => {
    (window as any).__hekatanSnap3D = ev.value;
  });
  fPlane.addBinding(proxyPlane, "workZ", { min: -10, max: 50, step: 0.1, label: "Cota Z (m)" }).on("change", (ev: any) => {
    const st = (window as any).__hekatanCadState?.get?.();
    if (st) st.workZ = ev.value;
    const curPlane = ((window as any).__hekatanCadState?.get?.())?.workPlane ?? "xz";
    if (curPlane === "xy") setPlane("xy", ev.value, false);
    hooks.onRebuild?.();
  });

  // Acciones
  const fAcc = fCad.addFolder({ title: "🛠 Acciones", expanded: true });
  fAcc.addButton({ title: "📝 Script de dibujo (SCRIPT)" }).on("click", () => (window as any).__hekatanCadScript?.abrir?.());
  fAcc.addButton({ title: "⏹ Finalizar dibujo (Esc)" }).on("click", () => {
    (window as any).__hekatanFinalizeDraw?.();
    (window as any).__hekatanCadMouse?.cancel?.();
  });
  fAcc.addButton({ title: "🗑 Limpiar todo" }).on("click", () => {
    (window as any).__hekatanCadState?.reset?.();
    drawing.points.val = [];
    drawing.polylines.val = [[]];
    drawing.areas.val = [];
    drawing.auxLines.val = [];
    hooks.onRebuild?.();
  });
  // 📋 Copiar los comandos del dibujo. Tres comprobaciones ANTES de decir que
  // se copió: (1) que haya texto, (2) que el navegador tenga portapapeles
  // (sin https no lo hay), (3) que la escritura no haya fallado. Y si el
  // cuadro del CLI está en pantalla, se pega ahí también — que es lo que
  // quiere decir «a CLI».
  fAcc.addButton({ title: "📋 Copiar comandos a CLI" }).on("click", async () => {
    const script = String((window as any).__hekatanCliScript ?? "").trim();
    if (!script) {
      avisarCad("📋 No hay comandos que copiar — dibujá algo primero (el dibujo se va escribiendo solo).");
      return;
    }
    const nLineas = script.split("\n").filter(l => l.trim()).length;
    // El textarea del CLI del workspace, si está montado
    const ta = document.querySelector("#hk-pane-host textarea") as HTMLTextAreaElement | null;
    if (ta) ta.value = script;
    try {
      if (!navigator.clipboard?.writeText) throw new Error("sin portapapeles");
      await navigator.clipboard.writeText(script);
      avisarCad(`📋 ${nLineas} comando(s) copiados al portapapeles${ta ? " y pegados en el cuadro CLI" : ""}.`);
    } catch {
      avisarCad(ta
        ? `📋 ${nLineas} comando(s) pegados en el cuadro CLI (el portapapeles no está disponible en esta página).`
        : "📋 No se pudo copiar: el navegador no da acceso al portapapeles aquí (hace falta https).");
    }
  });

  // Plantas de pisos (Z=0,3,6,9,12 — atajos de cota Z común)
  const fFloors = fCad.addFolder({ title: "🏢 Plantas de pisos", expanded: false });
  [0, 3, 6, 9, 12].forEach(z => {
    fFloors.addButton({ title: `Piso a Z=${z}m` }).on("click", () => {
      drawing.gridTarget.val = { position: [0, 0, z], rotation: [Math.PI/2, 0, 0] };
      const cs = (window as any).__hekatanCadState?.get?.();
      if (cs) cs.workZ = z;
    });
  });

  // ── Ejes y Niveles estilo Revit ──
  // Grupo en la escena que contiene todos los meshes de ejes + niveles.
  // Reactivo: cuando se agregan/borran items, se re-renderiza el grupo.
  // El acceso a `scene` se hace vía el ctx del viewer.
  const fAxis = fCad.addFolder({ title: "📍 Ejes y Niveles (Revit)", expanded: false });
  const axisList: AxisGrid[] = [];
  const levelList: Level[] = [];
  (window as any).__hekatanAxisGrids = axisList;
  (window as any).__hekatanLevels = levelList;
  // Buscar la escena vía __ctx del viewerElm
  const getScene = (): THREE.Scene | null => (viewerElm as any).__ctx?.scene ?? null;
  const getRender = (): (() => void) | null => (viewerElm as any).__ctx?.render ?? null;
  const getCamera = (): THREE.Camera | null => (viewerElm as any).__ctx?.camera ?? null;
  const axisGroup = new THREE.Group();
  axisGroup.name = "axis-grids";
  const levelGroup = new THREE.Group();
  levelGroup.name = "levels";
  // ── Helper: escalar burbujas/labels según distancia de cámara ──
  // Las burbujas de ejes y los rectángulos de niveles son Sprites con
  // scale en world units. Sin re-escalar, en zoom-in se ven enormes
  // (cubrían el viewport en el demo). Ahora ajustamos su scale a una
  // fracción de la distancia cámara→sprite para mantener tamaño aparente
  // constante en pantalla (~40px). Se invoca al render y al cambiar cámara.
  //
  // ⚠️ YA NO SE RE-ESCALA A MANO. Las etiquetas se crean con
  // `sizeAttenuation: false` (axisLevels.ts), o sea con el tamaño medido en
  // PANTALLA, que es lo que hace Revit: la burbuja de un eje mide lo mismo se
  // esté mirando la planta entera o un nudo. Corregir la escala aquí, a partir
  // de la distancia de cámara, era perseguir el problema en vez de quitarlo:
  // dependía de que el hook corriera DESPUÉS de cada cambio de cámara, y tras
  // un `autoFitCamera()` no corría — las etiquetas quedaban a pantalla completa
  // y tapaban la estructura (cli/shots/ctl_ribbon/frame_08.png, y el "plano
  // cian" que se buscó durante dos builds).
  //
  // Se deja la función porque el resto la llama en varios sitios; ahora no
  // toca la escala.
  const updateAxisLabelScales = () => { /* sizeAttenuation:false lo resuelve */ };
  // Hookear al cambio de cámara (orbit/zoom) — controls del viewer.
  const ctrl = (viewerElm as any).__ctx?.controls;
  if (ctrl?.addEventListener) {
    ctrl.addEventListener("change", updateAxisLabelScales);
  }
  // Agregar a la escena cuando esté disponible
  const ensureGroupsInScene = () => {
    const scene = getScene();
    if (!scene) return false;
    if (!scene.children.includes(axisGroup)) scene.add(axisGroup);
    if (!scene.children.includes(levelGroup)) scene.add(levelGroup);
    return true;
  };
  const refreshAxisRender = () => {
    if (!ensureGroupsInScene()) return;
    while (axisGroup.children.length) {
      const c = axisGroup.children.pop()!;
      (c as any).traverse?.((o: any) => {
        o.geometry?.dispose?.(); o.material?.dispose?.();
        o.material?.map?.dispose?.();
      });
    }
    for (const ax of axisList) axisGroup.add(buildAxisGridMesh(ax));
    updateAxisLabelScales();  // tamaño constante en pantalla
    getRender()?.();
  };
  const refreshLevelRender = () => {
    if (!ensureGroupsInScene()) return;
    while (levelGroup.children.length) {
      const c = levelGroup.children.pop()!;
      (c as any).traverse?.((o: any) => {
        o.geometry?.dispose?.(); o.material?.dispose?.();
        o.material?.map?.dispose?.();
      });
    }
    // El ancho de la línea de nivel se saca de los EJES, no de un 20 fijo: la
    // cota de niveles tiene que abarcar la planta que hay, ni quedarse corta ni
    // irse veinte metros fuera de la pantalla (las etiquetas acababan detrás
    // del panel de Settings).
    let x0 = Infinity, x1 = -Infinity;
    for (const a of axisList) {
      x0 = Math.min(x0, a.start[0], a.end[0]);
      x1 = Math.max(x1, a.start[0], a.end[0]);
    }
    if (!isFinite(x0) || x1 - x0 < 1) { x0 = 0; x1 = 12; }
    for (const lv of levelList) levelGroup.add(buildLevelMesh(lv, [x0, x1]));
    updateAxisLabelScales();
    getRender()?.();
  };
  // ── Tools "axis" — activan modo dibujo de eje (2 clicks: inicio y fin) ──
  // axisLetter = numera con letras A,B,C... (típico para ejes verticales en
  // planta). axisNumber = numera con 1,2,3... (típico para ejes horizontales).
  // Estado: window.__hekatanAxisDraw guarda { mode, pendingStart } durante
  // el flujo. drawing.ts intercepta clicks cuando este flag está activo.
  (window as any).__hekatanAxisCommit = (start: number[], end: number[], useNum: boolean) => {
    let label: string;
    if (useNum) {
      const numAxes = axisList.filter(a => /^\d+$/.test(a.label));
      label = String(numAxes.length + 1);
    } else {
      const alphaAxes = axisList.filter(a => !/^\d+$/.test(a.label)).map(a => a.label);
      label = nextAxisLabel(alphaAxes);
    }
    axisList.push({
      label,
      start: [start[0], start[1], start[2]],
      end: [end[0], end[1], end[2]],
    });
    refreshAxisRender();
    // Resetear pendingStart para permitir dibujar otro eje sin desactivar tool
    const st = (window as any).__hekatanAxisDraw;
    if (st) st.pendingStart = null;
    return label;
  };
  fAxis.addButton({ title: "➕ Eje (letra A,B,C...)" }).on("click", () => {
    (window as any).__hekatanAxisDraw = { mode: "letter", pendingStart: null };
    try { (window as any).__hekatanCadState?.setTool?.("axis"); } catch {}
    const statusEl = document.getElementById("hk-cad-status");
    if (statusEl) statusEl.textContent = "📍 Eje (letra) — click 1=inicio, click 2=fin (con burbuja A/B/C...)";
  });
  fAxis.addButton({ title: "➕ Eje (número 1,2,3...)" }).on("click", () => {
    (window as any).__hekatanAxisDraw = { mode: "number", pendingStart: null };
    try { (window as any).__hekatanCadState?.setTool?.("axis"); } catch {}
    const statusEl = document.getElementById("hk-cad-status");
    if (statusEl) statusEl.textContent = "📍 Eje (número) — click 1=inicio, click 2=fin (con burbuja 1/2/3...)";
  });
  fAxis.addButton({ title: "🗑 Limpiar ejes" }).on("click", () => {
    axisList.length = 0;
    refreshAxisRender();
  });
  // Niveles — botones rápidos para Z=0/3/6/9/12 y un genérico desde anchor
  const proxyLevel = { z: 0 };
  fAxis.addBinding(proxyLevel, "z", { min: -10, max: 50, step: 0.1, label: "Cota nivel (m)" });
  fAxis.addButton({ title: "➕ Agregar nivel a la cota Z elegida" }).on("click", () => {
    const z = proxyLevel.z;
    const label = nextLevelLabel(levelList, z);
    levelList.push({ label, z });
    refreshLevelRender();
  });
  fAxis.addButton({ title: "🏢 Niveles típicos (0,3,6,9,12 m)" }).on("click", () => {
    [0, 3, 6, 9, 12].forEach(z => {
      const label = `N+${z.toFixed(2)}`;
      if (!levelList.some(l => l.z === z)) levelList.push({ label, z });
    });
    refreshLevelRender();
  });
  fAxis.addButton({ title: "🗑 Limpiar niveles" }).on("click", () => {
    levelList.length = 0;
    refreshLevelRender();
  });
  // ── REJILLA COMPLETA DE UNA VEZ (lo que hace rápido a Revit) ──────────────
  //
  // Los botones de arriba ponen UN eje por vez, a dos clics. Eso no es lo que
  // hace rápido a Revit: en Revit un eje es un DATUM del modelo con extensión
  // 3D, no un dibujo por vista, y lo que ahorra el trabajo es definir la
  // retícula entera y que todo lo demás se cuelgue de ella
  // (`Grid.Create` + `Maximize3DExtents` + `PropagateToViews`, leído en
  // `C:\Program Files\Autodesk\Revit 2027\RevitAPI.xml`).
  //
  // Aquí: se escriben los vanos y salen los ejes, los niveles y —si se pide—
  // las columnas en todos los cruces. Un pórtico de 4x3 vanos y 4 pisos son
  // tres campos y un botón, en vez de 20 ejes a dos clics y 60 columnas.
  //
  // Los vanos se escriben como LISTA ("6,6,5,6"), no como "nº x separación":
  // ninguna estructura real tiene todos los vanos iguales, y obligar a que lo
  // sean es justo lo que hace que se abandone la herramienta. Un solo número
  // ("6") vale para todos si se da también la cantidad.
  const fGrid = fCad.addFolder({ title: "🏗 Rejilla (ejes + niveles de una vez)", expanded: false });
  const proxyGrid = { vanosX: "6,6,6", vanosY: "5,5", pisos: "3,3,3", columnas: true };
  fGrid.addBinding(proxyGrid, "vanosX", { label: "Vanos X (m)" });
  fGrid.addBinding(proxyGrid, "vanosY", { label: "Vanos Y (m)" });
  fGrid.addBinding(proxyGrid, "pisos", { label: "Alturas de piso (m)" });
  fGrid.addBinding(proxyGrid, "columnas", { label: "Columnas en los cruces" });

  /** "6,6,5" o "3x6" → [6,6,5]. Devuelve [] si no hay nada legible. */
  const leerVanos = (txt: string): number[] => {
    const t = String(txt || "").trim();
    const rep = t.match(/^(\d+)\s*[x*@]\s*([\d.]+)$/i);      // "4x6" = 4 vanos de 6
    if (rep) return new Array(parseInt(rep[1], 10)).fill(parseFloat(rep[2]));
    return t.split(/[,;\s]+/).map(Number).filter((n) => isFinite(n) && n > 0);
  };
  /** Acumulado: [6,6,5] → [0,6,12,17]. Son las COTAS de los ejes. */
  const cotas = (v: number[]): number[] =>
    v.reduce((a, d) => [...a, a[a.length - 1] + d], [0]);

  fGrid.addButton({ title: "🏗 Generar rejilla" }).on("click", () => {
    const vx = leerVanos(proxyGrid.vanosX), vy = leerVanos(proxyGrid.vanosY);
    const vz = leerVanos(proxyGrid.pisos);
    if (!vx.length) {
      const st = document.getElementById("hk-cad-status");
      if (st) st.textContent = "Rejilla: escribe los vanos en X, por ejemplo 6,6,5 o 4x6 (4 vanos de 6 m).";
      return;
    }
    // Vanos Y vacío o 0 → PÓRTICO 2D en el plano XZ (un solo eje «1» en y = 0), como la plantilla 2D
    // Frame de SAP2000. Antes salía un alert y el 2D solo se podía por plantilla (Fase 1, 1-dic-2026).
    const X = cotas(vx), Y = vy.length ? cotas(vy) : [0], Z = cotas(vz.length ? vz : [3]);
    // Los ejes se estiran a TODA la retícula, como el Maximize3DExtents de
    // Revit: un eje que no cruza la planta entera no sirve para acotar.
    const x0 = X[0], x1 = X[X.length - 1], y0 = Y[0], y1 = Y[Y.length - 1];
    axisList.length = 0;
    // Ejes con LETRA = los de X (van de lado a lado en Y), como en el gremio.
    X.forEach((x, i) => axisList.push({
      label: nextAxisLabel(axisList.filter((a) => !/^\d+$/.test(a.label)).map((a) => a.label)),
      // la burbuja va en `end`: en el lado del FRENTE (y0), el que se ve en planta y en la isométrica.
      // En el del fondo quedaba detrás del edificio, encima de las vigas (17-oct-2026).
      start: [x, y1, 0], end: [x, y0, 0],
    }));
    // Ejes con NUMERO = los de Y.
    Y.forEach((y, i) => axisList.push({
      label: String(i + 1), start: [x0, y, 0], end: [x1, y, 0],
    }));
    refreshAxisRender();
    // Niveles: uno por cota, incluido el 0.
    levelList.length = 0;
    Z.forEach((z) => levelList.push({ label: `N+${z.toFixed(2)}`, z }));
    refreshLevelRender();

    if (proxyGrid.columnas) {
      // Una columna por cruce y por entrepiso. Se parte piso a piso a propósito
      // y NO de la base al techo: sin nudo en cada nivel las vigas llegarían a
      // media columna y quedarían colgando — el error de las uniones en T que
      // ya costó un galpón (−5913 mm en vez de −7.44, y el equilibrio ni se
      // enteraba).
      //
      // ⚠️ `polylines` son ÍNDICES a `points`, no coordenadas
      // (`State<number[][]>` en viewer/drawing/drawing.ts). Metiendo los puntos
      // directamente se dibujan los nudos y NINGUNA línea: se veía la nube de
      // puntos de la retícula sin una sola columna.
      const pts = drawing.points.val.slice();
      const pls = drawing.polylines.val.slice();
      // Un nudo por posición, reutilizado: la cabeza de la columna de un piso
      // es la base de la de arriba. Duplicarlos deja las columnas sueltas unas
      // de otras aunque se vean pegadas.
      const idx = new Map<string, number>();
      pts.forEach((p, i) => idx.set(`${p[0]},${p[1]},${p[2]}`, i));
      const nudo = (p: [number, number, number]): number => {
        const k = `${p[0]},${p[1]},${p[2]}`;
        let i = idx.get(k);
        if (i === undefined) { i = pts.length; pts.push(p); idx.set(k, i); }
        return i;
      };
      for (const x of X) for (const y of Y) {
        for (let k = 0; k + 1 < Z.length; k++) {
          pls.push([nudo([x, y, Z[k]]), nudo([x, y, Z[k + 1]])]);
        }
      }
      drawing.points.val = pts;
      drawing.polylines.val = pls;
      hooks.onRebuild?.();
    }
    const nCol = proxyGrid.columnas ? X.length * Y.length * Math.max(0, Z.length - 1) : 0;
    console.log(`[Rejilla] ${X.length} ejes de letra x ${Y.length} de número, ` +
                `${Z.length} niveles, ${nCol} tramos de columna`);
    const st = document.getElementById("hk-cad-status");
    if (st) st.textContent = `🏗 Rejilla: ${X.length}x${Y.length} ejes · ` +
      `${Z.length} niveles · ${nCol} tramos de columna`;
  });
  fGrid.addButton({ title: "🗑 Limpiar rejilla (ejes y niveles)" }).on("click", () => {
    axisList.length = 0; levelList.length = 0;
    refreshAxisRender(); refreshLevelRender();
  });
  (window as any).__hekatanGenerarRejilla = (vx: string, vy: string, vz: string, col = true) => {
    // Foto ANTES de generar: la rejilla mete nudos, ejes y niveles de golpe y hasta
    // ahora no se podía deshacer nada de eso (medido: 100 nudos y 9 ejes, y Ctrl+Z
    // no los tocaba). Es lo primero que uno quiere deshacer si se equivoca de vanos.
    (window as any).__hekatanPushUndo?.();
    proxyGrid.vanosX = vx; proxyGrid.vanosY = vy; proxyGrid.pisos = vz; proxyGrid.columnas = col;
    const b = Array.from(document.querySelectorAll<HTMLButtonElement>("button.tp-btnv_b"))
      .find((e) => (e.textContent || "").includes("Generar rejilla"));
    b?.click();
    return { ejes: axisList.length, niveles: levelList.length };
  };

  // Helpers expuestos al window para programmatic + debug
  (window as any).__hekatanRefreshAxes = refreshAxisRender;
  (window as any).__hekatanRefreshLevels = refreshLevelRender;
  // Render inicial (en caso de que el usuario haya cargado un modelo previo)
  setTimeout(() => { refreshAxisRender(); refreshLevelRender(); }, 200);

  // ── Acciones sobre la SELECCIÓN actual ──
  // El user selecciona items con click (en select mode) y después aplica
  // acciones acá: discretización de líneas, apoyos en nodos, etc.
  // La selección está en window.__hekatanSelection (Set<string>) con IDs
  // tipo "pt:N" / "seg:P:S" / "poly:P" / "aux:N".
  // ── CERCHAS PARAMÉTRICAS Y EDITABLES: el tipo se elige de una lista y su DEFINICIÓN (texto con fórmulas) se edita aquí mismo
  // para derivar otro tipo; «Generar» la dibuja en el CAD con su tubo, articulaciones, apoyos y cargas. Los tipos propios
  // se guardan en este navegador. Gramática: ver examples/src/shared/cerchas.ts.
  {
    const W: any = window;
    const presets: Record<string, { nombre: string; categoria: string; spec: string }> = W.__hekatanCerchaPresets ?? {};
    const LS = "hk_cerchas_propias";
    const propias = (): Record<string, { nombre: string; spec: string }> => { try { return JSON.parse(localStorage.getItem(LS) || "{}"); } catch { return {}; } };
    const guardarPropias = (o: any) => { try { localStorage.setItem(LS, JSON.stringify(o)); } catch { /* sin almacenamiento */ } };
    const opts: any = W.__hekatanCerchaOpts ?? (W.__hekatanCerchaOpts = {});
    const cs = { tipo: opts.tipo ?? "pratt", nombre: "", L: 0, H: 0, n: 0 };
    const listaTipos = () => {
      const o: Record<string, string> = {};
      for (const [k, v] of Object.entries(presets)) o[`${v.categoria} · ${v.nombre}`] = k;
      for (const [k, v] of Object.entries(propias())) o[`★ ${v.nombre}`] = "propia:" + k;
      return o;
    };
    const specDe = (k: string): string => k.startsWith("propia:") ? (propias()[k.slice(7)]?.spec ?? "") : (presets[k]?.spec ?? "");
    const fCer = fCad.addFolder({ title: "🔺 Cerchas (editables)", expanded: false });
    const ta = document.createElement("textarea");
    ta.id = "hk-cercha-spec"; ta.spellcheck = false; ta.rows = 13;
    ta.style.cssText = "width:100%;box-sizing:border-box;margin:4px 0;padding:5px;font:11px/1.35 Consolas,monospace;color:#e5e7eb;background:#0b1220;border:1px solid #334155;border-radius:5px;resize:vertical;white-space:pre;overflow:auto";
    const poner = (k: string) => { ta.value = specDe(k); ta.style.borderColor = "#334155"; ta.title = ""; opts.tipo = k; };
    let bindTipo: any = null;
    const construirLista = () => { try { bindTipo?.dispose(); } catch { /* ya liberado */ } bindTipo = fCer.addBinding(cs, "tipo", { label: "tipo de cercha", options: listaTipos() });
      bindTipo.on("change", () => poner(cs.tipo));
      try {
        const c = fCer.element.querySelector(":scope > .tp-fldv_c") as HTMLElement;
        c.insertBefore(bindTipo.element, c.firstChild);                                      // la lista de tipos, la primera
        if (ta.parentElement === c) c.insertBefore(ta, bindTipo.element.nextSibling);        // y el texto debajo
      } catch { /* orden del DOM */ }
    };
    construirLista();
    poner(cs.tipo);
    for (const [k, l] of [["L", "luz L (0 = la del texto)"], ["H", "altura H (0 = la del texto)"], ["n", "paneles n (0 = el del texto)"]] as const)
      fCer.addBinding(cs, k, { label: l, min: 0, max: 60, step: k === "n" ? 1 : 0.25 });
    fCer.addBinding(opts, "nCerchas", { label: "n.º de cerchas", min: 1, max: 20, step: 1 });
    fCer.addBinding(opts, "sep", { label: "separación (m)", min: 1, max: 20, step: 0.25 });
    fCer.addBinding(opts, "correas", { label: "correas entre cerchas" });
    fCer.addBinding(opts, "articulada", { label: "barras articuladas (celosía)" });
    fCer.addBinding(opts, "arriostrada", { label: "arriostrada fuera del plano (Uy=0)" });
    fCer.addBinding(opts, "carga", { label: "carga por nudo superior (kN)", min: -100, max: 100, step: 0.5 });
    const fTub = fCer.addFolder({ title: "Tubos circulares (mm)", expanded: false });
    for (const g of ["inf", "sup", "mont", "diag", "correa"]) {
      const t = opts.tubos?.[g]; if (!t) continue;
      fTub.addBinding(t, "D", { label: `${g} D`, min: 20, max: 600, step: 0.1 });
      fTub.addBinding(t, "t", { label: `${g} t`, min: 1.5, max: 40, step: 0.1 });
    }
    fCer.addButton({ title: "▶ Generar la cercha (reemplaza el dibujo)" }).on("click", () => {
      const sobre: Record<string, number> = {}; if (cs.L > 0) sobre.L = cs.L; if (cs.H > 0) sobre.H = cs.H; if (cs.n > 0) sobre.n = cs.n;
      const r = W.__hekatanCercha?.({ ...opts, spec: ta.value, sobre });
      if (r && !r.ok) { ta.style.borderColor = "#ef4444"; ta.title = r.error; W.__hekatanCadStatus?.("⚠ Cercha: " + r.error); return; }
      ta.style.borderColor = "#22c55e"; ta.title = "";
      // la cercha es un plano XZ: mostrarla de frente y encuadrada (antes quedaba de canto en la isométrica, minúscula)
      try { W.__hekatanSetView?.("elevX"); } catch {}
      W.__hekatanCadStatus?.(r ? `🔺 Cercha: ${r.cerchas} cercha(s), ${r.nudos} nudos, ${r.barras} barras (${Object.entries(r.params).map(([k, v]) => k + "=" + +(+v).toFixed(3)).join(", ")})` : "⚠ El generador no está disponible");
    });
    fCer.addButton({ title: "↩ Volver a la definición del tipo" }).on("click", () => poner(cs.tipo));
    fCer.addBinding(cs, "nombre", { label: "nombre del tipo propio" });
    fCer.addButton({ title: "★ Guardar como tipo propio" }).on("click", () => {
      const nom = cs.nombre.trim(); if (!nom) { W.__hekatanCadStatus?.("⚠ Escriba un nombre para el tipo propio."); return; }
      const p = propias(); const clave = nom.toLowerCase().replace(/[^a-z0-9áéíóúñ]+/g, "_"); p[clave] = { nombre: nom, spec: ta.value }; guardarPropias(p);
      cs.tipo = "propia:" + clave; construirLista(); bindTipo.refresh?.(); W.__hekatanCadStatus?.(`★ Tipo «${nom}» guardado en este navegador.`);
    });
    fCer.addButton({ title: "🗑 Borrar el tipo propio elegido" }).on("click", () => {
      if (!cs.tipo.startsWith("propia:")) { W.__hekatanCadStatus?.("⚠ Solo se borran los tipos propios (★)."); return; }
      const p = propias(); delete p[cs.tipo.slice(7)]; guardarPropias(p); cs.tipo = "pratt"; construirLista(); poner(cs.tipo); W.__hekatanCadStatus?.("🗑 Tipo propio borrado.");
    });
    // el texto editable va justo debajo de la lista de tipos (en el contenedor de los controles de ESTA carpeta)
    const cont = fCer.element.querySelector(":scope > .tp-fldv_c") as HTMLElement | null;
    if (cont) { cont.insertBefore(ta, cont.firstChild?.nextSibling ?? null); } else fCer.element.appendChild(ta);
  }
  // ── GALPÓN CURVO PARAMÉTRICO: la cercha de pórticos en arco como función de unos números ──
  // «Generar» REEMPLAZA el dibujo por el galpón (luz, flecha, pórticos, tubos D×t, correas, diagonales, cubierta,
  // zapatas, suelo y carga); después se edita con las herramientas de siempre o se cambia un número y se regenera.
  const gp: any = (window as any).__hekatanGalponParams ?? ((window as any).__hekatanGalponParams = {});
  const fGal = fCad.addFolder({ title: "🏛 Galpón curvo (paramétrico)", expanded: false });
  const gb = (k: string, label: string, min: number, max: number, step: number) => fGal.addBinding(gp, k, { label, min, max, step });
  const fG = fGal.addFolder({ title: "Geometría (m)", expanded: true });
  for (const [k, l, mn, mx, st] of [["luz", "luz entre columnas", 4, 80, 0.5], ["flecha", "flecha del arco", 0, 40, 0.25], ["hCol", "altura de columna", 0.5, 20, 0.25],
    ["nSeg", "tramos del arco", 2, 40, 1], ["nPorticos", "n.º de pórticos", 1, 20, 1], ["sep", "separación (m)", 1, 20, 0.25]] as const)
    fG.addBinding(gp, k, { label: l, min: mn, max: mx, step: st });
  const fT = fGal.addFolder({ title: "Tubos circulares (mm)", expanded: false });
  for (const [k, l, mn, mx, st] of [["Dcol", "columna D", 30, 600, 0.1], ["tcol", "columna t", 1.5, 40, 0.1], ["Darco", "arco D", 30, 600, 0.1], ["tarco", "arco t", 1.5, 40, 0.1],
    ["Dcorr", "correa D", 30, 300, 0.1], ["tcorr", "correa t", 1.5, 20, 0.1], ["Ddiag", "diagonal D", 20, 300, 0.1], ["tdiag", "diagonal t", 1.5, 20, 0.1]] as const)
    fT.addBinding(gp, k, { label: l, min: mn, max: mx, step: st });
  const fO = fGal.addFolder({ title: "Elementos", expanded: false });
  fO.addBinding(gp, "correas", { label: "correas" });
  fO.addBinding(gp, "diagCadaN", { label: "diagonales cada N vanos (0 = no)", min: 0, max: 6, step: 1 });
  fO.addBinding(gp, "cubierta", { label: "cubierta" });
  fO.addBinding(gp, "tLamina", { label: "espesor lámina (m)", min: 0.0002, max: 0.02, step: 0.0001 });
  fO.addBinding(gp, "zapataLado", { label: "zapata lado (m, 0 = no)", min: 0, max: 8, step: 0.1 });
  fO.addBinding(gp, "zapataEsp", { label: "zapata espesor (m)", min: 0.2, max: 2, step: 0.05 });
  fO.addBinding(gp, "ksSuelo", { label: "suelo ks (tonf/m³)", min: 0, max: 8000, step: 50 });
  fO.addBinding(gp, "empotrado", { label: "base empotrada (sin zapata)" });
  fO.addBinding(gp, "qArco", { label: "carga en arcos (kN/m)", min: -50, max: 50, step: 0.5 });
  fGal.addButton({ title: "▶ Generar / regenerar el galpón (reemplaza el dibujo)" }).on("click", () => {
    const r = (window as any).__hekatanGalponCurvo?.({ ...gp });
    (window as any).__hekatanCadStatus?.(r ? `🏛 Galpón: ${r.porticos} pórticos, ${r.nudos} nudos, ${r.barras} barras, ${r.paños} paños (${r.zapatas} zapatas)` : "⚠ El generador no está disponible");
  });
  const fSel = fCad.addFolder({ title: "🎯 Acciones de selección", expanded: false });
  // Designar barras por TIPO (galpón: columnas, arcos/pórticos, correas, diagonales) para dar a cada familia su sección y carga
  const fTipo = fSel.addFolder({ title: "◎ Designar barras por tipo", expanded: true });
  for (const [t, rot] of [["columnas", "▮ Columnas (verticales)"], ["porticos", "⌒ Arcos / vigas de pórtico (plano XZ)"],
    ["correas", "≣ Correas (paralelas a Y)"], ["diagonales", "✕ Diagonales (cruz)"],
    ["cubierta", "▭ Áreas de cubierta"], ["zapatas", "▣ Áreas de zapata (nivel más bajo)"]] as const) {
    fTipo.addButton({ title: rot }).on("click", () => {
      const n = (window as any).__hekatanSelectByDir?.(t) ?? 0;
      (window as any).__hekatanCadStatus?.(n ? `◎ ${n} barra(s) designadas: ${t}` : `⚠ No hay barras de tipo «${t}»`);
    });
  }
  // Discretización de segmentos seleccionados
  const proxyMesh = { divisions: 4 };
  fSel.addBinding(proxyMesh, "divisions", { min: 2, max: 50, step: 1, label: "Divisiones" });
  fSel.addButton({ title: "✂ Mallar línea seleccionada (N divisiones)" }).on("click", () => {
    const sel = (window as any).__hekatanSelection as Set<string> | undefined;
    if (!sel || sel.size === 0) {
      alert("Seleccioná un segmento primero (click sobre la línea).");
      return;
    }
    const N = Math.max(2, Math.round(proxyMesh.divisions));
    const points = drawing.points;
    const polys = drawing.polylines;
    if (!points || !polys) return;
    const ptsArr = [...points.rawVal];
    const polysArr = polys.rawVal.map(p => [...p]);
    let count = 0;
    for (const id of sel) {
      const parts = id.split(":");
      if (parts[0] !== "seg") continue;
      const polyIdx = +parts[1], segIdx = +parts[2];
      const poly = polysArr[polyIdx];
      if (!poly) continue;
      const a = ptsArr[poly[segIdx]];
      const b = ptsArr[poly[segIdx + 1]];
      if (!a || !b) continue;
      // Generar N-1 puntos intermedios entre a y b
      const newIdxs: number[] = [];
      for (let i = 1; i < N; i++) {
        const t = i / N;
        const np: number[] = [
          a[0] + t * (b[0] - a[0]),
          a[1] + t * (b[1] - a[1]),
          a[2] + t * (b[2] - a[2]),
        ];
        ptsArr.push(np);
        newIdxs.push(ptsArr.length - 1);
      }
      // Insertar los nuevos índices entre poly[segIdx] y poly[segIdx+1]
      poly.splice(segIdx + 1, 0, ...newIdxs);
      count++;
    }
    if (count === 0) {
      alert("La selección no contiene segmentos. Click sobre líneas (no nodos).");
      return;
    }
    points.val = ptsArr;
    polys.val = polysArr;
    sel.clear();
    (window as any).__hekatanRefreshSelection?.();
    hooks.onRebuild?.();
  });
  // Apoyos / Boundary conditions sobre nodos seleccionados
  const proxyDOF = {
    Ux: true, Uy: true, Uz: true,
    Rx: false, Ry: false, Rz: false,
  };
  fSel.addBinding(proxyDOF, "Ux", { label: "DOF Ux (restringido)" });
  fSel.addBinding(proxyDOF, "Uy", { label: "DOF Uy (restringido)" });
  fSel.addBinding(proxyDOF, "Uz", { label: "DOF Uz (restringido)" });
  fSel.addBinding(proxyDOF, "Rx", { label: "DOF Rx (restringido)" });
  fSel.addBinding(proxyDOF, "Ry", { label: "DOF Ry (restringido)" });
  fSel.addBinding(proxyDOF, "Rz", { label: "DOF Rz (restringido)" });
  fSel.addButton({ title: "📌 Aplicar apoyo a nodos seleccionados" }).on("click", () => {
    const sel = (window as any).__hekatanSelection as Set<string> | undefined;
    if (!sel || sel.size === 0) {
      alert("Seleccioná un nodo primero (click sobre el punto).");
      return;
    }
    // Los supports se almacenan en window.__hekatanCadSupports como Map
    // {nodeIdx → [Ux,Uy,Uz,Rx,Ry,Rz]} (booleans). Los lee el ejemplo
    // newBlank.ts para construir nodeInputs.supports del FEM.
    const supports: Record<number, boolean[]> =
      (window as any).__hekatanCadSupports ?? {};
    const dof = [proxyDOF.Ux, proxyDOF.Uy, proxyDOF.Uz, proxyDOF.Rx, proxyDOF.Ry, proxyDOF.Rz];
    let count = 0;
    for (const id of sel) {
      const parts = id.split(":");
      if (parts[0] !== "pt") continue;
      const nodeIdx = +parts[1];
      supports[nodeIdx] = [...dof];
      count++;
    }
    (window as any).__hekatanCadSupports = supports;
    if (count === 0) {
      alert("La selección no contiene nodos. Click sobre los puntos primero.");
      return;
    }
    hooks.onRebuild?.();
    alert(`Aplicado apoyo [Ux=${dof[0]}, Uy=${dof[1]}, Uz=${dof[2]}, Rx=${dof[3]}, Ry=${dof[4]}, Rz=${dof[5]}] a ${count} nodo(s).`);
  });
  fSel.addButton({ title: "🔓 Liberar apoyos de nodos seleccionados" }).on("click", () => {
    const sel = (window as any).__hekatanSelection as Set<string> | undefined;
    if (!sel) return;
    const supports: Record<number, boolean[]> =
      (window as any).__hekatanCadSupports ?? {};
    let count = 0;
    for (const id of sel) {
      const parts = id.split(":");
      if (parts[0] !== "pt") continue;
      const nodeIdx = +parts[1];
      if (supports[nodeIdx]) { delete supports[nodeIdx]; count++; }
    }
    (window as any).__hekatanCadSupports = supports;
    hooks.onRebuild?.();
    if (count === 0) alert("Selección no contiene nodos con apoyo.");
  });
  fSel.addButton({ title: "🗑 Limpiar selección" }).on("click", () => {
    (window as any).__hekatanClearSelection?.();
  });

  // ── Extrusión: convierte la dimensión del item seleccionado al siguiente ──
  // node → frame: extruye un nodo en una dirección por una altura → línea
  // frame → area: extruye un segmento perpendicular por una altura → shell Q4
  // Default dir = +Z (vertical, típico para columnas/paredes en planta).
  const proxyExtr = { dirX: 0, dirY: 0, dirZ: 1, height: 3 };
  fSel.addBinding(proxyExtr, "height", { min: 0.1, max: 50, step: 0.1, label: "Altura extrusión (m)" });
  fSel.addBinding(proxyExtr, "dirX", { min: -1, max: 1, step: 1, label: "Dir X" });
  fSel.addBinding(proxyExtr, "dirY", { min: -1, max: 1, step: 1, label: "Dir Y" });
  fSel.addBinding(proxyExtr, "dirZ", { min: -1, max: 1, step: 1, label: "Dir Z" });
  fSel.addButton({ title: "⬆ Extruir nodo→frame (1 nodo seleccionado + altura)" }).on("click", () => {
    const sel = (window as any).__hekatanSelection as Set<string> | undefined;
    if (!sel || sel.size === 0) {
      alert("Seleccioná al menos 1 nodo (click sobre un punto).");
      return;
    }
    const dirRaw = [proxyExtr.dirX, proxyExtr.dirY, proxyExtr.dirZ];
    const dirLen = Math.hypot(...dirRaw);
    if (dirLen < 0.01) {
      alert("Dir X/Y/Z son todos cero. Elegí al menos uno (default +Z = vertical).");
      return;
    }
    const dir = dirRaw.map(v => v / dirLen);
    const H = proxyExtr.height;
    const points = drawing.points;
    const polys = drawing.polylines;
    if (!points || !polys) return;
    const ptsArr = [...points.rawVal];
    const polysArr = polys.rawVal.map(p => [...p]);
    let extruded = 0;
    for (const id of sel) {
      const parts = id.split(":");
      if (parts[0] !== "pt") continue;
      const baseIdx = +parts[1];
      const base = ptsArr[baseIdx];
      if (!base) continue;
      // Crear nodo top y un frame base→top (nueva polilínea)
      const top: number[] = [
        base[0] + dir[0] * H,
        base[1] + dir[1] * H,
        base[2] + dir[2] * H,
      ];
      ptsArr.push(top);
      const topIdx = ptsArr.length - 1;
      polysArr.push([baseIdx, topIdx]);
      extruded++;
    }
    if (extruded === 0) {
      alert("La selección no contiene nodos.");
      return;
    }
    points.val = ptsArr;
    polys.val = polysArr;
    sel.clear();
    (window as any).__hekatanRefreshSelection?.();
    hooks.onRebuild?.();
    alert(`✓ ${extruded} nodo(s) extruidos a frames de altura ${H}m en dirección (${dir.map(d=>d.toFixed(2)).join(",")}).`);
  });
  // ── 💬 AI Assistant (providers gratuitos) ──
  // Folder con prompt textarea + paste/drop de imágenes + selector de
  // provider (Ollama/Gemini/Groq/OpenRouter). El user pega su API key
  // (excepto para Ollama que es local) y la persiste en localStorage.
  // El system prompt instruye a la IA a emitir comandos CLI Hekatan que
  // se ejecutan vía window.__hekatanCliScript + un parser que ya existe.
  const fAI = fCad.addFolder({ title: "💬 AI Assistant (gratis)", expanded: false });
  // Estado AI
  const aiState = {
    providerId: aiStorage.getProvider(),
    apiKey: "",
    model: "",
    images: [] as AIImage[],
    prompt: "",
    response: "",
  };
  aiState.apiKey = aiStorage.getKey(aiState.providerId);
  // Modo AGENTE: la IA llama herramientas y arma el modelo ella misma (aiAgent.ts).
  fAI.addButton({ title: "🤖 Agente IA — modela por ti" }).on("click", () => abrirAgenteIA());
  montarLanzadorAgente();
  // Selector de provider
  const providerOptions: Record<string, string> = {};
  for (const p of PROVIDERS) providerOptions[p.name] = p.id;
  const proxyProvider = { id: aiState.providerId };
  fAI.addBinding(proxyProvider, "id", {
    label: "Provider",
    options: providerOptions,
  }).on("change", (ev: any) => {
    aiState.providerId = ev.value;
    aiStorage.setProvider(aiState.providerId);
    aiState.apiKey = aiStorage.getKey(aiState.providerId);
    refreshAiUi();
  });
  // Selector de modelo (dinámico según provider)
  const proxyModel = { id: "" };
  let modelBinding: any = null;
  // Input de API key (oculto para Ollama)
  const proxyKey = { key: "" };
  let keyBinding: any = null;
  // Container DOM para textarea, imágenes, response
  const aiPanelDOM = document.createElement("div");
  aiPanelDOM.style.cssText = [
    "padding:8px", "display:flex", "flex-direction:column", "gap:6px",
    "font-family:Consolas,monospace", "font-size:12px",
  ].join(";") + ";";
  // Área de imágenes (paste/drop/click)
  const imgArea = document.createElement("div");
  imgArea.style.cssText = [
    "min-height:50px", "border:1.5px dashed #555", "border-radius:4px",
    "padding:6px", "display:flex", "flex-wrap:wrap", "gap:4px",
    "align-items:center", "color:#888",
  ].join(";") + ";";
  imgArea.textContent = "📋 Pega/arrastra imágenes acá (Ctrl+V)";
  imgArea.tabIndex = 0;  // permite focus para capturar paste
  // Textarea para el prompt
  const promptTA = document.createElement("textarea");
  promptTA.placeholder = "Pedile al AI: 'Crea un pórtico de 3 vanos de 5m, altura 3m, columnas 40×40, vigas 25×40, empotrado'";
  promptTA.style.cssText = [
    "width:100%", "min-height:80px", "padding:6px",
    "background:#1a1a1a", "color:#ddd", "border:1px solid #444",
    "border-radius:4px", "font-family:inherit", "font-size:12px",
    "resize:vertical", "box-sizing:border-box",
  ].join(";") + ";";
  // Botones
  const btnRow = document.createElement("div");
  btnRow.style.cssText = "display:flex;gap:6px;";
  const btnSend = document.createElement("button");
  btnSend.textContent = "▶ Generar";
  btnSend.style.cssText = "flex:1;padding:6px;background:#22d3ee;color:#000;border:none;border-radius:4px;cursor:pointer;font-weight:bold;";
  const btnClearImg = document.createElement("button");
  btnClearImg.textContent = "✗ Limpiar imágenes";
  btnClearImg.style.cssText = "padding:6px 10px;background:#444;color:#ddd;border:none;border-radius:4px;cursor:pointer;";
  btnRow.appendChild(btnSend);
  btnRow.appendChild(btnClearImg);
  // Área de respuesta
  const responseTA = document.createElement("textarea");
  responseTA.placeholder = "La respuesta del AI aparecerá acá...";
  responseTA.readOnly = true;
  responseTA.style.cssText = promptTA.style.cssText + "min-height:120px;background:#0a0a0a;";
  // Botón para ejecutar
  const btnExec = document.createElement("button");
  btnExec.textContent = "✓ Ejecutar como comandos CLI";
  btnExec.style.cssText = "padding:6px;background:#34d399;color:#000;border:none;border-radius:4px;cursor:pointer;font-weight:bold;";
  btnExec.disabled = true;
  // Hint del provider seleccionado
  const hint = document.createElement("div");
  hint.style.cssText = "color:#888;font-size:11px;line-height:1.4;";
  // Ensamblar
  aiPanelDOM.appendChild(imgArea);
  aiPanelDOM.appendChild(promptTA);
  aiPanelDOM.appendChild(btnRow);
  aiPanelDOM.appendChild(responseTA);
  aiPanelDOM.appendChild(btnExec);
  aiPanelDOM.appendChild(hint);
  // Insertar el container DOM en el folder Tweakpane
  setTimeout(() => fAI.element?.appendChild?.(aiPanelDOM), 50);
  // Manejo de paste de imágenes
  const addImage = async (blob: Blob) => {
    const b64 = await blobToBase64(blob);
    aiState.images.push({ mimeType: blob.type, base64: b64 });
    renderImages();
  };
  const renderImages = () => {
    imgArea.innerHTML = "";
    if (aiState.images.length === 0) {
      imgArea.style.color = "#888";
      imgArea.textContent = "📋 Pega/arrastra imágenes acá (Ctrl+V)";
      return;
    }
    imgArea.style.color = "#ddd";
    aiState.images.forEach((img, i) => {
      const wrap = document.createElement("div");
      wrap.style.cssText = "position:relative;display:inline-block;";
      const thumb = document.createElement("img");
      thumb.src = `data:${img.mimeType};base64,${img.base64}`;
      thumb.style.cssText = "width:60px;height:60px;object-fit:cover;border:1px solid #666;border-radius:3px;";
      const x = document.createElement("button");
      x.textContent = "×";
      x.style.cssText = "position:absolute;top:-4px;right:-4px;width:16px;height:16px;border-radius:50%;background:#ef4444;color:#fff;border:none;cursor:pointer;font-size:11px;line-height:1;padding:0;";
      x.onclick = () => { aiState.images.splice(i, 1); renderImages(); };
      wrap.appendChild(thumb);
      wrap.appendChild(x);
      imgArea.appendChild(wrap);
    });
    const counter = document.createElement("span");
    counter.style.cssText = "color:#888;font-size:11px;margin-left:6px;";
    counter.textContent = `${aiState.images.length} imagen(es)`;
    imgArea.appendChild(counter);
  };
  imgArea.addEventListener("paste", async (ev: any) => {
    for (const item of ev.clipboardData?.items ?? []) {
      if (item.type?.startsWith("image/")) {
        const blob = item.getAsFile();
        if (blob) await addImage(blob);
      }
    }
  });
  promptTA.addEventListener("paste", async (ev: any) => {
    for (const item of ev.clipboardData?.items ?? []) {
      if (item.type?.startsWith("image/")) {
        ev.preventDefault();
        const blob = item.getAsFile();
        if (blob) await addImage(blob);
      }
    }
  });
  imgArea.addEventListener("dragover", (ev) => {
    ev.preventDefault();
    imgArea.style.borderColor = "#22d3ee";
  });
  imgArea.addEventListener("dragleave", () => {
    imgArea.style.borderColor = "#555";
  });
  imgArea.addEventListener("drop", async (ev) => {
    ev.preventDefault();
    imgArea.style.borderColor = "#555";
    for (const file of Array.from(ev.dataTransfer?.files ?? [])) {
      if (file.type.startsWith("image/")) await addImage(file);
    }
  });
  btnClearImg.onclick = () => { aiState.images = []; renderImages(); };
  // Refrescar UI según provider seleccionado
  const refreshAiUi = () => {
    const p = getProvider(aiState.providerId);
    if (!p) return;
    // Modelos
    if (modelBinding) modelBinding.dispose();
    const modelOpts: Record<string, string> = {};
    for (const m of p.models) modelOpts[m.name] = m.id;
    const savedModel = aiStorage.getModel(p.id);
    proxyModel.id = savedModel || p.defaultModel;
    aiState.model = proxyModel.id;
    modelBinding = fAI.addBinding(proxyModel, "id", { label: "Modelo", options: modelOpts });
    modelBinding.on("change", (ev: any) => {
      aiState.model = ev.value;
      aiStorage.setModel(p.id, ev.value);
    });
    // API key (solo si requiresKey)
    if (keyBinding) { try { keyBinding.dispose(); } catch {} keyBinding = null; }
    if (p.requiresKey) {
      proxyKey.key = aiStorage.getKey(p.id);
      keyBinding = fAI.addBinding(proxyKey, "key", { label: "API Key" });
      keyBinding.on("change", (ev: any) => {
        aiStorage.setKey(p.id, ev.value);
        aiState.apiKey = ev.value;
      });
      aiState.apiKey = proxyKey.key;
    } else {
      aiState.apiKey = "";
    }
    // Hint
    const lines: string[] = [];
    if (p.id === "ollama") {
      lines.push("Requiere Ollama corriendo en localhost:11434.");
      lines.push("Instalar: ollama.com → ollama pull qwen2.5-coder:7b");
    } else if (p.id === "gemini") {
      lines.push("API key gratis: aistudio.google.com/apikey");
      lines.push("Free tier: 15 req/min, 1M tok/día.");
    } else if (p.id === "groq") {
      lines.push("API key gratis: console.groq.com/keys");
      lines.push("Inferencia ~500 tok/seg.");
    } else if (p.id === "openrouter") {
      lines.push("API key: openrouter.ai/keys (modelos free disponibles).");
      lines.push("Sufijo :free indica modelo gratuito.");
    }
    hint.textContent = lines.join("\n");
  };
  refreshAiUi();
  // Auto-detectar Ollama. Si NO está corriendo y el user nunca eligió un
  // provider, cambiar default a Gemini para que la primera experiencia no
  // sea un error de conexión. Si el user ya configuró Ollama explícitamente
  // (saved in localStorage), respetarle la elección y mostrar warning.
  isOllamaRunning().then(running => {
    if (!running && aiState.providerId === "ollama") {
      const userExplicitlyChoseOllama = !!localStorage.getItem("hekatan_ai_provider");
      if (!userExplicitlyChoseOllama) {
        // Auto-cambiar a Gemini (más amigable como default)
        console.log("[AI] Ollama no detectado → default a Gemini Flash");
        aiState.providerId = "gemini";
        proxyProvider.id = "gemini";
        aiStorage.setProvider("gemini");
        refreshAiUi();
        hint.textContent = "ℹ Ollama no está corriendo — usando Gemini Flash. " +
          "Pegá tu API key gratis (aistudio.google.com/apikey) o instalá Ollama.";
      } else {
        hint.textContent = "⚠ Ollama no responde en localhost:11434. " +
          "Iniciá Ollama o cambiá a otro provider.";
      }
    } else if (running && aiState.providerId === "ollama") {
      listOllamaModels().then(installed => {
        if (installed.length > 0) {
          console.log("[AI] Ollama OK. Modelos instalados:", installed);
        }
      });
    }
  });
  // Botón "Test connection" — útil para debug
  const btnTest = document.createElement("button");
  btnTest.textContent = "🔌 Test conexión";
  btnTest.style.cssText = "padding:4px 8px;background:#444;color:#ddd;border:none;border-radius:3px;cursor:pointer;font-size:11px;margin-top:4px;";
  btnTest.onclick = async () => {
    const p = getProvider(aiState.providerId);
    if (!p) return;
    btnTest.textContent = "⏳ Probando...";
    try {
      // Para Ollama: ping a /api/tags. Para los demás: un prompt mínimo.
      if (p.id === "ollama") {
        const ok = await isOllamaRunning();
        if (ok) {
          const models = await listOllamaModels();
          alert(`✓ Ollama OK. ${models.length} modelo(s) instalados:\n${models.join("\n")}`);
        } else {
          alert("✗ Ollama no responde en localhost:11434.\n\nIniciá Ollama o instalalo desde ollama.com");
        }
      } else if (!aiState.apiKey) {
        alert(`Pegá tu API key de ${p.name} primero.`);
      } else {
        const out = await p.send({
          msg: { text: "Responde solo: OK" },
          system: "Sos un test de conexión. Responde solo: OK",
          apiKey: aiState.apiKey,
          model: aiState.model,
        });
        alert(`✓ ${p.name} respondió: "${out.slice(0, 100)}"`);
      }
    } catch (err: any) {
      alert(`✗ Error: ${err?.message ?? err}`);
    } finally {
      btnTest.textContent = "🔌 Test conexión";
    }
  };
  aiPanelDOM.appendChild(btnTest);
  // Botón "Generar" → llamar al provider
  btnSend.onclick = async () => {
    const p = getProvider(aiState.providerId);
    if (!p) { alert("Provider no encontrado."); return; }
    if (p.requiresKey && !aiState.apiKey) {
      alert(`${p.name} requiere API key. Pegala en el campo de arriba.`);
      return;
    }
    if (!aiState.prompt.trim() && aiState.images.length === 0) {
      alert("Escribí un prompt o pegá una imagen.");
      return;
    }
    btnSend.disabled = true;
    btnSend.textContent = "⏳ Generando...";
    responseTA.value = "Esperando respuesta del modelo...";
    btnExec.disabled = true;
    try {
      const out = await p.send({
        msg: { text: aiState.prompt, images: aiState.images },
        system: HEKATAN_SYSTEM_PROMPT,
        apiKey: aiState.apiKey,
        model: aiState.model,
      });
      aiState.response = out;
      // Limpiar markdown wrapping si la IA puso ```
      const cleaned = out.replace(/^```[a-z]*\n?/i, "").replace(/\n?```\s*$/, "").trim();
      responseTA.value = cleaned;
      responseTA.readOnly = false;  // editable post-generación
      btnExec.disabled = false;
    } catch (err: any) {
      responseTA.value = `❌ Error: ${err?.message ?? err}`;
    } finally {
      btnSend.disabled = false;
      btnSend.textContent = "▶ Generar";
    }
  };
  promptTA.addEventListener("input", () => { aiState.prompt = promptTA.value; });
  promptTA.addEventListener("keydown", (ev) => {
    if ((ev.ctrlKey || ev.metaKey) && ev.key === "Enter") {
      ev.preventDefault();
      btnSend.click();
    }
  });
  // Botón "Ejecutar" → setear el script CLI y ejecutarlo
  btnExec.onclick = () => {
    const cli = responseTA.value.trim();
    if (!cli) return;
    // Setear el script CLI global y disparar ejecución (mismo flujo que el
    // textarea CLI manual). El parser está en cad-draw/cliRunner.
    // `__hekatanCliExecute` no lo definia nadie: el boton acababa siempre copiando al
    // portapapeles. El script se interpreta abriendo cli-modeler (su build lee el global).
    (window as any).__hekatanCliScript = cli;
    const w = window as any;
    if (w.__hekatanExample?.() === "cli-modeler") w.__hekatanRebuild?.();
    else if (typeof w.__hekatanLoadExampleById === "function") w.__hekatanLoadExampleById("cli-modeler");
    else {
      navigator.clipboard?.writeText(cli);
      alert("Script copiado al clipboard. Pegalo en el panel CLI Comandos para ejecutarlo.");
    }
    hooks.onRebuild?.();
  };
  fSel.addButton({ title: "⬆ Extruir frame→área (1+ segmentos seleccionados + altura)" }).on("click", () => {
    const sel = (window as any).__hekatanSelection as Set<string> | undefined;
    if (!sel || sel.size === 0) {
      alert("Seleccioná al menos 1 segmento (click sobre una línea).");
      return;
    }
    const dirRaw = [proxyExtr.dirX, proxyExtr.dirY, proxyExtr.dirZ];
    const dirLen = Math.hypot(...dirRaw);
    if (dirLen < 0.01) {
      alert("Dir X/Y/Z son todos cero.");
      return;
    }
    const dir = dirRaw.map(v => v / dirLen);
    const H = proxyExtr.height;
    const points = drawing.points;
    const polys = drawing.polylines;
    const areas = drawing.areas;
    if (!points || !polys || !areas) return;
    const ptsArr = [...points.rawVal];
    const polysArr = polys.rawVal.map(p => [...p]);
    const areasArr = [...areas.rawVal];
    let extruded = 0;
    for (const id of sel) {
      const parts = id.split(":");
      if (parts[0] !== "seg") continue;
      const polyIdx = +parts[1], segIdx = +parts[2];
      const poly = polysArr[polyIdx];
      if (!poly) continue;
      const aIdx = poly[segIdx], bIdx = poly[segIdx + 1];
      const a = ptsArr[aIdx], b = ptsArr[bIdx];
      if (!a || !b) continue;
      // Crear 2 nodos top (a' = a + dir*H, b' = b + dir*H)
      const aTop: number[] = [a[0] + dir[0] * H, a[1] + dir[1] * H, a[2] + dir[2] * H];
      const bTop: number[] = [b[0] + dir[0] * H, b[1] + dir[1] * H, b[2] + dir[2] * H];
      ptsArr.push(aTop);
      const aTopIdx = ptsArr.length - 1;
      ptsArr.push(bTop);
      const bTopIdx = ptsArr.length - 1;
      // Q4 vertical: aIdx → bIdx → bTopIdx → aTopIdx → aIdx (cerrado)
      const newPolyIdx = polysArr.length;
      polysArr.push([aIdx, bIdx, bTopIdx, aTopIdx, aIdx]);
      areasArr.push(newPolyIdx);
      extruded++;
    }
    if (extruded === 0) {
      alert("La selección no contiene segmentos.");
      return;
    }
    points.val = ptsArr;
    polys.val = polysArr;
    areas.val = areasArr;
    sel.clear();
    (window as any).__hekatanRefreshSelection?.();
    hooks.onRebuild?.();
    alert(`✓ ${extruded} segmento(s) extruido(s) a shells Q4 verticales de altura ${H}m.`);
  });

  return { fCad };
}
