// Hekatan Struct en el CELULAR: el TECLADO del teléfono al escribir la cota táctil (L / ∠) — 1-dic-2026.
// Jorge: «arregla lo del teclado en struct». Al tocar L o ∠ el teclado tapaba la mitad de abajo y el nudo, el tramo
// en curso o la propia caja podían quedar debajo. Medido en el emulador (Pixel 7, 412×915):
//   · APK (adjustResize): el visor se encoge, pero el ResizeObserver del visor deja fijo orthoCamera.top → el dibujo
//     se achica (cambia el zoom sin pedirlo) y la cámara no se mueve.
//   · Chrome: solo se encoge el visualViewport → el lienzo sigue entero DETRÁS del teclado (index.html pide ahora
//     interactive-widget=resizes-content, que hace lo mismo que adjustResize).
// Con el teclado abierto: mismos metros por píxel que antes (zoom igual salvo que no quepa), la cámara se corre para
// que el nudo activo + el tramo que se va a poner (línea discontinua con su L) + la caja queden SOBRE el teclado;
// la caja va pegada encima del teclado, en una línea, con ⇄ (L ↔ ∠). ✓ no cierra el teclado (encadena tramos).
// Al cerrarlo, el modelo se encuadra ENTERO. De paso: el encuadre en el celular centra el modelo en el hueco libre
// (antes quedaba corrido a la izquierda por la columna de botones flotantes ☰ 📁 ⌨).
// Solo en pantallas táctiles chicas (el emulador dice pointer:fine → también maxTouchPoints): el escritorio no cambia. Script suelto (no pasa por el bundle).
(function () {
  'use strict';
  const movil = () => {
    try { return (matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0) && Math.min(screen.width, screen.height) <= 820; } catch (e) { return false; }
  };
  if (!movil()) return;

  const $ = (id) => document.getElementById(id);
  const ctx = () => ($('viewer') || {}).__ctx;
  const leer = (s) => (s && (s.rawVal || s.val)) || [];
  const vis = (e) => { if (!e) return false; const s = getComputedStyle(e), r = e.getBoundingClientRect(); return s.display !== 'none' && s.visibility !== 'hidden' && r.width > 0 && r.height > 0; };
  const num = (t) => { t = String(t || '').trim(); if (/^[-+]?\d+,\d+$/.test(t)) t = t.replace(',', '.'); return /^[-+]?(\d+\.?\d*|\.\d+)$/.test(t) ? parseFloat(t) : NaN; };

  // ── geometría de la cámara ──────────────────────────────────────────────────
  const lienzo = () => { const c = ctx(); return c && c.rendererElm ? c.rendererElm.getBoundingClientRect() : null; };
  const aPantalla = (c, R, p) => {
    const v = c.camera.position.clone().set(p[0], p[1], p[2]).project(c.camera);
    return [R.left + (v.x + 1) / 2 * R.width, R.top + (1 - v.y) / 2 * R.height, v.z];
  };
  // metros por píxel (solo ortográfica)
  const mpp = (c, R) => { const k = c.camera; return k.isOrthographicCamera ? (k.top - k.bottom) / (k.zoom || 1) / R.height : 0; };
  const aplicar = (c) => { c.camera.updateProjectionMatrix(); c.camera.updateMatrixWorld(); try { c.controls && c.controls.update(); } catch (e) {} try { c.render && c.render(); } catch (e) {} };
  // mueve la cámara (y el objetivo) para que el punto de pantalla (sx, sy) quede en (tx, ty): sirve en orto y perspectiva
  const correr = (c, R, sx, sy, tx, ty, z) => {
    const k = c.camera;
    const P = k.position.clone().set((sx - R.left) / R.width * 2 - 1, 1 - (sy - R.top) / R.height * 2, z).unproject(k);
    const Q = k.position.clone().set((tx - R.left) / R.width * 2 - 1, 1 - (ty - R.top) / R.height * 2, z).unproject(k);
    const d = P.sub(Q);
    k.position.add(d); if (c.controls && c.controls.target) c.controls.target.add(d);
    aplicar(c);
  };
  // encaja los puntos (mundo) en el rectángulo de pantalla H: modo 'cabe' = solo aleja si no caben; 'ajusta' = zoom al tamaño
  const encajar = (pts, H, modo, margen) => {
    const c = ctx(), R = lienzo(); if (!c || !R || !pts.length || H.w < 40 || H.h < 40) return false;
    const k = c.camera; k.updateMatrixWorld();
    const caja = () => {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, z = 0;
      for (const p of pts) { const s = aPantalla(c, R, p); x0 = Math.min(x0, s[0]); x1 = Math.max(x1, s[0]); y0 = Math.min(y0, s[1]); y1 = Math.max(y1, s[1]); z = s[2]; }
      return { x0, y0, x1, y1, z };
    };
    let b = caja();
    const m = margen == null ? 24 : margen;
    if (k.isOrthographicCamera) {
      const bw = b.x1 - b.x0, bh = b.y1 - b.y0;
      const f = Math.min(bw > 1 ? (H.w - 2 * m) / bw : Infinity, bh > 1 ? (H.h - 2 * m) / bh : Infinity);
      if (isFinite(f) && f > 0 && (modo === 'ajusta' || f < 1)) { k.zoom = (k.zoom || 1) * f; aplicar(c); b = caja(); }
    }
    else if (c.controls && c.controls.target) {
      // PERSPECTIVA (iso 3D, 1-dic-2026): acercar/alejar la cámara a lo largo de su eje; se repite porque la proyección no es lineal
      for (let it = 0; it < 3; it++) {
        const bw = b.x1 - b.x0, bh = b.y1 - b.y0;
        const f = Math.min(bw > 1 ? (H.w - 2 * m) / bw : Infinity, bh > 1 ? (H.h - 2 * m) / bh : Infinity);
        if (!isFinite(f) || f <= 0 || (modo !== 'ajusta' && f >= 1) || Math.abs(f - 1) < 0.01) break;
        const t = c.controls.target, d = k.position.clone().sub(t);
        k.position.copy(t).add(d.multiplyScalar(1 / f)); aplicar(c); b = caja();
        correr(c, R, (b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, H.x + H.w / 2, H.y + H.h / 2, b.z); b = caja();
      }
    }
    correr(c, R, (b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, H.x + H.w / 2, H.y + H.h / 2, b.z);
    return true;
  };
  const dentro = (pts, H, m) => {
    const c = ctx(), R = lienzo(); if (!c || !R) return true;
    return pts.every((p) => { const s = aPantalla(c, R, p); return s[0] >= H.x + m && s[0] <= H.x + H.w - m && s[1] >= H.y + m && s[1] <= H.y + H.h - m; });
  };

  // ── el modelo y el tramo en curso ───────────────────────────────────────────
  const puntosModelo = () => {
    const st = window.__hekatanStates; const N = st && st.nodes ? leer(st.nodes) : [];
    return [...N, ...leer(window.__hekatanDrawingPoints)].filter((p) => p && isFinite(p[0]) && isFinite(p[1]) && isFinite(p[2]));
  };
  // para ENCUADRAR basta el modelo: las burbujas de ejes y los rótulos de nivel son sprites que se recolocan al pintar
  // (su posición en el mundo no sirve, medido); su sitio se reserva en píxeles (ver centraEnHueco)
  // …salvo en la ISO 3D (perspectiva): ahí se encaja también la RETÍCULA (ejes × nivel más bajo y más alto). Mientras se
  // dibuja en la iso aún no hay modelo (o hay solo unas columnas) y la cámara quedaba con la esfera de Struct sobre el
  // lienzo entero: el edificio chico y a media pantalla (1-dic-2026). Con la retícula, la iso llena el hueco desde el principio.
  const puntosReticula = () => {
    const A = window.__hekatanAxisGrids || [], L = (window.__hekatanLevels || []).filter((l) => l && l.tipo !== 'aux' && isFinite(l.z));
    if (!A.length) return [];
    const zs = L.length ? [Math.min(...L.map((l) => l.z)), Math.max(...L.map((l) => l.z))] : [0];
    const out = []; for (const a of A) for (const z of zs) { if (a.start) out.push([a.start[0], a.start[1], z]); if (a.end) out.push([a.end[0], a.end[1], z]); }
    return out.filter((p) => isFinite(p[0]) && isFinite(p[1]));
  };
  const enIso = () => { const c = ctx(); return !!(c && c.camera && !c.camera.isOrthographicCamera); };
  // LIENZO VACÍO (ni modelo ni ejes): se encaja la PLATAFORMA, la rejilla de dibujo entera (su borde, en el mundo).
  // Jorge (1-dic-2026): «cuando está dividida la pantalla la plataforma debe verse completa del lado de arriba» — al abrir,
  // con la hoja «¿Con qué vas a trabajar?» abajo, la rejilla iso quedaba cortada por ella (el origen pegado a su borde).
  const puntosRejilla = () => {
    const c = ctx(); if (!c || !c.scene || !c.camera) return [];
    const g = c.scene.getObjectByName('hekatan-grid'); if (!g || !g.visible) return [];
    g.updateMatrixWorld(true); const out = [];
    g.traverse((o) => {
      if (!/border/.test(o.name || '') || !o.geometry || !o.geometry.attributes || !o.geometry.attributes.position) return;
      const P = o.geometry.attributes.position;
      for (let i = 0; i < P.count; i++) { const v = c.camera.position.clone().set(P.getX(i), P.getY(i), P.getZ(i)).applyMatrix4(o.matrixWorld); out.push([v.x, v.y, v.z]); }
    });
    return out.filter((p) => isFinite(p[0]) && isFinite(p[1]) && isFinite(p[2]));
  };
  // las LÍNEAS de los ejes (llegan hasta el borde de la rejilla y un poco más: ahí va la burbuja) y de los niveles
  const puntosLineas = (nombre) => {
    const c = ctx(); if (!c || !c.scene || !c.camera) return [];
    const g = c.scene.getObjectByName(nombre); if (!g || !g.visible) return [];
    g.updateMatrixWorld(true); const out = [];
    g.traverse((o) => {
      if (!o.isLine || !o.visible || !o.geometry || !o.geometry.attributes || !o.geometry.attributes.position) return;
      const P = o.geometry.attributes.position;
      for (let i = 0; i < P.count; i++) { const v = c.camera.position.clone().set(P.getX(i), P.getY(i), P.getZ(i)).applyMatrix4(o.matrixWorld); out.push([v.x, v.y, v.z]); }
    });
    return out.filter((p) => isFinite(p[0]) && isFinite(p[1]) && isFinite(p[2]));
  };
  // ISO 3D: la PLATAFORMA ENTERA = modelo + retícula + la rejilla de dibujo + las líneas de ejes con sus burbujas (Jorge,
  // 1-dic-2026: antes solo modelo + retícula, y la rejilla y las burbujas de los ejes quedaban cortadas a los lados).
  // PLANTA: el modelo (lo que se dibuja con precisión); sin modelo, la retícula; sin nada, la rejilla.
  const puntosEncuadre = () => {
    const m = puntosModelo();
    // escribiendo una cota con el teclado abierto: queda poco alto → el MODELO (y sus ejes) grande, no la rejilla entera
    if (document.body.classList.contains('hkm-escribe-cota') && m.length) return [...m, ...puntosReticula()];
    // (25-dic-2026) con MODELO, el modelo y sus ejes; la rejilla de dibujo (30 m) y las líneas de nivel solo sin modelo:
    // una cimentación importada de 12 m (e2k/s2k/f2k en el APK) salía del tamaño de una moneda en medio de la rejilla
    // (< 20 nudos = se está dibujando: la rejilla sigue, que la cámara no se pegue a la primera columna)
    if (enIso()) return m.length >= 20 ? [...m, ...puntosReticula()]
      : m.length ? [...m, ...puntosReticula(), ...puntosRejilla(), ...puntosLineas('axis-grids'), ...puntosLineas('levels')]
      : [...puntosReticula(), ...puntosRejilla(), ...puntosLineas('axis-grids'), ...puntosLineas('levels')];
    const t = [...m, ...(m.length ? [] : puntosReticula())];
    return t.length ? t : puntosRejilla();
  };
  const estadoCad = () => { try { return (window.__hekatanCadState && window.__hekatanCadState.get && window.__hekatanCadState.get()) || {}; } catch (e) { return {}; } };
  // = nudoEnCurso() de drawing.ts: último nudo de la polilínea abierta
  const nudoEnCurso = () => {
    const t = estadoCad().tool; if (t !== 'line' && t !== 'polyline' && t !== 'area') return null;
    const pl = leer(window.__hekatanDrawingPolylines), P = leer(window.__hekatanDrawingPoints);
    const u = pl[pl.length - 1] || []; const q = u.length ? P[u[u.length - 1]] : null;
    return q ? [q[0], q[1], q[2]] : null;
  };
  // = dirDeAngulo() de drawing.ts (ángulo en el plano de trabajo)
  const direccion = (a) => {
    const wp = String(estadoCad().workPlane || 'xy');
    const U = wp === 'yz' ? [0, 1, 0] : [1, 0, 0], V = wp === 'xy' ? [0, 1, 0] : [0, 0, 1];
    const r = a * Math.PI / 180, cs = Math.cos(r), sn = Math.sin(r);
    return [cs * U[0] + sn * V[0], cs * U[1] + sn * V[1], cs * U[2] + sn * V[2]];
  };
  const tramo = () => {           // [nudo, punto final previsto | null, L]
    const a0 = nudoEnCurso(); if (!a0) return null;
    const L = num(($('hk-cota-tactil-L') || {}).value), aT = (($('hk-cota-tactil-A') || {}).value || '').trim();
    const a = aT === '' ? 0 : num(aT);
    if (!(L > 0) || !isFinite(a)) return [a0, null, 0];
    const u = direccion(a);
    return [a0, [a0[0] + u[0] * L, a0[1] + u[1] * L, a0[2] + u[2] * L], L];
  };

  // ── ¿teclado abierto? ───────────────────────────────────────────────────────
  const alto0 = { p: 0, l: 0 };          // alto de la ventana SIN teclado, por orientación
  const ori = () => (innerWidth > innerHeight * 1.15 ? 'l' : 'p');
  const fondoVisible = () => { const v = window.visualViewport; return v ? Math.min(innerHeight, v.offsetTop + v.height) : innerHeight; };
  const enCaja = () => { const c = $('hk-cota-tactil'), a = document.activeElement; return !!(c && a && a.tagName === 'INPUT' && c.contains(a)); };
  const abierto = () => {
    const h = fondoVisible(), o = ori();
    if (!enCaja()) { alto0[o] = Math.max(alto0[o], h); return false; }
    if (!alto0[o]) alto0[o] = Math.max(innerHeight, screen.height * 0.75);
    return alto0[o] - h > 120;
  };

  // ── la caja de cota: ⇄, seleccionar al entrar, ✓ sin cerrar el teclado ──────
  let cajaLista = false;
  const preparaCaja = () => {
    const caja = $('hk-cota-tactil'), L = $('hk-cota-tactil-L'), A = $('hk-cota-tactil-A'), ok = $('hk-cota-tactil-ok');
    if (cajaLista || !caja || !L || !A || !ok) return; cajaLista = true;
    const sinFoco = (b) => { b.addEventListener('pointerdown', (e) => e.preventDefault()); b.addEventListener('mousedown', (e) => e.preventDefault()); };
    const tab = document.createElement('button');
    tab.id = 'hk-cota-tactil-tab'; tab.type = 'button'; tab.textContent = '⇄'; tab.title = 'Pasar de la longitud al ángulo (y volver)';
    tab.style.cssText = 'width:36px;height:40px;border-radius:6px;border:none;background:#334155;color:#e2e8f0;font:700 18px system-ui;cursor:pointer;flex:none';
    caja.insertBefore(tab, ok);
    sinFoco(tab); sinFoco(ok);
    tab.addEventListener('click', () => { const d = document.activeElement === L ? A : L; d.focus(); try { d.select(); } catch (e) {} });
    // el ✓ deja el foco (y el teclado) en L para el tramo siguiente
    ok.addEventListener('click', () => { if (enCaja() || abiertoAhora) setTimeout(() => { L.focus(); }, 0); });
    // al entrar en un campo se selecciona lo que tenga: el «0» del ángulo ya no se queda delante (daba 900°)
    caja.addEventListener('focusin', (e) => { const t = e.target; if (t && t.tagName === 'INPUT') setTimeout(() => { try { t.select(); } catch (x) {} }, 0); });
    // Enter (el ✓ del teclado) en ∠: el nudo se pone (drawing.ts) y el foco vuelve a L para el tramo siguiente
    caja.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target === A) setTimeout(() => { L.focus(); }, 0); }, true);
    L.setAttribute('enterkeyhint', 'done'); A.setAttribute('enterkeyhint', 'done');
  };

  // línea discontinua del tramo que se va a poner (en el celular no hay goma entre dos toques)
  let svg = null;
  const goma = (t) => {
    if (!svg) {
      svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.id = 'hkm-goma';
      svg.style.cssText = 'position:fixed;left:0;top:0;width:100vw;height:100vh;pointer-events:none;z-index:99990;overflow:visible';
      document.body.appendChild(svg);
    }
    const c = ctx(), R = lienzo();
    if (!t || !c || !R) { svg.innerHTML = ''; return; }
    const a = aPantalla(c, R, t[0]);
    let h = `<circle cx="${a[0]}" cy="${a[1]}" r="7" fill="none" stroke="#f59e0b" stroke-width="2.5"/>`;
    if (t[1]) {
      const b = aPantalla(c, R, t[1]), mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
      h += `<line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" stroke="#f59e0b" stroke-width="3" stroke-dasharray="9 6"/>` +
           `<circle cx="${b[0]}" cy="${b[1]}" r="5" fill="#f59e0b"/>` +
           `<text x="${mx + 8}" y="${my - 8}" fill="#fbbf24" stroke="#0f172a" stroke-width="3" paint-order="stroke" font="700 14px Consolas,monospace" style="font:700 14px Consolas,monospace">${+t[2].toFixed(3)} m</text>`;
    }
    svg.innerHTML = h;
  };

  // hueco visible SOBRE el teclado: lienzo ∩ pantalla visible, menos la caja de cota
  const huecoTeclado = () => {
    const R = lienzo(); if (!R) return null;
    const caja = $('hk-cota-tactil'); const fondo = fondoVisible();
    let y1 = Math.min(R.bottom, fondo);
    if (caja && vis(caja)) y1 = Math.min(y1, caja.getBoundingClientRect().top - 4);
    let y0 = R.top;
    const st = $('hk-cad-status'); if (st && vis(st)) { const q = st.getBoundingClientRect(); if (q.top < R.top + 80) y0 = Math.max(y0, Math.min(q.bottom, R.top + 60)); }
    return { x: R.left, y: y0, w: R.width, h: Math.max(0, y1 - y0) };
  };
  const pegarCaja = () => {
    const caja = $('hk-cota-tactil'); if (!caja) return;
    const w = caja.offsetWidth, h = caja.offsetHeight, fondo = fondoVisible();
    caja.style.left = Math.max(4, (innerWidth - w) / 2) + 'px';
    caja.style.top = Math.max(44, fondo - h - 4) + 'px';
  };

  let abiertoAhora = false, mppFijo = 0, mppUlt = 0, firma = '';
  const tick = () => {
    if (window.__hkmTecladoOff) return;          // para medir el «antes» (comportamiento sin este script)
    preparaCaja();
    const c = ctx(), R = lienzo();
    const ab = abierto();
    if (!ab) {
      if (c && R && R.height > 0 && c.camera && c.camera.isOrthographicCamera && fondoVisible() >= alto0[ori()] - 20) mppUlt = mpp(c, R);
      if (abiertoAhora) {           // se CERRÓ el teclado: todo vuelve y el modelo se encuadra entero
        abiertoAhora = false; document.body.classList.remove('hkm-teclado'); goma(null); firma = '';
        // teclado cerrado con ATRÁS / ⌄ y el campo aún con foco: drawing.ts no recoloca la caja mientras se edita y
        // quedaba en medio de la pantalla tapando el nudo (medido en Chrome del emulador) → se suelta el foco
        if (enCaja()) { try { document.activeElement.blur(); } catch (e) {} }
        setTimeout(() => window.dispatchEvent(new Event('resize')), 60);
        setTimeout(encuadraTodo, 380);
      } else if (svg && svg.innerHTML && !enCaja()) goma(null);
      return;
    }
    if (!c || !R) return;
    if (!abiertoAhora) {            // se ABRIÓ
      abiertoAhora = true; document.body.classList.add('hkm-teclado'); mppFijo = mppUlt; firma = '';
    }
    pegarCaja();
    // mismo zoom que antes de abrir (el visor encogido lo achicaba): metros por píxel fijos
    if (c.camera.isOrthographicCamera && mppFijo > 0) {
      const ahora = mpp(c, R);
      if (Math.abs(ahora / mppFijo - 1) > 0.01) { c.camera.zoom = (c.camera.zoom || 1) * ahora / mppFijo; aplicar(c); }
    }
    const t = tramo();
    const H = huecoTeclado();
    const f = [R.width, R.height, H ? Math.round(H.h) : 0, t ? t[0].join() : '', t && t[1] ? t[1].map((v) => v.toFixed(3)).join() : ''].join('|');
    if (H && t && f !== firma) {
      firma = f;
      const obj = t[1] ? [t[0], t[1]] : [t[0]];
      const todo = [...puntosModelo(), ...obj];
      // solo si el nudo o el tramo quedan fuera del hueco: se corre la cámara (y se aleja lo justo si no caben)
      if (!dentro(obj, H, 28)) {
        const c2 = ctx(), R2 = lienzo();
        let cabe = false;
        if (c2.camera.isOrthographicCamera) {
          let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
          for (const p of todo) { const s = aPantalla(c2, R2, p); x0 = Math.min(x0, s[0]); x1 = Math.max(x1, s[0]); y0 = Math.min(y0, s[1]); y1 = Math.max(y1, s[1]); }
          // el modelo entero + el tramo, si caben alejando como mucho a la MITAD; si no, solo el nudo y el tramo
          const fz = Math.min(x1 - x0 > 1 ? (H.w - 56) / (x1 - x0) : Infinity, y1 - y0 > 1 ? (H.h - 56) / (y1 - y0) : Infinity);
          cabe = fz >= 0.5;
        }
        encajar(cabe ? todo : obj, H, 'cabe', 28);
        if (c2.camera.isOrthographicCamera) mppFijo = mpp(c2, lienzo());
      }
    }
    goma(t);
  };

  // ── encuadre del modelo ENTERO en el hueco libre (sin los botones flotantes) ──
  const encuadraTodo = () => {
    try { window.__hekatanAutoFit && window.__hekatanAutoFit(); } catch (e) {}
    // tras ✕ el dibujo se pasa al modelo y Struct reencuadra por dentro (sin pasar por __hekatanAutoFit) y rehace la
    // rejilla, que recoloca la cámara: medido en el emulador, el centrado a los 260 ms se perdía → se repite
    [260, 900, 1700].forEach((t) => setTimeout(centraEnHueco, t));
  };
  const centraEnHueco = () => {
    const c = ctx(), R = lienzo(); if (!c || !R || !c.camera || abiertoAhora) return;
    const pts = puntosEncuadre(); if (!pts.length) return;
    let ext = 0; { let a = [Infinity, Infinity, Infinity], b = [-Infinity, -Infinity, -Infinity]; for (const p of pts) for (let i = 0; i < 3; i++) { a[i] = Math.min(a[i], p[i]); b[i] = Math.max(b[i], p[i]); } ext = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]); }
    if (!(ext > 1e-6)) return;
    const H = huecoLibre(); if (!H) return;
    // el modelo al 85 % del hueco (lo que limite, ancho o alto) y CENTRADO en él (1-dic-2026: antes 47 % y corrido abajo)
    // burbujas de ejes (A, B, C…) ~56 px ENCIMA del modelo y, en horizontal, rótulos «N+3.00» a la izquierda: se reserva su sitio
    // (en horizontal las burbujas quedaban bajo la barra de arriba y los rótulos bajo ⟳🔒↩↪)
    const hayEjes = (window.__hekatanAxisGrids || []).length > 0, apaisado = innerWidth > innerHeight;
    const arr = hayEjes ? Math.max(0, 70 - 0.075 * H.h) : 0, izq = hayEjes && apaisado ? Math.max(0, 125 - 0.075 * H.w) : 0;
    encajar(pts, { x: H.x + 0.075 * H.w + izq, y: H.y + 0.075 * H.h + arr, w: 0.85 * H.w - izq, h: 0.85 * H.h - arr }, 'ajusta', 0);
    ultEncuadre = firmaModelo();
  };
  // ── el HUECO LIBRE más útil: el mayor rectángulo del lienzo sin botones flotantes encima (los de verdad, medidos),
  // elegido por el TAMAÑO al que quedaría el modelo (un pórtico ancho prefiere la franja ancha; un edificio alto, la alta).
  const huecoLibre = () => {
    const c = ctx(), R = lienzo(); if (!c || !R) return null;
    const pts = puntosEncuadre(); if (!pts.length) return null;
    let bot = R.bottom; const sb = $('hk-statusbar'); if (sb && vis(sb)) bot = Math.min(bot, sb.getBoundingClientRect().top);
    const top = R.top + 2;
    bot = Math.min(bot, fondoVisible());          // teclado del teléfono (Chrome: solo se encoge el visualViewport)
    // + las HOJAS que dividen la pantalla (📁 ejemplos y modelo, ☰ vista, ⌨ línea de comandos, 📈 barra): la plataforma va
    // en el hueco que dejan (arriba en vertical, a la izquierda en horizontal), no detrás de ellas (1-dic-2026)
    const obs = [...['hkm-fab', 'hk-nav-camara', 'hk-acceso-boton', 'hk-tactil-botones', 'hkm-cruceta', 'hk3-cmdline', 'hk-diagrama-barra'].map($),
      document.body.classList.contains('hkm-pane') ? $('hk-pane-host') : null, document.body.classList.contains('hkm-panel') ? $('settings') : null, document.body.classList.contains('hk-ed-hoja') ? $('hk-ed-props') : null, $('hkm-cota-rotulo'), document.querySelector('.hk-ed-cota.hkm-cota-fija'),
      document.querySelector('#hk-revit .rv-nav'), document.querySelector('#hk-revit .rv-op')].filter(vis)
      .map((e) => e.getBoundingClientRect()).filter((q) => q.bottom > top && q.top < bot && q.right > R.left && q.left < R.right)
      .map((q) => ({ x0: q.left - 4, y0: q.top - 4, x1: q.right + 4, y1: q.bottom + 4 }));
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of pts) { const s = aPantalla(c, R, p); x0 = Math.min(x0, s[0]); x1 = Math.max(x1, s[0]); y0 = Math.min(y0, s[1]); y1 = Math.max(y1, s[1]); }
    const bw = Math.max(x1 - x0, 1), bh = Math.max(y1 - y0, 1);
    const xs = [R.left, R.right, ...obs.flatMap((o) => [o.x0, o.x1])].filter((v) => v >= R.left && v <= R.right).sort((a, b) => a - b);
    const ys = [top, bot, ...obs.flatMap((o) => [o.y0, o.y1])].filter((v) => v >= top && v <= bot).sort((a, b) => a - b);
    let mejor = null, esc = -1;
    for (let a = 0; a < xs.length; a++) for (let b = a + 1; b < xs.length; b++) for (let e = 0; e < ys.length; e++) for (let d = e + 1; d < ys.length; d++) {
      const H = { x: xs[a], y: ys[e], w: xs[b] - xs[a], h: ys[d] - ys[e] }; if (H.w < 100 || H.h < 100) continue;
      if (obs.some((o) => o.x0 < H.x + H.w && H.x < o.x1 && o.y0 < H.y + H.h && H.y < o.y1)) continue;
      const f = Math.min(H.w / bw, H.h / bh) + 1e-6 * H.w * H.h;
      if (f > esc) { esc = f; mejor = H; }
    }
    return mejor;
  };
  // ¿el modelo está bien encuadrado? (entero dentro del hueco y ocupando ≥ 70 % de lo que limita)
  const bienEncuadrado = () => {
    const c = ctx(), R = lienzo(), H = huecoLibre(); if (!c || !R || !H) return true;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of puntosEncuadre()) { const s = aPantalla(c, R, p); x0 = Math.min(x0, s[0]); x1 = Math.max(x1, s[0]); y0 = Math.min(y0, s[1]); y1 = Math.max(y1, s[1]); }
    const dentro = x0 >= H.x && x1 <= H.x + H.w && y0 >= H.y && y1 <= H.y + H.h;
    const llena = Math.max((x1 - x0) / H.w, (y1 - y0) / H.h);
    return dentro && llena >= 0.7;
  };
  const firmaModelo = () => { const P = puntosModelo(); let a = [Infinity, Infinity, Infinity], b = [-Infinity, -Infinity, -Infinity]; for (const p of P) for (let i = 0; i < 3; i++) { a[i] = Math.min(a[i], p[i]); b[i] = Math.max(b[i], p[i]); } return P.length + '|' + a.map((v) => v.toFixed(3)).join() + '|' + b.map((v) => v.toFixed(3)).join() + '|' + JSON.stringify(window.__hekatanAxisGrids || []).length + '|' + (window.__hekatanLevels || []).length; };
  let ultEncuadre = '', tModelo = 0;
  // ENCUADRE AUTOMÁTICO al cambiar el modelo (crear la rejilla, editar una luz, borrar, cargar): si el modelo se salió del
  // hueco o quedó chico. Nunca mientras se dibuja (herramienta puesta), se arrastra, hay dedo en la pantalla o teclado.
  let dedos = 0;
  window.addEventListener('touchstart', (e) => { dedos = e.touches.length; }, true);
  window.addEventListener('touchend', (e) => { dedos = e.touches.length; }, true);
  window.addEventListener('touchcancel', (e) => { dedos = e.touches.length; }, true);
  const vigilarModelo = () => {
    if (abiertoAhora || dedos > 0) return;
    const f = firmaModelo(); if (f === ultEncuadre || !puntosEncuadre().length) return;
    const t = (window.__hekatanModoRevit && window.__hekatanModoRevit.estado && window.__hekatanModoRevit.estado()) || {};
    const herr = t.encendido && t.herr && t.herr !== 'modificar' ? t.herr : (estadoCad().tool || 'select');
    if (herr !== 'select' && herr !== 'none' && herr !== 'modificar') return;
    if (window.__hkEditar && window.__hkEditar.arrastrando && window.__hkEditar.arrastrando()) return;
    if (Date.now() - tModelo < 600) return;           // el modelo aún se está rehaciendo
    ultEncuadre = f;
    if (!bienEncuadrado()) encuadraTodo();
  };
  // envolver el «zoom extensión» que llaman struct_movil.js y el resto (encuadre al abrir, al girar, al cargar un modelo)
  const envolver = () => {
    const f = window.__hekatanAutoFit; if (typeof f !== 'function' || f.__hkm) return;
    const g = function () { const r = f.apply(this, arguments); setTimeout(centraEnHueco, 260); setTimeout(centraEnHueco, 900); return r; };
    g.__hkm = true; window.__hekatanAutoFit = g;
  };
  // botón de encuadrar de la interfaz (⛶ / «Encuadrar» / «Zoom extensión»)
  document.addEventListener('click', (e) => {
    const b = e.target && e.target.closest && e.target.closest('button,[role=button]'); if (!b) return;
    if (/encuadr|extensi|zoom ext|fit/i.test((b.title || '') + ' ' + (b.getAttribute('aria-label') || '')) || /⛶/.test(b.textContent || '')) setTimeout(centraEnHueco, 320);
  }, true);

  const css = document.createElement('style');
  css.textContent =
    // con el teclado: fuera lo que flota abajo (botones ☰ 📁 ⌨, cruceta, acceso rápido, barra de estado); la caja, en una línea
    'body.hkm-teclado #hkm-fab, body.hkm-teclado #hk-nav-camara, body.hkm-teclado #hk-acceso-boton, body.hkm-teclado #hk-statusbar { display: none !important; }' +
    'body.hkm-teclado #hk-cota-tactil { flex-wrap: nowrap !important; white-space: nowrap; max-width: calc(100vw - 8px) !important; box-sizing: border-box; border-width: 2px !important; }';
  // ── RE-ENCUADRE cuando una hoja o el teclado DIVIDE la pantalla (se abre, se cierra, cambia de alto, se gira) ──
  // firma = lo que tapa el lienzo; si cambia y se queda quieta 350 ms, la plataforma se encaja en el hueco nuevo.
  // Con una herramienta de dibujo puesta solo si se salió o quedó chica (que no salte el dibujo al cambiar de herramienta).
  const firmaHueco = () => {
    const b = document.body.classList, r = (e) => { if (!vis(e)) return ''; const q = e.getBoundingClientRect(); return [q.left, q.top, q.right, q.bottom].map((v) => Math.round(v / 8)).join(','); };
    return [innerWidth, innerHeight, Math.round(fondoVisible() / 8), ['hkm-pane', 'hkm-panel', 'hkm-cmd', 'hkm-diag', 'hkm-barra', 'hkm-op', 'hk-ed-hoja', 'hkm-escribe-cota'].filter((k) => b.contains(k)).join(),
      r($('hk-pane-host')), r($('settings')), b.contains('hk-ed-hoja') ? r($('hk-ed-props')) : '', r($('hk3-cmdline')), r(document.querySelector('#hk-revit .rv-op')), r($('hkm-fab'))].join('|');
  };
  let fHueco = '', tHueco = 0;
  const vigilarHueco = () => {
    if (innerWidth > 600 && innerHeight > 500) { fHueco = ''; return; }          // solo con la interfaz de celular (struct_movil.css)
    const f = firmaHueco(); if (f === fHueco) return;
    const primera = !fHueco; fHueco = f; clearTimeout(tHueco); if (primera) return;
    tHueco = setTimeout(() => {
      if (abiertoAhora || dedos > 0 || !puntosEncuadre().length) return;
      // escribiendo un VALOR (cota de la viga, del piso, campo de la hoja de propiedades): la vista NO salta al abrirse el
      // teclado — en el APK la cota editada se movía y el «3.5» de la altura de piso no llegaba (emulador, 1-dic-2026).
      // Al cerrar el teclado cambia otra vez la firma y entonces sí se encuadra. El formulario de Rejilla sí encuadra.
      const ae = document.activeElement;
      // (la cota que se escribe va fija encima del teclado: con ella SÍ se encuadra, el modelo grande en el hueco que queda)
      if (ae && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName) && !(ae.closest && ae.closest('#hk-revit .rv-op')) && !ae.classList.contains('hkm-cota-fija')) return;
      if (window.__hkEditar && window.__hkEditar.arrastrando && window.__hkEditar.arrastrando()) return;
      const t = (window.__hekatanModoRevit && window.__hekatanModoRevit.estado && window.__hekatanModoRevit.estado()) || {};
      const herr = t.encendido && t.herr && t.herr !== 'modificar' ? t.herr : (estadoCad().tool || 'select');
      const dibujando = herr !== 'select' && herr !== 'none' && herr !== 'modificar';
      const hoja = /hkm-(pane|panel|cmd|escribe-cota)|hk-ed-hoja/.test(document.body.className) || innerHeight < (alto0[ori()] || innerHeight) - 120;
      if (dibujando && !hoja && bienEncuadrado()) return;
      centraEnHueco(); setTimeout(centraEnHueco, 500);
    }, 350);
  };
  const arranca = () => {
    document.head.appendChild(css);
    let fUlt = '';
    setInterval(() => { envolver(); tick(); vigilarHueco(); const f = firmaModelo(); if (f !== fUlt) { fUlt = f; tModelo = Date.now(); } }, 100);
    setInterval(vigilarModelo, 400);
    window.addEventListener('resize', () => setTimeout(tick, 30));
    if (window.visualViewport) window.visualViewport.addEventListener('resize', () => setTimeout(tick, 30));
    document.addEventListener('input', (e) => { if (e.target && e.target.closest && e.target.closest('#hk-cota-tactil')) setTimeout(tick, 0); }, true);
    window.__hkmTeclado = { tick, centraEnHueco, encuadraTodo, huecoLibre, bienEncuadrado, estado: () => ({ abierto: abiertoAhora, alto0, fondo: fondoVisible(), mppFijo, hueco: huecoTeclado() }) };
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', arranca); else arranca();
})();
