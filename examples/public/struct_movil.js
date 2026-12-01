// Hekatan Struct en el CELULAR: botones flotantes ☰ (paneles como hoja inferior) y ⌨ (línea de comandos).
// Desde el 1-dic-2026 va en la web PÚBLICA (workspace/index.html → ../struct_movil.js) y el APK la toma de ahí: el navegador del
// celular ve lo mismo que el APK (antes la web daba el dibujo en el 33,9 % de la pantalla; el APK en el 85–90 %).
// la hoja de estilos va en <head> ANTES que el CSS del bundle; en el APK se inyectaba al FINAL y con la misma especificidad
// gana la última → se pasa al final de <head> en cuanto carga el documento (mismo orden que tenía el APK)
(function () {
  const mueve = () => { const l = document.getElementById('hkm-css'); if (l && l.parentNode === document.head) document.head.appendChild(l); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mueve); else mueve();
})();
(function () {
  function crea() {
    if (document.getElementById('hkm-fab')) return;
    const f = document.createElement('div'); f.id = 'hkm-fab';
    const boton = (txt, tit, clase) => {
      const b = document.createElement('button'); b.type = 'button'; b.textContent = txt; b.title = tit;
      b.addEventListener('click', () => {
        const on = document.body.classList.toggle(clase); b.classList.toggle('on', on);
        // ☰ (Vista) y 📁 (Ejemplos y modelo) ocupan el mismo sitio: abrir uno cierra el otro
        const otro = clase === 'hkm-panel' ? 'hkm-pane' : clase === 'hkm-pane' ? 'hkm-panel' : null;
        if (on && otro) { document.body.classList.remove(otro); f.querySelectorAll('button').forEach((x) => { if (x.dataset.c === otro) x.classList.remove('on'); }); }
        setTimeout(() => window.dispatchEvent(new Event('resize')), 50);          // el visor 3D vuelve a medir su tamaño
        if (clase === 'hkm-cmd' && on) { const i = document.querySelector('#hk3-cmdline input'); if (i) i.focus(); }
      });
      b.dataset.c = clase; f.appendChild(b); return b;
    };
    // 📁 EJEMPLOS Y MODELO (27-nov-2026, Jorge: «no puedo abrir un ejemplo y ejecutarlo en el móvil»): el menú «¿Con qué vas a
    // trabajar?», los ejemplos y sus parámetros viven en #hk-pane-host, que aquí estaba SIEMPRE oculto.
    const bPane = boton('📁', 'Ejemplos, plantillas y parámetros del modelo', 'hkm-pane');
    boton('☰', 'Vista: rejilla, resultados, colores, modal', 'hkm-panel');
    boton('⌨', 'Línea de comandos', 'hkm-cmd');
    document.body.appendChild(f);
    setTimeout(() => window.dispatchEvent(new Event('resize')), 300);
    // en el MENÚ principal (sin ?t=) la hoja de ejemplos se abre sola: es lo único que hay que hacer ahí
    if (!/[?&](t|m|h)=/.test(location.search + location.hash.replace('#', '&'))) setTimeout(() => { if (!document.body.classList.contains('hkm-pane')) bPane.click(); }, 600);
    // al elegir un ejemplo, la hoja baja para que se vea el modelo (sigue a un toque de 📁 para cambiar parámetros)
    // al ELEGIR un ejemplo (el título del panel deja de ser «Hekatan Struct»): la hoja baja y el modelo se encuadra.
    // (Struct no emite ningún evento al cargar un ejemplo: se vigila el título.)
    let tit0 = '';
    // hoja del modelo COMPACTA: todas las carpetas plegadas y fuera «✏ Dibujar» (repetía la barra de arriba: nudo, línea, polilínea…)
    const plegar = () => setTimeout(() => {
      const h = document.getElementById('hk-pane-host'); if (!h) return;
      h.querySelectorAll('.tp-fldv').forEach((fd) => {
        const t = ((fd.querySelector(':scope > .tp-fldv_b') || {}).textContent || '').trim();
        if (/^✏\s*Dibujar/.test(t)) { fd.style.display = 'none'; return; }
        if (fd.classList.contains('tp-fldv-expanded')) { const b = fd.querySelector(':scope > .tp-fldv_b'); if (b) b.click(); }
      });
    }, 150);
    setInterval(() => {
      const t = (document.querySelector('#hk-pane-host .tp-rotv_t') || {}).textContent || '';
      if (t && t !== tit0) {
        const antes = tit0; tit0 = t;
        const cargado = /Herramientas FEM|Herramientas CAD/.test((document.getElementById('hk-pane-host') || {}).innerText || '');   // panel de un ejemplo, no un listado
        if (cargado) plegar();
        if (antes && cargado) {          // al CARGAR un modelo (también el 1.º y el lienzo en blanco): la hoja baja y manda el dibujo
          if (document.body.classList.contains('hkm-pane')) bPane.click();
          setTimeout(() => { window.dispatchEvent(new Event('resize')); try { window.__hekatanAutoFit && window.__hekatanAutoFit(); } catch (e) {} }, 700);
        }
      }
      const bb = document.getElementById('hk-diagrama-barra');
      const bbVis = !!bb && getComputedStyle(bb).display !== 'none' && bb.offsetWidth > 0;
      if (bbVis !== document.body.classList.contains('hkm-barra')) { document.body.classList.toggle('hkm-barra', bbVis); setTimeout(() => window.dispatchEvent(new Event('resize')), 60); }
      // con el «📐 Diagrama 2D» abierto: a pantalla completa, sin hojas ni botones flotantes (los resultados, grandes)
      const dg = document.getElementById('hk-diagrama-2d');
      const dgVis = !!dg && getComputedStyle(dg).display !== 'none' && dg.offsetWidth > 0;
      if (dgVis !== document.body.classList.contains('hkm-diag')) {
        document.body.classList.toggle('hkm-diag', dgVis);
        if (dgVis) ['hkm-panel', 'hkm-pane', 'hkm-cmd'].forEach((c) => { if (document.body.classList.contains(c)) { const b = f.querySelector('button[data-c="' + c + '"]'); if (b) b.click(); } });
        setTimeout(() => window.dispatchEvent(new Event('resize')), 60);
      }
      // UNA sola barra arriba: la de dibujo entra en la de archivo/Menú/Análisis (ver struct_movil.css)
      const tit = document.getElementById('hk-cad-tit'), barra = document.getElementById('hk-barra');
      if (tit && barra && barra.parentElement !== tit && (innerWidth <= 600 || innerHeight <= 500)) { tit.insertBefore(barra, tit.firstChild); setTimeout(() => window.dispatchEvent(new Event('resize')), 60); }
    }, 400);
    // las hojas (📁 ☰) se cierran solas al elegir una herramienta de dibujo o al tocar el lienzo: el dibujo manda
    const cierraHojas = () => ['hkm-panel', 'hkm-pane'].forEach((c) => { if (document.body.classList.contains(c)) { const b = f.querySelector('button[data-c="' + c + '"]'); if (b) b.click(); } });
    document.addEventListener('pointerdown', (e) => {
      if (innerWidth > 600 && innerHeight > 500) return;
      const t = e.target;
      if (t && t.closest && (t.closest('#hk-barra button') || (t.tagName === 'CANVAS' && t.closest('#viewer')))) cierraHojas();
    }, true);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', crea); else crea();
  // Menús de la barra (Análisis, Diseño, Exportar, Fundamentos…): Struct los pone bajo su botón con left fijo; con la barra deslizada
  // o en 412 px quedaban con el borde derecho fuera de la pantalla → se corren a la izquierda lo que sobre.
  const acomoda = () => {
    if (innerWidth > 600 && innerHeight > 500) return;
    document.querySelectorAll('[id^="hk-"][id$="-menu"]').forEach((m) => {
      const s = getComputedStyle(m); if (s.display === 'none' || s.visibility === 'hidden' || s.position !== 'fixed') return;
      const r = m.getBoundingClientRect(); if (!r.width) return;
      if (r.right > innerWidth - 4 || r.left < 4) m.style.left = Math.max(4, Math.min(r.left, innerWidth - r.width - 4)) + 'px';
      if (r.top < 40) m.style.top = '40px';          // la barra de arriba mide 40 px en el celular
    });
  };
  document.addEventListener('click', () => { setTimeout(acomoda, 30); setTimeout(acomoda, 200); }, true);
  window.addEventListener('resize', () => setTimeout(acomoda, 60));
  window.addEventListener('load', () => setTimeout(() => window.dispatchEvent(new Event('resize')), 500));
  // CRUCETA de la cámara: Struct le pone left Y right en línea → en horizontal era una caja invisible de 551 × 100 px en el
  // CENTRO del modelo que se comía los toques (no se podía dibujar ahí). Ancho automático, la caja no capta toques (sus
  // botones sí), y «⚡ Acceso rápido» justo encima de ella (antes la pisaba).
  const cruceta = () => {
    if (innerWidth > 600 && innerHeight > 500) return;
    const n = document.getElementById('hk-nav-camara'); if (!n) return;
    const imp = (e, k, v) => e.style.setProperty(k, v, 'important');
    imp(n, 'right', 'auto'); imp(n, 'width', 'auto'); imp(n, 'height', 'auto'); imp(n, 'left', '8px'); imp(n, 'top', 'auto');
    // plegada en ✥ (1-dic-2026): al abrirla sale ENCIMA del botón ✥ (bottom 32 + 36 + 6)
    imp(n, 'bottom', document.body.classList.contains('hkm-cmd') ? 'calc(var(--hk-cmd-hueco, 66px) + 10px)' : '74px');
    imp(n, 'pointer-events', 'none'); [...n.children].forEach((c) => imp(c, 'pointer-events', 'auto'));
    const a = document.getElementById('hk-acceso-boton');
    if (a) { const r = n.getBoundingClientRect(); imp(a, 'left', '8px'); imp(a, 'right', 'auto'); imp(a, 'top', Math.max(92, r.top - a.offsetHeight - 8) + 'px'); imp(a, 'bottom', 'auto'); }
  };
  window.addEventListener('load', () => { setTimeout(cruceta, 800); setTimeout(cruceta, 2500); });
  window.addEventListener('resize', () => setTimeout(cruceta, 120));
  document.addEventListener('click', () => setTimeout(cruceta, 80), true);
  // ENCUADRE al abrir y al GIRAR el teléfono: la cámara se calculaba para la pantalla de escritorio y en vertical la rejilla quedaba
  // más ancha que la pantalla (cortada a los lados). Tras medir el visor de nuevo se pide «zoom extensión».
  // LIENZO NEGRO (30-nov-2026, emulador Android 14 / WebView): la rejilla y el modelo no se veían aunque three.js hacía
  // 23 llamadas de dibujo — readPixels daba 0 píxeles fuera del fondo. Tras volver a fijar el tamaño del canvas
  // (setPixelRatio → canvas.width = …, que rehace el búfer de dibujo) pinta normal: el búfer nacía inservible
  // (¿nacido con el visor tapado por la hoja de ejemplos?). Se rehace al cargar, al girar y al abrir/cerrar hojas.
  const rehazLienzo = () => {
    if (innerWidth > 600 && innerHeight > 500) return;
    try {
      const x = (document.getElementById('viewer') || {}).__ctx; if (!x || !x.renderer) return;
      // con el MISMO tamaño no basta (canvas.width = igual no rehace el búfer): se pasa por 1 y se vuelve (medido: 0 → 167 350 píxeles)
      const k = window.devicePixelRatio || 1; x.renderer.setPixelRatio(k === 1 ? 2 : 1); x.renderer.setPixelRatio(k);
      x.render && x.render();
    } catch (e) {}
  };
  let tReh = 0; const rehaz = () => { clearTimeout(tReh); tReh = setTimeout(rehazLienzo, 250); };
  window.addEventListener('resize', rehaz);
  window.addEventListener('load', () => { setTimeout(rehazLienzo, 1200); setTimeout(rehazLienzo, 3000); });
  const encuadra = () => { if (innerWidth > 600 && innerHeight > 500) return; try { window.__hekatanAutoFit && window.__hekatanAutoFit(); } catch (e) {} rehaz(); };
  window.addEventListener('load', () => setTimeout(encuadra, 1500));
  window.addEventListener('orientationchange', () => setTimeout(() => { window.dispatchEvent(new Event('resize')); setTimeout(encuadra, 300); }, 300));
})();

// ── 1-dic-2026: CINTA DE REVIT en el celular (Rejilla, Columna, Viga, Losa, Nivel, 3D) y botones flotantes compactos ──
// Jorge: «no olvides dibujo ISO 3D en el móvil». La cinta estaba oculta entera en el celular. Sus botones entran al principio
// de la barra de arriba (que ya se desliza: no roban alto), la barra de opciones sale bajo ella solo cuando hace falta (y empuja
// ⟳🔒↩↪ y ▼▲ hacia abajo, var --hkm-op) y la cruceta de la cámara se pliega en ✥. Ver struct_movil.css.
(function () {
  const chica = () => innerWidth <= 600 || innerHeight <= 500;
  let bCruz = null;
  const tic = () => {
    const tit = document.getElementById('hk-cad-tit'), raiz = document.getElementById('hk-revit');
    const rb = document.querySelector('#hk-cad-tit > .rv-bar') || document.querySelector('#hk-revit .rv-bar');
    const M = window.__hekatanModoRevit; const on = !!(M && M.estado && M.estado().encendido);
    document.body.classList.toggle('hkm-revit-off', !on);
    if (rb && tit && raiz) {
      if (chica() && (rb.parentElement !== tit || tit.firstElementChild !== rb)) { tit.insertBefore(rb, tit.firstChild); setTimeout(() => window.dispatchEvent(new Event('resize')), 60); }
      else if (!chica() && rb.parentElement === tit) raiz.insertBefore(rb, raiz.firstChild);
    }
    if (!chica()) { document.body.style.removeProperty('--hkm-op'); return; }
    const op = document.querySelector('#hk-revit .rv-op');
    const vis = op && getComputedStyle(op).display !== 'none' && op.offsetHeight > 0;
    const alto = vis ? Math.round(op.getBoundingClientRect().bottom - 40) + 'px' : '0px';
    if (document.body.style.getPropertyValue('--hkm-op') !== alto) document.body.style.setProperty('--hkm-op', alto);
    document.body.classList.toggle('hkm-op', !!vis);
    if (vis) op.querySelectorAll(':scope > span').forEach((s) => s.classList.toggle('hkm-largo', (s.textContent || '').trim().length > 24));
    if (!bCruz) {
      bCruz = document.createElement('button'); bCruz.id = 'hkm-cruceta'; bCruz.type = 'button'; bCruz.textContent = '✥'; bCruz.title = 'Botones de la cámara (desplazar, zoom, inicio)';
      bCruz.addEventListener('click', () => { const v = document.body.classList.toggle('hkm-cruceta'); bCruz.classList.toggle('on', v); });
      document.body.appendChild(bCruz);
    }
    bCruz.style.display = document.getElementById('hk-nav-camara') ? '' : 'none';
  };
  setInterval(tic, 400);
  // Rejilla «Crear ⏎» en el celular: el formulario se cierra solo (tapaba la mitad de arriba) — el modelo se encuadra (teclado_movil.js)
  document.addEventListener('click', (e) => {
    if (!chica()) return;
    const b = e.target && e.target.closest && e.target.closest('#hk-revit .rv-op [data-hk-aceptar]'); if (!b) return;
    setTimeout(() => { try { window.__hekatanModoRevit.usar('modificar'); } catch (x) {} }, 350);
  }, true);
})();

// ── Solo en el APK de Hekatan Struct ──────────────────────────────────────────
// Botón ATRÁS de Android (MainActivity.onBackPressed llama a hkmAtras): cierra lo abierto antes de salir. true = cerró algo.
window.hkmAtras = function () {
  const b = document.body, vis = (e) => { if (!e) return false; const s = getComputedStyle(e), r = e.getBoundingClientRect(); return s.display !== 'none' && s.visibility !== 'hidden' && r.width > 0 && r.height > 0; };
  const fab = (c) => { b.classList.remove(c); document.querySelectorAll('#hkm-fab button').forEach((x) => { if (x.classList.contains('on') && ((c === 'hkm-cmd') === (x.textContent === '⌨'))) x.classList.remove('on'); }); setTimeout(() => window.dispatchEvent(new Event('resize')), 50); return true; };
  if (b.classList.contains('hkm-cmd')) return fab('hkm-cmd');
  if (b.classList.contains('hkm-panel')) return fab('hkm-panel');
  if (b.classList.contains('hkm-pane')) { b.classList.remove('hkm-pane'); document.querySelectorAll('#hkm-fab button').forEach((x) => { if (x.dataset.c === 'hkm-pane') x.classList.remove('on'); }); setTimeout(() => window.dispatchEvent(new Event('resize')), 50); return true; }
  const menu = [...document.querySelectorAll('[id^="hk-"][id$="-menu"]')].find(vis); if (menu) { menu.style.display = 'none'; return true; }
  const ayuda = document.getElementById('hk-mobile-help'); if (vis(ayuda)) { ayuda.style.display = 'none'; return true; }
  const fijos = new Set(['hkm-fab', 'hk-nav-camara', 'viewer', 'hk3-cmdline', 'hk-cad-status']);
  const cerrar = /^(×|✕|✖|x|X|Cerrar|Entendido|Cancelar|Close|OK)$/;
  for (const e of [...document.querySelectorAll('dialog[open]')]) { e.close(); return true; }
  for (const e of [...document.querySelectorAll('body *')]) {          // diálogos/ventanas flotantes con botón de cerrar
    if (fijos.has(e.id)) continue;
    const s = getComputedStyle(e); if ((s.position !== 'fixed' && s.position !== 'absolute') || (+s.zIndex || 0) < 100 || !vis(e)) continue;
    const r = e.getBoundingClientRect(); if (r.width < 60 || r.height < 40) continue;
    const x = [...e.querySelectorAll('button, [role=button], .close, .cerrar')].find((k) => vis(k) && cerrar.test((k.textContent || '').trim()));
    if (x) { x.click(); return true; }
  }
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
  return false;
};
// Sin internet en el APK: el agente IA busca Ollama en localhost:11434 al arrancar → sin servidor, el WebView anota un error rojo en la consola.
// Se contesta «no hay» sin tocar la red (mismo efecto que el fallo, sin el error).
(function () {
  const f0 = window.fetch; if (!f0) return;
  // solo en el celular: en el escritorio el agente IA SÍ usa Ollama
  if (!(navigator.maxTouchPoints > 0 && Math.min(screen.width, screen.height) <= 820)) return;
  window.fetch = function (u, o) {
    const s = typeof u === 'string' ? u : (u && u.url) || '';
    if (/^https?:\/\/(localhost|127\.0\.0\.1):11434\//.test(s)) return Promise.reject(new TypeError('Sin Ollama en el celular'));
    return f0.apply(this, arguments);
  };
})();
// ── 1-dic-2026: el aviso del CAD se apaga solo a los 5 s en el celular (tapaba la plataforma; vuelve con cada aviso nuevo) ──
(function () {
  const chica = () => innerWidth <= 600 || innerHeight <= 500;
  let ult = null, t = 0;
  setInterval(() => {
    const s = document.getElementById('hk-cad-status'); if (!s) return;
    if (!chica()) { s.classList.remove('hkm-calla'); ult = null; return; }
    const tx = s.textContent || '';
    if (tx !== ult) { ult = tx; s.classList.remove('hkm-calla'); clearTimeout(t); t = setTimeout(() => s.classList.add('hkm-calla'), 5000); }
  }, 300);
})();
// ── 1-dic-2026, Jorge: «no se ve cuando se presiona con el dedo». Cada toque se VE: círculo naranja con anillo blanco que se
// desvanece en ~400 ms (solo con el dedo, no con el ratón; no capta toques ni tapa nada). En el celular y en la tableta. ──
(function () {
  if (!(navigator.maxTouchPoints > 0)) return;
  const css = document.createElement('style');
  css.textContent = '.hkm-toque{position:fixed;width:44px;height:44px;margin:-22px 0 0 -22px;border-radius:50%;box-sizing:border-box;pointer-events:none;' +
    'z-index:2147483647;background:rgba(249,115,22,.45);border:3px solid rgba(255,255,255,.95);box-shadow:0 0 0 2px rgba(249,115,22,.9);' +
    'animation:hkmToque .42s ease-out forwards}@keyframes hkmToque{0%{opacity:1;transform:scale(.7)}100%{opacity:0;transform:scale(1.35)}}';
  const pon = (x, y) => {
    if (!document.body) return;
    const d = document.createElement('div'); d.className = 'hkm-toque'; d.style.left = x + 'px'; d.style.top = y + 'px';
    document.body.appendChild(d); setTimeout(() => d.remove(), 480);
  };
  let ultT = 0;
  const op = { capture: true, passive: true };
  // touchstart: todos los dedos (también el 2.º del pellizco); pointerdown táctil por si algún WebView no da touch events
  window.addEventListener('touchstart', (e) => { ultT = performance.now(); for (const t of e.changedTouches) pon(t.clientX, t.clientY); }, op);
  window.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch' && performance.now() - ultT > 60) pon(e.clientX, e.clientY); }, op);
  if (document.head) document.head.appendChild(css); else document.addEventListener('DOMContentLoaded', () => document.head.appendChild(css));
})();
// ── 1-dic-2026 (emulador): ESCRIBIR UNA COTA con el dedo (luz del vano, altura de piso). Medido en el APK: al abrirse el teclado la
// hoja de propiedades subía y tapaba la cota de piso (editar.ts la ocultaba → perdía el foco), la cota del piso y la del vano quedaban
// juntas (el toque caía en la otra), y Android sacaba «Cut / Copy / Select all» encima del dibujo. Ahora, al enfocar una cota:
// la cota va a un CAMPO GRANDE fijo encima del teclado con su nombre («Altura de piso (m)»), las demás cifras y la hoja de
// propiedades se apartan, el campo empieza vacío con el valor de antes como guía (escribir lo reemplaza, sin selección ni menú)
// y la tecla de acción del teclado es ✓. Al salir vuelve todo. ──
(function () {
  const chica = () => innerWidth <= 600 || innerHeight <= 500;
  const nombre = { L: 'Luz del vano (m)', hz: 'Altura de piso (m)', 'z-': 'Altura (m)', 'z+': 'Altura (m)' };
  let rot = null;
  const esCota = (t) => !!(t && t.classList && t.classList.contains('hk-ed-cota'));
  document.addEventListener('focusin', (e) => {
    const t = e.target; if (!chica() || !esCota(t)) return;
    document.body.classList.add('hkm-escribe-cota'); t.classList.add('hkm-cota-fija');
    t.setAttribute('enterkeyhint', 'done'); t.setAttribute('inputmode', 'decimal'); t.setAttribute('autocomplete', 'off');
    if (!rot) { rot = document.createElement('div'); rot.id = 'hkm-cota-rotulo'; document.body.appendChild(rot); }
    rot.textContent = (nombre[t.dataset.tipo] || 'Cota (m)') + ' · escribe la cifra y ✓';
    // vacío con el valor de antes como guía: lo que se teclea lo reemplaza (sin select(), que en Android saca el menú de copiar)
    setTimeout(() => { if (document.activeElement === t && t.value && !t.dataset.hkmAntes) { t.dataset.hkmAntes = t.value; t.placeholder = t.value; t.value = ''; try { t.setSelectionRange(0, 0); } catch (x) {} } }, 30);
  }, true);
  document.addEventListener('focusout', (e) => {
    const t = e.target; if (!esCota(t)) return;
    t.classList.remove('hkm-cota-fija');
    if (t.dataset.hkmAntes != null) { if (t.value === '') t.value = t.dataset.hkmAntes; delete t.dataset.hkmAntes; t.placeholder = ''; }
    setTimeout(() => { if (!esCota(document.activeElement)) document.body.classList.remove('hkm-escribe-cota'); }, 0);
  }, true);
})();
