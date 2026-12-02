/**
 * MODO REVIT — dibujar la estructura como en Revit / ETABS (17-oct-2026).
 *
 * Jorge, tras ver la prueba con el ratón real: «la interfaz está horrible, no es viable modelar así»,
 * «le faltan herramientas más simples, no tiene niveles como ETABS», «que tenga una interfaz como Revit,
 * que es la forma más rápida de dibujar».
 *
 * Lo que hace rápido a Revit (y a ETABS), y es lo que hay aquí:
 *   · NAVEGADOR DE NIVELES: la planta de cada nivel es una vista; un clic en «N+6.00» y se dibuja ahí.
 *   · HERRAMIENTAS POR OBJETO, no por geometría: Columna, Viga, Losa, Muro (no «línea» ni «área»).
 *   · BARRA DE OPCIONES de la herramienta: «En ejes» (todas las columnas o vigas del nivel de un clic),
 *     «Cadena», «Todas las losas».
 *   · El clic se ENGANCHA a los cruces de ejes y a los nudos; la columna va del nivel de abajo al
 *     activo («Profundidad», el defecto de Revit para columnas estructurales y lo que hace ETABS).
 *   · Atajos de dos letras de Revit: CL columna, BM viga, SB losa, WA muro, GR ejes, LL nivel.
 *
 * Escribe en los MISMOS datos del dibujo (puntos, polilíneas, áreas): lo demás de Struct —calcular,
 * exportar a ETABS/SAP2000, el .heks— no cambia. Un nudo en el mismo sitio se reutiliza y una barra o
 * paño que ya existe no se duplica.
 */
import * as THREE from "three";

type V3 = [number, number, number];
type Herr = "modificar" | "eje" | "nivel" | "columna" | "viga" | "losa" | "muro";
const W = () => window as any;
const LS = "hk_modo_revit";

export interface ModoRevitHooks {
  setView: (v: "iso" | "plan" | "elevX" | "elevY") => void;
  setPlane: (k: "xy" | "xz" | "yz") => void;
  /** pliega / despliega la cinta clásica */
  cinta: (visible: boolean) => void;
  encendidoPorDefecto?: boolean;
}

export function addModoRevit(viewerElm: HTMLElement, host: HTMLElement, hooks: ModoRevitHooks) {
  if (document.getElementById("hk-revit")) return;
  const ctx = () => (viewerElm as any).__ctx as { scene: THREE.Scene; camera: THREE.Camera; render: () => void } | undefined;
  const canvas = () => viewerElm.querySelector("canvas") as HTMLCanvasElement | null;

  // ── datos ───────────────────────────────────────────────────────────────
  const niveles = (): { label: string; z: number }[] => {
    const L = (W().__hekatanLevels ?? []) as { label: string; z: number; tipo?: string }[];
    const pisos = L.filter((l) => l.tipo !== "aux");
    return [...pisos].sort((a, b) => a.z - b.z);
  };
  const asegurarNiveles = () => {
    const L = W().__hekatanLevels as { label: string; z: number }[] | undefined;
    if (!L) return;
    if (!L.length) { L.push({ label: "N+0.00", z: 0 }, { label: "N+3.00", z: 3 }); W().__hekatanRefreshLevels?.(); }
  };
  const ejes = () => {
    const A = (W().__hekatanAxisGrids ?? []) as { label: string; start: number[]; end: number[] }[];
    const xs = new Set<number>(), ys = new Set<number>();
    for (const a of A) {
      if (Math.abs(a.start[0] - a.end[0]) < 1e-6) xs.add(+a.start[0].toFixed(6));
      else if (Math.abs(a.start[1] - a.end[1]) < 1e-6) ys.add(+a.start[1].toFixed(6));
    }
    return { xs: [...xs].sort((a, b) => a - b), ys: [...ys].sort((a, b) => a - b) };
  };
  let zAct = 0;
  const nivelAbajo = (z: number) => { const N = niveles().filter((l) => l.z < z - 1e-6); return N.length ? N[N.length - 1].z : null; };
  const nivelArriba = (z: number) => niveles().find((l) => l.z > z + 1e-6)?.z ?? null;
  /** tramo vertical de lo que se pone en el nivel activo: del de abajo al activo (o al de arriba si es el más bajo) */
  const tramo = (z: number): [number, number] | null => {
    const ab = nivelAbajo(z); if (ab != null) return [ab, z];
    const ar = nivelArriba(z); return ar != null ? [z, ar] : null;
  };

  /** UN paso de deshacer para una acción que hace varias ediciones (foto ANTES, se tiran las intermedias) */
  const unPaso = <T,>(fn: () => T): T => {
    const w = W(); const m = w.__hekatanUndoMarca?.() ?? 0; w.__hekatanPushUndo?.();
    try { return fn(); } finally { w.__hekatanUndoUnir?.(m); }
  };
  // ── escribir en el dibujo (una sola asignación por operación) ───────────
  const editar = (fn: (e: { punto: (p: V3) => number; barra: (a: V3, b: V3) => boolean; area: (ps: V3[]) => boolean; P: number[][] }) => void) => {
    const Pw = W().__hekatanDrawingPoints, PLw = W().__hekatanDrawingPolylines, Aw = W().__hekatanDrawingAreas;
    if (!Pw || !PLw) return 0;
    const P: number[][] = [...Pw.rawVal];
    let PL: number[][] = [...PLw.rawVal];
    if (PL.length && PL[PL.length - 1].length === 0) PL = PL.slice(0, -1);
    const A: number[] = [...(Aw?.rawVal ?? [])];
    const areaSet = new Set(A);
    const k = (p: number[]) => p.map((v) => Math.round(v * 1e4)).join(",");
    const enP = new Map<string, number>(); P.forEach((p, i) => { if (p && !enP.has(k(p))) enP.set(k(p), i); });
    const firma = (pl: number[], ar: boolean) => (ar ? "A" : "L") + [...new Set(pl.map((i) => k(P[i])))].sort().join("|");
    const hay = new Set<string>(); PL.forEach((pl, i) => { if (pl.length >= 2) hay.add(firma(pl, areaSet.has(i))); });
    let n = 0;
    const punto = (p: V3) => { const c = enP.get(k(p)); if (c != null) return c; P.push(p); enP.set(k(p), P.length - 1); return P.length - 1; };
    const barra = (a: V3, b: V3) => {
      const pl = [punto(a), punto(b)]; if (pl[0] === pl[1]) return false;
      const f = firma(pl, false); if (hay.has(f)) return false; hay.add(f); PL.push(pl); n++; return true;
    };
    const area = (ps: V3[]) => {
      const ids = ps.map(punto); const pl = [...ids, ids[0]];
      const f = firma(pl, true); if (hay.has(f)) return false; hay.add(f); PL.push(pl); A.push(PL.length - 1); n++; return true;
    };
    W().__hekatanPushUndo?.();
    fn({ punto, barra, area, P });
    PL.push([]);
    // El rebuild REENCUADRA la cámara al modelo: con una sola columna hacía un zoom enorme y los
    // clics siguientes caían en otro sitio (medido en el navegador). En Revit dibujar no mueve la vista.
    const c: any = (viewerElm as any).__ctx;
    const foto = c && {
      cam: c.camera, pos: c.camera.position.clone(), up: c.camera.up.clone(), zoom: c.camera.zoom,
      lrtb: [c.camera.left, c.camera.right, c.camera.top, c.camera.bottom], tgt: c.controls?.target?.clone(),
    };
    const reponer = () => {
      if (!foto) return;
      if (c.camera !== foto.cam) c.setActiveCamera?.(foto.cam);
      const k = foto.cam; k.position.copy(foto.pos); k.up.copy(foto.up); k.zoom = foto.zoom;
      if (k.isOrthographicCamera) [k.left, k.right, k.top, k.bottom] = foto.lrtb;
      if (foto.tgt) { c.controls.target.copy(foto.tgt); k.lookAt(foto.tgt); }
      k.updateProjectionMatrix(); c.controls?.update?.(); c.render?.();
    };
    Pw.val = P; PLw.val = PL; if (Aw) Aw.val = A;
    try { W().__hekatanRebuild?.(); } catch {}
    reponer(); setTimeout(reponer, 60); setTimeout(reponer, 400);
    W().__hekatanAjustarRejilla?.();
    return n;
  };

  // ── UI ──────────────────────────────────────────────────────────────────
  const css = document.createElement("style");
  css.textContent = `
  #hk-revit{position:absolute;inset:0;pointer-events:none;z-index:55;font:12px system-ui,-apple-system,Segoe UI,sans-serif;color:#dbeafe}
  #hk-revit .rv-bar{pointer-events:auto;position:absolute;left:58px;top:8px;display:flex;gap:2px;align-items:stretch;
    background:rgba(15,23,42,.96);border:1px solid #1e3a4a;border-radius:8px;padding:3px;box-shadow:0 6px 20px rgba(0,0,0,.45)}
  #hk-revit .rv-b{display:flex;flex-direction:column;align-items:center;justify-content:center;min-width:36px;padding:2px 3px;border:1px solid transparent;
    border-radius:6px;background:transparent;color:#dbeafe;cursor:pointer;font:600 10px system-ui,sans-serif}
  #hk-revit .rv-b .ic{font-size:14px;line-height:15px}
  #hk-revit .rv-b .ta{display:none}
  #hk-revit .rv-b:hover{background:#12304a}
  #hk-revit .rv-b.on{background:#0e7490;border-color:#22d3ee;color:#fff}
  #hk-revit .rv-sep{width:1px;background:#1e3a4a;margin:2px 3px}
  #hk-revit .rv-op{pointer-events:auto;position:absolute;left:58px;top:74px;display:none;gap:8px;align-items:center;
    background:rgba(8,47,73,.96);border:1px solid #0e7490;border-radius:8px;padding:5px 10px;white-space:nowrap}
  #hk-revit .rv-op button{height:24px;padding:0 10px;border-radius:6px;border:1px solid #22d3ee;background:#0e7490;color:#ecfeff;font:600 11px inherit;cursor:pointer}
  #hk-revit .rv-op input[type=text]{width:46px;height:22px;background:#0a1622;border:1px solid #1e3a4a;border-radius:5px;color:#cdeefb;text-align:center;font:12px Consolas,monospace}
  #hk-revit .rv-nav{pointer-events:auto;position:absolute;right:8px;top:48px;width:128px;background:rgba(15,23,42,.96);border:1px solid #1e3a4a;border-radius:8px;padding:4px;font-size:10px}
  #hk-revit .rv-nav h4{margin:1px 3px 3px;font:700 9px system-ui,sans-serif;color:#7dd3fc;letter-spacing:.4px}
  #hk-revit .rv-niv{display:flex;justify-content:space-between;padding:2px 6px;border-radius:5px;cursor:pointer;font:10px Consolas,monospace}
  #hk-revit .rv-niv:hover{background:#12304a}
  #hk-revit .rv-niv.on{background:#0e7490;color:#fff}
  #hk-revit .rv-niv .rv-x{margin-left:4px;opacity:.35;cursor:pointer;padding:0 3px;border-radius:3px}
  #hk-revit .rv-niv:hover .rv-x{opacity:.9}
  #hk-revit .rv-niv .rv-x:hover{background:#7f1d1d;color:#fff;opacity:1}
  #hk-revit .rv-ed{cursor:text;border-bottom:1px dashed #38bdf8;padding:1px 3px;border-radius:3px;color:#bae6fd!important}
  #hk-revit .rv-ed:hover{background:#0e7490;color:#fff!important}
  #hk-revit .rv-pisos{display:flex;gap:4px;margin:4px 0 2px}
  #hk-revit .rv-pisos button{flex:1;height:26px;border-radius:5px;border:1px solid #22d3ee;background:#0a1622;color:#cdeefb;cursor:pointer;font:700 13px system-ui,sans-serif}
  #hk-revit .rv-nav .rv-add{display:flex;gap:4px;margin-top:6px}
  #hk-revit .rv-nav .rv-add input{width:46px;height:18px;background:#0a1622;border:1px solid #1e3a4a;border-radius:5px;color:#cdeefb;text-align:center;font:10px Consolas,monospace}
  #hk-revit .rv-nav .rv-add button{flex:1;height:18px;border-radius:5px;border:1px solid #22d3ee;background:#0e7490;color:#ecfeff;cursor:pointer;font:600 10px system-ui,sans-serif}
  #hk-revit .rv-nav .rv-mini{display:flex;gap:4px;margin-top:6px}
  #hk-revit .rv-nav .rv-mini button{flex:1;height:18px;border-radius:5px;border:1px solid #1e3a4a;background:#0a1622;color:#cdeefb;cursor:pointer;font:600 10px system-ui,sans-serif}
  #hk-revit .rv-msg{position:absolute;left:50%;transform:translateX(-50%);bottom:10px;background:rgba(15,23,42,.92);border:1px solid #1e3a4a;
    border-radius:8px;padding:5px 12px;color:#cbd5e1;font:12px inherit;pointer-events:none;max-width:70%;text-align:center}
  body.hk-revit-on #hk-ribbon-abrir,body.hk-revit-on #hk-dyn,body.hk-revit-on #hk-ribbon-guia,body.hk-revit-on #hk-osnap-etiqueta{display:none!important}
  #hk-revit-toggle.en-cinta{position:static!important;align-self:center;margin:4px 6px;top:auto!important}
  #hk-revit-toggle{position:absolute;right:10px;top:8px;z-index:56;height:30px;padding:0 12px;border-radius:8px;border:1px solid #22d3ee;
    background:#0e7490;color:#ecfeff;font:600 12px system-ui,sans-serif;cursor:pointer;pointer-events:auto}`;
  document.head.appendChild(css);

  const raiz = document.createElement("div"); raiz.id = "hk-revit";
  const barra = document.createElement("div"); barra.className = "rv-bar";
  const opc = document.createElement("div"); opc.className = "rv-op";
  const nav = document.createElement("div"); nav.className = "rv-nav";
  const msg = document.createElement("div"); msg.className = "rv-msg";
  raiz.append(barra, opc, nav, msg);
  const decir = (t: string) => { msg.textContent = t; };

  const HERR: { id: Herr | "ejes" | "cinta"; ic: string; tx: string; ta: string }[] = [
    { id: "modificar", ic: "⬉", tx: "Modificar", ta: "Esc" },
    { id: "ejes", ic: "#", tx: "Rejilla", ta: "REJ" },
    { id: "eje", ic: "◯", tx: "Eje", ta: "GR" },
    { id: "nivel", ic: "⊼", tx: "Nivel", ta: "LL" },
    { id: "columna", ic: "▮", tx: "Columna", ta: "CL" },
    { id: "viga", ic: "━", tx: "Viga", ta: "BM" },
    { id: "losa", ic: "▦", tx: "Losa", ta: "SB" },
    { id: "muro", ic: "▥", tx: "Muro", ta: "WA" },
  ];
  const botones = new Map<string, HTMLButtonElement>();
  HERR.forEach((h, i) => {
    if (i === 2 || i === 4) { const s = document.createElement("div"); s.className = "rv-sep"; barra.appendChild(s); }
    const b = document.createElement("button"); b.type = "button"; b.className = "rv-b"; b.dataset.rv = h.id;
    b.innerHTML = `<span class="ic">${h.ic}</span><span>${h.tx}</span><span class="ta">${h.ta}</span>`;
    b.addEventListener("click", () => (h.id === "ejes" ? abrirEjes() : usar(h.id as Herr)));
    botones.set(h.id, b); barra.appendChild(b);
  });
  { const s = document.createElement("div"); s.className = "rv-sep"; barra.appendChild(s);
    const b = document.createElement("button"); b.type = "button"; b.className = "rv-b"; b.dataset.rv = "3d";
    b.innerHTML = `<span class="ic">🧊</span><span>3D</span><span class="ta">vista</span>`;
    b.addEventListener("click", () => ver3D()); barra.appendChild(b); }

  // ── navegador de niveles ────────────────────────────────────────────────
  // ── PEGADO a niveles y ejes (Revit: los elementos van atados a su nivel y a su eje) ──
  // Jorge, 17-oct-2026: «una opción para que los elementos queden pegados al nivel y a la grid: cuando se
  // modifique, que cambien». Con el pegado puesto, cambiar la cota de un nivel mueve TODOS los nudos que
  // están en esa cota, y mover un eje mueve los nudos que están sobre él. Sin pegado, solo la referencia.
  let pegado = true;
  try { pegado = localStorage.getItem("hk_revit_pegado") !== "0"; } catch {}
  const moverNivel = (zViejo: number, zNuevo: number): string | null => unPaso(() => moverNivel0(zViejo, zNuevo));
  const moverNivel0 = (zViejo: number, zNuevo: number): string | null => {
    if (!isFinite(zNuevo)) return "Cota no válida.";
    const N = niveles(); const i = N.findIndex((l) => Math.abs(l.z - zViejo) < 1e-6);
    if (i < 0) return "No encuentro el nivel.";
    const abajo = N[i - 1]?.z ?? -Infinity, arriba = N[i + 1]?.z ?? Infinity;
    if (!(zNuevo > abajo + 1e-6 && zNuevo < arriba - 1e-6)) return "La cota tiene que quedar entre el nivel de abajo y el de arriba.";
    const L = W().__hekatanLevels as { label: string; z: number }[];
    const lv = L.find((l) => Math.abs(l.z - zViejo) < 1e-6)!;
    const auto = /^N[+-]?\d/.test(lv.label);
    lv.z = zNuevo; if (auto) lv.label = `N${zNuevo >= 0 ? "+" : ""}${zNuevo.toFixed(2)}`;
    if (pegado) editar(({ P }) => { for (let k = 0; k < P.length; k++) if (P[k] && Math.abs(P[k][2] - zViejo) < 1e-6) P[k] = [P[k][0], P[k][1], zNuevo]; });
    W().__hekatanRefreshLevels?.(); W().__hekatanAjustarRejilla?.();
    if (Math.abs(zAct - zViejo) < 1e-6) activarNivel(zNuevo); else pintarNav();
    return null;
  };
  const moverEje = (label: string, nuevo: number): string | null => unPaso(() => moverEje0(label, nuevo));
  const moverEje0 = (label: string, nuevo: number): string | null => {
    if (!isFinite(nuevo)) return "Posición no válida.";
    const A = (W().__hekatanAxisGrids ?? []) as { label: string; start: number[]; end: number[] }[];
    const ax = A.find((a) => a.label === label); if (!ax) return "No encuentro el eje.";
    const k = Math.abs(ax.start[0] - ax.end[0]) < 1e-6 ? 0 : 1;          // 0: eje de x constante (letra)
    const viejo = ax.start[k];
    if (A.some((a) => a !== ax && Math.abs(a.start[k] - a.end[k]) < 1e-6 && Math.abs(a.start[k] - nuevo) < 1e-6)) return "Ya hay un eje en esa posición.";
    ax.start[k] = nuevo; ax.end[k] = nuevo;
    // los ejes perpendiculares se alargan o acortan para seguir cubriendo la retícula
    const otros = A.filter((a) => Math.abs(a.start[k] - a.end[k]) < 1e-6).map((a) => a.start[k]);
    const lo = Math.min(...otros), hi = Math.max(...otros);
    for (const a of A) if (Math.abs(a.start[k] - a.end[k]) > 1e-6) {
      const dir = a.end[k] >= a.start[k]; a.start[k] = dir ? lo : hi; a.end[k] = dir ? hi : lo;
    }
    if (pegado) editar(({ P }) => { for (let q = 0; q < P.length; q++) if (P[q] && Math.abs(P[q][k] - viejo) < 1e-6) { const c = [...P[q]]; c[k] = nuevo; P[q] = c; } });
    W().__hekatanRefreshAxes?.(); W().__hekatanAjustarRejilla?.(); pintarNav();
    return null;
  };
  /** casilla que se vuelve editable con doble clic; Enter aplica, Esc cancela */
  const editable = (span: HTMLElement, valor: number, aplicar: (v: number) => string | null) => {
    span.title = "Clic (o toque) para cambiar la cifra";
    // UN clic/toque abre la casilla (antes doble clic sobre 10 px: en la auditoría del 1-dic-2026 no se logró
    // en 6 intentos). La casilla es grande (≥ 28 px de alto) y el número queda seleccionado: se escribe encima.
    span.classList.add("rv-ed");
    span.addEventListener("pointerdown", (ev) => ev.stopPropagation());
    span.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const i = document.createElement("input"); i.type = "text"; i.value = valor.toFixed(2);
      i.style.cssText = "width:64px;height:28px;background:#0a1622;border:1px solid #22d3ee;border-radius:4px;color:#ecfeff;font:13px Consolas,monospace;text-align:right";
      span.replaceWith(i); i.focus(); i.select();
      const fin = (ok: boolean) => {
        if (ok) { const e = aplicar(parseFloat(i.value.replace(",", "."))); if (e) { decir(e); pintarNav(); } }
        else pintarNav();
      };
      i.addEventListener("keydown", (k) => { k.stopPropagation(); if (k.key === "Enter") fin(true); if (k.key === "Escape") fin(false); });
      // perder el foco por cambiar de VENTANA (Alt+Tab, una captura) no cancela; un clic en otro sitio sí
      i.addEventListener("blur", () => setTimeout(() => { if (document.hasFocus() && document.activeElement !== i) fin(false); }, 0));
      i.addEventListener("click", (k) => k.stopPropagation());
    });
  };
  const pintarNav = () => {
    nav.innerHTML = "<h4>PLANTAS</h4>";
    // ▲ ▼: cambiar de nivel con UN toque, también en la vista 3D (se dibuja en el nivel activo sin salir de la iso)
    { const fila = document.createElement("div"); fila.className = "rv-pisos";
      for (const [t, d, ti] of [["▼", -1, "Nivel de abajo"], ["▲", 1, "Nivel de arriba"]] as const) {
        const b = document.createElement("button"); b.type = "button"; b.textContent = t; b.title = ti; b.dataset.rvPiso = String(d);
        b.onclick = () => cambiarNivel(d); fila.appendChild(b);
      }
      nav.appendChild(fila); }
    const N = [...niveles()].reverse();
    for (const l of N) {
      const d = document.createElement("div"); d.className = "rv-niv" + (Math.abs(l.z - zAct) < 1e-6 ? " on" : "");
      d.dataset.z = String(l.z);
      d.innerHTML = `<span>${l.label}</span><span style="display:flex;align-items:center"><span class="rv-cota" style="color:#94a3b8">${l.z.toFixed(2)}</span><span class="rv-x" title="Quitar este nivel (si no tiene elementos)">×</span></span>`;
      d.addEventListener("click", () => activarNivel(l.z));
      (d.querySelector(".rv-x") as HTMLElement).addEventListener("click", (e) => { e.stopPropagation(); quitarNivel(l.z); });
      editable(d.querySelector(".rv-cota") as HTMLElement, l.z, (v) => moverNivel(l.z, v));
      nav.appendChild(d);
    }
    // AÑADIR un nivel a la cota que se escriba (entre otros, debajo o encima); × en cada fila lo quita
    const add = document.createElement("div"); add.className = "rv-add";
    const inZ = document.createElement("input"); inZ.type = "text"; inZ.title = "Cota Z del nivel nuevo (m)";
    inZ.value = String(+(Math.max(0, ...niveles().map((l) => l.z)) + (parseFloat(String(W().__hekatanAlturaPiso ?? 3)) || 3)).toFixed(2));
    const bMas = document.createElement("button"); bMas.textContent = "+ Nivel"; bMas.title = "Añade un nivel a la cota escrita (Z, m)";
    const poner1 = () => { const z = parseFloat(inZ.value.replace(",", ".")); if (isFinite(z)) nuevoNivel(undefined, z); };
    bMas.onclick = poner1; inZ.addEventListener("keydown", (e) => { e.stopPropagation(); if (e.key === "Enter") poner1(); });
    add.append(inZ, bMas); nav.appendChild(add);
    // ALZADOS: donde se dibujan los NIVELES (como en Revit: la herramienta Nivel vive en un alzado)
    { const h = document.createElement("h4"); h.textContent = "ALZADOS"; h.style.marginTop = "10px"; nav.appendChild(h);
      const caja = document.createElement("div"); caja.style.cssText = "display:grid;grid-template-columns:1fr 1fr;gap:2px 6px";
      for (const [k, t] of [["S", "Sur"], ["N", "Norte"], ["O", "Oeste"], ["E", "Este"]] as const) {
        const d = document.createElement("div"); d.className = "rv-niv" + (vista === "alzado" && dirAlz === k ? " on" : ""); d.dataset.alzado = k;
        d.innerHTML = `<span>${t}</span>`; d.addEventListener("click", () => activarAlzado(k)); caja.appendChild(d);
      }
      nav.appendChild(caja);
      const d3 = document.createElement("div"); d3.className = "rv-niv" + (vista === "3d" ? " on" : ""); d3.dataset.vista3d = "1";
      d3.style.marginTop = "6px"; d3.innerHTML = `<span>🧊 Vista 3D</span>`; d3.addEventListener("click", () => ver3D()); nav.appendChild(d3); }
    // EJES: posición editable de cada eje (doble clic)
    const A = (W().__hekatanAxisGrids ?? []) as { label: string; start: number[]; end: number[] }[];
    if (A.length) {
      const h = document.createElement("h4"); h.textContent = "EJES"; h.style.marginTop = "10px"; nav.appendChild(h);
      const caja = document.createElement("div"); caja.style.cssText = "display:grid;grid-template-columns:1fr 1fr;gap:0 6px;max-height:190px;overflow:auto";
      for (const a of A) {
        const k = Math.abs(a.start[0] - a.end[0]) < 1e-6 ? 0 : 1;
        const d = document.createElement("div"); d.className = "rv-niv"; d.dataset.eje = a.label;
        d.innerHTML = `<span>${a.label}</span><span class="rv-cota" style="color:#94a3b8">${a.start[k].toFixed(2)}</span>`;
        editable(d.querySelector(".rv-cota") as HTMLElement, a.start[k], (v) => moverEje(a.label, v));
        caja.appendChild(d);
      }
      nav.appendChild(caja);
    }
    const lp = document.createElement("label"); lp.style.cssText = "display:flex;gap:6px;align-items:center;margin:8px 4px 2px;cursor:pointer;font-size:11px";
    lp.title = "Con esto puesto, al cambiar la cota de un nivel o mover un eje, los elementos se mueven con él (como en Revit)";
    lp.innerHTML = `<input type="checkbox" ${pegado ? "checked" : ""}> 📎 Pegado a niveles y ejes`;
    (lp.firstChild as HTMLInputElement).onchange = (e) => { pegado = (e.target as HTMLInputElement).checked; try { localStorage.setItem("hk_revit_pegado", pegado ? "1" : "0"); } catch {} };
    nav.appendChild(lp);
  };
  const nuevoNivel = (h = parseFloat(String(W().__hekatanAlturaPiso ?? 3)) || 3, zAbs?: number) => {
    asegurarNiveles();
    const L = W().__hekatanLevels as { label: string; z: number }[];
    const top = Math.max(0, ...niveles().map((l) => l.z));
    const z = zAbs !== undefined ? +zAbs.toFixed(4) : +(top + h).toFixed(4);
    if (niveles().some((l) => Math.abs(l.z - z) < 1e-6)) { decir(`Ya existe un nivel a ${z.toFixed(2)} m.`); return; }
    W().__hekatanPushUndo?.();
    L.push({ label: `N${z >= 0 ? "+" : "-"}${Math.abs(z).toFixed(2)}`, z });
    L.sort((p, q) => p.z - q.z);
    W().__hekatanRefreshLevels?.(); pintarNav(); activarNivel(z);
  };
  const quitarNivel = (zQuitar?: number) => {
    const L = W().__hekatanLevels as { label: string; z: number }[];
    const N = niveles(); if (N.length <= 1) { decir("Tiene que quedar al menos un nivel."); return; }
    const top = zQuitar === undefined ? N[N.length - 1] : (N.find((l) => Math.abs(l.z - zQuitar) < 1e-6) ?? N[N.length - 1]);
    const usado = ((W().__hekatanDrawingPoints?.rawVal ?? []) as number[][]).some((p) => Math.abs(p[2] - top.z) < 1e-6);
    if (usado) { decir(`${top.label} tiene elementos: bórralos antes de quitar el nivel.`); return; }
    W().__hekatanPushUndo?.();
    L.splice(L.indexOf(top as any), 1); W().__hekatanRefreshLevels?.();
    if (Math.abs(zAct - top.z) < 1e-6) activarNivel((N.filter((l) => l !== top).pop() ?? N[0]).z); else pintarNav();
  };
  let vista: "planta" | "alzado" | "3d" = "planta";
  let dirAlz: "S" | "N" | "O" | "E" = "S";
  const activarNivel = (z: number) => {
    zAct = z; vista = "planta"; quitarCotas(); limpiarDatos(); quitarPlano3D();
    const st = W().__hekatanCadState?.get?.(); if (st) st.workZ = z;
    hooks.setPlane("xy");
    const inZ = document.getElementById("hk-dist-plano") as HTMLInputElement | null; if (inZ) inZ.value = String(z);
    hooks.setView("plan");
    encuadrar("plan"); setTimeout(() => encuadrar("plan"), 150);
    pintarNav();
    decir(`Planta ${niveles().find((l) => Math.abs(l.z - z) < 1e-6)?.label ?? z} — elige Columna, Viga, Losa o Muro.`);
  };
  /** ▲▼: nivel de arriba / abajo. En planta cambia de planta; en 3D sube/baja el PLANO DE TRABAJO (la rejilla
   *  donde caen los clics) sin mover la cámara, como el «Active Work Plane» de Revit en una vista 3D. */
  const cambiarNivel = (d: number) => {
    const N = niveles(); if (!N.length) return;
    let i = N.findIndex((l) => Math.abs(l.z - zAct) < 1e-6); if (i < 0) i = 0;
    const j = Math.max(0, Math.min(N.length - 1, i + d)); const z = N[j].z;
    if (vista === "planta") { activarNivel(z); return; }
    if (vista === "alzado") { zAct = z; pintarNav(); return; }
    ponerPlano3D(z);
  };
  // el PLANO DE TRABAJO activo se VE en 3D: un paño cian tenue con borde a la cota del nivel, sobre la retícula
  const planoG = new THREE.Group(); planoG.name = "hk-revit-plano-activo";
  const quitarPlano3D = () => { while (planoG.children.length) { const o = planoG.children.pop() as any; o.geometry?.dispose?.(); o.material?.dispose?.(); } ctx()?.render?.(); };
  const pintarPlano3D = (z: number) => {
    quitarPlano3D(); const c = ctx(); if (!c) return;
    if (!c.scene.children.includes(planoG)) c.scene.add(planoG);
    const { xs, ys } = ejes(); if (!xs.length || !ys.length) return;
    const m = 1, x0 = Math.min(...xs) - m, x1 = Math.max(...xs) + m, y0 = Math.min(...ys) - m, y1 = Math.max(...ys) + m;
    const v = [new THREE.Vector3(x0, y0, z), new THREE.Vector3(x1, y0, z), new THREE.Vector3(x1, y1, z), new THREE.Vector3(x0, y1, z)];
    const g = new THREE.BufferGeometry().setFromPoints([v[0], v[1], v[2], v[0], v[2], v[3]]);
    const pm = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0x22d3ee, transparent: true, opacity: 0.07, side: THREE.DoubleSide, depthWrite: false }));
    const bl = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(v), new THREE.LineBasicMaterial({ color: 0x22d3ee, transparent: true, opacity: 0.7 }));
    // los ejes del nivel activo, para ver los CRUCES donde se engancha el clic
    const pts: THREE.Vector3[] = [];
    for (const x of xs) pts.push(new THREE.Vector3(x, y0, z), new THREE.Vector3(x, y1, z));
    for (const y of ys) pts.push(new THREE.Vector3(x0, y, z), new THREE.Vector3(x1, y, z));
    const ej = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0x67e8f9, transparent: true, opacity: 0.45 }));
    pm.renderOrder = 1; planoG.add(pm, bl, ej); c.render();
  };
  const ponerPlano3D = (z: number) => {
    zAct = z; pintarPlano3D(z);
    const st = W().__hekatanCadState?.get?.(); if (st) st.workZ = z;
    const inZ = document.getElementById("hk-dist-plano") as HTMLInputElement | null; if (inZ) inZ.value = String(z);
    const gt = W().__hekatanDrawingGridTarget; if (gt) gt.val = { position: [0, 0, z], rotation: [Math.PI / 2, 0, 0] };
    try { W().__hekatanAjustarRejilla?.(); } catch {}
    pintarNav(); ctx()?.render?.();
    decir(`3D · dibujando en ${N_label(z)} (▲▼ cambia de nivel). Columna: un clic en un cruce; Viga: clic-clic; Losa: clic en el vano.`);
  };
  const N_label = (z: number) => niveles().find((l) => Math.abs(l.z - z) < 1e-6)?.label ?? `z = ${z}`;
  // En 3D la rejilla (el plano de trabajo) va al SUELO: a media altura cortaba el edificio (Jorge,
  // 17-oct-2026). En planta vuelve al nivel activo (activarNivel). Revit tampoco la pone a media altura.
  const ver3D = () => {
    // venir del ALZADO (herramienta «Nivel») dejaba el plano de trabajo en XZ/YZ: en la iso quedaba la plataforma
    // VERTICAL cruzando el edificio (celular, 1-dic-2026). Ese plano lo puso el alzado, no el usuario → vuelve a planta.
    if (vista === "alzado") hooks.setPlane("xy");
    vista = "3d"; quitarCotas(); limpiarDatos(); pintarNav();
    hooks.setView("iso");
    const gt = W().__hekatanDrawingGridTarget;
    const z0 = niveles()[0]?.z ?? 0;
    // La plataforma de «Vista 3D» era SIEMPRE la horizontal en el nivel más bajo: con el plano de trabajo XZ/YZ
    // (galpón, arcos) desaparecía la plataforma donde se dibuja y los clics caían en el vacío. Ahora solo se
    // reinicia si se trabaja en planta; con XZ/YZ se conserva su plataforma vertical.
    const wp = String(W().__hekatanCadState?.get?.()?.workPlane ?? "xy");
    // en planta, solo si la plataforma NO está ya horizontal (si no, se pisaba la cota Z elegida: la plataforma
    // volvía a Z=0 y los clics de «Copiar por 2 puntos» caían en otro nivel que el del galpón)
    const rot0 = (gt?.rawVal?.rotation as number[] | undefined) ?? [];
    const horizontal = Math.abs((rot0[0] ?? 0) - Math.PI / 2) < 1e-6 && Math.abs(rot0[1] ?? 0) < 1e-6 && Math.abs(rot0[2] ?? 0) < 1e-6;
    if (gt && wp === "xy" && !horizontal) gt.val = { position: [0, 0, z0], rotation: [Math.PI / 2, 0, 0] };
    encuadrar("iso"); setTimeout(() => encuadrar("iso"), 150);
    cotaEn3D(); pintarPlano3D(zAct);
  };
  // Encuadre por la RETÍCULA (ejes + niveles + lo dibujado), no por los nudos del modelo: con el
  // lienzo recién hecho no hay nudos y la planta salía centrada en el origen, sin los ejes a la vista.
  /** ALZADOS (como Revit: Sur, Norte, Este, Oeste). La fachada es el plano por el borde de la retícula;
   *  `u` es la coordenada horizontal en pantalla (x en Sur/Norte, y en Este/Oeste). */
  const fachada = () => {
    const { xs, ys } = ejes();
    const X0 = xs.length ? Math.min(...xs) : 0, X1 = xs.length ? Math.max(...xs) : 10;
    const Y0 = ys.length ? Math.min(...ys) : 0, Y1 = ys.length ? Math.max(...ys) : 10;
    const d = dirAlz, enX = d === "S" || d === "N";
    const fijo = d === "S" ? Y0 : d === "N" ? Y1 : d === "O" ? X0 : X1;
    const u0 = enX ? X0 : Y0, u1 = enX ? X1 : Y1;
    const punto = (u: number, z: number): V3 => (enX ? [u, fijo, z] : [fijo, u, z]);
    const normal = enX ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
    const desde = d === "S" ? [0, -1, 0] : d === "N" ? [0, 1, 0] : d === "O" ? [-1, 0, 0] : [1, 0, 0];   // dónde está la cámara
    return { enX, fijo, u0, u1, punto, normal, desde };
  };
  const yFrente = () => fachada().fijo;   // (compatibilidad)
  /** dónde va la cota de un nivel en el alzado: en medio del primer vano (lejos de columnas y burbujas) */
  const uCota = (fa: ReturnType<typeof fachada>) => {
    const p = listaEjes().filter((a) => kEje(a) === (fa.enX ? 0 : 1)).map((a) => a.start[fa.enX ? 0 : 1]).sort((u, v) => u - v);
    return p.length >= 2 ? (p[0] + p[1]) / 2 : fa.u0 + 0.2 * (fa.u1 - fa.u0);
  };
  const activarAlzado = (k: "S" | "N" | "O" | "E") => {
    dirAlz = k; vista = "alzado"; quitarCotas(); quitarPlano3D();
    hooks.setView(k === "S" || k === "N" ? "elevX" : "elevY");
    encuadrar("alzado"); setTimeout(() => { encuadrar("alzado"); pintarDatos(); }, 150);
    pintarNav(); pintarDatos();
    const nom = { S: "SUR", N: "NORTE", O: "OESTE", E: "ESTE" }[k];
    decir(`Alzado ${nom} — con «Nivel» se dibujan los niveles; un clic en un nivel enseña sus cotas.`);
  };
  const activarFrente = () => activarAlzado(dirAlz);
  const encuadrar = (modo: "plan" | "iso" | "alzado") => {
    const c: any = (viewerElm as any).__ctx; if (!c) return;
    const { xs, ys } = ejes();
    const P = ((W().__hekatanDrawingPoints?.rawVal ?? []) as number[][]);
    const X = [...xs, ...P.map((p) => p[0])], Y = [...ys, ...P.map((p) => p[1])];
    const Zs = [...niveles().map((l) => l.z), ...P.map((p) => p[2])];
    if (!X.length || !Y.length) return;
    const x0 = Math.min(...X), x1 = Math.max(...X), y0 = Math.min(...Y), y1 = Math.max(...Y);
    const z0 = Zs.length ? Math.min(...Zs) : 0, z1 = Zs.length ? Math.max(...Zs) : 0;
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    const w = viewerElm.clientWidth || innerWidth, h = viewerElm.clientHeight || innerHeight;
    if ((modo === "plan" || modo === "alzado") && c.orthoCamera) {
      // Parte LIBRE del lienzo, medida: lo que tapan la barra de herramientas + opciones (arriba), la
      // línea de órdenes (abajo) y el panel de niveles (derecha). Regla de Jorge: nada choca, así que
      // el edificio y sus burbujas se encajan solo ahí (antes las burbujas A–E caían bajo la línea de
      // órdenes y la fila de arriba bajo la barra de opciones).
      const cv = canvas()!; const r = cv.getBoundingClientRect();
      const libre = (x: number, y: number) => document.elementFromPoint(x, y) === cv;
      let arriba = 0, abajo = 0;
      for (let y = r.top + 2; y < r.top + r.height * 0.5; y += 4) if (!libre(r.left + r.width / 2, y)) arriba = y - r.top + 6;
      for (let y = r.bottom - 2; y > r.top + r.height * 0.5; y -= 4) if (!libre(r.left + r.width / 2, y)) abajo = r.bottom - y + 6;
      // la barra de opciones aparece al elegir herramienta: su sitio se reserva siempre
      arriba = Math.max(arriba, (parseFloat(opc.style.top) || 74) + 40 - (r.top - host.getBoundingClientRect().top));
      if (!encendido) arriba += 56;   // cinta clásica: el rótulo «Dibujando en PLANTA» sale bajo ella, sobre el borde del modelo
      // la LEYENDA de tipos de barra (pointer-events:none, elementFromPoint no la ve) queda FUERA del modelo: encima
      { const ley = document.getElementById("hk-leyenda-tipos"); const q = ley?.getBoundingClientRect();
        if (ley && q && q.height && getComputedStyle(ley).display !== "none") arriba = Math.max(arriba, q.bottom - r.top + 8); }
      // lo que tapa a la DERECHA: el navegador (si se ve; en el celular va oculto) y el panel que tenga a su izquierda
      const qn = nav.getBoundingClientRect();
      const der = qn.width > 0 ? Math.max(24, r.right - qn.left + 16) : 24, izq = 24;
      const fa = fachada();
      // en planta se encaja la REJILLA entera (las burbujas van fuera de ella) más el sitio de las burbujas
      const R = (W().__hekatanGridConfig ?? {}).rect;
      const uu0 = modo === "plan" ? (R ? Math.min(R.x0, x0) : x0) : fa.u0, uu1 = modo === "plan" ? (R ? Math.max(R.x1, x1) : x1) : fa.u1;
      // en alzado, hueco ARRIBA para dibujar niveles nuevos sin chocar con las burbujas de los ejes
      const vv0 = modo === "plan" ? (R ? Math.min(R.y0, y0) : y0) : Math.min(z0, 0),
            vv1 = modo === "plan" ? (R ? Math.max(R.y1, y1) : y1) : z1 + Math.max(4, 0.4 * (z1 - Math.min(z0, 0)));
      const m = modo === "plan" && R ? 0.04 : 0.35, Wc = (uu1 - uu0) * (1 + m) + 1, Hc = (vv1 - vv0) * (1 + m) + 1;
      const PB = (modo === "plan" && R) || modo === "alzado" ? 44 : 0;                    // píxeles para las burbujas, a cada lado
      const aw = Math.max(200, w - izq - der - 2 * PB), ah = Math.max(150, h - arriba - abajo - 2 * PB);
      const halfH = Math.max(Wc * h / (2 * aw), Hc * h / (2 * ah)), halfW = halfH * w / h;
      const mpp = 2 * halfH / h;                                  // metros por píxel
      const dx = (izq + (w - der)) / 2 - w / 2, dy = (arriba + (h - abajo)) / 2 - h / 2;
      const cvv = (vv0 + vv1) / 2, cuu = (uu0 + uu1) / 2;
      // en Norte y Oeste la u crece hacia la IZQUIERDA de la pantalla
      const signoU = modo === "alzado" && (dirAlz === "N" || dirAlz === "O") ? -1 : 1;   // (cámara mirando +y: derecha = +x; mirando −x: derecha = +y)
      const cxv = cuu - signoU * dx * mpp, cyv = cvv + dy * mpp;
      const o = c.orthoCamera;
      o.left = -halfW; o.right = halfW; o.top = halfH; o.bottom = -halfH; o.zoom = 1;
      if (modo === "plan") {
        o.position.set(cxv, cyv, zAct + 1000); o.up.set(0, 1, 0); o.lookAt(cxv, cyv, zAct); c.controls?.target?.set(cxv, cyv, zAct);
      } else {
        const t = fa.punto(cxv, cyv), dd = fa.desde;
        o.position.set(t[0] + dd[0] * 1000, t[1] + dd[1] * 1000, t[2]); o.up.set(0, 0, 1); o.lookAt(t[0], t[1], t[2]); c.controls?.target?.set(t[0], t[1], t[2]);
      }
      o.updateProjectionMatrix();
    } else if (c.perspCamera) {
      // la esfera que envuelve el modelo Y las burbujas de los ejes (≈ 2.5 m fuera de la rejilla) entra entera en el
      // campo de visión (antes 1.7·diagonal: la burbuja «1» y la fila A-B-C quedaban fuera, Fase 1 1-dic-2026)
      // (la rejilla de dibujo `__hekatanGridConfig.rect` NO: mide 40 m y el edificio quedaba diminuto)
      const mb = Math.max(2, 0.15 * Math.max(x1 - x0, y1 - y0));
      const bx0 = x0 - mb, bx1 = x1 + mb, by0 = y0 - mb, by1 = y1 + mb;
      const ccx = (bx0 + bx1) / 2, ccy = (by0 + by1) / 2, cz = (z0 + z1) / 2;
      const rad = 0.5 * Math.hypot(bx1 - bx0, by1 - by0, z1 - z0) + 0.5;
      const pc = c.perspCamera;
      const fov = ((pc.fov ?? 50) * Math.PI) / 180, asp = w / h;
      const fovMin = Math.min(fov, 2 * Math.atan(Math.tan(fov / 2) * asp));
      const d = (rad / Math.sin(fovMin / 2)) * 0.95;
      const u = new THREE.Vector3(0.6, -0.7, 0.55).normalize();
      pc.position.set(ccx + d * u.x, ccy + d * u.y, cz + d * u.z); pc.up.set(0, 0, 1); pc.lookAt(ccx, ccy, cz); pc.updateProjectionMatrix();
      c.controls?.target?.set(ccx, ccy, cz);
      void cx; void cy;
    }
    c.controls?.update?.(); c.render?.();
    // CELULAR: la esfera de arriba mira el lienzo ENTERO (con la cinta, ⟳🔒↩↪, ▲▼ y los botones ☰📁⌨ encima) y el
    // edificio quedaba chico a media pantalla mientras se dibuja en la iso. teclado_movil.js lo encaja (modelo + retícula)
    // en el mayor hueco libre de botones (1-dic-2026). En la PC no existe y no cambia nada.
    if (modo === "iso") { try { W().__hkmTeclado?.centraEnHueco?.(); } catch {} }
  };

  // ── herramientas y barra de opciones ────────────────────────────────────
  let herr: Herr = "modificar";
  let cadena = true;
  let pendiente: V3 | null = null;
  const usar = (h: Herr) => {
    // cada herramienta en SU vista, como Revit: Nivel solo en alzado; Eje, columnas, vigas, losas y muros en planta
    if (h === "nivel" && vista !== "alzado") activarAlzado(dirAlz);
    // …salvo en 3D: ahí se dibuja SIN salir de la isométrica, sobre el nivel activo (Jorge, 10-nov-2026:
    // «yo quiero ISOMÉTRICO»). Antes pulsar Columna/Viga/Losa/Muro en la vista 3D te mandaba a la planta.
    else if (h !== "nivel" && h !== "modificar" && vista === "alzado") activarNivel(zAct);
    herr = h; pendiente = null; limpiarFantasma(); quitarCotas();
    botones.forEach((b, id) => b.classList.toggle("on", id === h));
    // la herramienta CAD de debajo se apaga: los clics los lleva este modo
    try { W().__hekatanCadState?.setTool?.(h === "modificar" ? "select" : "none"); W().__hekatanCadResetPending?.(); } catch {}
    opc.innerHTML = ""; opc.style.display = "none";
    const boton = (t: string, f: () => void, title = "") => { const b = document.createElement("button"); b.textContent = t; b.title = title; b.onclick = f; opc.appendChild(b); return b; };
    const texto = (t: string) => { const s = document.createElement("span"); s.textContent = t; opc.appendChild(s); };
    // «⚡ Rápido»: dibujo rápido sobre los ejes (ETABS Quick Draw); apagado = solo el dibujo punto a punto de siempre
    const chkRapido = () => { const l = document.createElement("label"); l.dataset.rvRapido = "1"; l.title = "Dibujo rápido sobre los ejes (como el Quick Draw de ETABS): el cursor resalta el tramo, cruce o paño; clic = crear; arrastrar = ventana";
      l.innerHTML = `<input type="checkbox" ${rapido ? "checked" : ""}> ⚡ Rápido`;
      (l.firstChild as HTMLInputElement).onchange = (e) => { rapido = (e.target as HTMLInputElement).checked; try { localStorage.setItem("hk_revit_rapido", rapido ? "1" : "0"); } catch {} limpiarFantasma(); quitarCotaRapida(); };
      opc.appendChild(l); };
    if (h === "columna") {
      texto("Clic en un cruce (o ventana) · del nivel de abajo a este"); boton("Todos los ejes", () => todosLosEjes(), "Una columna en cada cruce de ejes, en este nivel").dataset.rvTodos = "1";
      boton("En ejes · todos los niveles", () => columnasEnEjes(true)); chkRapido();
    } else if (h === "viga") {
      const l = document.createElement("label"); l.innerHTML = `<input type="checkbox" ${cadena ? "checked" : ""}> Cadena`;
      (l.firstChild as HTMLInputElement).onchange = (e) => { cadena = (e.target as HTMLInputElement).checked; };
      opc.appendChild(l);
      texto("Clic en un tramo de eje (o ventana) · clic-clic entre cruces"); boton("Todos los ejes", () => todosLosEjes(), "Una viga en cada tramo de eje de este nivel").dataset.rvTodos = "1";
      boton("En ejes · todos los niveles", () => vigasEnEjes(true)); chkRapido();
    } else if (h === "losa") {
      texto("Clic DENTRO de un vano (o ventana)"); boton("Todos los ejes", () => todosLosEjes(), "Losa en todos los vanos de este nivel").dataset.rvTodos = "1";
      boton("Todas · todos los niveles", () => losasTodas(true)); chkRapido();
    } else if (h === "muro") {
      texto("Clic en un tramo de eje (o ventana) · clic-clic libre"); boton("Todos los ejes", () => todosLosEjes(), "Un muro en cada tramo de eje, del nivel de abajo a este").dataset.rvTodos = "1"; chkRapido();
    } else if (h === "eje") {
      texto("Clic-clic: el eje y su burbuja · la cota azul al eje paralelo se pulsa y se escribe");
      { const n = document.createElement("input"), d = document.createElement("input"); n.type = d.type = "number"; n.value = "1"; d.value = "5"; n.style.width = "46px"; d.style.width = "58px"; n.title = "Cuántas copias"; d.title = "Distancia entre copias (m)";
        texto("Replicar:"); opc.appendChild(n); texto("copia(s) cada"); opc.appendChild(d); texto("m");
        boton("⧉ Replicar eje", () => replicarEje(parseInt(n.value), parseFloat(d.value)), "Copia el eje seleccionado (o el último) y deja la cota azul editable"); }
    } else if (h === "nivel") {
      texto("Clic a la altura del nivel · la cota azul al nivel vecino se pulsa y se escribe");
      { const n = document.createElement("input"), d = document.createElement("input"); n.type = d.type = "number"; n.value = "1"; d.value = "3"; n.style.width = "46px"; d.style.width = "58px"; n.title = "Cuántas copias"; d.title = "Distancia entre copias (m)";
        texto("Replicar:"); opc.appendChild(n); texto("copia(s) cada"); opc.appendChild(d); texto("m");
        const cb = document.createElement("label"); cb.innerHTML = `<input type="checkbox" checked> con lo dibujado`; cb.title = "Copia también las columnas, vigas y losas del nivel"; opc.appendChild(cb);
        boton("⧉ Replicar nivel", () => replicarNivel(parseInt(n.value), parseFloat(d.value), (cb.firstChild as HTMLInputElement).checked), "Copia el nivel seleccionado (o el último) con su piso y deja la cota azul editable"); }
    }
    if (opc.childNodes.length) opc.style.display = "flex";
    // celular en la iso: la barra de opciones de la herramienta tapa la parte de arriba → se reencaja bajo ella
    if (vista === "3d") setTimeout(() => { try { W().__hkmTeclado?.centraEnHueco?.(); } catch {} }, 60);
    const ayuda: Record<Herr, string> = {
      modificar: "Modificar: un clic en un eje (planta) o en un nivel (alzado) enseña sus cotas, y se cambian pulsándolas.",
      eje: "EJE: clic en el inicio y en el final; la burbuja sale sola con la letra o el número siguiente.",
      nivel: "NIVEL: clic a la altura; se crea con su planta. La cota azul cambia la distancia al nivel vecino.",
      columna: "COLUMNA: pasa el cursor por un cruce de ejes y clic (o arrastra una ventana, o «Todos los ejes»). Esc termina.",
      viga: "VIGA: pasa el cursor por un tramo de eje y clic = viga de ese tramo · arrastra = ventana · o clic en un cruce y en el siguiente (cadena).",
      losa: "LOSA: pasa el cursor por un paño y clic (o ventana, o «Todos los ejes»).",
      muro: "MURO: clic en un tramo de eje (o ventana) · o clic en el inicio y en el final.",
    };
    cotaEn3D();
    const enNivel = vista === "3d" && h !== "modificar" && h !== "nivel" && h !== "eje"
      ? ` (en 3D: cota ${niveles().find((l) => Math.abs(l.z - zAct) < 1e-6)?.label ?? zAct}; para otra, la orden PT z=…)` : "";
    decir(ayuda[h] + enNivel);
  };

  const columnasEnEjes = (todos: boolean) => {
    const { xs, ys } = ejes(); if (!xs.length || !ys.length) { decir("Primero los ejes (botón Ejes)."); return; }
    const zs = todos ? niveles().map((l) => l.z) : [zAct];
    const n = editar(({ barra }) => { for (const z of zs) { const t = tramo(z); if (!t || (todos && t[1] !== z)) continue; for (const x of xs) for (const y of ys) barra([x, y, t[0]], [x, y, t[1]]); } });
    decir(`${n} columna${n === 1 ? "" : "s"} nueva${n === 1 ? "" : "s"} (las que ya estaban no se duplican).`);
  };
  const vigasEnEjes = (todos: boolean) => {
    const { xs, ys } = ejes(); if (!xs.length || !ys.length) { decir("Primero los ejes (botón Ejes)."); return; }
    const zs = todos ? niveles().map((l) => l.z).filter((z) => nivelAbajo(z) != null) : [zAct];
    const n = editar(({ barra }) => {
      for (const z of zs) {
        for (const y of ys) for (let i = 0; i + 1 < xs.length; i++) barra([xs[i], y, z], [xs[i + 1], y, z]);
        for (const x of xs) for (let j = 0; j + 1 < ys.length; j++) barra([x, ys[j], z], [x, ys[j + 1], z]);
      }
    });
    decir(`${n} viga${n === 1 ? "" : "s"} nueva${n === 1 ? "" : "s"}.`);
  };
  const vano = (x: number, y: number) => {
    const { xs, ys } = ejes();
    const i = xs.findIndex((v, k) => k + 1 < xs.length && x > v && x < xs[k + 1]);
    const j = ys.findIndex((v, k) => k + 1 < ys.length && y > v && y < ys[k + 1]);
    return i < 0 || j < 0 ? null : { x0: xs[i], x1: xs[i + 1], y0: ys[j], y1: ys[j + 1] };
  };
  const losasTodas = (todos: boolean) => {
    const { xs, ys } = ejes(); if (xs.length < 2 || ys.length < 2) { decir("Primero los ejes (botón Ejes)."); return; }
    const zs = todos ? niveles().map((l) => l.z).filter((z) => nivelAbajo(z) != null) : [zAct];
    const n = editar(({ area }) => { for (const z of zs) for (let i = 0; i + 1 < xs.length; i++) for (let j = 0; j + 1 < ys.length; j++)
      area([[xs[i], ys[j], z], [xs[i + 1], ys[j], z], [xs[i + 1], ys[j + 1], z], [xs[i], ys[j + 1], z]]); });
    decir(`${n} losa${n === 1 ? "" : "s"} nueva${n === 1 ? "" : "s"}.`);
  };

  // ── DIBUJO RÁPIDO SOBRE LOS EJES (ETABS «Quick Draw» / Revit «On Grids»), 1-dic-2026 ─────────────
  // Jorge: «cuando tengo una grilla, al pasar el cursor automáticamente se crean frames». Con Columna/Viga/Losa/Muro
  // activa el cursor RESALTA lo que se va a crear (el TRAMO de eje entre dos cruces, el CRUCE o la CELDA) con la barra o
  // el paño fantasma y su cota; un clic lo crea en el nivel activo. Arrastrar una VENTANA crea todo lo de dentro (cada
  // creación = un paso de deshacer). Lo que ya existe sale en rojo y no se duplica (ETABS tampoco duplica). En el celular
  // el toque hace lo mismo: mientras el dedo está abajo se ve la vista previa (tactil.ts manda pointermove) y al soltar crea.
  let rapido = true;
  try { rapido = localStorage.getItem("hk_revit_rapido") !== "0"; } catch {}
  type Obj = { tipo: "tramo" | "cruce" | "celda"; ps: V3[]; nombre: string; ya: boolean; L: number };
  const etiq = (k: 0 | 1, v: number) => listaEjes().find((e) => kEje(e) === k && Math.abs(e.start[k] - v) < 1e-6)?.label ?? v.toFixed(2);
  const kp = (p: number[]) => p.map((v) => Math.round(v * 1e4)).join(",");
  /** foto del modelo para saber qué existe: barras (no áreas) y firmas de áreas */
  const existente = () => {
    const P = (W().__hekatanDrawingPoints?.rawVal ?? []) as number[][], L = (W().__hekatanDrawingPolylines?.rawVal ?? []) as number[][];
    const A = new Set<number>((W().__hekatanDrawingAreas?.rawVal ?? []) as number[]);
    const segs: [number[], number[]][] = []; const areas = new Set<string>();
    L.forEach((pl, i) => {
      if (!pl || pl.length < 2) return;
      if (A.has(i)) { areas.add([...new Set(pl.map((j) => kp(P[j])))].sort().join("|")); return; }
      for (let s = 0; s + 1 < pl.length; s++) if (P[pl[s]] && P[pl[s + 1]]) segs.push([P[pl[s]], P[pl[s + 1]]]);
    });
    /** ¿el tramo a-b ya está cubierto por barras colineales (enteras o partidas en trozos)? */
    const barra = (a: V3, b: V3) => {
      const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], L2 = d[0] ** 2 + d[1] ** 2 + d[2] ** 2; if (!(L2 > 1e-12)) return false;
      const t = (p: number[]) => ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1] + (p[2] - a[2]) * d[2]) / L2;
      const fuera = (p: number[]) => { const u = t(p); return Math.hypot(p[0] - a[0] - u * d[0], p[1] - a[1] - u * d[1], p[2] - a[2] - u * d[2]); };
      const iv = segs.filter(([p, q]) => fuera(p) < 1e-4 && fuera(q) < 1e-4).map(([p, q]) => [Math.min(t(p), t(q)), Math.max(t(p), t(q))]).sort((u, v) => u[0] - v[0]);
      let hasta = 0; for (const [u, v] of iv) { if (u > hasta + 1e-6) break; hasta = Math.max(hasta, v); }
      return hasta >= 1 - 1e-6;
    };
    const area = (ps: V3[]) => areas.has([...new Set(ps.map(kp))].sort().join("|"));
    return { barra, area };
  };
  const ladoMuro = (a: V3, b: V3, t: [number, number]): V3[] => [[a[0], a[1], t[0]], [b[0], b[1], t[0]], [b[0], b[1], t[1]], [a[0], a[1], t[1]]];
  /** todo lo que la herramienta activa puede crear sobre los ejes del nivel activo */
  const objetivos = (h: Herr = herr): Obj[] => {
    const { xs, ys } = ejes(); const z = zAct, t = tramo(z), ex = existente(); const O: Obj[] = [];
    if (h === "columna") {
      if (!t) return O;
      for (const x of xs) for (const y of ys) O.push({ tipo: "cruce", ps: [[x, y, t[0]], [x, y, t[1]]], nombre: `cruce ${etiq(0, x)}-${etiq(1, y)}`, ya: ex.barra([x, y, t[0]], [x, y, t[1]]), L: t[1] - t[0] });
    } else if (h === "viga" || h === "muro") {
      if (h === "muro" && !t) return O;
      const add = (a: V3, b: V3, nombre: string) => O.push({ tipo: "tramo", ps: [a, b], nombre, ya: h === "viga" ? ex.barra(a, b) : ex.area(ladoMuro(a, b, t!)), L: Math.hypot(b[0] - a[0], b[1] - a[1]) });
      for (const y of ys) for (let i = 0; i + 1 < xs.length; i++) add([xs[i], y, z], [xs[i + 1], y, z], `tramo ${etiq(0, xs[i])}–${etiq(0, xs[i + 1])} del eje ${etiq(1, y)}`);
      for (const x of xs) for (let j = 0; j + 1 < ys.length; j++) add([x, ys[j], z], [x, ys[j + 1], z], `tramo ${etiq(1, ys[j])}–${etiq(1, ys[j + 1])} del eje ${etiq(0, x)}`);
    } else if (h === "losa") {
      for (let i = 0; i + 1 < xs.length; i++) for (let j = 0; j + 1 < ys.length; j++) {
        const ps: V3[] = [[xs[i], ys[j], z], [xs[i + 1], ys[j], z], [xs[i + 1], ys[j + 1], z], [xs[i], ys[j + 1], z]];
        O.push({ tipo: "celda", ps, nombre: `paño ${etiq(0, xs[i])}${etiq(0, xs[i + 1])}-${etiq(1, ys[j])}${etiq(1, ys[j + 1])}`, ya: ex.area(ps), L: xs[i + 1] - xs[i] });
      }
    }
    return O;
  };
  const centroP = (o: Obj): V3 => { const n = o.ps.length; return [0, 1, 2].map((k) => o.ps.reduce((s, p) => s + p[k], 0) / n) as V3; };
  const dSeg = (mx: number, my: number, A: number[], B: number[]) => { const vx = B[0] - A[0], vy = B[1] - A[1], L2 = vx * vx + vy * vy || 1;
    const t = ((mx - A[0]) * vx + (my - A[1]) * vy) / L2; return { t, d: Math.hypot(mx - (A[0] + Math.max(0, Math.min(1, t)) * vx), my - (A[1] + Math.max(0, Math.min(1, t)) * vy)) }; };
  /** lo que hay BAJO EL CURSOR (null = el dibujo de siempre: cadena de vigas, punto libre…) */
  const objetivoBajo = (ev: MouseEvent): Obj | null => {
    if (!rapido || pendiente || !["columna", "viga", "losa", "muro"].includes(herr)) return null;
    const O = objetivos(); if (!O.length) return null;
    const mx = ev.clientX, my = ev.clientY;
    if (herr === "columna") {
      let m: Obj | null = null, dm = 16;
      for (const o of O) { const s = aPantalla([o.ps[0][0], o.ps[0][1], zAct]); const d = Math.hypot(s[0] - mx, s[1] - my); if (d < dm) { dm = d; m = o; } }
      return m;
    }
    if (herr === "losa") { const q = enPlano(ev); if (!q) return null; return O.find((o) => q[0] > o.ps[0][0] && q[0] < o.ps[1][0] && q[1] > o.ps[0][1] && q[1] < o.ps[2][1]) ?? null; }
    // viga / muro: junto a un CRUCE manda el clic-clic de siempre (empieza una cadena); en medio del tramo, el tramo
    const { xs, ys } = ejes();
    for (const x of xs) for (const y of ys) { const s = aPantalla([x, y, zAct]); if (Math.hypot(s[0] - mx, s[1] - my) < 14) return null; }
    let m: Obj | null = null, dm = 12;
    for (const o of O) { const r = dSeg(mx, my, aPantalla(o.ps[0]), aPantalla(o.ps[1])); if (r.t > 0 && r.t < 1 && r.d < dm) { dm = r.d; m = o; } }
    return m;
  };
  // resaltado: banda gruesa (naranja = se crea, rojo = ya existe) y marca del cruce, en píxeles constantes
  const matH = new THREE.MeshBasicMaterial({ color: 0xf59e0b, depthTest: false, transparent: true, opacity: 0.6, side: THREE.DoubleSide });
  const matR = new THREE.MeshBasicMaterial({ color: 0xef4444, depthTest: false, transparent: true, opacity: 0.55, side: THREE.DoubleSide });
  const ppm = (p: V3) => { const c = ctx()!; const r = new THREE.Vector3().setFromMatrixColumn(c.camera.matrixWorld, 0);
    const A = aPantalla(p), B = aPantalla([p[0] + r.x, p[1] + r.y, p[2] + r.z]); return Math.hypot(A[0] - B[0], A[1] - B[1]) || 1; };
  const quad = (v: THREE.Vector3[], mat: THREE.Material) => { const g = new THREE.BufferGeometry().setFromPoints([v[0], v[1], v[2], v[0], v[2], v[3]]); const m = new THREE.Mesh(g, mat); m.renderOrder = 997; fant.add(m); };
  const perp = (a: V3, b: V3) => { const c = ctx()!; const d = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
    const vd = new THREE.Vector3(); c.camera.getWorldDirection(vd); const n = d.clone().cross(vd);
    return (n.length() < 1e-6 ? new THREE.Vector3().setFromMatrixColumn(c.camera.matrixWorld, 0) : n).normalize(); };
  const banda = (a: V3, b: V3, px: number, mat: THREE.Material) => {
    const n = perp(a, b).multiplyScalar(px / ppm(a) / 2), A = new THREE.Vector3(...a), B = new THREE.Vector3(...b);
    quad([A.clone().sub(n), B.clone().sub(n), B.clone().add(n), A.clone().add(n)], mat);
  };
  const marca = (p: V3, px: number, mat: THREE.Material) => {
    const c = ctx()!; const s = px / ppm(p) / 2, P = new THREE.Vector3(...p);
    const r = new THREE.Vector3().setFromMatrixColumn(c.camera.matrixWorld, 0).multiplyScalar(s), u = new THREE.Vector3().setFromMatrixColumn(c.camera.matrixWorld, 1).multiplyScalar(s);
    quad([P.clone().sub(r).sub(u), P.clone().add(r).sub(u), P.clone().add(r).add(u), P.clone().sub(r).add(u)], mat);
  };
  let cotaRapida = false;
  const resaltar = (o: Obj, conCota: boolean) => {
    const mat = o.ya ? matR : matH, t = tramo(zAct);
    if (o.tipo === "cruce") { marca([o.ps[0][0], o.ps[0][1], zAct], 18, mat); if (!o.ya) linea(o.ps); else banda(o.ps[0], o.ps[1], 6, mat); }
    else if (o.tipo === "tramo") {
      banda(o.ps[0], o.ps[1], 10, mat);
      if (!o.ya) { if (herr === "viga") linea(o.ps); else if (t) cara(ladoMuro(o.ps[0], o.ps[1], t)); }
    } else { if (o.ya) { quad(o.ps.map((p) => new THREE.Vector3(...p)), mat); } else { cara(o.ps); for (let i = 0; i < 4; i++) banda(o.ps[i], o.ps[(i + 1) % 4], 4, matH); } }
    if (!conCota) return;
    // la COTA del elemento (luz del tramo, altura de la columna, lados del paño), apartada unos píxeles para no tapar la barra
    const cs: Cota[] = [];
    const off = (a: V3, b: V3, px: number): [V3, V3] => { const n = perp(a, b).multiplyScalar(px / ppm(a)); return [[a[0] + n.x, a[1] + n.y, a[2] + n.z], [b[0] + n.x, b[1] + n.y, b[2] + n.z]]; };
    if (o.tipo === "celda") { const [a, b] = off(o.ps[0], o.ps[1], -22), [c2, d] = off(o.ps[1], o.ps[2], -22);
      cs.push({ a, b, valor: o.ps[1][0] - o.ps[0][0], prov: true }, { a: c2, b: d, valor: o.ps[2][1] - o.ps[1][1], prov: true }); }
    else { const [a, b] = off(o.ps[0], o.ps[1], 24); cs.push({ a, b, valor: o.L, prov: true }); }
    ponerCotas(cs); cotaRapida = true;
  };
  const quitarCotaRapida = () => { if (cotaRapida) { cotaRapida = false; quitarCotas(); } };
  const NOM: Record<string, [string, string]> = { columna: ["columna", "columnas"], viga: ["viga", "vigas"], losa: ["losa", "losas"], muro: ["muro", "muros"] };
  /** crea lo pedido en UN paso de deshacer; lo que ya existe se salta */
  const crearObjs = (O: Obj[]): number => {
    const t = tramo(zAct); const nuevos = O.filter((o) => !o.ya); if (!nuevos.length) return 0;
    if ((herr === "columna" || herr === "muro") && !t) { decir("Hace falta otro nivel (+ Nivel)."); return 0; }
    return editar(({ barra, area }) => {
      for (const o of nuevos) {
        if (herr === "columna" || herr === "viga") barra(o.ps[0], o.ps[1]);
        else if (herr === "muro") area(ladoMuro(o.ps[0], o.ps[1], t!));
        else if (herr === "losa") area(o.ps);
      }
    });
  };
  const informar = (n: number, saltadas: number) => {
    const [s, p] = NOM[herr] ?? ["elemento", "elementos"];
    decir(n ? `${n} ${n === 1 ? s : p} nueva${n === 1 ? "" : "s"} en ${N_label(zAct)}${saltadas ? ` (${saltadas} ya estaba${saltadas === 1 ? "" : "n"}: no se duplican)` : ""} · Ctrl+Z deshace.`
            : `Ahí ya ${saltadas === 1 ? "hay" : "están"} ${saltadas === 1 ? "la " + s : "las " + p}: no se duplica${saltadas === 1 ? "" : "n"}.`);
  };
  /** «Todos los ejes»: en todos los tramos / cruces / paños del nivel activo */
  const todosLosEjes = () => {
    const O = objetivos(); if (!O.length) { decir(ejes().xs.length ? "Hace falta otro nivel (+ Nivel)." : "Primero los ejes (botón Rejilla)."); return; }
    const n = crearObjs(O); informar(n, O.filter((o) => o.ya).length);
  };
  // VENTANA (arrastrar con el botón izquierdo): todo lo que tenga su centro dentro del rectángulo
  const rectV = document.createElement("div");
  rectV.style.cssText = "position:absolute;display:none;border:1.5px dashed #f59e0b;background:rgba(245,158,11,.10);pointer-events:none";
  raiz.appendChild(rectV);
  const enVentana = (x0: number, y0: number, x1: number, y1: number) => {
    const [a0, a1, b0, b1] = [Math.min(x0, x1), Math.max(x0, x1), Math.min(y0, y1), Math.max(y0, y1)];
    return objetivos().filter((o) => { const c = o.tipo === "cruce" ? [o.ps[0][0], o.ps[0][1], zAct] as V3 : centroP(o); const s = aPantalla(c); return s[0] >= a0 && s[0] <= a1 && s[1] >= b0 && s[1] <= b1; });
  };
  const previaVentana = (ev: MouseEvent) => {
    const hr = host.getBoundingClientRect();
    rectV.style.display = "block"; rectV.style.left = Math.min(abajo!.x, ev.clientX) - hr.left + "px"; rectV.style.top = Math.min(abajo!.y, ev.clientY) - hr.top + "px";
    rectV.style.width = Math.abs(ev.clientX - abajo!.x) + "px"; rectV.style.height = Math.abs(ev.clientY - abajo!.y) + "px";
    const c = ctx(); if (!c) return; if (!c.scene.children.includes(fant)) c.scene.add(fant);
    limpiarFantasma(); quitarCotaRapida();
    const O = enVentana(abajo!.x, abajo!.y, ev.clientX, ev.clientY); O.forEach((o) => resaltar(o, false));
    const nn = O.filter((o) => !o.ya).length, [s, p] = NOM[herr] ?? ["", ""];
    msg.textContent = `${herr.toUpperCase()} · ventana: ${nn} ${nn === 1 ? s : p} nueva${nn === 1 ? "" : "s"}${O.length - nn ? ` (${O.length - nn} ya existen)` : ""} · suelta para crear`;
    c.render();
  };
  const cerrarVentana = (ev: MouseEvent) => {
    rectV.style.display = "none";
    const O = enVentana(abajo!.x, abajo!.y, ev.clientX, ev.clientY);
    if (!O.length) { decir("La ventana no encierra ningún tramo, cruce ni paño de los ejes."); return; }
    informar(crearObjs(O), O.filter((o) => o.ya).length);
  };

  // ── ejes (rejilla) ──────────────────────────────────────────────────────
  // REJILLA = el «New Model» de ETABS / el «2D Frame» de SAP2000 en UN formulario (Fase 1, 1-dic-2026):
  // vanos X · vanos Y (0 = PÓRTICO 2D en XZ) · pisos · apoyos de la base · carga en vigas · losas.
  // Con «Estructura» puesto sale el modelo ENTERO y analizable de un golpe (columnas, vigas, losas, apoyos y
  // carga) y en UN solo paso de deshacer; sin él, solo ejes y niveles como antes. Tab = siguiente, Enter = Crear.
  const LS_REJ = "hk_revit_rejilla";
  const abrirEjes = () => {
    usar("modificar"); botones.get("ejes")!.classList.add("on");
    opc.innerHTML = ""; opc.style.display = "flex"; opc.dataset.hkForm = "rejilla";
    let g: any = {}; try { g = JSON.parse(localStorage.getItem(LS_REJ) || "{}"); } catch {}
    const campo = (v: string, t: string, w = 46) => { const i = document.createElement("input"); i.type = "text"; i.value = v; i.title = t; i.style.width = w + "px"; opc.appendChild(i); return i; };
    const tx = (t: string) => { const s = document.createElement("span"); s.textContent = t; opc.appendChild(s); return s; };
    tx("Vanos X"); const ix = campo(g.x ?? "3x5", "Vanos en X: «3x5» = 3 vanos de 5 m, o «5,6,5»", 52);
    tx("Vanos Y"); const iy = campo(g.y ?? "0", "Vanos en Y: «2x5»… · 0 = PÓRTICO 2D (plano XZ)", 52);
    tx("Pisos"); const iz = campo(g.z ?? "2x3", "Pisos: «2x3» = 2 pisos de 3 m, o «3.5,3,3»", 52);
    tx("Malla"); const im = campo(g.m ?? "0", "Malla de las losas: tamaño máximo de celda (m). 0 = un paño por vano. Las vigas se parten en los mismos nudos", 34); tx("m");
    tx("q losa"); const ia = campo(g.a ?? "5", "Carga de área en las losas (kN/m², hacia abajo). 0 = sin carga", 34); tx("kN/m²");
    tx("Base");
    const ib = document.createElement("select"); ib.title = "Apoyos en los nudos de la base";
    for (const [v, t] of [["emp", "Empotrada"], ["art", "Articulada"], ["no", "Sin apoyos"]]) { const o = document.createElement("option"); o.value = v; o.textContent = t; ib.appendChild(o); }
    ib.value = g.b ?? "emp";
    ib.style.cssText = "height:24px;background:#0a1622;border:1px solid #1e3a4a;border-radius:5px;color:#cdeefb;font:12px system-ui"; opc.appendChild(ib);
    tx("q vigas"); const iq = campo(g.q ?? "10", "Carga vertical en TODAS las vigas (kN/m, hacia abajo). 0 = sin carga", 40); tx("kN/m");
    const est = document.createElement("label"); est.title = "Columnas, vigas y (en 3D) losas en todos los niveles";
    est.innerHTML = `<input type="checkbox" ${g.e === false ? "" : "checked"}> Estructura`; opc.appendChild(est);
    const los = document.createElement("label"); los.title = "Losa en cada vano (solo en 3D)";
    los.innerHTML = `<input type="checkbox" ${g.l === false ? "" : "checked"}> Losas`; opc.appendChild(los);
    const b = document.createElement("button"); b.textContent = "Crear ⏎"; b.dataset.hkAceptar = "1"; opc.appendChild(b);
    const cE = est.firstChild as HTMLInputElement, cL = los.firstChild as HTMLInputElement;
    // Enter / Tab también sin el instalador global (la cinta se usa en otras páginas)
    opc.onkeydown = (e) => {
      const t = e.target as HTMLElement;
      if (e.key === "Enter" && t.tagName !== "BUTTON") { e.preventDefault(); e.stopPropagation(); b.click(); }
    };
    b.onclick = () => {
      try { localStorage.setItem(LS_REJ, JSON.stringify({ x: ix.value, y: iy.value, z: iz.value, m: im.value, a: ia.value, b: ib.value, q: iq.value, e: cE.checked, l: cL.checked })); } catch {}
      const num = (i: HTMLInputElement) => parseFloat(i.value.replace(",", ".")) || 0;
      crearRejilla(ix.value, iy.value, iz.value, { estructura: cE.checked, losas: cL.checked, base: ib.value as any, q: num(iq), malla: num(im), qLosa: num(ia) });
    };
    setTimeout(() => { ix.focus(); ix.select(); }, 30);
    decir("REJILLA: vanos X, vanos Y (0 = pórtico 2D), pisos, base y carga · Tab = siguiente · Enter = Crear.");
  };
  /** Losas MALLADAS en celdas ≤ `t` m en todos los niveles con nivel debajo, y las vigas de los ejes partidas en los
   *  MISMOS nudos (si no, la losa solo tocaría la viga en las esquinas, como avisa CLAUDE.md «losa COSIDA a las vigas»). */
  const losasMalladas = (t: number) => {
    const { xs, ys } = ejes(); if (xs.length < 2 || ys.length < 2) return 0;
    const parte = (v: number[]) => { const o: number[] = [v[0]]; for (let i = 0; i + 1 < v.length; i++) { const n = Math.max(1, Math.ceil((v[i + 1] - v[i]) / t - 1e-9)); for (let k = 1; k <= n; k++) o.push(+(v[i] + (v[i + 1] - v[i]) * k / n).toFixed(6)); } return o; };
    const X = parte(xs), Y = parte(ys);
    const zs = niveles().map((l) => l.z).filter((z) => nivelAbajo(z) != null);
    return editar(({ barra, area }) => {
      for (const z of zs) {
        for (const y of ys) for (let i = 0; i + 1 < X.length; i++) barra([X[i], y, z], [X[i + 1], y, z]);
        for (const x of xs) for (let j = 0; j + 1 < Y.length; j++) barra([x, Y[j], z], [x, Y[j + 1], z]);
        for (let i = 0; i + 1 < X.length; i++) for (let j = 0; j + 1 < Y.length; j++)
          area([[X[i], Y[j], z], [X[i + 1], Y[j], z], [X[i + 1], Y[j + 1], z], [X[i], Y[j + 1], z]]);
      }
    });
  };
  /** Crea la rejilla y, con `estructura`, el modelo entero; UN paso de deshacer y vista encuadrada. */
  const crearRejilla = (vx: string, vy: string, vz: string,
                        o: { estructura?: boolean; losas?: boolean; base?: "emp" | "art" | "no"; q?: number; malla?: number; qLosa?: number } = {}) => {
    const w = W();
    const marca = w.__hekatanUndoMarca?.() ?? 0;
    const dosD = !/[1-9]/.test(vy.replace(/^\s*0+([.,]0*)?\s*$/, ""));
    w.__hekatanGenerarRejilla?.(vx, dosD ? "" : vy, vz, false);
    w.__hekatanAjustarRejilla?.();
    if (o.estructura !== false) {
      columnasEnEjes(true);
      const malla = !dosD && o.losas !== false && o.malla && o.malla > 0 ? o.malla : 0;
      if (!malla) { vigasEnEjes(true); if (!dosD && o.losas !== false) losasTodas(true); }
      else losasMalladas(malla);
      // carga de ÁREA en las losas (kN/m², hacia abajo): la lee newBlank por índice de polilínea
      if (!dosD && o.losas !== false && o.qLosa) {
        const AQ: Map<number, number> = (w.__hekatanManualAreaLoads ??= new Map());
        for (const pi of (w.__hekatanDrawingAreas?.rawVal ?? []) as number[]) AQ.set(pi, -Math.abs(o.qLosa));
      }
      // apoyos y carga: por ÍNDICE de nudo / «polilínea:tramo», lo que lee newBlank
      const P = (w.__hekatanDrawingPoints?.rawVal ?? []) as number[][], L = (w.__hekatanDrawingPolylines?.rawVal ?? []) as number[][];
      const A = new Set<number>((w.__hekatanDrawingAreas?.rawVal ?? []) as number[]);
      const z0 = niveles()[0]?.z ?? 0;
      const sup: Map<number, boolean[]> | undefined = w.__hekatanManualSupports;
      if (sup && o.base !== "no") {
        // articulada en 2D: se impide el giro FUERA del plano (Rx, Rz) para que el pórtico no sea un mecanismo
        const d = o.base === "art" ? (dosD ? [true, true, true, true, false, true] : [true, true, true, false, false, false]) : [true, true, true, true, true, true];
        P.forEach((p, i) => { if (p && Math.abs(p[2] - z0) < 1e-6 && L.some((pl) => pl.includes(i))) sup.set(i, [...d]); });
      }
      const dl: Map<string, number[]> | undefined = w.__hekatanManualDistLoads;
      if (dl && o.q) L.forEach((pl, pi) => {
        if (A.has(pi) || pl.length < 2) return;
        for (let s = 0; s + 1 < pl.length; s++) { const a = P[pl[s]], c = P[pl[s + 1]]; if (a && c && Math.abs(a[2] - c[2]) < 1e-6 && a[2] > z0 + 1e-6) dl.set(`${pi}:${s}`, [0, 0, -Math.abs(o.q!)]); }
      });
      try { w.__hekatanRebuild?.(); } catch {}
    }
    w.__hekatanUndoUnir?.(marca);
    pintarNav();
    const N = niveles(); zAct = N.length ? N[N.length - 1].z : 0;
    usar("modificar");
    // ENCUADRE: 2D en el alzado Sur (el plano del pórtico), 3D en la isométrica; las dos veces (al pintar el visor cambia)
    // (el rebuild del modelo reencuadra la cámara en iso hacia los 400 ms: se repite después)
    const enc = () => { if (dosD) activarAlzado("S"); else { ver3D(); const M = niveles(); ponerPlano3D((M[1] ?? M[0])?.z ?? 0); } };
    enc(); setTimeout(enc, 450); setTimeout(enc, 1000);
    const nB = ((w.__hekatanDrawingPolylines?.rawVal ?? []) as number[][]).filter((pl) => pl.length >= 2).length;
    const nA = ((w.__hekatanDrawingAreas?.rawVal ?? []) as number[]).length;
    decir(`${dosD ? "Pórtico 2D" : "Edificio"} creado: ${nB} elementos${nA ? ` (${nA} celdas de losa${o.qLosa ? `, q = ${o.qLosa} kN/m²` : ""})` : ""}${o.base !== "no" && o.estructura !== false ? ", base " + (o.base === "art" ? "articulada" : "empotrada") : ""}${o.q ? `, q = ${o.q} kN/m en vigas` : ""}. Ctrl+Z lo deshace entero.`);
  };

  // ── clic en el lienzo: enganche a cruces de ejes y nudos del nivel ──────
  const rc = new THREE.Raycaster();
  const enPlano = (ev: MouseEvent): V3 | null => {
    const c = ctx(), cv = canvas(); if (!c || !cv) return null;
    const r = cv.getBoundingClientRect();
    rc.setFromCamera(new THREE.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1), c.camera);
    const p = new THREE.Vector3();
    if (vista === "alzado") { const fa = fachada(); if (!rc.ray.intersectPlane(new THREE.Plane(fa.normal, -fa.fijo), p)) return null; return fa.punto(fa.enX ? p.x : p.y, p.z); }
    return rc.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), -zAct), p) ? [p.x, p.y, zAct] : null;
  };
  const aPantalla = (p: V3) => {
    const c = ctx(), cv = canvas(); if (!c || !cv) return [1e9, 1e9];
    const r = cv.getBoundingClientRect(); const v = new THREE.Vector3(...p).project(c.camera);
    return [(v.x * 0.5 + 0.5) * r.width + r.left, (-v.y * 0.5 + 0.5) * r.height + r.top];
  };
  const enganchar = (ev: MouseEvent): { p: V3; tipo: string } | null => {
    const q = enPlano(ev); if (!q) return null;
    const { xs, ys } = ejes();
    const cand: { p: V3; tipo: string }[] = [];
    for (const x of xs) for (const y of ys) cand.push({ p: [x, y, zAct], tipo: "cruce de ejes" });
    for (const p of (W().__hekatanDrawingPoints?.rawVal ?? []) as number[][]) if (Math.abs(p[2] - zAct) < 1e-6) cand.push({ p: [p[0], p[1], zAct], tipo: "nudo" });
    let mejor: { p: V3; tipo: string } | null = null, dm = 16;
    for (const c of cand) { const s = aPantalla(c.p); const d = Math.hypot(s[0] - ev.clientX, s[1] - ev.clientY); if (d < dm) { dm = d; mejor = c; } }
    if (mejor) return mejor;
    // sobre un eje: se proyecta a él
    for (const x of xs) { const s = aPantalla([x, q[1], zAct]); if (Math.hypot(s[0] - ev.clientX, s[1] - ev.clientY) < 10) return { p: [x, +q[1].toFixed(2), zAct], tipo: "sobre eje" }; }
    for (const y of ys) { const s = aPantalla([q[0], y, zAct]); if (Math.hypot(s[0] - ev.clientX, s[1] - ev.clientY) < 10) return { p: [+q[0].toFixed(2), y, zAct], tipo: "sobre eje" }; }
    return { p: [Math.round(q[0] * 4) / 4, Math.round(q[1] * 4) / 4, zAct], tipo: "libre (0.25 m)" };
  };

  // fantasma (vista previa) en la escena
  const fant = new THREE.Group(); fant.name = "hk-revit-fantasma"; fant.renderOrder = 999;
  const matL = new THREE.LineBasicMaterial({ color: 0x22d3ee, depthTest: false, transparent: true });
  const matM = new THREE.MeshBasicMaterial({ color: 0x22d3ee, depthTest: false, transparent: true, opacity: 0.25, side: THREE.DoubleSide });
  const limpiarFantasma = () => { while (fant.children.length) { const o = fant.children.pop() as any; o.geometry?.dispose?.(); } ctx()?.render?.(); };
  const linea = (ps: V3[]) => { const g = new THREE.BufferGeometry().setFromPoints(ps.map((p) => new THREE.Vector3(...p))); const l = new THREE.Line(g, matL); l.renderOrder = 999; fant.add(l); };
  const cara = (ps: V3[]) => { const g = new THREE.BufferGeometry(); const v = ps.map((p) => new THREE.Vector3(...p));
    g.setFromPoints([v[0], v[1], v[2], v[0], v[2], v[3]]); const m = new THREE.Mesh(g, matM); m.renderOrder = 998; fant.add(m); };
  const cruz = (p: V3, s: number) => { linea([[p[0] - s, p[1], p[2]], [p[0] + s, p[1], p[2]]]); linea([[p[0], p[1] - s, p[2]], [p[0], p[1] + s, p[2]]]); };
  // En 3D la cota del nivel activo es la del PLANO DE TRABAJO del CAD (orden PT z=3, Plano de trabajo › Cota Z):
  // así se pone una viga o una losa a 3 m sin salir de la isométrica.
  const cotaEn3D = () => { if (vista !== "3d") return; const wz = Number(W().__hekatanCadState?.get?.()?.workZ); if (isFinite(wz)) zAct = wz; };
  const vistaPrevia = (ev: MouseEvent) => {
    cotaEn3D();
    const c = ctx(); if (!c) return;
    if (!c.scene.children.includes(fant)) c.scene.add(fant);
    limpiarFantasma();
    if (herr === "nivel") { previaNivel(ev); c.render(); return; }
    const o = objetivoBajo(ev);
    if (o) {
      resaltar(o, true);
      const [s] = NOM[herr] ?? [""];
      msg.textContent = `${herr.toUpperCase()} · ${o.nombre} (${herr === "losa" ? `${o.ps[1][0] - o.ps[0][0]} × ${o.ps[2][1] - o.ps[1][1]} m` : `L = ${o.L.toFixed(2)} m`}) · ${o.ya ? `ya hay ${s}: no se duplica` : `clic = ${s} · arrastra = ventana`}`;
      c.render(); return;
    }
    quitarCotaRapida();
    const e = enganchar(ev); if (!e) return;
    const p = e.p, t = tramo(zAct);
    cruz(p, 0.4);
    if (herr === "eje") { previaEje(p); c.render(); return; }
    if (herr === "columna" && t) linea([[p[0], p[1], t[0]], [p[0], p[1], t[1]]]);
    if ((herr === "viga") && pendiente) linea([pendiente, p]);
    if (herr === "muro" && pendiente && t) cara([[pendiente[0], pendiente[1], t[0]], [p[0], p[1], t[0]], [p[0], p[1], t[1]], [pendiente[0], pendiente[1], t[1]]]);
    if (herr === "losa") { const q = enPlano(ev); const v = q && vano(q[0], q[1]); if (v) cara([[v.x0, v.y0, zAct], [v.x1, v.y0, zAct], [v.x1, v.y1, zAct], [v.x0, v.y1, zAct]]); }
    msg.textContent = `${herr.toUpperCase()} · ${e.tipo} (${p[0].toFixed(2)}, ${p[1].toFixed(2)}, ${p[2].toFixed(2)})`;
    c.render();
  };
  const alClic = (ev: MouseEvent) => {
    cotaEn3D();
    if (herr === "nivel") { clicNivel(ev); return; }
    const o = objetivoBajo(ev);
    if (o) { quitarCotaRapida(); informar(crearObjs([o]), o.ya ? 1 : 0); return; }
    const e = enganchar(ev); if (!e) return;
    if (herr === "eje") { clicEje(e.p); return; }
    const p = e.p, t = tramo(zAct);
    if (herr === "columna") {
      if (!t) { decir("Hace falta otro nivel (+ Nivel)."); return; }
      const n = editar(({ barra }) => { barra([p[0], p[1], t[0]], [p[0], p[1], t[1]]); });
      decir(n ? `Columna en (${p[0]}, ${p[1]}).` : "Ahí ya hay una columna.");
    } else if (herr === "viga") {
      if (!pendiente) { pendiente = p; decir("VIGA: clic en el final."); return; }
      const a = pendiente; editar(({ barra }) => { barra(a, p); });
      pendiente = cadena ? p : null;
      decir(cadena ? "Viga puesta · sigue en cadena (Esc termina)." : "Viga puesta.");
    } else if (herr === "muro") {
      if (!t) { decir("Hace falta otro nivel (+ Nivel)."); return; }
      if (!pendiente) { pendiente = p; decir("MURO: clic en el final."); return; }
      const a = pendiente; pendiente = null;
      editar(({ area }) => { area([[a[0], a[1], t[0]], [p[0], p[1], t[0]], [p[0], p[1], t[1]], [a[0], a[1], t[1]]]); });
      decir("Muro puesto.");
    } else if (herr === "losa") {
      const q = enPlano(ev); const v = q && vano(q[0], q[1]);
      if (!v) { decir("Clic DENTRO de un vano (entre cuatro ejes)."); return; }
      const n = editar(({ area }) => { area([[v.x0, v.y0, zAct], [v.x1, v.y0, zAct], [v.x1, v.y1, zAct], [v.x0, v.y1, zAct]]); });
      decir(n ? "Losa puesta." : "Ese vano ya tiene losa.");
    }
  };


  // ── LO QUE SE VE EN UN ALZADO (Revit): las líneas de nivel con su rótulo a un lado, fuera del edificio,
  // y los ejes que cortan la fachada en VERTICAL con la burbuja arriba. Las del visor están pensadas para la
  // planta (un eje en alzado es un punto), así que en alzado se dibujan aquí.
  const grupoDatos = new THREE.Group(); grupoDatos.name = "hk-revit-datos";
  const matDato = new THREE.LineDashedMaterial({ color: 0x94a3b8, dashSize: 0.35, gapSize: 0.18, transparent: true, opacity: 0.8, depthTest: false });
  const capaDatos = document.createElement("div"); capaDatos.style.cssText = "position:absolute;inset:0;pointer-events:none";
  raiz.insertBefore(capaDatos, raiz.firstChild);
  let bucleDatos = 0;
  function limpiarDatos() {
    cancelAnimationFrame(bucleDatos); bucleDatos = 0; capaDatos.innerHTML = "";
    while (grupoDatos.children.length) { const o = grupoDatos.children.pop() as any; o.geometry?.dispose?.(); }
    // las líneas de nivel del visor vuelven a verse
    for (const nom of ["levels", "axis-grids"])
      ctx()?.scene?.getObjectByName(nom)?.traverse((o: any) => { if (o.userData?.ocultoAlzado) { o.visible = true; delete o.userData.ocultoAlzado; } });
    ctx()?.render?.();
  }
  function pintarDatos() {
    limpiarDatos();
    if (vista !== "alzado") return;
    const c = ctx(); if (!c) return;
    if (!c.scene.children.includes(grupoDatos)) c.scene.add(grupoDatos);
    // las del visor (pensadas para planta) se esconden en alzado: aquí van las de la fachada
    for (const nom of ["levels", "axis-grids"]) {
      const g = c.scene.getObjectByName(nom);
      g?.traverse((o: any) => { if (o !== g && o.visible && o.type !== "Group") { o.visible = false; o.userData.ocultoAlzado = true; } });
    }
    const fa = fachada(), N = niveles();
    const zTop = N.length ? Math.max(...N.map((l) => l.z)) : 3, zBot = N.length ? Math.min(...N.map((l) => l.z)) : 0;
    const vu = Math.max(1.5, 0.12 * (fa.u1 - fa.u0)), vz = Math.max(1.0, 0.12 * (zTop - zBot));
    const raya = (a: V3, b: V3) => { const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(...a), new THREE.Vector3(...b)]);
      const l = new THREE.Line(g, matDato); l.computeLineDistances(); l.renderOrder = 997; grupoDatos.add(l); };
    // niveles: de un lado a otro de la fachada, sobresaliendo; el rótulo va FUERA, en el lado izquierdo de la pantalla
    // el lado IZQUIERDO de la pantalla: Sur y Este tienen la u creciendo hacia la derecha; Norte y Oeste, al revés
    const izq = dirAlz === "S" || dirAlz === "E" ? fa.u0 - vu : fa.u1 + vu;
    for (const l of N) raya(fa.punto(fa.u0 - vu, l.z), fa.punto(fa.u1 + vu, l.z));
    // ejes que cortan la fachada: perpendiculares a ella (Sur/Norte: los de x constante; Este/Oeste: los de y constante)
    const A = listaEjes().filter((a) => kEje(a) === (fa.enX ? 0 : 1));
    for (const a of A) { const u = a.start[fa.enX ? 0 : 1]; raya(fa.punto(u, zBot - vz * 0.5), fa.punto(u, zTop + vz)); }
    c.render();
    // rótulos HTML (nítidos, tamaño fijo), anclados por su borde hacia fuera: no tocan nada del modelo
    const etiquetas = () => {
      capaDatos.innerHTML = "";
      const hr = host.getBoundingClientRect();
      for (const l of N) {
        const [x, y] = aPantalla(fa.punto(izq, l.z));
        const e = document.createElement("div"); e.textContent = `${l.label}`;
        const derecha = true;   // está en el lado izquierdo: crece hacia la izquierda, alejándose del edificio
        e.style.cssText = `position:absolute;top:${y - hr.top}px;left:${x - hr.left}px;transform:translate(${derecha ? "-100%" : "0"},-50%);` +
          "margin:0 6px;background:#0b1220;border:1px solid #94a3b8;color:#e2e8f0;font:600 11px Consolas,monospace;padding:1px 6px;border-radius:3px;white-space:nowrap";
        capaDatos.appendChild(e);
      }
      for (const a of A) {
        const u = a.start[fa.enX ? 0 : 1]; const [x, y] = aPantalla(fa.punto(u, zTop + vz));
        const e = document.createElement("div"); e.textContent = a.label;
        e.style.cssText = `position:absolute;top:${y - hr.top}px;left:${x - hr.left}px;transform:translate(-50%,-100%);` +
          "width:24px;height:24px;border-radius:50%;background:#0b1220;border:2px solid #cbd5e1;color:#e2e8f0;font:700 12px Consolas,monospace;display:flex;align-items:center;justify-content:center";
        capaDatos.appendChild(e);
      }
      bucleDatos = requestAnimationFrame(etiquetas);
    };
    etiquetas();
  }

  // ── COTAS TEMPORALES (Revit) ────────────────────────────────────────────
  // Sacado de la interfaz de Revit (UIFrameworkRes.dll, ayuda de «Temporary Dimensions»):
  // «Temporary dimensions are created to the nearest perpendicular component and increment by the
  // increment value specified for snap increments». O sea: al dibujar o designar un eje o un nivel sale una
  // cota azul hasta el paralelo MÁS CERCANO; se pulsa el número, se escribe y el elemento se mueve.
  type Cota = { a: V3; b: V3; valor: number; aplicar?: (v: number) => string | null; prov?: boolean };
  let cotas: Cota[] = [];
  const capa = document.createElement("div"); capa.className = "rv-cotas";
  capa.style.cssText = "position:absolute;inset:0;pointer-events:none";
  raiz.insertBefore(capa, raiz.firstChild);
  let bucle = 0;
  const pintarCotas = () => {
    capa.innerHTML = "";
    if (!cotas.length) return;
    const hr = host.getBoundingClientRect();
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg"); svg.setAttribute("width", "100%"); svg.setAttribute("height", "100%");
    svg.style.cssText = "position:absolute;inset:0;overflow:visible"; capa.appendChild(svg);
    for (const c of cotas) {
      const [ax, ay] = aPantalla(c.a), [bx, by] = aPantalla(c.b);
      const x1 = ax - hr.left, y1 = ay - hr.top, x2 = bx - hr.left, y2 = by - hr.top;
      const L = Math.hypot(x2 - x1, y2 - y1) || 1, nx = -(y2 - y1) / L * 6, ny = (x2 - x1) / L * 6;
      const ln = (a: number, b: number, c2: number, d: number) => { const l = document.createElementNS(NS, "line");
        l.setAttribute("x1", String(a)); l.setAttribute("y1", String(b)); l.setAttribute("x2", String(c2)); l.setAttribute("y2", String(d));
        l.setAttribute("stroke", "#38bdf8"); l.setAttribute("stroke-width", "1.5"); svg.appendChild(l); };
      ln(x1, y1, x2, y2); ln(x1 - nx, y1 - ny, x1 + nx, y1 + ny); ln(x2 - nx, y2 - ny, x2 + nx, y2 + ny);
      const t = document.createElement("div"); t.className = "rv-cota-t"; t.textContent = c.valor.toFixed(2);
      t.style.cssText = `position:absolute;left:${(x1 + x2) / 2}px;top:${(y1 + y2) / 2}px;transform:translate(-50%,-50%);` +
        "background:#0b1220;border:1px solid #38bdf8;color:#7dd3fc;font:600 12px Consolas,monospace;padding:1px 6px;border-radius:4px;" +
        (c.aplicar ? "pointer-events:auto;cursor:text" : "pointer-events:none");
      if (c.aplicar) t.title = "Pulsa para escribir la distancia";
      if (c.aplicar) t.addEventListener("pointerdown", (ev) => {
        ev.stopPropagation(); ev.preventDefault();
        const i = document.createElement("input"); i.type = "text"; i.value = c.valor.toFixed(2); i.className = "rv-cota-in";
        i.style.cssText = t.style.cssText + ";width:64px;outline:none;color:#ecfeff;border-color:#22d3ee";
        cancelAnimationFrame(bucle); bucle = 0;
        t.replaceWith(i); setTimeout(() => { i.focus(); i.select(); }, 0);
        let hecho = false;
        const fin = (ok: boolean) => {
          if (hecho) return; hecho = true;
          if (ok) { const e = c.aplicar!(parseFloat(i.value.replace(",", "."))); if (e) decir(e); }
          seguirCotas();
        };
        i.addEventListener("keydown", (k) => { k.stopPropagation(); if (k.key === "Enter") fin(true); if (k.key === "Escape") fin(false); });
        i.addEventListener("blur", () => setTimeout(() => { if (document.hasFocus() && document.activeElement !== i) fin(false); }, 0));
      });
      capa.appendChild(t);
    }
  };
  // las cotas siguen a la cámara (zoom, órbita) mientras estén puestas
  const seguirCotas = () => {
    cancelAnimationFrame(bucle); bucle = 0;
    const paso = () => { if (!cotas.length) { capa.innerHTML = ""; return; } if (!capa.querySelector(".rv-cota-in")) pintarCotas(); bucle = requestAnimationFrame(paso); };
    paso();
  };
  const ponerCotas = (cs: Cota[]) => { cotas = cs; seguirCotas(); };
  function quitarCotas() { cotas = []; capa.innerHTML = ""; cancelAnimationFrame(bucle); bucle = 0; datoSel = null; }

  type Eje = { label: string; start: number[]; end: number[] };
  const listaEjes = () => (W().__hekatanAxisGrids ?? []) as Eje[];
  const kEje = (a: Eje) => (Math.abs(a.start[0] - a.end[0]) < 1e-6 ? 0 : Math.abs(a.start[1] - a.end[1]) < 1e-6 ? 1 : -1);
  /** cotas de un eje a sus paralelos vecinos (el de antes y el de después) */
  const cotasDeEje = (label: string, solo1 = false): Cota[] => {
    const A = listaEjes(); const ax = A.find((a) => a.label === label); if (!ax) return [];
    const k = kEje(ax); if (k < 0) return [];
    const pos = ax.start[k], o = 1 - k;
    const lo = Math.min(ax.start[o], ax.end[o]), hi = Math.max(ax.start[o], ax.end[o]);
    const par = A.filter((a) => a !== ax && kEje(a) === k).map((a) => a.start[k]).sort((u, v) => u - v);
    const antes = par.filter((v) => v < pos - 1e-9).pop(), despues = par.find((v) => v > pos + 1e-9);
    let vecinos = [antes, despues].filter((v) => v !== undefined) as number[];
    if (solo1 && vecinos.length > 1) vecinos = [vecinos.sort((u, v) => Math.abs(u - pos) - Math.abs(v - pos))[0]];
    const along = ax.end[o] >= ax.start[o] ? hi - 0.18 * (hi - lo) : lo + 0.18 * (hi - lo);
    return vecinos.map((n) => {
      const a: V3 = [0, 0, zAct], b: V3 = [0, 0, zAct];
      (a as number[])[k] = n; (b as number[])[k] = pos; (a as number[])[o] = along; (b as number[])[o] = along;
      return { a, b, valor: Math.abs(pos - n), aplicar: (v: number) => {
        if (!(v > 0)) return "La distancia tiene que ser mayor que cero.";
        const nuevo = +(n + Math.sign(pos - n) * v).toFixed(6); const e = moverEje(label, nuevo);
        if (!e) { datoSel = { tipo: "eje", id: label }; ponerCotas(cotasDeEje(label)); } return e;
      } };
    });
  };
  /** cotas de un nivel a sus vecinos, dibujadas en el alzado frente */
  const cotasDeNivel = (z: number, solo1 = false): Cota[] => {
    const N = niveles(); const i = N.findIndex((l) => Math.abs(l.z - z) < 1e-6); if (i < 0) return [];
    let vecinos = [N[i - 1]?.z, N[i + 1]?.z].filter((v) => v !== undefined) as number[];
    if (solo1 && vecinos.length > 1) vecinos = [N[i - 1].z];
    const fa = fachada(), um = uCota(fa);
    return vecinos.map((n) => ({ a: fa.punto(um, n), b: fa.punto(um, z), valor: Math.abs(z - n), aplicar: (v: number) => {
      if (!(v > 0)) return "La distancia tiene que ser mayor que cero.";
      const nuevo = +(n + Math.sign(z - n) * v).toFixed(6); const e = moverNivel(z, nuevo);
      if (!e) { pintarDatos(); datoSel = { tipo: "nivel", id: String(nuevo) }; ponerCotas(cotasDeNivel(nuevo)); } return e;
    } }));
  };
  let datoSel: { tipo: "eje" | "nivel"; id: string } | null = null;
  /** Modificar: ¿el clic cae sobre un eje (planta) o un nivel (alzado)? */
  /** ¿Hay un nudo o una barra del MODELO bajo el cursor (≤ 8 px)? Entonces manda la selección, no el eje. */
  const modeloBajo = (ev: MouseEvent): boolean => {
    const P = (W().__hekatanDrawingPoints?.rawVal ?? []) as V3[], L = (W().__hekatanDrawingPolylines?.rawVal ?? []) as number[][];
    const tol = 8, mx = ev.clientX, my = ev.clientY;
    const pant = P.map((p) => aPantalla(p));
    for (const [x, y] of pant) if (Math.hypot(x - mx, y - my) <= tol) return true;
    for (const pl of L) for (let i = 0; i + 1 < (pl?.length ?? 0); i++) {
      const A = pant[pl[i]], B = pant[pl[i + 1]]; if (!A || !B) continue;
      const vx = B[0] - A[0], vy = B[1] - A[1], L2 = vx * vx + vy * vy || 1;
      const t = Math.max(0, Math.min(1, ((mx - A[0]) * vx + (my - A[1]) * vy) / L2));
      if (Math.hypot(mx - (A[0] + t * vx), my - (A[1] + t * vy)) <= tol / 2) return true;
    }
    return false;
  };
  const designarDato = (ev: MouseEvent): boolean => {
    // Como Revit/AutoCAD: el elemento del modelo manda sobre la línea de referencia. En planta TODOS los
    // nudos están sobre ejes y el clic se iba al eje (enseñaba sus cotas): no se podía seleccionar ni un
    // nudo, ni cerrar una ventana de selección cerca de un eje (Jorge, 18-oct-2026).
    if (modeloBajo(ev) || W().__hekatanRectEnCurso?.()) return false;
    const d = (p: V3, q: V3) => { const [ax, ay] = aPantalla(p), [bx, by] = aPantalla(q);
      const vx = bx - ax, vy = by - ay, L2 = vx * vx + vy * vy || 1; const t = Math.max(0, Math.min(1, ((ev.clientX - ax) * vx + (ev.clientY - ay) * vy) / L2));
      return Math.hypot(ev.clientX - (ax + t * vx), ev.clientY - (ay + t * vy)); };
    if (vista === "planta") {
      let mejor: Eje | null = null, dm = 7;
      // la línea del eje se DIBUJA hasta el borde de la rejilla (y la burbuja más allá): ese tramo, fuera del
      // modelo, es donde se designa el eje cuando sobre él hay vigas (que mandan)
      const R = (W().__hekatanGridConfig ?? {}).rect;
      for (const a of listaEjes()) {
        let p0: V3 = [a.start[0], a.start[1], zAct], p1: V3 = [a.end[0], a.end[1], zAct];
        if (R) { if (Math.abs(p0[0] - p1[0]) < 1e-9) { p0 = [p0[0], R.y0, zAct]; p1 = [p1[0], R.y1, zAct]; } else if (Math.abs(p0[1] - p1[1]) < 1e-9) { p0 = [R.x0, p0[1], zAct]; p1 = [R.x1, p1[1], zAct]; } }
        const dd = d(p0, p1); if (dd < dm) { dm = dd; mejor = a; }
      }
      if (!mejor) return false;
      datoSel = { tipo: "eje", id: mejor.label }; ponerCotas(cotasDeEje(mejor.label));
      decir(`Eje ${mejor.label} designado: pulsa una cota azul y escribe la distancia.`); return true;
    }
    if (vista === "alzado") {
      const fa = fachada();
      let mejor: number | null = null, dm = 7;
      for (const l of niveles()) { const dd = d(fa.punto(fa.u0 - 2, l.z), fa.punto(fa.u1 + 2, l.z)); if (dd < dm) { dm = dd; mejor = l.z; } }
      if (mejor === null) return false;
      const zz = mejor;
      datoSel = { tipo: "nivel", id: String(zz) }; ponerCotas(cotasDeNivel(zz));
      decir(`Nivel ${niveles().find((l) => l.z === zz)?.label} designado: pulsa una cota azul y escribe la distancia.`); return true;
    }
    return false;
  };

  // ── herramienta EJE (GR): dos clics, burbuja sola, cota al paralelo más cercano ─────────────
  const siguienteEtiqueta = (vertical: boolean) => {
    const A = listaEjes();
    if (vertical) {   // letra: x constante (corre en Y), como lo hace la Rejilla
      const usadas = new Set(A.filter((a) => !/^\d+$/.test(a.label)).map((a) => a.label));
      for (let i = 0; i < 702; i++) { const l = i < 26 ? String.fromCharCode(65 + i) : String.fromCharCode(64 + Math.floor(i / 26)) + String.fromCharCode(65 + (i % 26)); if (!usadas.has(l)) return l; }
      return "Z" + A.length;
    }
    const nums = A.filter((a) => /^\d+$/.test(a.label)).map((a) => +a.label);
    return String((nums.length ? Math.max(...nums) : 0) + 1);
  };
  const finEje = (p: V3): V3 => {   // ortogonal: horizontal o vertical según hacia dónde va el ratón
    if (!pendiente) return p;
    return Math.abs(p[0] - pendiente[0]) >= Math.abs(p[1] - pendiente[1]) ? [p[0], pendiente[1], zAct] : [pendiente[0], p[1], zAct];
  };
  const cotaProvisional = (a: V3, b: V3): Cota[] => {
    const vertical = Math.abs(a[0] - b[0]) < 1e-9, k = vertical ? 0 : 1, o = 1 - k, pos = a[k];
    const par = listaEjes().filter((e) => kEje(e) === k).map((e) => e.start[k]);
    if (!par.length) return [];
    const n = par.reduce((m, v) => (Math.abs(v - pos) < Math.abs(m - pos) ? v : m), par[0]);
    const along = a[o] + 0.82 * (b[o] - a[o]);
    const p1: V3 = [0, 0, zAct], p2: V3 = [0, 0, zAct]; p1[k] = n; p2[k] = pos; p1[o] = along; p2[o] = along;
    return Math.abs(pos - n) > 1e-9 ? [{ a: p1, b: p2, valor: Math.abs(pos - n) }] : [];
  };
  // la cota EDITABLE del último elemento se queda puesta (como en Revit, hasta empezar el siguiente);
  // la provisional del que se está dibujando va al lado, solo para leer
  const fijas = () => cotas.filter((c) => c.aplicar && !c.prov);
  function previaEje(p: V3) {
    if (!pendiente) return;
    const q = finEje(p);
    linea([pendiente, q]);
    ponerCotas([...fijas(), ...cotaProvisional(pendiente, q)]);
  }
  function clicEje(p: V3) {
    if (!pendiente) { quitarCotas(); pendiente = p; decir("EJE: clic en el final."); return; }
    const a = pendiente, b = finEje(p); pendiente = null;
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 0.5) { decir("El eje es demasiado corto."); return; }
    const vertical = Math.abs(a[0] - b[0]) < 1e-9;
    const k = vertical ? 0 : 1;
    if (listaEjes().some((e) => kEje(e) === k && Math.abs(e.start[k] - a[k]) < 1e-6)) { decir("Ya hay un eje ahí."); return; }
    const label = siguienteEtiqueta(vertical);
    W().__hekatanPushUndo?.();
    listaEjes().push({ label, start: [a[0], a[1], 0], end: [b[0], b[1], 0] });
    W().__hekatanRefreshAxes?.(); W().__hekatanAjustarRejilla?.(); pintarNav(); limpiarFantasma();
    datoSel = { tipo: "eje", id: label }; ponerCotas(cotasDeEje(label, true));
    decir(`Eje ${label} creado. Pulsa la cota azul para fijar la distancia exacta.`);
  }

  // ── REPLICAR (como copiar un eje o un nivel en Revit): n copias a una distancia, y la cota azul de la última se edita ──
  function replicarEje(n: number, d: number) { unPaso(() => replicarEje0(n, d)); }
  function replicarEje0(n: number, d: number) {
    const A = listaEjes(); const base = (datoSel?.tipo === "eje" ? A.find((a) => a.label === datoSel!.id) : undefined) ?? A[A.length - 1];
    if (!base) { decir("REPLICAR: primero un eje (dibújalo o pulsa uno con Modificar)."); return; }
    const k = kEje(base); if (k < 0) { decir("REPLICAR: solo ejes horizontales o verticales."); return; }
    if (!(n >= 1) || !(d !== 0) || !isFinite(d)) { decir("REPLICAR: copias ≥ 1 y distancia distinta de 0."); return; }
    let ultimo = base.label;
    for (let i = 1; i <= n; i++) {
      const pos = +(base.start[k] + i * d).toFixed(6);
      if (A.some((a) => kEje(a) === k && Math.abs(a.start[k] - pos) < 1e-6)) { decir(`Ya hay un eje en ${pos} m.`); break; }
      const label = siguienteEtiqueta(k === 0); const s0 = [...base.start], e0 = [...base.end]; s0[k] = pos; e0[k] = pos;
      A.push({ label, start: s0, end: e0 }); ultimo = label;
    }
    W().__hekatanRefreshAxes?.(); W().__hekatanAjustarRejilla?.(); pintarNav(); limpiarFantasma();
    datoSel = { tipo: "eje", id: ultimo }; ponerCotas(cotasDeEje(ultimo, true));
    decir(`Replicado: ${n} eje(s) cada ${d} m. Pulsa la cota azul de «${ultimo}» para ajustar la distancia.`);
  }
  function replicarNivel(n: number, h: number, conLoDibujado = false) { unPaso(() => replicarNivel0(n, h, conLoDibujado)); }
  function replicarNivel0(n: number, h: number, conLoDibujado = false) {
    const N = niveles(); if (!N.length) { decir("REPLICAR: no hay niveles."); return; }
    if (!(n >= 1) || !(h !== 0) || !isFinite(h)) { decir("REPLICAR: copias ≥ 1 y altura distinta de 0."); return; }
    const z0 = datoSel?.tipo === "nivel" ? +datoSel.id : (N.some((l) => Math.abs(l.z - zAct) < 1e-6) ? zAct : N[N.length - 1].z); let ultimo = z0;
    // «con lo dibujado»: el piso entero (nudos, columnas, vigas, losas de ESE nivel) se copia a cada nivel nuevo
    let copiados = 0;
    if (conLoDibujado) {
      const w = W(); const sel: Set<string> | undefined = w.__hekatanSelection;
      const P = (w.__hekatanDrawingPoints?.rawVal ?? []) as number[][], L = (w.__hekatanDrawingPolylines?.rawVal ?? []) as number[][];
      if (sel) {
        sel.clear(); const enNivel = (i: number) => !!P[i] && Math.abs(P[i][2] - z0) < 1e-6;
        const usados = new Set<number>();
        // el PISO = lo que está en el nivel (vigas, losas) + las COLUMNAS que llegan a él desde el nivel de abajo (1-dic-2026:
        // el botón decía «copia también las columnas» y no las copiaba: replicar un piso en el celular daba vigas en el aire)
        const zb = nivelAbajo(z0) ?? -Infinity;
        const columna = (pl: number[]) => pl.every((q) => !!P[q] && P[q][2] <= z0 + 1e-6 && P[q][2] >= zb - 1e-6) && pl.some(enNivel) && !pl.every(enNivel)
          && pl.every((q) => Math.abs(P[q][0] - P[pl[0]][0]) < 1e-6 && Math.abs(P[q][1] - P[pl[0]][1]) < 1e-6);
        L.forEach((pl, i) => { if (pl.length >= 2 && (pl.every(enNivel) || columna(pl))) { sel.add("poly:" + i); pl.forEach((q) => usados.add(q)); } });
        P.forEach((_, i) => { if (enNivel(i) && !usados.has(i)) sel.add("pt:" + i); });
        copiados = w.__hekatanReplicateSelection?.(0, 0, h, n) ?? 0; sel.clear();
        try { w.__hekatanRefreshSelection?.(); } catch {}
      }
    }
    asegurarNiveles();
    for (let i = 1; i <= n; i++) {
      const z = +(z0 + i * h).toFixed(6);
      if (niveles().some((l) => Math.abs(l.z - z) < 1e-6)) { decir(`Ya hay un nivel a ${z} m.`); break; }
      (W().__hekatanLevels as { label: string; z: number }[]).push({ label: `N${z >= 0 ? "+" : ""}${z.toFixed(2)}`, z }); ultimo = z;
    }
    W().__hekatanRefreshLevels?.(); W().__hekatanAjustarRejilla?.(); pintarNav(); limpiarFantasma(); pintarDatos();
    try { if (conLoDibujado) W().__hekatanRebuild?.(); } catch {}
    datoSel = { tipo: "nivel", id: String(ultimo) }; ponerCotas(cotasDeNivel(ultimo, true));
    decir(`Replicado: ${n} nivel(es) cada ${h} m${conLoDibujado ? ` con lo dibujado (${copiados} copia${copiados === 1 ? "" : "s"})` : ""}. Pulsa la cota azul para ajustar la altura.`);
  }
  (W() as any).__hekatanReplicarEje = replicarEje; (W() as any).__hekatanReplicarNivel = replicarNivel;

  // ── herramienta NIVEL (LL): en el alzado, un clic a la altura ─────────────────────────────────
  const zNivel = (ev: MouseEvent): number | null => {
    const q = enPlano(ev); if (!q) return null;
    let z = Math.round(q[2] * 10) / 10;                                  // paso de 0.10 m
    for (const p of (W().__hekatanDrawingPoints?.rawVal ?? []) as number[][]) {   // o la cota de un nudo cercano
      const s = aPantalla([q[0], q[1], p[2]]); if (Math.abs(s[1] - ev.clientY) < 6) { z = p[2]; break; }
    }
    return z;
  };
  const cotaNivelProvisional = (z: number): Cota[] => {
    const N = niveles(); if (!N.length) return [];
    const n = N.reduce((m, l) => (Math.abs(l.z - z) < Math.abs(m - z) ? l.z : m), N[0].z);
    const fa = fachada(), um = uCota(fa);
    // EDITABLE (como la cota temporal de Revit): pulsarla y teclear la distancia crea el nivel a esa altura
    // del vecino, hacia el lado donde está el cursor
    const lado = z >= n ? 1 : -1;
    return Math.abs(z - n) > 1e-9 ? [{ a: fa.punto(um, n), b: fa.punto(um, z), valor: Math.abs(z - n), prov: true,
      aplicar: (v: number) => {
        if (!(v > 0)) return "La distancia tiene que ser mayor que cero.";
        return crearNivel(+(n + lado * v).toFixed(4));
      } }] : [];
  };
  /** Crea un nivel a la cota z (usado por el clic y por la cota editable). Devuelve un error o null. */
  function crearNivel(z: number): string | null {
    if (niveles().some((l) => Math.abs(l.z - z) < 1e-6)) return "Ya hay un nivel a esa cota.";
    W().__hekatanPushUndo?.();
    asegurarNiveles();
    (W().__hekatanLevels as { label: string; z: number }[]).push({ label: `N${z >= 0 ? "+" : "-"}${Math.abs(z).toFixed(2)}`, z });
    (W().__hekatanLevels as { label: string; z: number }[]).sort((p, q) => p.z - q.z);
    W().__hekatanRefreshLevels?.(); W().__hekatanAjustarRejilla?.(); pintarNav(); limpiarFantasma(); pintarDatos();
    datoSel = { tipo: "nivel", id: String(z) }; ponerCotas(cotasDeNivel(z, true));
    decir(`Nivel N${z >= 0 ? "+" : "-"}${Math.abs(z).toFixed(2)} creado. Pulsa su cota azul para ajustar la altura.`);
    return null;
  }
  function previaNivel(ev: MouseEvent) {
    limpiarFantasma();
    const z = zNivel(ev); if (z === null) return;
    const fa = fachada();
    linea([fa.punto(fa.u0 - 2, z), fa.punto(fa.u1 + 2, z)]);
    ponerCotas([...fijas(), ...cotaNivelProvisional(z)]);
    msg.textContent = `NIVEL · cota ${z.toFixed(2)} m`;
  }
  function clicNivel(ev: MouseEvent) {
    const z = zNivel(ev); if (z === null) return;
    const e = crearNivel(z); if (e) decir(e);
  }
  // Los clics del lienzo se interceptan en CAPTURA (antes que el CAD y la órbita) solo con una
  // herramienta de este modo activa, y solo el botón izquierdo: la rueda y el derecho siguen moviendo la vista.
  const activo = () => encendido && herr !== "modificar";
  let abajo: { x: number; y: number } | null = null;
  viewerElm.addEventListener("pointerdown", (ev) => {
    // Modificar: un clic sobre un eje (en planta) o un nivel (en alzado) lo designa y enseña sus cotas
    if (encendido && herr === "modificar" && ev.button === 0 && (ev.target as HTMLElement).tagName === "CANVAS") {
      if (designarDato(ev)) { ev.stopPropagation(); ev.preventDefault(); } else quitarCotas();
      return;
    }
    if (!activo() || ev.button !== 0 || (ev.target as HTMLElement).tagName !== "CANVAS") return;
    ev.stopPropagation(); ev.preventDefault(); abajo = { x: ev.clientX, y: ev.clientY };
  }, true);
  // ventana de dibujo rápido: solo con el ratón y con «Rápido» (en el celular un dedo que se desliza AJUSTA el punto)
  const conVentana = (ev: PointerEvent) => rapido && ev.pointerType !== "touch" && !pendiente && ["columna", "viga", "losa", "muro"].includes(herr);
  viewerElm.addEventListener("pointerup", (ev) => {
    if (!activo() || ev.button !== 0 || !abajo) return;
    ev.stopPropagation();
    const d = Math.hypot(ev.clientX - abajo.x, ev.clientY - abajo.y);
    const fueVentana = d >= 6 && conVentana(ev);
    if (d < 6) alClic(ev);
    else if (fueVentana) cerrarVentana(ev);
    rectV.style.display = "none";
    abajo = null;
    if (fueVentana) limpiarFantasma(); else vistaPrevia(ev);   // tras la ventana queda a la vista cuántas se crearon
  }, true);
  viewerElm.addEventListener("click", (ev) => { if (activo() && (ev.target as HTMLElement).tagName === "CANVAS") ev.stopPropagation(); }, true);
  viewerElm.addEventListener("pointermove", (ev) => {
    if (!activo()) return;
    if (abajo && (ev.buttons & 1) && conVentana(ev) && Math.hypot(ev.clientX - abajo.x, ev.clientY - abajo.y) >= 6) { previaVentana(ev); return; }
    vistaPrevia(ev);
  });
  viewerElm.addEventListener("contextmenu", (ev) => { if (activo() && pendiente) { ev.preventDefault(); ev.stopPropagation(); pendiente = null; limpiarFantasma(); } }, true);

  // teclado: Esc y atajos de dos letras de Revit
  let buf = "", tBuf = 0;
  window.addEventListener("keydown", (ev) => {
    if (!encendido) return;
    const t = ev.target as HTMLElement | null;
    // Herramienta NIVEL con la cota provisional a la vista: teclear una cifra la abre para escribir la distancia
    if (herr === "nivel" && /^[0-9.,]$/.test(ev.key) && !ev.ctrlKey && !ev.altKey && !(t && t.classList.contains("rv-cota-in"))) {
      const tc = capa.querySelector(".rv-cota-t") as HTMLElement | null;
      if (tc && tc.style.cursor === "text") {
        ev.preventDefault(); ev.stopPropagation();
        tc.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true }));
        setTimeout(() => { const i = capa.querySelector(".rv-cota-in") as HTMLInputElement | null; if (i) { i.value = ev.key === "," ? "." : ev.key; i.setSelectionRange(i.value.length, i.value.length); } }, 5);
        return;
      }
    }
    if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
    if (ev.key === "Escape") { if (pendiente) { pendiente = null; limpiarFantasma(); quitarCotas(); } else if (cotas.length) quitarCotas(); else usar("modificar"); return; }
    if (!/^[a-z]$/i.test(ev.key) || ev.ctrlKey || ev.altKey) return;
    const ahora = performance.now(); buf = (ahora - tBuf < 900 ? buf : "") + ev.key.toUpperCase(); tBuf = ahora;
    const mapa: Record<string, () => void> = { CL: () => usar("columna"), BM: () => usar("viga"), SB: () => usar("losa"), WA: () => usar("muro"), GR: () => usar("eje"), LL: () => usar("nivel") };
    const f = mapa[buf.slice(-2)]; if (f) { ev.preventDefault(); ev.stopPropagation(); buf = ""; f(); }
  }, true);

  // ── encender / apagar ───────────────────────────────────────────────────
  const tog = document.createElement("button"); tog.id = "hk-revit-toggle"; tog.type = "button";
  let encendido = false;
  const poner = (v: boolean) => {
    encendido = v;
    document.body.classList.toggle("hk-revit-on", v);
    setTimeout(() => { try { W().__hekatanRefrescarGrillas?.(); } catch {} }, 0);
    colocar();
    raiz.style.display = v ? "block" : "none";
    tog.textContent = v ? "Cinta clásica" : "🏛 Modo Revit";
    tog.title = v ? "Volver a la cinta de herramientas de siempre" : "Dibujar por niveles: Columna, Viga, Losa, Muro";
    hooks.cinta(!v);
    // con la cinta clásica el botón quedaba DEBAJO de ella (z 56 < 60; solo asomaba «…it» y Jorge no
    // encontraba cómo volver): pasa a ser un botón más DENTRO de la cinta. En Revit vuelve a su sitio.
    setTimeout(ubicarToggle, 0);
    try { localStorage.setItem(LS, v ? "1" : "0"); } catch {}
    // (antes aqui se FORZABA «Extruido (3D)» = true al entrar en Modo Revit: el ajuste quedaba activado
    // aunque estuviera apagado. Ahora el Modo Revit no toca ese ajuste: manda el casillero de la vista.)
    if (v) { try { W().__hekatanAccesoRapido?.(false); } catch {} asegurarNiveles(); pintarNav(); usar("modificar"); }
    else {
      limpiarFantasma(); quitarPlano3D();
      // la cinta clásica es más alta que la barra de Revit: sin reencuadrar, tapaba la fila de arriba de la
      // planta (test ctl_edificio_revit: 5 de 20 apoyos caían sobre la cinta). encuadrar() mide lo que tapa.
      const m = vista === "alzado" ? "alzado" : vista === "3d" ? "iso" : "plan";
      setTimeout(() => encuadrar(m), 250); setTimeout(() => encuadrar(m), 600);
    }
  };
  tog.onclick = () => poner(!encendido);
  // La barra de título de la app es FIJA (30 px) y el lienzo empieza debajo de ella: todo se baja
  // lo que tape, medido (si no, la fila de herramientas quedaba cortada por arriba).
  const ubicarToggle = () => {
    const cintaEl = document.getElementById("hk-ribbon");
    if (!encendido && cintaEl) { const fila1 = (cintaEl.firstElementChild as HTMLElement) ?? cintaEl; if (tog.parentElement !== fila1) fila1.appendChild(tog); tog.classList.add("en-cinta"); }
    else if (tog.parentElement !== host) { host.append(tog); tog.classList.remove("en-cinta"); colocar(); }
  };
  const colocar = () => {
    const tope = Math.max(0, (document.getElementById("hk-cad-tit")?.getBoundingClientRect().bottom ?? 0) - host.getBoundingClientRect().top);
    tog.style.top = `${tope + 8}px`;
    // con el gestor de espacio (espacioUI.ts, escritorio) la barra, las opciones y PLANTAS las coloca él
    if ((window as any).__hekatanEspacioUI?.activo?.()) return;
    barra.style.top = `${tope + 8}px`; opc.style.top = `${tope + 74}px`;
    nav.style.top = `${tope + 48}px`;
  };
  window.addEventListener("resize", colocar);
  // SIN COLISIONES (Fase 1, 1-dic-2026, medido con tests/fase1/colisiones_fase1.mjs):
  //  · el navegador PLANTAS/EJES quedaba DEBAJO del panel derecho abierto → se corre a su izquierda;
  //  · el aviso de abajo pisaba la línea de órdenes → sube por encima de ella;
  //  · la leyenda de tipos (top 122) pisaba el formulario de Rejilla → baja bajo la barra de opciones.
  // Sondeo cada 400 ms y escribe SOLO si cambia (nada de MutationObserver sobre estilos: el 30-nov eso fue un bucle infinito).
  const fijar = (el: HTMLElement, prop: "right" | "bottom" | "top", v: string) => { if (el.style[prop] !== v) el.style[prop] = v; };
  const visible = (e: Element | null) => { if (!e) return null; const q = e.getBoundingClientRect(); const cs = getComputedStyle(e);
    return q.width > 0 && q.height > 0 && cs.display !== "none" && cs.visibility !== "hidden" && q.left < innerWidth ? q : null; };
  const evitarChoques = () => {
    if (!encendido) return;
    if ((window as any).__hekatanEspacioUI?.activo?.()) return;   // escritorio: lo reparte espacioUI.ts
    const hr = host.getBoundingClientRect();
    const pane = visible(document.getElementById("hk-pane-host"));
    fijar(nav, "right", pane && pane.left < hr.right - 20 && pane.left > hr.left + 200 ? `${Math.round(hr.right - pane.left + 8)}px` : "8px");
    const cmd = document.getElementById("hk3-cmd-input");
    let barra: HTMLElement | null = cmd; for (let k = 0; k < 6 && barra && barra.getBoundingClientRect().width < innerWidth * 0.6; k++) barra = barra.parentElement;
    // la franja de órdenes incluye el eco de arriba: el aviso va sobre lo más alto de esa franja
    let topCmd = barra ? barra.getBoundingClientRect().top : hr.bottom;
    for (const id of ["hk3-cmd-echo", "hk3-cmd-hist", "hk-cad-cmdlog"]) { const q = visible(document.getElementById(id)); if (q) topCmd = Math.min(topCmd, q.top); }
    fijar(msg, "bottom", `${Math.max(10, Math.round(hr.bottom - topCmd + 6))}px`);
    // y a la IZQUIERDA, antes de los botones flotantes de abajo a la derecha (💬 Explícame, 🤖, 📋…)
    { const mq = msg.getBoundingClientRect(); let lim = innerWidth;
      for (const b of document.querySelectorAll("button")) { const q = visible(b); if (q && q.left > innerWidth * 0.35 && q.top < mq.bottom + 4 && q.bottom > mq.top - 4 && !raiz.contains(b)) lim = Math.min(lim, q.left); }
      const izq = 16; if (msg.style.left !== izq + "px") { msg.style.left = izq + "px"; msg.style.transform = "none"; }
      const mw = `${Math.max(160, Math.round(lim - hr.left - izq - 12))}px`; if (msg.style.maxWidth !== mw) msg.style.maxWidth = mw; }
    const ley = document.getElementById("hk-leyenda-tipos");
    if (ley) { const qo = opc.style.display !== "none" ? visible(opc) : null; const vt = ley.parentElement?.getBoundingClientRect().top ?? 0;
      fijar(ley, "top", qo ? `${Math.round(qo.bottom - vt + 6)}px` : "122px"); }
  };
  setInterval(evitarChoques, 400);
  if (getComputedStyle(host).position === "static") host.style.position = "relative";
  host.append(raiz, tog);
  let ini = !!hooks.encendidoPorDefecto;
  try { const g = localStorage.getItem(LS); if (g !== null) ini = g === "1"; } catch {}
  raiz.style.display = "none"; tog.textContent = "🏛 Modo Revit";
  if (ini) setTimeout(() => poner(true), 300);
  else { setTimeout(ubicarToggle, 300); setTimeout(ubicarToggle, 1500); }   // la cinta puede crearse después

  (window as any).__hekatanModoRevit = {
    poner, usar, activarNivel, activarFrente, activarAlzado, ver3D, vista: () => ({ vista, dirAlz }), nuevoNivel, cotas: () => cotas.map((c) => ({ valor: c.valor, editable: !!c.aplicar })), moverNivel, moverEje, pegado: (v?: boolean) => (v === undefined ? pegado : (pegado = v)), columnasEnEjes, vigasEnEjes, losasTodas, todosLosEjes, rapido: (v?: boolean) => (v === undefined ? rapido : (rapido = v)), objetivos: () => objetivos().map((o) => ({ tipo: o.tipo, nombre: o.nombre, ya: o.ya, ps: o.ps })), abrirEjes, crearRejilla, cambiarNivel, ponerPlano3D,
    estado: () => ({ encendido, herr, zAct, niveles: niveles(), ejes: ejes() }),
    /** repinta el navegador (Plantas/Alzados/Ejes) tras reponer niveles y ejes guardados */
    refrescar: () => { pintarNav(); },
  };
}
