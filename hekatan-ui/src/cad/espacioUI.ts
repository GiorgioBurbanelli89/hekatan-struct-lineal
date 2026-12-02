/**
 * GESTOR DE ESPACIO de la interfaz (1-dic-2026). Jorge, con la cúpula en una ventana de 2560 px: «tienes que darte
 * cuenta de que no colisione y se pueda revisar». Cada pieza flotante se colocaba sola (la barra Revit a left:58, el
 * 📐 a 16/60, la leyenda centrada a 122, PLANTAS arriba a la derecha, el aviso abajo, los paneles de los ejemplos…)
 * y ninguna sabía de las otras ni de los paneles laterales: la barra Revit tapaba la cabecera de Settings, el aviso
 * se montaba sobre su última fila, el panel de la cúpula quedaba bajo «Explícame».
 *
 * Regla: hay OBSTÁCULOS (lo que no se mueve: barra de título, cinta, línea de órdenes, barra de estado, paneles
 * laterales abiertos, botones sueltos) y FLOTANTES gestionados, en orden de prioridad. Cada flotante tiene un sitio
 * PREFERIDO; si ahí choca, se prueba en los bordes de los obstáculos (a su derecha, debajo, a su izquierda, encima)
 * y se queda el sitio libre más cercano al preferido. Lo ya colocado pasa a ser obstáculo de los siguientes. Un
 * flotante «encogible» (paneles con scroll) baja su alto hasta caber. Sin sitio, se queda en el preferido (y el test
 * `tests/fase2/colisiones_ejemplos.mjs` lo marca).
 *
 * Sondeo cada 300 ms + tras cada clic/resize; escribe SOLO si cambia (un MutationObserver sobre estilos fue un bucle
 * infinito el 30-nov). Solo en escritorio (puntero fino y > 700 px): en el celular manda el diseño táctil de siempre.
 *
 * Un ejemplo pone su panel flotante bajo el gestor con `data-hk-flotante="arriba-der|abajo-der|arriba-izq|abajo-izq"`
 * (y `data-hk-encoger="1"` si tiene scroll).
 */
type R = { left: number; top: number; right: number; bottom: number };
interface Marco { top: number; bottom: number; left: number; right: number }
interface Flotante {
  nombre: string;
  el: () => HTMLElement | null;
  pref: (m: Marco, w: number, h: number, puestos: Map<string, R>) => { x: number; y: number };
  encoger?: number;           // alto mínimo (px) si puede encogerse (con scroll)
  /** elementos que viajan pegados (misma traslación) y cuentan en la caja: «Explícame» con el 🤖 */
  pegados?: () => HTMLElement[];
}

const G = 6;                   // holgura entre piezas
const W = () => window as any;
const q = (sel: string) => document.querySelector(sel) as HTMLElement | null;

function visible(e: Element | null): R | null {
  if (!e) return null;
  const r = e.getBoundingClientRect(); const cs = getComputedStyle(e);
  if (r.width < 2 || r.height < 2 || cs.display === "none" || cs.visibility === "hidden" || +cs.opacity < 0.05) return null;
  if (r.right <= 0 || r.bottom <= 0 || r.left >= innerWidth || r.top >= innerHeight) return null;
  return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
}
const choca = (a: R, b: R, g = 0) => a.left < b.right + g && b.left < a.right + g && a.top < b.bottom + g && b.top < a.bottom + g;

/** Piezas FIJAS (no las mueve el gestor): bandas y paneles grandes. */
const FIJOS = ["#hk-cad-tit", "#hk-ribbon", "#hk-barra", "#hk3-cmdline", "#hk3-cmd-echo", "#hk-statusbar", "#hk-revit-toggle",
  "#settings", "#hk-pane-host", "#hk-properties-pane", "#hk-nav-camara", "#hk-tactil-botones", "#hkm-fab", "#hk-ed-props"];

function flotantes(): Flotante[] {
  const L: Flotante[] = [
    { nombre: "rv-bar", el: () => q("#hk-revit .rv-bar"), pref: (m) => ({ x: m.left + 58, y: m.top + 8 }) },
    { nombre: "rv-op", el: () => q("#hk-revit .rv-op"),
      pref: (m, _w, _h, p) => { const b = p.get("rv-bar"); return b ? { x: b.left, y: b.bottom + G } : { x: m.left + 58, y: m.top + 74 }; } },
    { nombre: "sec-btn", el: () => q("#hk-sec-btn"), pref: (m) => ({ x: m.left + 16, y: m.top + 30 }) },
    // la botonera de abajo a la derecha: ⏺ y 🎞 a la izquierda de «Explícame», 📋 junto al 🤖 (esos dos los coloca el agente)
    // 🤖 + «Explícame» (los crea aiAgent.ts; «Explícame» sigue al 🤖 cada 1.2 s): ABAJO A LA DERECHA, encima de la línea de
    // órdenes, y juntos. Anclado a la esquina y no a «donde estén»: al agrandar la ventana (1920 → 2560) se quedaban a media
    // altura, junto al modelo.
    { nombre: "agente", el: () => q("#hk-agente-lanzador"), pegados: () => [q("#hk-agente-explicar")].filter((e): e is HTMLElement => !!e && !!visible(e)),
      pref: (m, w, h) => ({ x: m.right - 16 - w, y: m.bottom - 10 - h }) },
    { nombre: "grabar", el: () => q("#hk-grabar-btn"), pref: (m, w, h) => { const e = visible(q("#hk-agente-explicar")) ?? visible(q("#hk-agente-lanzador"));
        return e ? { x: e.left - G - 4 - w, y: (e.top + e.bottom - h) / 2 } : { x: m.right - 180 - w, y: m.bottom - 12 - h }; } },
    { nombre: "gif", el: () => q("#hk-gif-btn"), pref: (m, w, h, p) => { const g = p.get("grabar");
        return g ? { x: g.left - G - 2 - w, y: (g.top + g.bottom - h) / 2 } : { x: m.right - 230 - w, y: m.bottom - 12 - h }; } },
    { nombre: "caja-negra", el: () => q("#hk-caja-negra-btn"), pref: (m, w, h) => { const a = visible(q("#hk-agente-lanzador"));
        return a ? (a.right + G + w <= m.right - 2 ? { x: a.right + G, y: (a.top + a.bottom - h) / 2 } : { x: (a.left + a.right - w) / 2, y: a.top - G - h }) : { x: m.right - 12 - w, y: m.bottom - 60 - h }; } },
    { nombre: "acceso", el: () => q("#hk-acceso"), pref: (m) => ({ x: m.left + 30, y: m.top + 70 }), encoger: 160 },
    { nombre: "leyenda", el: () => q("#hk-leyenda-tipos"), pref: (m, w) => ({ x: (m.left + m.right - w) / 2, y: m.top + 92 }) },
    { nombre: "rv-nav", el: () => q("#hk-revit .rv-nav"), pref: (m, w) => ({ x: m.right - 8 - w, y: m.top + 48 }) },
    // la barra de colores del visor (con sus números y la unidad, que cuelgan FUERA de su caja): a la derecha, centrada
    { nombre: "legend", el: () => q("#legend"), pref: (m, w, h) => ({ x: m.right - 16 - w, y: (m.top + m.bottom - h) / 2 }) },
    { nombre: "frame-legend", el: () => q("#frame-legend"), pref: (m, w, h) => ({ x: m.right - 16 - w, y: (m.top + m.bottom - h) / 2 }) },
  ];
  // paneles de los ejemplos (p. ej. #cupula-panel)
  document.querySelectorAll<HTMLElement>("[data-hk-flotante]").forEach((el, i) => {
    const a = el.dataset.hkFlotante ?? "arriba-der";
    L.push({ nombre: "ej" + i, el: () => el, encoger: el.dataset.hkEncoger ? 140 : undefined,
      pref: (m, w, h) => ({ x: a.endsWith("izq") ? m.left + 8 : m.right - 8 - w, y: a.startsWith("abajo") ? m.bottom - 8 - h : m.top + 92 }) });
  });
  L.push(
    { nombre: "acceso-btn", el: () => q("#hk-acceso-boton"), pref: (m, _w, h) => ({ x: m.left + 30, y: m.bottom - G - h }) },
    { nombre: "rv-msg", el: () => q("#hk-revit .rv-msg"), pref: (m, w, h) => ({ x: (m.left + m.right - w) / 2, y: m.bottom - G - h }) },
  );
  return L;
}

/** El hueco útil: debajo de la barra de título y encima de la línea de órdenes / barra de estado. */
function marco(): Marco {
  const t = visible(q("#hk-cad-tit"))?.bottom ?? 0;
  let b = innerHeight;
  for (const s of ["#hk3-cmdline", "#hk3-cmd-echo", "#hk-statusbar"]) { const r = visible(q(s)); if (r && r.top > innerHeight * 0.5) b = Math.min(b, r.top); }
  return { top: t, bottom: b, left: 0, right: innerWidth };
}

function obstaculos(gestionados: HTMLElement[]): R[] {
  const out: R[] = [];
  const fijos: HTMLElement[] = [];
  for (const s of FIJOS) { const e = q(s); const r = visible(e); if (r && e) { out.push(r); fijos.push(e); } }
  for (const e of document.querySelectorAll<HTMLElement>("button, [role=button], .tp-btnv, select, input")) {
    if (gestionados.some((g) => g.contains(e)) || fijos.some((f) => f.contains(e))) continue;
    const r = visible(e); if (!r) continue;
    if (r.width * r.height > innerWidth * innerHeight * 0.25) continue;
    out.push(r);
  }
  return out;
}

function colocar(el: HTMLElement, x: number, y: number) {
  const cs = getComputedStyle(el);
  let ox = 0, oy = 0;
  if (cs.position !== "fixed") { const p = (el.offsetParent as HTMLElement | null)?.getBoundingClientRect(); if (p) { ox = p.left; oy = p.top; } }
  const L = `${Math.round(x - ox)}px`, T = `${Math.round(y - oy)}px`;
  if (el.style.left !== L) el.style.left = L;
  if (el.style.top !== T) el.style.top = T;
  if (el.style.right !== "auto") el.style.right = "auto";
  if (el.style.bottom !== "auto") el.style.bottom = "auto";
  if (el.style.transform !== "none") el.style.transform = "none";
}

/** La caja de un elemento CON lo que le cuelga fuera (los números de la barra de colores, la unidad encima). */
export function caja(el: HTMLElement): R {
  const r = el.getBoundingClientRect();
  const u: R = { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
  const cs = getComputedStyle(el);
  if (cs.overflow !== "visible") return u;          // un panel con scroll recorta a sus hijos
  el.querySelectorAll("*").forEach((h) => { const q = visible(h); if (!q) return;
    u.left = Math.min(u.left, q.left); u.top = Math.min(u.top, q.top); u.right = Math.max(u.right, q.right); u.bottom = Math.max(u.bottom, q.bottom); });
  return u;
}

/** Busca el sitio libre más cercano al preferido; null si no hay. */
function buscar(px: number, py: number, w: number, h: number, m: Marco, obs: R[], maxDx = Infinity): { x: number; y: number } | null {
  const xs = new Set<number>([px]), ys = new Set<number>([py, m.top + G, m.bottom - G - h]);
  for (const o of obs) { xs.add(o.right + G); xs.add(o.left - G - w); ys.add(o.bottom + G); ys.add(o.top - G - h); }
  const cx = [...xs].map((x) => Math.min(Math.max(x, m.left + 2), m.right - 2 - w));
  const cy = [...ys].map((y) => Math.min(Math.max(y, m.top + 2), m.bottom - 2 - h));
  let mejor: { x: number; y: number } | null = null, coste = Infinity;
  for (const x of cx) for (const y of cy) {
    if (Math.abs(x - px) > maxDx) continue;
    const c = Math.abs(x - px) + Math.abs(y - py);
    if (c >= coste) continue;
    const r = { left: x, top: y, right: x + w, bottom: y + h };
    if (r.top < m.top || r.bottom > m.bottom || r.left < m.left || r.right > m.right) continue;
    if (obs.some((o) => choca(r, o, G - 1))) continue;
    mejor = { x, y }; coste = c;
  }
  return mejor;
}

let visor: Element | null = null;
/** Sin PLANTAS que navegar, tampoco los rótulos de nivel «N+0.00» del dibujo (cuelgan sobre una cúpula o un puente). */
function nivelesDelDibujo() {
  const sin = document.body.classList.contains("hk-sin-plantas");
  if (!visor || !document.body.contains(visor)) visor = [...document.querySelectorAll("div")].find((d) => (d as any).__ctx?.scene) ?? null;
  const el = visor as any;
  const sc = el?.__ctx?.scene; if (!sc) return;
  let cambio = false;
  sc.traverse((o: any) => { if (typeof o.name === "string" && o.name.startsWith("level-")) {
    if (sin && o.visible) { o.visible = false; o.userData.__ocultoPorPlantas = true; cambio = true; }
    else if (!sin && o.userData.__ocultoPorPlantas) { o.visible = true; o.userData.__ocultoPorPlantas = false; cambio = true; } } });
  if (cambio) el.__ctx.render?.();
}

/** Los paneles laterales (Settings a la izquierda, parámetros a la derecha) empiezan DEBAJO de la cinta clásica si la
 *  hay: la cinta los tapaba por arriba (1920×1080, cinta clásica: «Tamaño de los símbolos» bajo los iconos). */
function docksBajoLaCinta() {
  const cinta = visible(q("#hk-ribbon"));
  const tit = visible(q("#hk-cad-tit"))?.bottom ?? 0;
  for (const s of ["#settings", "#hk-pane-host"]) {
    const d = q(s); if (!d) continue;
    const r = d.getBoundingClientRect();
    const pisa = cinta && r.left < cinta.right && cinta.left < r.right;
    const top = pisa ? `${Math.round(cinta!.bottom + 2)}px` : "";
    if (pisa && d.style.getPropertyValue("top") !== top) d.style.setProperty("top", top, "important");
    if (!pisa && d.dataset.hkBajoCinta) { d.style.removeProperty("top"); }
    if (pisa) d.dataset.hkBajoCinta = "1"; else delete d.dataset.hkBajoCinta;
    void tit;
  }
}

export function repartirEspacio() {
  try { nivelesDelDibujo(); } catch { /* sin visor */ }
  if (!activo()) return;
  docksBajoLaCinta();
  const lista = flotantes().map((f) => ({ f, el: f.el() })).filter((x) => x.el && visible(x.el)) as Array<{ f: Flotante; el: HTMLElement }>;
  const m = marco();
  const obs = obstaculos([...lista.map((x) => x.el), ...lista.flatMap((x) => x.f.pegados?.() ?? [])]);
  const puestos = new Map<string, R>();
  for (const { f, el } of lista) {
    const r0 = el.getBoundingClientRect();
    const c0 = f.encoger ? { left: r0.left, top: r0.top, right: r0.right, bottom: r0.bottom } : caja(el);
    const peg = f.pegados?.() ?? [];
    for (const e of peg) { const k = caja(e); c0.left = Math.min(c0.left, k.left); c0.top = Math.min(c0.top, k.top); c0.right = Math.max(c0.right, k.right); c0.bottom = Math.max(c0.bottom, k.bottom); }
    const dx = r0.left - c0.left, dy = r0.top - c0.top;
    const w = c0.right - c0.left;
    let h = c0.bottom - c0.top;
    if (f.encoger) {
      // alto natural = el del contenido (con el borde), tope: el hueco entero
      const natural = el.scrollHeight + (r0.height - el.clientHeight);
      h = Math.min(natural, m.bottom - m.top - 2 * G);
    }
    const p = f.pref(m, w, h, puestos);
    let sitio: { x: number; y: number } | null = null;
    let hFinal = h;
    // un panel con scroll prefiere ENCOGERSE en su columna antes que irse al centro de la pantalla, encima del modelo
    // (a 1366 px el de la cúpula saltaba a x = 667 para no tocar «Explícame»)
    if (f.encoger) for (let hh = h; hh >= f.encoger; hh *= 0.9) { const s0 = buscar(p.x, p.y, w, hh, m, obs, 40); if (s0) { sitio = s0; hFinal = hh; break; } }
    if (!sitio) { sitio = buscar(p.x, p.y, w, h, m, obs); hFinal = h; }
    if (!sitio && f.encoger) {
      for (let hh = h * 0.85; hh >= f.encoger; hh *= 0.85) { const s = buscar(p.x, p.y, w, hh, m, obs); if (s) { sitio = s; hFinal = hh; break; } }
    }
    if (f.encoger) { const mh = `${Math.round(hFinal)}px`; if (el.style.maxHeight !== mh) el.style.maxHeight = mh; if (el.style.overflow !== "auto") el.style.overflow = "auto"; }
    const s = sitio ?? { x: Math.min(Math.max(p.x, 0), innerWidth - w), y: Math.min(Math.max(p.y, m.top), m.bottom - hFinal) };
    colocar(el, s.x + dx, s.y + dy);
    for (const e of peg) { const k = e.getBoundingClientRect(); colocar(e, s.x + (k.left - c0.left), s.y + (k.top - c0.top)); }
    const r = { left: s.x, top: s.y, right: s.x + w, bottom: s.y + hFinal };
    puestos.set(f.nombre, r);
    obs.push(r);
  }
}

const activo = () => innerWidth > 700 && !matchMedia("(pointer: coarse)").matches;

let montado = false;
export function montarEspacioUI() {
  if (montado) return; montado = true;
  // lo que NO aplica al modelo cargado lo decide el workspace (vistaDelModelo en main.ts) con dos clases del body
  const css = document.createElement("style");
  css.textContent = "body.hk-sin-leyenda-tipos #hk-leyenda-tipos{display:none!important}" +
    "body.hk-sin-plantas #hk-revit .rv-nav{display:none!important}";
  document.head.appendChild(css);
  W().__hekatanEspacioUI = { repartir: repartirEspacio, activo };
  let pendiente = 0;
  const pronto = () => { clearTimeout(pendiente); pendiente = window.setTimeout(repartirEspacio, 60); };
  setInterval(repartirEspacio, 300);
  addEventListener("resize", pronto);
  document.addEventListener("click", () => { pronto(); setTimeout(repartirEspacio, 450); }, true);
}
