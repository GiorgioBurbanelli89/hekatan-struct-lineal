/**
 * DIBUJAR CON EL DEDO (y con lápiz) — Fase 1, pedido de Jorge del 1-dic-2026.
 *
 * Hoy, en el celular, arrastrar el dedo en 3D GIRA la vista (OrbitControls: touches.ONE = ROTATE) y no se puede
 * dibujar; y el dedo TAPA el punto donde se pone el nudo. Aquí:
 *   · 1 dedo  = DIBUJAR / SELECCIONAR, nunca orbita. El punto de mira va DESPLAZADO encima del dedo (con una lupa
 *               que dice a qué se engancha) y el nudo se pone al LEVANTAR el dedo: se desliza para ajustar y se suelta.
 *   · 2 dedos = desplazar + pellizco (zoom). Lo hace este módulo, no OrbitControls (que no vio el primer dedo).
 *   · «⟳ Orbitar» (alternar): mientras está puesto, 1 dedo orbita como antes (OrbitControls de siempre).
 *   · «🔒 Vista fija»: ni pan, ni zoom, ni órbita (los toques solo dibujan).
 *   · Lápiz (pointerType «pen»): dibuja con la punta, SIN desplazamiento (la punta no tapa); con el lápiz en uso
 *     reciente, un dedo solo desplaza la vista (la palma/el dedo no dibujan por error).
 * Con ratón no cambia nada. Los eventos sintéticos llevan `__hkTactil` para no volver a entrar aquí.
 */
import * as THREE from "three";

const W = () => window as any;
const DESPL = 64;            // px que sube el punto de mira sobre el dedo
const PASO_TOQUE = 10;       // px: menos que esto entre bajar y subir = toque (no arrastre)

export function instalarTactil(): void {
  if (W().__hkTactil) return;
  W().__hkTactil = { orbitar: false, fija: false };
  const est = W().__hkTactil as { orbitar: boolean; fija: boolean };

  const viewer = (): HTMLElement | null => ([...document.querySelectorAll("*")].find((e) => (e as any).__ctx && (e as HTMLElement).querySelector?.("canvas")) as HTMLElement) ?? null;
  let vEl: HTMLElement | null = null;
  const V = () => (vEl && vEl.isConnected ? vEl : (vEl = viewer()));
  const ctx = () => (V() as any)?.__ctx as { camera: THREE.Camera; controls: any; render: () => void } | undefined;
  const lienzo = () => V()?.querySelector("canvas") as HTMLCanvasElement | null;

  const herramienta = (): string => {
    const r = W().__hekatanModoRevit?.estado?.();
    if (r?.encendido && r.herr && r.herr !== "modificar") return "revit:" + r.herr;
    return String(W().__hekatanCadState?.get?.()?.tool ?? "select");
  };
  const dibujando = () => { const t = herramienta(); return t !== "select" && t !== "none"; };

  // ── UI: lupa + botones ───────────────────────────────────────────────────
  const css = document.createElement("style");
  css.textContent = `
  #hk-tactil-lupa{position:fixed;z-index:9000;pointer-events:none;width:46px;height:46px;margin:-23px 0 0 -23px;border-radius:50%;
    border:2px solid #22d3ee;box-shadow:0 0 0 1px #000,0 2px 10px rgba(0,0,0,.5);display:none;background:rgba(34,211,238,.06)}
  #hk-tactil-lupa:before,#hk-tactil-lupa:after{content:"";position:absolute;background:#22d3ee}
  #hk-tactil-lupa:before{left:22px;top:6px;width:2px;height:34px}#hk-tactil-lupa:after{top:22px;left:6px;height:2px;width:34px}
  #hk-tactil-lupa span{position:absolute;left:52px;top:12px;white-space:nowrap;background:#0b1220;color:#a5f3fc;
    border:1px solid #22d3ee;border-radius:5px;padding:2px 7px;font:600 12px system-ui,sans-serif;white-space:pre;line-height:1.35}
  #hk-tactil-botones{position:fixed;z-index:8990;left:8px;display:none;flex-direction:column;gap:6px}
  #hk-tactil-botones button{width:44px;height:44px;border-radius:10px;border:1px solid #1e3a4a;background:rgba(15,23,42,.92);color:#cdeefb;
    font:600 18px system-ui,sans-serif;cursor:pointer;display:flex;align-items:center;justify-content:center;padding:0}
  #hk-tactil-botones button.on{background:#0e7490;border-color:#22d3ee;color:#fff;box-shadow:0 0 0 2px rgba(34,211,238,.35)}`;
  document.head.appendChild(css);
  const lupa = document.createElement("div"); lupa.id = "hk-tactil-lupa"; lupa.innerHTML = "<span></span>"; document.body.appendChild(lupa);
  const caja = document.createElement("div"); caja.id = "hk-tactil-botones"; document.body.appendChild(caja);
  const boton = (id: string, txt: string, title: string, fn: () => void) => {
    const b = document.createElement("button"); b.type = "button"; b.id = id; b.textContent = txt; b.title = title; b.onclick = fn; caja.appendChild(b); return b;
  };
  const bOrb = boton("hk-tactil-orbitar", "⟳", "Orbitar: con esto puesto, 1 dedo gira la vista (quítalo para dibujar)", () => poner({ orbitar: !est.orbitar }));
  const bFija = boton("hk-tactil-fija", "🔓", "Vista fija: congela la cámara (ni pan, ni zoom, ni órbita) mientras dibujas", () => poner({ fija: !est.fija }));
  const poner = (o: Partial<typeof est>) => {
    Object.assign(est, o); if (o.orbitar) est.fija = false; if (o.fija) est.orbitar = false;
    bOrb.classList.toggle("on", est.orbitar); bFija.classList.toggle("on", est.fija); bFija.textContent = est.fija ? "🔒" : "🔓";
    const c = ctx()?.controls; if (c) { c.touches = { ONE: est.orbitar ? THREE.TOUCH.ROTATE : -1, TWO: THREE.TOUCH.DOLLY_PAN }; }
    try { W().__hekatanCadStatus?.(est.fija ? "🔒 Vista fija: los toques solo dibujan" : est.orbitar ? "⟳ Orbitar: 1 dedo gira la vista" : "✍ 1 dedo dibuja · 2 dedos desplazan y hacen zoom"); } catch {}
  };
  W().__hekatanTactil = { poner, estado: () => ({ ...est }) };
  // botones solo en pantallas táctiles; se colocan bajo lo que haya arriba a la izquierda (medido)
  const tactilDisp = () => matchMedia("(pointer: coarse)").matches || navigator.maxTouchPoints > 0;
  const colocar = () => {
    const ver = tactilDisp() && !!lienzo();
    caja.style.display = ver ? "flex" : "none"; if (!ver) return;
    let top = 56;
    for (const sel of ["#hk-cad-quickbar", ".hk-barra-rapida", "#hk-ribbon", "#hk-revit .rv-bar", "#hkm-barra", ".hkm-barra"]) {
      const e = document.querySelector(sel) as HTMLElement | null; const q = e?.getBoundingClientRect();
      if (q && q.width && q.height && q.left < 60 && getComputedStyle(e!).display !== "none") top = Math.max(top, q.bottom + 8);
    }
    const t = `${Math.round(top)}px`; if (caja.style.top !== t) caja.style.top = t;
  };
  setInterval(colocar, 700); colocar();

  // ── punteros ─────────────────────────────────────────────────────────────
  type Pt = { id: number; x: number; y: number; x0: number; y0: number; tipo: string };
  const pts = new Map<number, Pt>();
  let modo: "" | "dibujo" | "gesto" | "pan1" | "orbita" | "hoverOrb" | "editar" = "";
  let ultLapiz = 0;
  let gesto: { cx: number; cy: number; d: number } | null = null;
  let movio = false;

  let idReal = 9001;   // el pointerId del dedo de verdad: así setPointerCapture de quien escuche encuentra un puntero vivo
  const sint = (tipo: string, x: number, y: number, pType: string, botones = 0) => {
    const cv = lienzo(); if (!cv) return;
    const Ctor: any = tipo === "click" ? MouseEvent : PointerEvent;
    const ev = new Ctor(tipo, { clientX: x, clientY: y, bubbles: true, cancelable: true, composed: true, button: 0, buttons: botones,
      pointerId: idReal, pointerType: pType, isPrimary: true, view: window });
    (ev as any).__hkTactil = true;
    cv.dispatchEvent(ev);
  };
  const mira = (p: Pt) => (p.tipo === "pen" ? { x: p.x, y: p.y } : { x: p.x, y: p.y - DESPL });
  const NOMBRE: Record<string, string> = { end: "extremo", node: "nudo", int: "intersección", grid: "rejilla", mid: "punto medio",
    cen: "centro", per: "perpendicular", nea: "cercano", ori: "origen" };
  const etiquetaSnap = () => {
    const ed = W().__hkEditar?.etiqueta?.(); if (ed) return ed;
    const m = document.querySelector("#hk-revit .rv-msg")?.textContent || "";
    const r = /^[A-ZÁÉÍÓÚ]+ · ([^(]+?) \(/.exec(m);            // Modo Revit: «COLUMNA · cruce de ejes (x, y, z)»
    if (r && W().__hekatanModoRevit?.estado?.()?.herr !== "modificar") return r[1];
    const o = W().__hekatanOsnapUltimo as { type?: string } | null;
    if (o?.type) return NOMBRE[o.type] ?? o.type;
    // sin referencia a objeto: el punto cae en la rejilla (si F9 está encendido) o queda libre
    const paso = Number(W().__hekatanGridConfig?.minorStep || W().__hekatanSnap2D || 0);
    return W().__hekatanSnapEnabled !== false && paso > 0 ? `rejilla ${+paso.toFixed(3)} m` : "libre";
  };
  // COORDENADAS junto al dedo (Jorge, 7-dic-2026: «cuando mueves el cursor no aparecen coordenadas»): debajo del enganche,
  // X Y Z del punto que se pondrá al soltar (las escribe el pointermove del dibujo en __hekatanCursorXYZ, ya enganchadas).
  const xyzDedo = () => { const c = W().__hekatanCursorXYZ as number[] | undefined; if (!c) return ""; const f = (v: number) => (Math.abs(v) < 5e-3 ? 0 : v).toFixed(2); return `X ${f(c[0])} · Y ${f(c[1])} · Z ${f(c[2])}`; };
  const verLupa = (x: number, y: number) => { lupa.style.display = "block"; lupa.style.left = x + "px"; lupa.style.top = y + "px"; const s = (etiquetaSnap() || "suelta para poner") + (W().__hekatanOrthoMode ? " · ⊥ ORTO" : ""), c = xyzDedo(), g = String(W().__hekatanGomaTxt || ""); const sp = lupa.firstChild as HTMLElement; sp.textContent = [s, g, c].filter(Boolean).join("\n");
    // que la etiqueta NUNCA se salga de la pantalla: a la izquierda de la mira si no cabe a la derecha, y abajo si va muy arriba
    const w = sp.offsetWidth || 160; sp.style.left = x + 52 + w > window.innerWidth - 4 ? -(w + 6) + "px" : "52px"; sp.style.top = y < 60 ? "50px" : "12px"; };

  // ── 2 dedos: desplazar + pellizco (en la cámara que esté activa, ortogonal o perspectiva) ──
  const panZoom = (dx: number, dy: number, s: number, cx: number, cy: number) => {
    const c = ctx(); const cv = lienzo(); if (!c || !cv || est.fija) return;
    const cam = c.camera as any, ctl = c.controls; const r = cv.getBoundingClientRect();
    const tgt: THREE.Vector3 = ctl?.target ?? new THREE.Vector3();
    cam.updateMatrixWorld();
    const derecha = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0), arriba = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 1);
    let mpp: number;
    if (cam.isOrthographicCamera) mpp = (cam.right - cam.left) / cam.zoom / r.width;
    else mpp = (2 * cam.position.distanceTo(tgt) * Math.tan(((cam.fov ?? 50) * Math.PI) / 360)) / r.height;
    const mov = derecha.multiplyScalar(-dx * mpp).add(arriba.multiplyScalar(dy * mpp));
    cam.position.add(mov); tgt.add(mov);
    if (s && isFinite(s) && Math.abs(s - 1) > 1e-4) {
      // zoom hacia el punto medio de los dedos: se lleva el centro a ese punto, se escala y se devuelve
      const ox = (cx - (r.left + r.width / 2)) * mpp, oy = -(cy - (r.top + r.height / 2)) * mpp;
      const hacia = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0).multiplyScalar(ox).add(new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 1).multiplyScalar(oy));
      const f = 1 - 1 / s;
      cam.position.addScaledVector(hacia, f); tgt.addScaledVector(hacia, f);
      if (cam.isOrthographicCamera) cam.zoom = Math.max(1e-4, cam.zoom * s);
      else { const off = new THREE.Vector3().subVectors(cam.position, tgt).divideScalar(s); cam.position.copy(tgt).add(off); }
    }
    cam.updateProjectionMatrix?.(); ctl?.update?.(); c.render?.();
  };
  const centro = () => { const a = [...pts.values()]; const cx = (a[0].x + a[1].x) / 2, cy = (a[0].y + a[1].y) / 2; return { cx, cy, d: Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y) }; };

  const esLienzo = (e: Event) => { const cv = lienzo(); return !!cv && e.target === cv; };
  const bloquear = (e: Event) => { e.stopImmediatePropagation(); if (e.cancelable) e.preventDefault(); };

  // HOVER CON EL DEDO (Jorge, 1-dic-2026: «el hover solo funciona cuando presiono, no cuando arrastro»): sin herramienta de
  // dibujo, arrastrar el dedo = el recuadro del hover SIGUE a la mira (64 px encima del dedo, con la cruz de la lupa) y se
  // actualiza en cada movimiento; al soltar se queda a la vista hasta el siguiente toque. Con ⟳ Orbitar puesto: mantener
  // el dedo quieto 300 ms y arrastrar = hover (la vista no gira); arrastrar sin esperar = orbitar como siempre.
  const ESPERA_HOVER = 300;
  let tHover = 0;
  const hoverDedo = (on: boolean) => { W().__hkDedoHover = on; };
  window.addEventListener("pointermove", (e: PointerEvent) => { if (e.pointerType === "mouse" && !(e as any).__hkTactil) hoverDedo(false); }, true);
  const verMira = (x: number, y: number) => { lupa.style.display = "block"; lupa.style.left = x + "px"; lupa.style.top = y + "px"; (lupa.firstChild as HTMLElement).textContent = "hover"; };
  /** hover con OrbitControls vivo (modo ⟳): el sintético NO puede llegarle (giraría con la posición de la mira) */
  const sintSinOrbita = (x: number, y: number, t: string) => { const c = ctx()?.controls; const en = c?.enabled; if (c) c.enabled = false; try { sint("pointermove", x, y, t); } finally { if (c) c.enabled = en; } };

  window.addEventListener("pointerdown", (e: PointerEvent) => {
    if ((e as any).__hkTactil || e.pointerType === "mouse" || !esLienzo(e)) return;
    if (e.pointerType === "pen") ultLapiz = performance.now();
    idReal = e.pointerId;
    if (est.orbitar && !est.fija && e.pointerType === "touch") {   // OrbitControls de siempre… salvo dedo quieto 300 ms
      modo = "orbita"; clearTimeout(tHover);
      const p0 = { id: e.pointerId, x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, tipo: e.pointerType };
      pts.set(e.pointerId, p0);
      if (!dibujando()) tHover = window.setTimeout(() => {
        if (modo !== "orbita" || pts.size !== 1 || Math.hypot(p0.x - p0.x0, p0.y - p0.y0) > PASO_TOQUE) return;
        modo = "hoverOrb"; hoverDedo(true); const m = mira(p0); verMira(m.x, m.y); sintSinOrbita(m.x, m.y, p0.tipo);
      }, ESPERA_HOVER);
      return;
    }
    bloquear(e);
    pts.set(e.pointerId, { id: e.pointerId, x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, tipo: e.pointerType });
    try { (e.target as Element).setPointerCapture?.(e.pointerId); } catch {}
    if (pts.size >= 2) {
      // el segundo dedo convierte lo que hubiera en GESTO: el trazo del primero se descarta (no se pone nudo)
      if (modo === "dibujo") { lupa.style.display = "none"; }
      modo = "gesto"; gesto = centro(); return;
    }
    movio = false;
    const lapizReciente = performance.now() - ultLapiz < 4000;
    if (e.pointerType === "touch" && lapizReciente) { modo = "pan1"; return; }
    // EDITAR (Fase 2): 1 dedo sobre lo YA designado lo arrastra (mira desplazada + lupa); si no se mueve, es un toque
    if (!dibujando() && e.pointerType === "touch" && W().__hkEditar?.agarrar?.(e.clientX, e.clientY)) { modo = "editar"; return; }
    modo = "dibujo";
    const p = pts.get(e.pointerId)!; const m = mira(p);
    sint("pointermove", m.x, m.y, p.tipo);
    if (dibujando() || e.pointerType === "pen") verLupa(m.x, m.y);
  }, true);

  window.addEventListener("pointermove", (e: PointerEvent) => {
    if ((e as any).__hkTactil || e.pointerType === "mouse") return;
    const p = pts.get(e.pointerId); if (!p) return;
    if (modo === "orbita") { p.x = e.clientX; p.y = e.clientY; return; }   // OrbitControls lo lleva
    bloquear(e);
    if (modo === "hoverOrb") { p.x = e.clientX; p.y = e.clientY; const m = mira(p); verMira(m.x, m.y); sintSinOrbita(m.x, m.y, p.tipo); return; }
    const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY;
    if (modo === "gesto" && pts.size >= 2) { const g = centro(); const o = gesto!; panZoom(g.cx - o.cx, g.cy - o.cy, o.d > 0 ? g.d / o.d : 1, g.cx, g.cy); gesto = g; return; }
    if (modo === "pan1") { panZoom(dx, dy, 1, p.x, p.y); return; }
    if (modo === "editar") {
      if (Math.hypot(p.x - p.x0, p.y - p.y0) > PASO_TOQUE) movio = true;
      const m = mira(p); W().__hkEditar?.mover?.(m.x, m.y, p.x, p.y);
      if (W().__hkEditar?.arrastrando?.()) verLupa(m.x, m.y);
      return;
    }
    if (modo === "dibujo") {
      if (Math.hypot(p.x - p.x0, p.y - p.y0) > PASO_TOQUE) movio = true;
      if (!dibujando() && p.tipo === "touch") hoverDedo(true);
      const m = mira(p); sint("pointermove", m.x, m.y, p.tipo);
      if (dibujando() || p.tipo === "pen") verLupa(m.x, m.y);
      else if (movio) verMira(m.x, m.y);   // hover con el dedo: la cruz en el punto leído
    }
  }, true);

  const fin = (e: PointerEvent, cancelado: boolean) => {
    if ((e as any).__hkTactil || e.pointerType === "mouse") return;
    clearTimeout(tHover);
    const p = pts.get(e.pointerId); if (!p) { if (modo === "orbita" && pts.size === 0) modo = ""; return; }
    // ⟳ orbitar: el pointerup tiene que llegar a OrbitControls (si no, se queda con el dedo «puesto»)
    if (modo === "orbita" || modo === "hoverOrb") { pts.delete(e.pointerId); lupa.style.display = "none"; if (pts.size === 0) modo = ""; return; }
    bloquear(e); pts.delete(e.pointerId);
    if (modo === "editar") {
      lupa.style.display = "none";
      if (!cancelado && W().__hkEditar?.arrastrando?.()) W().__hkEditar.soltar();
      else {
        W().__hkEditar?.cancelar?.();
        // no se arrastró: es un toque normal (designa lo que hay bajo el dedo)
        if (!cancelado && !movio) { const t = p.tipo; sint("pointermove", p.x, p.y, t); sint("pointerdown", p.x, p.y, t, 1); sint("pointerup", p.x, p.y, t); sint("click", p.x, p.y, t); }
      }
    } else if (modo === "dibujo" && !cancelado) {
      lupa.style.display = "none";
      if (dibujando() || p.tipo === "pen") {
        // el nudo se pone al LEVANTAR, donde está el punto de mira
        const m = mira(p); const t = p.tipo; sint("pointermove", m.x, m.y, t); sint("pointerdown", m.x, m.y, t, 1); sint("pointerup", m.x, m.y, t); sint("click", m.x, m.y, t);
      } else if (!movio) {
        // SELECCIONAR con un toque: designa lo que hay bajo el dedo (sin desplazamiento: se toca el objeto)
        const t = p.tipo; sint("pointermove", p.x, p.y, t); sint("pointerdown", p.x, p.y, t, 1); sint("pointerup", p.x, p.y, t); sint("click", p.x, p.y, t);
      } else if (p.tipo !== "touch") {
        // lápiz: arrastre con Seleccionar = VENTANA de un esquina a la otra (clic-clic del CAD)
        for (const [x, y] of [[p.x0, p.y0], [p.x, p.y]]) { sint("pointermove", x, y, p.tipo); sint("pointerdown", x, y, p.tipo, 1); sint("pointerup", x, y, p.tipo); sint("click", x, y, p.tipo); }
      }
      // dedo que se arrastró sin herramienta = HOVER: el recuadro se queda a la vista hasta el siguiente toque
    } else lupa.style.display = "none";
    if (pts.size === 0) { modo = ""; gesto = null; }
    else if (modo === "gesto" && pts.size === 1) gesto = null;   // queda un dedo del gesto: no dibuja
  };
  window.addEventListener("pointerup", (e) => fin(e, false), true);
  window.addEventListener("pointercancel", (e) => fin(e, true), true);

  // Vista fija: también la rueda y los botones del ratón (OrbitControls se apaga); al soltarla vuelve
  setInterval(() => { const c = ctx()?.controls; if (!c) return; const quiero = !est.fija; if (c.enabled !== quiero && (est.fija || c.__hkFijada)) { c.enabled = quiero; c.__hkFijada = est.fija; } }, 300);
  // al cargar: un dedo ya NO orbita (antes touches.ONE = ROTATE)
  const ini = () => { const c = ctx()?.controls; if (c) poner({}); else setTimeout(ini, 500); };
  ini();
}
