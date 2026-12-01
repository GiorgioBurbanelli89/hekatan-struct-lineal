/**
 * EDITAR LO DIBUJADO — Fase 2, pedido de Jorge del 1-dic-2026: «que también se pueda EDITAR (no solo dibujar)», fácil,
 * en PC y en el celular, en 2D y en la iso 3D, mejor que ETABS / Revit / AutoCAD.
 *
 *   1. COTAS TEMPORALES (Revit) al designar UN nudo o UNA barra: longitud (luz / altura de piso), distancia a los nudos,
 *      columnas y ejes vecinos, altura sobre el nivel de abajo. Clic/toque en la cifra → escribir → Enter mueve/estira.
 *      La cota principal queda «armada»: con el nudo o la barra designados basta TECLEAR la cifra y Enter (como la
 *      entrada dinámica de AutoCAD). «x,y,z» = ir a esa coordenada, «@dx,dy,dz» = desplazar.
 *   2. ARRASTRAR nudos y barras (ratón; en el celular, 1 dedo sobre lo designado, con la mira desplazada y la lupa de
 *      la Fase 1) con enganche a nudo, punto medio, eje, nivel y ortogonal. Las barras conectadas se estiran.
 *   3. PROPIEDADES de lo designado en un panel acoplado a la derecha (PC) / hoja inferior compacta (celular): sección,
 *      material, apoyo, carga, articulaciones, espesor y carga de losa. Cambia al instante; con varios, a todos.
 *   4. MENÚ de un toque (clic derecho / pulsación larga) sobre el elemento: Mover, Copiar, Replicar, Espejo, Dividir,
 *      Unir, Recortar/Alargar, Sección, Apoyo, Carga, Similares, Borrar, Propiedades.
 *   5. Todo con UNA foto de deshacer por acción (Ctrl+Z / ↩ visible en el celular) y re-análisis tras cada cambio.
 *
 * Todo trabaja sobre el dibujo (`__hekatanDrawingPoints/Polylines/Areas`) y los mapas manuales que ya lee newBlank
 * (apoyos, cargas, secciones…), así que el modelo sigue siendo el mismo que se analiza.
 */
import * as THREE from "three";

const W = () => window as any;
type P3 = [number, number, number];
const TOL = 1e-6;

type Cota = { a: P3; b: P3; valor: number; tipo: string; ayuda: string; aplicar: (v: number) => string | null; principal?: boolean };
type Elem = { tipo: "pt"; i: number } | { tipo: "seg"; P: number; S: number };

export function instalarEditar(): void {
  if (W().__hkEditar) return;

  // ── acceso al modelo y a la cámara ─────────────────────────────────────────
  const pts = (): P3[] => W().__hekatanDrawingPoints?.rawVal ?? [];
  const polys = (): number[][] => W().__hekatanDrawingPolylines?.rawVal ?? [];
  const areasSet = (): Set<number> => new Set<number>(W().__hekatanDrawingAreas?.rawVal ?? []);
  const sel = (): Set<string> => W().__hekatanSelection ?? new Set<string>();
  const visor = (): any => document.getElementById("viewer") ?? [...document.querySelectorAll("*")].find((e) => (e as any).__ctx);
  const ctx = () => (visor() as any)?.__ctx as { camera: THREE.Camera; controls: any; render: () => void } | undefined;
  const lienzo = () => (visor() as HTMLElement | undefined)?.querySelector("canvas") as HTMLCanvasElement | null;
  const tactilDisp = () => matchMedia("(pointer: coarse)").matches || navigator.maxTouchPoints > 0;
  const movil = () => innerWidth <= 600 || innerHeight <= 500;
  const herramienta = (): string => {
    const r = W().__hekatanModoRevit?.estado?.();
    if (r?.encendido && r.herr && r.herr !== "modificar") return "revit:" + r.herr;
    return String(W().__hekatanCadState?.get?.()?.tool ?? "select");
  };
  const enSeleccion = () => { const t = herramienta(); return t === "select" || t === "none" || !t; };
  const estado = (t: string) => { try { W().__hekatanCadStatus?.(t); } catch {} try { W().__hekatanRefreshStatus?.(t); } catch {} };

  const proy = (p: P3) => {
    const c = ctx(), cv = lienzo(); if (!c || !cv) return null;
    const v = new THREE.Vector3(p[0], p[1], p[2]).project(c.camera as any);
    const r = cv.getBoundingClientRect();
    return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height, z: v.z };
  };
  /** el eje de la vista si es ortogonal (0 x, 1 y, 2 z) o -1 en la iso */
  const ejeVista = (): number => {
    const c = ctx(); if (!c) return -1;
    const d = new THREE.Vector3(); (c.camera as any).getWorldDirection(d);
    const a = [Math.abs(d.x), Math.abs(d.y), Math.abs(d.z)]; const k = a.indexOf(Math.max(...a));
    return a[k] > 0.985 ? k : -1;
  };
  const rc = new THREE.Raycaster();
  /** punto del mundo bajo (x,y) de pantalla, en el plano que pasa por `por` (perpendicular a la vista en 2D; horizontal en la iso) */
  const enPlano = (x: number, y: number, por: P3): P3 | null => {
    const c = ctx(), cv = lienzo(); if (!c || !cv) return null;
    const r = cv.getBoundingClientRect();
    rc.setFromCamera(new THREE.Vector2(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1), c.camera as any);
    const k = ejeVista(); const n = new THREE.Vector3(k === 0 ? 1 : 0, k === 1 ? 1 : 0, k === 2 || k < 0 ? 1 : 0);
    const pl = new THREE.Plane().setFromNormalAndCoplanarPoint(n, new THREE.Vector3(...por));
    const o = new THREE.Vector3(); if (!rc.ray.intersectPlane(pl, o)) return null;
    return [o.x, o.y, o.z];
  };

  // ── qué hay bajo el cursor (pantalla: funciona igual en planta, alzado e iso) ─────────
  const nudosUsados = (): Set<number> => { const s = new Set<number>(); for (const pl of polys()) for (const q of pl) s.add(q); return s; };
  const elementoEn = (x: number, y: number, dedo = false): Elem | null => {
    const P = pts(), L = polys(), A = areasSet();
    const tN = dedo ? 24 : 11, tS = dedo ? 18 : 7;
    let nudo: Elem | null = null, dn = tN;
    for (const i of nudosUsados()) { const p = P[i]; if (!p) continue; const s = proy(p); if (!s) continue; const d = Math.hypot(s.x - x, s.y - y); if (d < dn) { dn = d; nudo = { tipo: "pt", i }; } }
    let barra: Elem | null = null, ds = tS;
    L.forEach((pl, Pi) => {
      if (A.has(Pi) || pl.length < 2) return;
      for (let S = 0; S + 1 < pl.length; S++) {
        const a = proy(P[pl[S]]), b = proy(P[pl[S + 1]]); if (!a || !b) continue;
        const vx = b.x - a.x, vy = b.y - a.y, l2 = vx * vx + vy * vy || 1;
        const t = Math.max(0, Math.min(1, ((x - a.x) * vx + (y - a.y) * vy) / l2));
        const d = Math.hypot(a.x + t * vx - x, a.y + t * vy - y);
        if (d < ds) { ds = d; barra = { tipo: "seg", P: Pi, S }; }
      }
    });
    // el nudo gana si está claramente más cerca que la barra (en la iso los nudos de otras barras caen cerca)
    if (nudo && (!barra || dn <= ds + 4)) return nudo;
    return barra ?? nudo;
  };
  const idDe = (e: Elem) => (e.tipo === "pt" ? `pt:${e.i}` : `seg:${e.P}:${e.S}`);
  const estaDesignado = (e: Elem) => {
    const s = sel(); if (s.has(idDe(e))) return true;
    return e.tipo === "seg" && s.has(`poly:${e.P}`);
  };
  const designar = (ids: string[]) => { try { W().__hekatanSelectIds?.(ids); } catch {} try { W().__hekatanRefreshSelection?.(); } catch {} };

  /** la designación en limpio: nudos, barras (P:S con sus nudos) y áreas */
  type Barra = { P: number; S: number; a: number; b: number };
  const leerSel = () => {
    const L = polys(), A = areasSet(); const nudos: number[] = [], barras: Barra[] = [], areas: number[] = [];
    for (const id of sel()) {
      const [k, x, y] = id.split(":");
      if (k === "pt") nudos.push(+x);
      else if (k === "seg") { const pl = L[+x]; if (pl && pl[+y] != null && pl[+y + 1] != null) barras.push({ P: +x, S: +y, a: pl[+y], b: pl[+y + 1] }); }
      else if (k === "poly") {
        const pl = L[+x]; if (!pl) continue;
        if (A.has(+x)) areas.push(+x);
        else for (let S = 0; S + 1 < pl.length; S++) barras.push({ P: +x, S, a: pl[S], b: pl[S + 1] });
      }
    }
    return { nudos, barras, areas };
  };
  const nudosDe = (s = leerSel()): Set<number> => {
    const n = new Set<number>(s.nudos); for (const b of s.barras) { n.add(b.a); n.add(b.b); }
    for (const ai of s.areas) for (const q of polys()[ai] ?? []) n.add(q);
    return n;
  };
  const dirBarra = (b: Barra) => { const P = pts(), a = P[b.a], c = P[b.b]; const d = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]; const L = Math.hypot(d[0], d[1], d[2]) || 1; return { u: d.map((v) => v / L) as P3, L }; };
  const claseBarra = (b: Barra): "col" | "vigaX" | "vigaY" | "incl" => {
    const { u } = dirBarra(b);
    if (Math.abs(u[2]) > 0.999) return "col"; if (Math.abs(u[0]) > 0.999) return "vigaX"; if (Math.abs(u[1]) > 0.999) return "vigaY"; return "incl";
  };

  // ── aplicar cambios al dibujo: UNA foto de deshacer + re-análisis ─────────────────
  const refrescarTodo = () => {
    try { W().__hekatanRefreshAxes?.(); W().__hekatanRefreshLevels?.(); W().__hekatanAjustarRejilla?.(); } catch {}
    try { W().__hekatanRebuild?.(); } catch (e) { console.warn("[editar] rebuild:", e); }
    try { W().__hekatanRefreshSelection?.(); } catch {}
    try { W().__hekatanModoRevit?.refrescar?.(); } catch {}
    try { ctx()?.render?.(); } catch {}
    marcaCambio++;
  };
  let marcaCambio = 0;
  const foto = () => { try { W().__hekatanPushUndo?.(); } catch {} };
  const fijarPuntos = (P: P3[]) => { W().__hekatanDrawingPoints.val = P; refrescarTodo(); };
  const moverNudos = (ids: Iterable<number>, d: P3) => {
    foto(); const s = new Set(ids);
    fijarPuntos(pts().map((p, i) => (s.has(i) ? [p[0] + d[0], p[1] + d[1], p[2] + d[2]] : p)) as P3[]);
  };
  /** ESTIRAR (la luz o la altura de piso, como ETABS): todo lo que está a partir de `desde` en el eje k se corre d;
   *  los ejes y niveles también. Las demás luces y alturas no cambian. */
  const estirar = (k: number, desde: number, d: number) => {
    foto();
    const P = pts().map((p) => { if (p[k] < desde - TOL) return p; const q = [...p] as P3; q[k] += d; return q; });
    if (k < 2) for (const a of (W().__hekatanAxisGrids ?? []) as { start: number[]; end: number[] }[]) for (const e of [a.start, a.end]) if (e[k] >= desde - TOL) e[k] += d;
    if (k === 2) for (const l of (W().__hekatanLevels ?? []) as { label: string; z: number }[]) if (l.z >= desde - TOL) {
      const auto = /^N[+-]?\d/.test(l.label); l.z += d; if (auto) l.label = `N${l.z >= 0 ? "+" : ""}${l.z.toFixed(2)}`;
    }
    fijarPuntos(P);
  };

  // ── COTAS TEMPORALES ─────────────────────────────────────────────────────────
  const ejesDe = (k: number): number[] => ((W().__hekatanAxisGrids ?? []) as { start: number[]; end: number[] }[])
    .filter((a) => Math.abs(a.start[k] - a.end[k]) < TOL).map((a) => a.start[k]);
  const nivelesZ = (): number[] => ((W().__hekatanLevels ?? []) as { z: number }[]).map((l) => l.z);
  const NOM = ["x", "y", "z"];
  /** vecino más cercano de p por el lado `lado` (-1/+1) en el eje k, con las otras dos coordenadas iguales */
  const vecino = (p: P3, k: number, lado: number, excluir: Set<number>): number | null => {
    const P = pts(); let mejor: number | null = null, dm = Infinity;
    for (const i of nudosUsados()) {
      if (excluir.has(i)) continue; const q = P[i]; if (!q) continue;
      if ([0, 1, 2].some((j) => j !== k && Math.abs(q[j] - p[j]) > 1e-4)) continue;
      const d = (q[k] - p[k]) * lado; if (d > 1e-4 && d < dm) { dm = d; mejor = i; }
    }
    return mejor;
  };
  const cotasNudo = (i: number): Cota[] => {
    const P = pts(), p = P[i]; if (!p) return []; const out: Cota[] = [];
    const yo = new Set([i]);
    for (const k of [0, 1]) for (const lado of [-1, 1]) {
      const v = vecino(p, k, lado, yo);
      let ref: number | null = v != null ? P[v][k] : null, ay = v != null ? `distancia al nudo vecino en ${NOM[k]}` : "";
      if (ref == null) { const e = ejesDe(k).filter((c) => (c - p[k]) * lado > 1e-4).sort((m, n) => (m - n) * lado)[0]; if (e != null) { ref = e; ay = `distancia al eje en ${NOM[k]}`; } }
      if (ref == null) continue;
      const a = [...p] as P3; a[k] = ref; const r = ref;
      out.push({ a, b: p, valor: Math.abs(p[k] - r), tipo: `${NOM[k]}${lado < 0 ? "-" : "+"}`, ayuda: ay,
        aplicar: (val) => { if (!(val >= 0)) return "Valor no válido."; const d = [0, 0, 0] as P3; d[k] = r - lado * val - p[k]; moverNudos([i], d); return null; } });
    }
    // altura sobre lo de abajo (nudo, o nivel)
    const v = vecino(p, 2, -1, yo);
    let zr: number | null = v != null ? P[v][2] : null;
    if (zr == null) { const z = nivelesZ().filter((c) => c < p[2] - 1e-4).sort((m, n) => n - m)[0]; if (z != null) zr = z; }
    if (zr != null) { const z0 = zr; out.push({ a: [p[0], p[1], z0], b: p, valor: p[2] - z0, tipo: "z-", ayuda: "altura sobre el nudo / nivel de abajo",
      aplicar: (val) => { if (!(val > 0)) return "La altura tiene que ser > 0."; moverNudos([i], [0, 0, z0 + val - p[2]]); return null; } }); }
    // principal: la vertical en un alzado, si no la primera
    const pr = out.find((c) => c.tipo === "z-") ?? out[0]; if (pr) pr.principal = true;
    return out;
  };
  const cotasBarra = (b: Barra): Cota[] => {
    const P = pts(), pa = P[b.a], pb = P[b.b]; if (!pa || !pb) return [];
    const { u, L } = dirBarra(b); const cl = claseBarra(b); const out: Cota[] = [];
    if (cl === "col" || cl === "vigaX" || cl === "vigaY") {
      const k = cl === "col" ? 2 : cl === "vigaX" ? 0 : 1;
      const [i0, i1] = pa[k] <= pb[k] ? [b.a, b.b] : [b.b, b.a]; const p0 = P[i0], p1 = P[i1];
      out.push({ a: p0, b: p1, valor: L, tipo: cl === "col" ? "h" : "L", principal: true,
        ayuda: cl === "col" ? "altura de piso: corre todo lo de arriba (las demás alturas no cambian)" : "luz: corre todo lo que sigue en " + NOM[k] + " (las demás luces no cambian)",
        aplicar: (val) => { if (!(val > 0)) return "La longitud tiene que ser > 0."; estirar(k, p1[k], val - L); return null; } });
      if (cl === "col") {
        // distancia a las columnas vecinas (la línea de columna entera se mueve: todos los nudos con esa x,y)
        for (const kk of [0, 1]) for (const lado of [-1, 1]) {
          const m: P3 = [(pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2, (pa[2] + pb[2]) / 2];
          const linea = new Set<number>(); P.forEach((q, j) => { if (q && Math.abs(q[0] - pa[0]) < 1e-4 && Math.abs(q[1] - pa[1]) < 1e-4) linea.add(j); });
          const v = vecino(pa, kk, lado, linea) ?? vecino(pb, kk, lado, linea);
          let ref: number | null = v != null ? P[v][kk] : null;
          if (ref == null) { const e = ejesDe(kk).filter((c) => (c - pa[kk]) * lado > 1e-4).sort((x, y) => (x - y) * lado)[0]; if (e != null) ref = e; }
          if (ref == null) continue;
          const a = [...m] as P3; a[kk] = ref; const r = ref;
          out.push({ a, b: m, valor: Math.abs(pa[kk] - r), tipo: `c${NOM[kk]}${lado < 0 ? "-" : "+"}`, ayuda: "distancia a la columna / eje vecino: mueve la columna entera (las vigas se estiran)",
            aplicar: (val) => { if (!(val > 0)) return "Valor no válido."; const d = [0, 0, 0] as P3; d[kk] = r - lado * val - pa[kk]; moverNudos(linea, d); return null; } });
        }
      } else {
        // altura de la viga sobre lo de abajo (altura de piso desde la viga)
        const z = pa[2]; const zr = [...nivelesZ(), ...P.filter(Boolean).map((q) => q[2])].filter((c) => c < z - 1e-4).sort((x, y) => y - x)[0];
        if (zr != null) { const m: P3 = [(pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2, z];
          out.push({ a: [m[0], m[1], zr], b: m, valor: z - zr, tipo: "hz", ayuda: "altura de piso bajo la viga: corre todo lo de arriba",
            aplicar: (val) => { if (!(val > 0)) return "La altura tiene que ser > 0."; estirar(2, z, zr + val - z); return null; } }); }
      }
    } else {
      out.push({ a: pa, b: pb, valor: L, tipo: "L", principal: true, ayuda: "longitud: el extremo J se corre sobre la barra",
        aplicar: (val) => { if (!(val > 0)) return "La longitud tiene que ser > 0."; moverNudos([b.b], [u[0] * (val - L), u[1] * (val - L), u[2] * (val - L)]); return null; } });
    }
    return out;
  };
  const cotasDeSel = (): Cota[] => {
    if (!enSeleccion() || arrastre) return [];
    const s = leerSel(); const n = s.nudos.length + s.barras.length + s.areas.length;
    if (n !== 1) return [];
    if (s.nudos.length === 1) return cotasNudo(s.nudos[0]);
    if (s.barras.length === 1) return cotasBarra(s.barras[0]);
    return [];
  };

  // ── capas de dibujo (SVG + etiquetas editables) ───────────────────────────────
  const css = document.createElement("style");
  css.textContent = `
  #hk-ed-svg{position:fixed;left:0;top:0;width:100vw;height:100vh;pointer-events:none;z-index:55}
  #hk-ed-cotas{position:fixed;left:0;top:0;width:0;height:0;z-index:56}
  .hk-ed-cota{position:fixed;transform:translate(-50%,-50%);min-width:46px;width:auto;height:22px;padding:0 6px;box-sizing:border-box;
    background:rgba(8,20,32,.92);border:1px solid #38bdf8;border-radius:5px;color:#e0f2fe;font:600 12px Consolas,monospace;text-align:center;
    cursor:text;outline:none;pointer-events:auto}
  .hk-ed-cota.armada{border-color:#fbbf24;color:#fff7d6;box-shadow:0 0 0 2px rgba(251,191,36,.35)}
  .hk-ed-cota:focus{background:#0b1220;border-color:#fbbf24;color:#fff;box-shadow:0 0 0 2px rgba(251,191,36,.5)}
  body.hk-ed-tactil .hk-ed-cota{height:34px;min-width:64px;font-size:15px}
  #hk-ed-pista{position:fixed;z-index:57;pointer-events:none;background:#0b1220;color:#fde68a;border:1px solid #fbbf24;border-radius:5px;
    padding:2px 7px;font:600 11px system-ui,sans-serif;display:none;white-space:nowrap}
  /* panel de propiedades nuevo: el Tweakpane viejo solo con «⋯ Más» */
  body.hk-ed-panel:not(.hk-ed-mas) #hk-properties-pane{display:none!important}
  #hk-ed-props{position:fixed;z-index:120;display:none;background:rgba(11,18,32,.97);border:1px solid #1e3a4a;border-radius:10px;color:#dbeafe;
    font:12px system-ui,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.45);overflow:auto;box-sizing:border-box;padding:8px 10px}
  #hk-ed-props .t{display:flex;align-items:center;gap:6px;font-weight:700;color:#a5f3fc;margin-bottom:6px}
  #hk-ed-props .t span{flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  #hk-ed-props .f{display:flex;align-items:center;gap:6px;margin:5px 0}
  #hk-ed-props .f label{width:74px;flex:none;color:#94a3b8}
  #hk-ed-props select,#hk-ed-props input{flex:1;min-width:0;height:26px;background:#0a1622;border:1px solid #1e3a4a;border-radius:5px;color:#e0f2fe;font:12px system-ui,sans-serif;padding:0 5px}
  #hk-ed-props input{font-family:Consolas,monospace;text-align:right}
  #hk-ed-props button{height:26px;border-radius:6px;border:1px solid #1e3a4a;background:#0f2233;color:#cdeefb;font:600 12px system-ui,sans-serif;cursor:pointer;padding:0 8px}
  #hk-ed-props button.on{background:#0e7490;border-color:#22d3ee;color:#fff}
  #hk-ed-props .seg{display:flex;gap:4px;flex:1}#hk-ed-props .seg button{flex:1;padding:0 2px}
  #hk-ed-props .pie{display:flex;gap:6px;margin-top:8px}#hk-ed-props .pie button{flex:1}
  #hk-ed-props .chips{display:flex;flex-wrap:wrap;gap:4px;margin:4px 0}
  #hk-ed-props h4{margin:8px 0 2px;font:700 11px system-ui,sans-serif;color:#7dd3fc;text-transform:uppercase;letter-spacing:.04em}
  body.hk-ed-tactil #hk-ed-props select,body.hk-ed-tactil #hk-ed-props input,body.hk-ed-tactil #hk-ed-props button{height:38px;font-size:14px}
  body.hk-ed-hoja #hkm-fab,body.hk-ed-hoja #hk-nav-camara,body.hk-ed-hoja #hk-acceso-boton{visibility:hidden!important}
  body.hk-ed-hoja #hk-klocal-chip{display:none!important}
  #hk-ed-menu{position:fixed;z-index:100001;display:none;min-width:220px;max-width:min(300px,calc(100vw - 16px));max-height:calc(100vh - 16px);overflow:auto;
    background:#111827;color:#e5e7eb;border:1px solid #334155;border-radius:9px;box-shadow:0 10px 30px rgba(0,0,0,.55);font:13px system-ui,sans-serif;padding:4px 0}
  #hk-ed-menu .cab{padding:5px 12px 6px;color:#7dd3fc;font:700 11px system-ui,sans-serif;border-bottom:1px solid #334155;margin-bottom:3px}
  #hk-ed-menu .it{display:flex;align-items:center;gap:8px;padding:6px 12px;cursor:pointer;white-space:nowrap}
  #hk-ed-menu .it:hover{background:#1f2a3a}#hk-ed-menu .it i{width:18px;font-style:normal;text-align:center;color:#7dd3fc}
  #hk-ed-menu .sub{display:flex;flex-wrap:wrap;gap:5px;padding:4px 12px 8px 38px}
  #hk-ed-menu .sub button{height:28px;min-width:40px;border-radius:6px;border:1px solid #334155;background:#0f2233;color:#e0f2fe;font:600 12px system-ui,sans-serif;cursor:pointer;padding:0 8px}
  #hk-ed-menu .sub input{width:120px;height:28px;background:#0a1622;border:1px solid #38bdf8;border-radius:6px;color:#fff;font:13px Consolas,monospace;padding:0 6px}
  #hk-ed-menu .sub .ay{width:100%;color:#94a3b8;font-size:11px}
  body.hk-ed-tactil #hk-ed-menu .it{padding:10px 14px;font-size:15px}
  body.hk-ed-tactil #hk-ed-menu .sub button,body.hk-ed-tactil #hk-ed-menu .sub input{height:38px;font-size:15px}
  #hk-ed-toast{position:fixed;left:50%;top:84px;transform:translateX(-50%);z-index:100002;background:rgba(16,185,129,.96);color:#fff;border-radius:8px;
    padding:6px 14px;font:600 13px system-ui,sans-serif;pointer-events:none;opacity:0;transition:opacity .25s;max-width:90vw;text-align:center}
  #hk-ed-toast.err{background:rgba(220,38,38,.96)}
  #hk-tactil-botones button.hk-ed-undo{font-size:20px}`;
  document.head.appendChild(css);
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg") as SVGSVGElement; svg.id = "hk-ed-svg"; document.body.appendChild(svg);
  const capa = document.createElement("div"); capa.id = "hk-ed-cotas"; document.body.appendChild(capa);
  const pista = document.createElement("div"); pista.id = "hk-ed-pista"; document.body.appendChild(pista);
  const toastEl = document.createElement("div"); toastEl.id = "hk-ed-toast"; document.body.appendChild(toastEl);
  let tToast = 0;
  const aviso = (t: string, err = false) => { toastEl.textContent = t; toastEl.classList.toggle("err", err); toastEl.style.opacity = "1"; clearTimeout(tToast); tToast = window.setTimeout(() => (toastEl.style.opacity = "0"), 2200); estado(t); };

  const linea = (x1: number, y1: number, x2: number, y2: number, col: string, w = 1.2, dash = "") => {
    const l = document.createElementNS(NS, "line"); l.setAttribute("x1", String(x1)); l.setAttribute("y1", String(y1)); l.setAttribute("x2", String(x2)); l.setAttribute("y2", String(y2));
    l.setAttribute("stroke", col); l.setAttribute("stroke-width", String(w)); if (dash) l.setAttribute("stroke-dasharray", dash); svg.appendChild(l); return l;
  };
  const limpiarSvg = () => { while (svg.firstChild) svg.removeChild(svg.firstChild); };

  /** rectángulos de la interfaz (botones, paneles) que una cifra NO puede tapar */
  const rectsUI = (): DOMRect[] => {
    const out: DOMRect[] = [];
    for (const e of document.querySelectorAll("#hk-revit .rv-nav, #hk-ed-props, #hk3-cmdline, #hk-cad-status, #hk-ed-menu")) {
      const h = e as HTMLElement; if (h.closest("#hk-ed-cotas")) continue;
      const r = h.getBoundingClientRect(); if (r.width < 2 || r.height < 2) continue;
      const s = getComputedStyle(h); if (s.display === "none" || s.visibility === "hidden" || +s.opacity === 0) continue;
      out.push(r);
    }
    return out;
  };
  const choca = (r: { left: number; top: number; right: number; bottom: number }, R: DOMRect[]) => R.some((q) => r.left < q.right && r.right > q.left && r.top < q.bottom && r.bottom > q.top);

  let cotas: Cota[] = []; let firma = ""; let editando: HTMLInputElement | null = null;
  const fmt = (v: number) => (Math.abs(v - Math.round(v)) < 5e-4 ? v.toFixed(2) : (+v.toFixed(3)).toString());
  const pintarCotas = () => {
    limpiarSvg();
    const viejas = [...capa.children] as HTMLInputElement[];
    const cv = lienzo()?.getBoundingClientRect();
    const puestas: { l: number; r: number; t: number; b: number }[] = [];
    // la principal primero: si dos cifras caen juntas, la que se corre o se oculta es la otra
    const orden = cotas.map((_, k) => k).sort((a, b) => Number(!!cotas[b].principal) - Number(!!cotas[a].principal));
    for (const k of orden) {
      const c = cotas[k];
      let inp = viejas[k];
      if (!inp) {
        inp = document.createElement("input"); inp.className = "hk-ed-cota"; inp.type = "text"; inp.spellcheck = false; inp.autocomplete = "off";
        inp.setAttribute("inputmode", "decimal"); capa.appendChild(inp); cablearCota(inp); viejas[k] = inp;
      }
      const A = proy(c.a), B = proy(c.b); if (!A || !B || !cv) { inp.style.display = "none"; continue; }
      const dx = B.x - A.x, dy = B.y - A.y, Lp = Math.hypot(dx, dy);
      if (Lp < 14) { inp.style.display = "none"; continue; }     // perpendicular a la vista: no se ve
      (inp as any).__k = k;
      inp.classList.toggle("armada", !!c.principal);
      inp.title = c.ayuda + (c.principal ? " · ARMADA: con esto designado basta teclear la cifra y Enter («x,y,z» = ir a; «@dx,dy,dz» = desplazar)" : " · clic para escribir la cifra");
      if (inp !== editando) { inp.value = fmt(c.valor); inp.size = Math.max(4, inp.value.length + 1); }
      inp.dataset.tipo = c.tipo;
      inp.style.display = "block";
      const w = inp.offsetWidth || 50, h = inp.offsetHeight || 22;
      // desplazada en pantalla, perpendicular a la cota, hacia arriba/izquierda (no tapa la barra); si pisa otra cifra, más afuera
      let nx = -dy / Lp, ny = dx / Lp; if (ny > 0 || (Math.abs(ny) < 1e-3 && nx > 0)) { nx = -nx; ny = -ny; }
      const off0 = c.tipo === "L" || c.tipo === "h" ? 26 : 20;
      let off = off0, mx = 0, my = 0, libre = false;
      for (let t = 0; t < 4; t++) {
        off = off0 + t * (h + 6); mx = (A.x + B.x) / 2 + nx * off; my = (A.y + B.y) / 2 + ny * off;
        const r = { l: mx - w / 2 - 3, r: mx + w / 2 + 3, t: my - h / 2 - 3, b: my + h / 2 + 3 };
        if (!puestas.some((q) => r.l < q.r && r.r > q.l && r.t < q.b && r.b > q.t)) { libre = true; break; }
      }
      const fuera = mx < cv.left + 20 || mx > cv.right - 20 || my < cv.top + 10 || my > cv.bottom - 10;
      if (fuera || (!libre && inp !== editando)) { inp.style.display = "none"; continue; }
      inp.style.left = mx + "px"; inp.style.top = my + "px";
      if (inp !== editando) {
        // ¿la tapa (o tapa ella) algún botón o panel? se mira qué hay ENCIMA en el centro y las 4 esquinas
        const q = inp.getBoundingClientRect(); let tapa = false;
        for (const [x, y] of [[q.left + q.width / 2, q.top + q.height / 2], [q.left + 2, q.top + 2], [q.right - 2, q.top + 2], [q.left + 2, q.bottom - 2], [q.right - 2, q.bottom - 2]]) {
          const el = document.elementFromPoint(x, y); if (el && el !== inp && !capa.contains(el) && el.tagName !== "CANVAS" && !svg.contains(el) && el !== document.body) { tapa = true; break; }
        }
        if (tapa) { inp.style.display = "none"; continue; }
      }
      puestas.push({ l: mx - w / 2, r: mx + w / 2, t: my - h / 2, b: my + h / 2 });
      const a = { x: A.x + nx * off, y: A.y + ny * off }, b = { x: B.x + nx * off, y: B.y + ny * off };
      const col = c.principal ? "#fbbf24" : "#38bdf8";
      linea(A.x + nx * 4, A.y + ny * 4, a.x + nx * 5, a.y + ny * 5, col, 0.8, "3 3");
      linea(B.x + nx * 4, B.y + ny * 4, b.x + nx * 5, b.y + ny * 5, col, 0.8, "3 3");
      linea(a.x, a.y, b.x, b.y, col, 1.4);
      for (const q of [a, b]) linea(q.x - (dx / Lp + nx) * 5, q.y - (dy / Lp + ny) * 5, q.x + (dx / Lp + nx) * 5, q.y + (dy / Lp + ny) * 5, col, 1.6);
    }
    for (let k = cotas.length; k < viejas.length; k++) { if (viejas[k] === editando) editando = null; viejas[k].remove(); }
  };
  const armada = (): HTMLInputElement | null => ([...capa.children] as HTMLInputElement[]).find((i) => i.classList.contains("armada") && i.style.display !== "none")
    ?? ([...capa.children] as HTMLInputElement[]).find((i) => i.style.display !== "none") ?? null;

  /** «x,y,z» (o 2 cifras en el plano de la vista) → coordenada; «@…» → desplazamiento */
  const leerVector = (t: string): { rel: boolean; v: (number | null)[] } | null => {
    const rel = t.trim().startsWith("@"); const s = t.replace("@", "").split(/[;,\s]+/).filter(Boolean).map((x) => parseFloat(x));
    if (!s.length || s.some((x) => !isFinite(x))) return null;
    if (s.length === 3) return { rel, v: s };
    if (s.length === 2) { const k = ejeVista(); const v: (number | null)[] = [null, null, null]; const ej = k === 1 ? [0, 2] : k === 0 ? [1, 2] : [0, 1]; v[ej[0]] = s[0]; v[ej[1]] = s[1]; if (rel) for (let j = 0; j < 3; j++) v[j] ??= 0; return { rel, v }; }
    if (s.length === 1 && rel) return { rel, v: [s[0], 0, 0] };
    return null;
  };
  const aplicarTexto = (inp: HTMLInputElement): boolean => {
    const c = cotas[(inp as any).__k]; const t = inp.value.trim(); if (!t) return false;
    const s = leerSel();
    if (/[,;@]/.test(t) || /\s/.test(t.trim())) {
      const vec = leerVector(t); if (!vec) { aviso(`No entiendo «${t}». Ej.: 6 · 7.5,0,3 · @1,0,0`, true); return false; }
      const n = nudosDe(s); if (!n.size) return false;
      let d: P3;
      if (vec.rel) d = vec.v.map((x) => x ?? 0) as P3;
      else { // la PRIMERA coordenada designada va a ese punto (un nudo: el nudo; una barra: su extremo I)
        const p = pts()[s.nudos[0] ?? s.barras[0]?.a]; if (!p) return false;
        d = [0, 1, 2].map((j) => (vec.v[j] == null ? 0 : (vec.v[j] as number) - p[j])) as P3;
      }
      moverNudos(n, d); aviso(`✓ Movido (${d.map((x) => +x.toFixed(3)).join(", ")}) m`); return true;
    }
    const v = parseFloat(t.replace(",", ".")); if (!c || !isFinite(v)) { aviso(`No entiendo «${t}».`, true); return false; }
    const e = c.aplicar(v); if (e) { aviso(e, true); return false; }
    aviso(`✓ ${c.tipo === "L" ? "Luz" : c.tipo === "h" ? "Altura" : "Cota"} = ${fmt(v)} m`); return true;
  };
  const cablearCota = (inp: HTMLInputElement) => {
    inp.addEventListener("pointerdown", (e) => e.stopPropagation());
    inp.addEventListener("input", () => { inp.size = Math.max(4, inp.value.length + 1); });
    inp.addEventListener("focus", () => { editando = inp; setTimeout(() => inp.select(), 0); });
    inp.addEventListener("blur", () => { if (editando === inp) editando = null; firma = ""; });
    inp.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") { e.preventDefault(); const ok = aplicarTexto(inp); editando = null; inp.blur(); firma = ""; if (ok) setTimeout(tic, 30); }
      else if (e.key === "Escape") { e.preventDefault(); editando = null; inp.blur(); firma = ""; }
      else if (e.key === "Tab") { e.preventDefault(); const vis = ([...capa.children] as HTMLInputElement[]).filter((q) => q.style.display !== "none"); const j = vis.indexOf(inp); const sg = vis[(j + (e.shiftKey ? -1 : 1) + vis.length) % vis.length]; sg?.focus(); }
    });
  };

  // teclear con algo designado = escribir en la cota ARMADA (sin clicar la cifra)
  window.addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.altKey || e.metaKey || e.key.length !== 1 || !/[0-9.@\-]/.test(e.key)) return;
    if (!cotas.length || !enSeleccion()) return;
    const ae = document.activeElement as HTMLElement | null;
    const libre = !ae || ae === document.body || ae.tagName === "CANVAS" || ((ae.id === "hk3-cmd-input" || ae.id === "hk-dyn-input") && !(ae as HTMLInputElement).value);
    if (!libre) return;
    const i = armada(); if (!i) return;
    e.preventDefault(); e.stopImmediatePropagation();
    i.focus(); i.value = e.key; editando = i; setTimeout(() => { try { i.setSelectionRange(i.value.length, i.value.length); } catch {} }, 0);
  }, true);

  // ── ARRASTRAR ───────────────────────────────────────────────────────────────
  type Arr = { nudos: number[]; ref: P3; base: P3[]; x0: number; y0: number; d: P3; snap: string; activo: boolean; dedo: boolean };
  let arrastre: Arr | null = null; let candidato: { e: Elem; x: number; y: number } | null = null; let tragarClic = 0;
  const empezarArrastre = (e: Elem, x: number, y: number, dedo: boolean): Arr | null => {
    const P = pts(); const s = leerSel();
    let nudos: number[];
    if (estaDesignado(e) && sel().size > 1) nudos = [...nudosDe(s)];
    else if (e.tipo === "pt") nudos = [e.i];
    else { const pl = polys()[e.P]; nudos = [pl[e.S], pl[e.S + 1]]; }
    const ref: P3 = e.tipo === "pt" ? [...P[e.i]] as P3 : (() => { const pl = polys()[e.P]; const a = P[pl[e.S]], b = P[pl[e.S + 1]];
      const pa = proy(a), pb = proy(b); const ta = pa && pb ? Math.hypot(pa.x - x, pa.y - y) / (Math.hypot(pa.x - pb.x, pa.y - pb.y) || 1) : 0.5;
      const t = Math.max(0, Math.min(1, ta)); return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t] as P3; })();
    return { nudos, ref, base: nudos.map((i) => [...P[i]] as P3), x0: x, y0: y, d: [0, 0, 0], snap: "", activo: false, dedo };
  };
  const pasoRejilla = () => (W().__hekatanSnapEnabled === false ? 0.01 : Math.max(0.01, Math.min(1, +(W().__hekatanSnap2D ?? 0.05) || 0.05)));
  /** desplazamiento con ENGANCHE: nudo > punto medio > eje/nivel/orto por coordenada > rejilla */
  const resolver = (A: Arr, x: number, y: number) => {
    const w = enPlano(x, y, A.ref); if (!w) return;
    const P = pts(), L = polys(), mov = new Set(A.nudos);
    let d: P3 = [w[0] - A.ref[0], w[1] - A.ref[1], w[2] - A.ref[2]]; let snap = "";
    const tol = A.dedo ? 22 : 12;
    // puntos de referencia del grupo: el agarrado y los extremos (el que enganche manda)
    const refs: P3[] = [A.ref, ...A.base];
    let mejor: { dd: P3; dist: number; nom: string } | null = null;
    const probar = (obj: P3, nom: string, de: P3) => { const s = proy(obj), q = proy([de[0] + d[0], de[1] + d[1], de[2] + d[2]]); if (!s || !q) return; const dist = Math.hypot(s.x - q.x, s.y - q.y);
      if (dist < tol && (!mejor || dist < mejor.dist)) mejor = { dd: [obj[0] - de[0], obj[1] - de[1], obj[2] - de[2]], dist, nom }; };
    for (const i of nudosUsados()) { if (mov.has(i) || !P[i]) continue; for (const r of refs) probar(P[i], "nudo", r); }
    if (!mejor) L.forEach((pl) => { for (let S = 0; S + 1 < pl.length; S++) { if (mov.has(pl[S]) || mov.has(pl[S + 1])) continue; const a = P[pl[S]], b = P[pl[S + 1]]; if (!a || !b) continue; for (const r of refs) probar([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2], "punto medio", r); } });
    if (mejor) { d = (mejor as any).dd; snap = (mejor as any).nom; }
    else {
      const k = ejeVista(); const nombres: string[] = [];
      const ejesL = ((W().__hekatanAxisGrids ?? []) as { label: string; start: number[]; end: number[] }[]);
      for (let j = 0; j < 3; j++) {
        if (j === k || (k < 0 && j === 2)) continue;
        // orto: si casi no se movió en j, se queda (rastreo ortogonal)
        const q0 = proy(A.ref), qj = (() => { const t = [...A.ref] as P3; t[j] += d[j]; return proy(t); })();
        if (q0 && qj && Math.hypot(qj.x - q0.x, qj.y - q0.y) < tol * 0.8) { d[j] = 0; nombres.push("orto"); continue; }
        // eje / nivel: la coordenada nueva de algún extremo cae sobre un eje
        const cands: { c: number; nom: string }[] = j === 2 ? ((W().__hekatanLevels ?? []) as { label: string; z: number }[]).map((l) => ({ c: l.z, nom: l.label }))
          : ejesL.filter((a) => Math.abs(a.start[j] - a.end[j]) < TOL).map((a) => ({ c: a.start[j], nom: "eje " + a.label }));
        let hecho = false;
        for (const r of refs) { if (hecho) break; for (const cd of cands) {
          const t = [...r] as P3; t[j] = r[j] + d[j]; const a = proy(t); const t2 = [...t] as P3; t2[j] = cd.c; const b = proy(t2);
          if (a && b && Math.hypot(a.x - b.x, a.y - b.y) < tol) { d[j] = cd.c - r[j]; nombres.push(cd.nom); hecho = true; break; } } }
        if (!hecho) { const st = pasoRejilla(); d[j] = Math.round((A.ref[j] + d[j]) / st) * st - A.ref[j]; }
      }
      snap = [...new Set(nombres)].join(" · ");
    }
    A.d = d.map((v) => (Math.abs(v) < 1e-9 ? 0 : +v.toFixed(6))) as P3; A.snap = snap;
    pintarArrastre(A);
  };
  const pintarArrastre = (A: Arr) => {
    limpiarSvg(); for (const i of [...capa.children] as HTMLElement[]) i.style.display = "none";
    const P = pts(), mov = new Map<number, P3>(); A.nudos.forEach((i, k) => mov.set(i, [A.base[k][0] + A.d[0], A.base[k][1] + A.d[1], A.base[k][2] + A.d[2]]));
    const pos = (i: number) => mov.get(i) ?? P[i];
    for (const pl of polys()) for (let S = 0; S + 1 < pl.length; S++) {
      if (!mov.has(pl[S]) && !mov.has(pl[S + 1])) continue;
      const a = proy(pos(pl[S])), b = proy(pos(pl[S + 1])); if (a && b) linea(a.x, a.y, b.x, b.y, "#fb923c", 2.4, "7 4");
    }
    for (const [, p] of mov) { const s = proy(p); if (s) { const c = document.createElementNS(NS, "rect"); c.setAttribute("x", String(s.x - 5)); c.setAttribute("y", String(s.y - 5)); c.setAttribute("width", "10"); c.setAttribute("height", "10"); c.setAttribute("fill", "none"); c.setAttribute("stroke", "#fbbf24"); c.setAttribute("stroke-width", "2"); svg.appendChild(c); } }
    const r = proy([A.ref[0] + A.d[0], A.ref[1] + A.d[1], A.ref[2] + A.d[2]]);
    if (r) { pista.style.display = "block"; pista.style.left = r.x + 16 + "px"; pista.style.top = r.y - 34 + "px";
      pista.textContent = `Δ ${A.d.map((v) => (+v.toFixed(3)).toString()).join(", ")} m${A.snap ? "  ·  " + A.snap : ""}`; }
  };
  const soltarArrastre = (A: Arr) => {
    pista.style.display = "none"; arrastre = null; limpiarSvg();
    if (Math.hypot(...A.d) < 1e-9) { firma = ""; return; }
    moverNudos(A.nudos, A.d);
    aviso(`✓ Movido Δ (${A.d.map((v) => +v.toFixed(3)).join(", ")}) m${A.snap ? " — " + A.snap : ""}`);
    firma = "";
  };
  const esLienzo = (e: Event) => { const cv = lienzo(); return !!cv && e.target === cv; };
  const pararTodo = (e: Event) => { e.stopImmediatePropagation(); if (e.cancelable) e.preventDefault(); };

  // ratón (los dedos llegan por tactil.ts → __hkEditar.agarrar/mover/soltar)
  window.addEventListener("pointerdown", (e: PointerEvent) => {
    if ((e as any).__hkTactil || e.pointerType !== "mouse" || e.button !== 0 || !esLienzo(e)) return;
    if (e.ctrlKey || e.shiftKey || e.altKey || e.metaKey || !enSeleccion() || W().__hekatanBloquearVentana) return;
    const el = elementoEn(e.clientX, e.clientY); if (!el) return;
    candidato = { e: el, x: e.clientX, y: e.clientY };
    // el pointerdown no sigue: ni ventana de selección ni órbita; si no se arrastra, el «click» designa como siempre
    e.stopImmediatePropagation();
  }, true);
  window.addEventListener("pointermove", (e: PointerEvent) => {
    if ((e as any).__hkTactil || e.pointerType !== "mouse") return;
    if (candidato && !arrastre && (e.buttons & 1) && Math.hypot(e.clientX - candidato.x, e.clientY - candidato.y) > 5) {
      arrastre = empezarArrastre(candidato.e, candidato.x, candidato.y, false); if (arrastre) arrastre.activo = true;
    }
    if (arrastre) { pararTodo(e); resolver(arrastre, e.clientX, e.clientY); }
    else if (candidato && !(e.buttons & 1)) candidato = null;
  }, true);
  window.addEventListener("pointerup", (e: PointerEvent) => {
    if ((e as any).__hkTactil) return;
    if (e.button === 2 && esLienzo(e) && enSeleccion() && elementoEn(e.clientX, e.clientY)) W().__hekatanRClickOnElement = true;  // que el «clic derecho = cancelar» no vacíe la designación
    if (e.pointerType !== "mouse" || e.button !== 0) return;
    if (arrastre) { pararTodo(e); const A = arrastre; soltarArrastre(A); tragarClic = performance.now(); }
    candidato = null;
  }, true);
  window.addEventListener("click", (e) => { if (performance.now() - tragarClic < 400) { pararTodo(e); tragarClic = 0; } }, true);
  // la designación de un clic la decide drawing.ts; en la iso un nudo de OTRA barra le gana a la barra clicada (caen cerca en
  // pantalla). Si este módulo ve claramente otra cosa bajo el cursor, la designación de un solo objeto se corrige.
  window.addEventListener("click", (e: MouseEvent) => {
    if (!esLienzo(e) || !enSeleccion() || e.ctrlKey || e.shiftKey || e.metaKey) return;
    const el = elementoEn(e.clientX, e.clientY, !!(e as any).__hkTactil); if (!el) return;
    setTimeout(() => { const s = sel(); if (s.size <= 1 && !estaDesignado(el)) { designar([idDe(el)]); firma = ""; tic(); } }, 0);   // también si drawing.ts no designó nada (rayo rasante al plano de trabajo en un alzado)
  }, true);
  window.addEventListener("keydown", (e) => { if (e.key === "Escape" && arrastre) { pararTodo(e); arrastre = null; pista.style.display = "none"; limpiarSvg(); firma = ""; } }, true);

  // ── DOBLE CLIC / DOBLE TOQUE sobre un nudo o barra = designarlo y escribir su cota principal ────────
  const editarCotaDe = (el: Elem) => { designar([idDe(el)]); firma = ""; tic(); setTimeout(() => { const i = armada(); if (i) { i.focus(); i.select(); } }, 60); };
  window.addEventListener("dblclick", (e) => {
    if (!esLienzo(e) || !enSeleccion()) return; const el = elementoEn(e.clientX, e.clientY); if (!el) return;
    pararTodo(e); editarCotaDe(el);
  }, true);
  let ultToque = { t: 0, x: 0, y: 0, id: "" };
  window.addEventListener("click", (e) => {
    if (!(e as any).__hkTactil || !esLienzo(e) || !enSeleccion()) return;
    const el = elementoEn(e.clientX, e.clientY, true); const id = el ? idDe(el) : "";
    const t = performance.now();
    if (el && id === ultToque.id && t - ultToque.t < 450 && Math.hypot(e.clientX - ultToque.x, e.clientY - ultToque.y) < 30) {
      pararTodo(e); ultToque = { t: 0, x: 0, y: 0, id: "" }; editarCotaDe(el); return;
    }
    ultToque = { t, x: e.clientX, y: e.clientY, id };
  }, true);

  // ── MENÚ CONTEXTUAL (clic derecho / pulsación larga) ─────────────────────────
  let tragarToque = 0, dedoMenu = false, tragarHasta = 0;
  const tragando = () => dedoMenu || performance.now() < tragarHasta;
  const menu = document.createElement("div"); menu.id = "hk-ed-menu"; document.body.appendChild(menu);
  const cerrarMenu = () => { menu.style.display = "none"; };
  window.addEventListener("pointerdown", (e) => { if (menu.style.display !== "none" && !menu.contains(e.target as Node) && !(tragando() && (e as any).__hkTactil)) cerrarMenu(); }, true);
  window.addEventListener("keydown", (e) => { if (e.key === "Escape" && menu.style.display !== "none") { cerrarMenu(); e.stopImmediatePropagation(); } }, true);

  const SECCIONES = ["Por defecto", "R 25x40", "R 30x50", "R 30x60", "R 40x40", "R 50x50", "W14x84", "W18x86", "W24x146", "HEB300", "IPE400", "IPN300", "CHS 219.1x6", "CHS 168.3x5", "CHS 114.3x4"];
  const MATERIALES: [string, string][] = [["Del modelo", "Del modelo"], ["C25/30", "Concreto C25/30"], ["C30/37", "Concreto C30/37"], ["A36", "Acero A36"], ["A572Gr50", "Acero A572 Gr50"], ["A992Fy50", "Acero A992"], ["A53Gr.B", "Acero A53 (tubo)"]];
  const APOYOS: [string, boolean[], string][] = [["Empotrado", [true, true, true, true, true, true], "▲"], ["Articulado", [true, true, true, false, false, false], "△"], ["Rodillo", [false, true, true, false, false, false], "○"], ["Libre", [false, false, false, false, false, false], "—"]];
  const EXTREMOS: [string, { i: boolean[]; j: boolean[] } | null][] = [["Rígido", null], ["Art. I", { i: [false, true, true], j: [false, false, false] }], ["Art. J", { i: [false, false, false], j: [false, true, true] }], ["Art. I-J", { i: [false, true, true], j: [false, true, true] }]];
  const propsSeccion = (nom: string): { A: number; Iz: number; Iy: number; J: number; name: string } | null => {
    const r = /^R\s*([\d.]+)\s*[x×]\s*([\d.]+)$/i.exec(nom.trim());
    if (r) { const b = +r[1] / 100, h = +r[2] / 100; return { A: b * h, Iz: (h * b ** 3) / 12, Iy: (b * h ** 3) / 12, J: 0.14 * Math.min(b, h) ** 4, name: `R ${r[1]}x${r[2]}` }; }
    const db = W().__hekatanSectionDB?.[nom]; if (db) return { ...db, name: nom };
    const chs = W().__hekatanChsProps?.(nom); return chs ?? null;
  };
  const mapa = (n: string): Map<any, any> => (W()[n] ??= new Map());
  const claveSeg = (b: Barra) => `${b.P}:${b.S}`;
  const despues = (msg: string) => { refrescarTodo(); firma = ""; aviso(msg); tic(); };
  /** propiedades: UNA foto de deshacer, se escriben los mapas que lee newBlank y se re-analiza */
  const A = {
    seccion(nom: string) { const s = leerSel(); if (!s.barras.length) return; foto(); const m = mapa("__hekatanManualSections"); const pr = propsSeccion(nom);
      for (const b of s.barras) { if (!pr || nom === "Por defecto") m.delete(claveSeg(b)); else m.set(claveSeg(b), { ...pr }); }
      despues(`✓ Sección ${nom} → ${s.barras.length} barra(s)`); },
    material(nom: string) { const s = leerSel(); if (!s.barras.length) return; foto(); const m = mapa("__hekatanManualMaterial");
      for (const b of s.barras) { if (nom === "Del modelo") m.delete(claveSeg(b)); else m.set(claveSeg(b), nom); }
      despues(`✓ Material ${nom} → ${s.barras.length} barra(s)`); },
    extremos(k: number) { const s = leerSel(); if (!s.barras.length) return; foto(); const m = mapa("__hekatanManualReleases"); const v = EXTREMOS[k][1];
      for (const b of s.barras) { if (!v) m.delete(claveSeg(b)); else m.set(claveSeg(b), { i: [...v.i], j: [...v.j] }); }
      despues(`✓ Extremos ${EXTREMOS[k][0]} → ${s.barras.length} barra(s)`); },
    cargaBarra(q: number) { const s = leerSel(); if (!s.barras.length) return; foto(); const m = mapa("__hekatanManualDistLoads");
      for (const b of s.barras) { if (q) m.set(claveSeg(b), [0, 0, -q]); else m.delete(claveSeg(b)); }
      try { const st = (visor() as any)?.__settings; if (st?.loads) st.loads.val = true; } catch {}
      despues(`✓ Carga ${q} kN/m ↓ → ${s.barras.length} barra(s)`); },
    apoyo(k: number) { const s = leerSel(); const n = s.nudos.length ? s.nudos : [...nudosDe(s)]; if (!n.length) return; foto(); const m = mapa("__hekatanManualSupports");
      for (const i of n) m.set(i, [...APOYOS[k][1]]);
      try { const st = (visor() as any)?.__settings; if (st?.supports) st.supports.val = true; } catch {}
      despues(`✓ Apoyo ${APOYOS[k][0]} → ${n.length} nudo(s)`); },
    cargaNudo(P: number) { const s = leerSel(); if (!s.nudos.length) return; foto(); const m = mapa("__hekatanManualLoads");
      for (const i of s.nudos) { if (P) m.set(i, [0, 0, -P, 0, 0, 0]); else m.delete(i); }
      try { const st = (visor() as any)?.__settings; if (st?.loads) st.loads.val = true; } catch {}
      despues(`✓ Carga ${P} kN ↓ → ${s.nudos.length} nudo(s)`); },
    espesor(t: number) { const s = leerSel(); if (!s.areas.length || !(t > 0)) return; foto(); const m = mapa("__hekatanManualArea");
      for (const a of s.areas) m.set(a, { ...(m.get(a) ?? {}), thickness: t }); despues(`✓ Espesor ${t} m → ${s.areas.length} losa(s)`); },
    cargaArea(q: number) { const s = leerSel(); if (!s.areas.length) return; foto(); const m = mapa("__hekatanManualAreaLoads");
      for (const a of s.areas) { if (q) m.set(a, -q); else m.delete(a); } despues(`✓ Carga ${q} kN/m² ↓ → ${s.areas.length} losa(s)`); },
  };

  /** DIVIDIR barras: cortes en distancias desde el extremo I; los mapas por barra (sección, carga…) pasan a los trozos */
  const MAPAS_SEG = ["__hekatanManualSections", "__hekatanManualModifiers", "__hekatanManualMaterial", "__hekatanManualReleases", "__hekatanManualMassPerM",
    "__hekatanManualHinges", "__hekatanManualInsertionPoint", "__hekatanManualBeta", "__hekatanManualLineSprings", "__hekatanManualDistLoads"];
  const dividir = (barras: Barra[], cortesDe: (L: number) => number[]): number => {
    foto(); let P = [...pts()]; const L = polys().map((pl) => [...pl]); let nuevos = 0; const ids: string[] = [];
    // de atrás hacia delante dentro de cada polilínea: los índices de tramo que quedan por partir no se corren
    const orden = [...barras].sort((a, b) => (a.P - b.P) || (b.S - a.S));
    for (const b of orden) {
      const pl = L[b.P]; const ia = pl[b.S], ib = pl[b.S + 1]; const a = P[ia], c = P[ib];
      const Lb = Math.hypot(c[0] - a[0], c[1] - a[1], c[2] - a[2]); const cs = cortesDe(Lb).filter((x) => x > 1e-6 && x < Lb - 1e-6).sort((x, y) => x - y);
      if (!cs.length) continue; const k = cs.length;
      const idx = cs.map((x) => { P.push([a[0] + ((c[0] - a[0]) * x) / Lb, a[1] + ((c[1] - a[1]) * x) / Lb, a[2] + ((c[2] - a[2]) * x) / Lb]); return P.length - 1; });
      L[b.P] = [...pl.slice(0, b.S + 1), ...idx, ...pl.slice(b.S + 1)]; nuevos += k;
      for (const nm of MAPAS_SEG) {
        const m = W()[nm] as Map<string, any> | undefined; if (!m?.size) continue;
        const ent = [...m.entries()].filter(([key]) => key.startsWith(b.P + ":"));
        for (const [key] of ent) m.delete(key);
        for (const [key, v] of ent) { const s = +key.split(":")[1];
          if (s > b.S) m.set(`${b.P}:${s + k}`, v);
          else if (s < b.S) m.set(key, v);
          else for (let j = 0; j <= k; j++) {
            if (nm === "__hekatanManualReleases") { const r = { i: j === 0 ? [...v.i] : [false, false, false], j: j === k ? [...v.j] : [false, false, false] }; if ([...r.i, ...r.j].some(Boolean)) m.set(`${b.P}:${s + j}`, r); }
            else m.set(`${b.P}:${s + j}`, Array.isArray(v) ? [...v] : typeof v === "object" ? { ...v } : v);
          } }
      }
      for (let j = 0; j <= k; j++) ids.push(`seg:${b.P}:${b.S + j}`);
    }
    if (!nuevos) return 0;
    W().__hekatanDrawingPoints.val = P; W().__hekatanDrawingPolylines.val = L; refrescarTodo(); designar(ids); return nuevos;
  };
  /** UNIR: barras colineales seguidas que comparten un nudo que nadie más usa → una sola barra */
  const unir = (): number => {
    const s = leerSel(); if (s.barras.length < 2) return 0;
    const P = pts(); const usos = new Map<number, number>(); for (const pl of polys()) pl.forEach((q, j) => { const n = (j === 0 || j === pl.length - 1) ? 1 : 2; usos.set(q, (usos.get(q) ?? 0) + n); });
    const col = (a: P3, m: P3, b: P3) => { const u = [m[0] - a[0], m[1] - a[1], m[2] - a[2]], v = [b[0] - m[0], b[1] - m[1], b[2] - m[2]]; const c = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]; return Math.hypot(...c) < 1e-6 * (Math.hypot(...u) * Math.hypot(...v) + 1e-12) && u[0] * v[0] + u[1] * v[1] + u[2] * v[2] > 0; };
    const marca = W().__hekatanUndoMarca?.() ?? 0; foto();
    const L = polys().map((pl) => [...pl]); const borrar: string[] = []; let n = 0; const usadas = new Set<string>();
    for (const b1 of s.barras) for (const b2 of s.barras) {
      if (b1 === b2 || usadas.has(claveSeg(b1)) || usadas.has(claveSeg(b2))) continue;
      const m = [b1.a, b1.b].find((q) => q === b2.a || q === b2.b); if (m == null || (usos.get(m) ?? 0) !== 2) continue;
      const a = b1.a === m ? b1.b : b1.a, c = b2.a === m ? b2.b : b2.a; if (!col(P[a], P[m], P[c])) continue;
      if (b1.P === b2.P && Math.abs(b1.S - b2.S) === 1) { const pl = L[b1.P]; const j = pl.indexOf(m); if (j > 0 && j < pl.length - 1) { pl.splice(j, 1); n++; usadas.add(claveSeg(b1)); usadas.add(claveSeg(b2)); } continue; }
      if (L[b1.P].length === 2 && L[b2.P].length === 2) { L[b1.P] = [a, c].sort(() => 0); if (P[a] && P[c]) L[b1.P] = b1.a === m ? [c, a] : [a, c]; borrar.push(`seg:${b2.P}:0`); n++; usadas.add(claveSeg(b1)); usadas.add(claveSeg(b2)); }
    }
    if (!n) { W().__hekatanUndoUnir?.(marca); return 0; }
    W().__hekatanDrawingPolylines.val = L;
    if (borrar.length) { designar(borrar); try { W().__hekatanDeleteSelected?.(); } catch {} }
    W().__hekatanUndoUnir?.(marca); refrescarTodo(); designar([]); return n;
  };
  const similares = () => {
    const s = leerSel(); const ids: string[] = [];
    if (s.barras.length) {
      const clases = new Set(s.barras.map(claseBarra)); const secs = new Set(s.barras.map((b) => (W().__hekatanManualSections?.get(claveSeg(b))?.name ?? "")));
      const A2 = areasSet(); polys().forEach((pl, Pi) => { if (A2.has(Pi)) return; for (let S = 0; S + 1 < pl.length; S++) { const b = { P: Pi, S, a: pl[S], b: pl[S + 1] }; const cl = claseBarra(b); const sc = W().__hekatanManualSections?.get(claveSeg(b))?.name ?? "";
        if ((clases.has(cl) || (cl.startsWith("viga") && [...clases].some((c) => c.startsWith("viga")))) && secs.has(sc)) ids.push(`seg:${Pi}:${S}`); } });
    } else if (s.areas.length) { for (const a of areasSet()) ids.push(`poly:${a}`); }
    else if (s.nudos.length) { const z = new Set(s.nudos.map((i) => +pts()[i][2].toFixed(4))); for (const i of nudosUsados()) if (z.has(+pts()[i][2].toFixed(4))) ids.push(`pt:${i}`); }
    designar(ids); firma = ""; aviso(`≡ ${ids.length} elemento(s) similares designados`);
  };
  const planoVista = (): string => { const k = ejeVista(); return k === 1 ? "Δx, Δz" : k === 0 ? "Δy, Δz" : k === 2 ? "Δx, Δy" : "Δx, Δy, Δz"; };
  const vecDe = (t: string): P3 | null => { const v = leerVector("@" + t.replace("@", "")); return v ? (v.v.map((x) => x ?? 0) as P3) : null; };

  const abrirMenu = (x: number, y: number, dedo = false) => {
    const s = leerSel(); const nb = s.barras.length, nn = s.nudos.length, na = s.areas.length;
    if (!nb && !nn && !na) return;
    menu.innerHTML = "";
    const cab = document.createElement("div"); cab.className = "cab";
    cab.textContent = [nb ? `${nb} barra${nb > 1 ? "s" : ""}` : "", nn ? `${nn} nudo${nn > 1 ? "s" : ""}` : "", na ? `${na} losa${na > 1 ? "s" : ""}` : ""].filter(Boolean).join(" · ");
    menu.appendChild(cab);
    let abierto: HTMLElement | null = null;
    const item = (ic: string, txt: string, fn?: () => void, sub?: (d: HTMLElement) => void) => {
      const it = document.createElement("div"); it.className = "it"; it.dataset.ed = txt; it.innerHTML = `<i>${ic}</i><span>${txt}</span>${sub ? '<span style="margin-left:auto;color:#64748b">▸</span>' : ""}`;
      menu.appendChild(it);
      let caja: HTMLElement | null = null;
      if (sub) { caja = document.createElement("div"); caja.className = "sub"; caja.style.display = "none"; sub(caja); menu.appendChild(caja); }
      it.addEventListener("click", (e) => {
        e.stopPropagation();
        if (caja) { if (abierto && abierto !== caja) abierto.style.display = "none"; caja.style.display = caja.style.display === "none" ? "flex" : "none"; abierto = caja;
          const f = caja.querySelector("input") as HTMLInputElement | null; if (f && caja.style.display !== "none") { f.focus(); f.select(); } return; }
        cerrarMenu(); fn?.();
      });
      return it;
    };
    const campo = (d: HTMLElement, ayuda: string, valor: string, ok: (t: string) => string | null, inputmode = "text") => {
      const i = document.createElement("input"); i.value = valor; i.setAttribute("inputmode", inputmode); d.appendChild(i);
      const b = document.createElement("button"); b.textContent = "✓"; d.appendChild(b);
      const a = document.createElement("div"); a.className = "ay"; a.textContent = ayuda; d.appendChild(a);
      const hacer = () => { const e = ok(i.value); if (e) { aviso(e, true); return; } cerrarMenu(); };
      i.addEventListener("keydown", (e) => { e.stopPropagation(); if (e.key === "Enter") { e.preventDefault(); hacer(); } if (e.key === "Escape") cerrarMenu(); });
      b.addEventListener("click", (e) => { e.stopPropagation(); hacer(); });
    };
    const chips = (d: HTMLElement, lista: [string, () => void][]) => { for (const [t, fn] of lista) { const b = document.createElement("button"); b.textContent = t; b.addEventListener("click", (e) => { e.stopPropagation(); cerrarMenu(); fn(); }); d.appendChild(b); } };
    item("✥", "Mover", undefined, (d) => campo(d, `${planoVista()} en m (o @dx,dy,dz)`, "1, 0", (t) => { const v = vecDe(t); if (!v) return "Escriba el desplazamiento, ej. 1, 0"; const n = W().__hekatanMoveSelection?.(v[0], v[1], v[2]) ?? 0; aviso(`✓ Movidos ${n} nudos`); return null; }));
    item("⧉", "Copiar", undefined, (d) => campo(d, `${planoVista()} en m`, "5, 0", (t) => { const v = vecDe(t); if (!v) return "Escriba el desplazamiento"; W().__hekatanReplicateSelection?.(v[0], v[1], v[2], 1); refrescarTodo(); aviso("✓ Copiado"); return null; }));
    item("⋰", "Replicar / matriz", undefined, (d) => campo(d, `${planoVista()} ; copias   (ej. 5,0 ; 3)`, "5, 0 ; 2", (t) => { const [a, b] = t.split(/[;×x*]/); const v = vecDe(a ?? ""); const n = Math.round(+(b ?? "1")); if (!v || !(n >= 1)) return "Ej.: 5,0 ; 3"; W().__hekatanReplicateSelection?.(v[0], v[1], v[2], n); refrescarTodo(); aviso(`✓ ${n} copia(s)`); return null; }));
    item("⇋", "Espejo (copia)", undefined, (d) => { const nd = [...nudosDe()].map((i) => pts()[i]); const xm = Math.max(...nd.map((p) => p[0]));
      campo(d, "plano: x = …  (o y = …)", `x = ${fmt(xm)}`, (t) => { const m = /^\s*([xyz])\s*=\s*(-?[\d.]+)\s*$/i.exec(t); if (!m) return "Ej.: x = 15"; const c = +m[2]; const k = "xyz".indexOf(m[1].toLowerCase());
        const n = W().__hekatanMirrorSelection?.(k === 0 ? c : 0, k === 1 ? c : 0, k === 2 ? c : 0, k === 0 ? 1 : 0, k === 1 ? 1 : 0, k === 2 ? 1 : 0) ?? 0; refrescarTodo(); aviso(`✓ Espejo: ${n} objeto(s)`); return null; }); });
    if (nb) {
      item("✂", "Dividir", undefined, (d) => { chips(d, [2, 3, 4, 5].map((n) => [`÷${n}`, () => { const k = dividir(leerSel().barras, (L) => Array.from({ length: n - 1 }, (_, j) => (L * (j + 1)) / n)); aviso(`✓ Dividida en ${n} (${k} nudo(s) nuevos)`); }] as [string, () => void]));
        const f = document.createElement("div"); f.style.cssText = "display:flex;gap:5px;width:100%;flex-wrap:wrap"; d.appendChild(f);
        campo(f, "en un punto: distancia desde el extremo I (m)", "", (t) => { const x = parseFloat(t.replace(",", ".")); if (!(x > 0)) return "Distancia > 0"; const k = dividir(leerSel().barras, () => [x]); return k ? (aviso("✓ Dividida en el punto"), null) : "El punto cae fuera de la barra"; }, "decimal"); });
      if (nb >= 2) item("⊕", "Unir barras", () => { const n = unir(); aviso(n ? `✓ ${n} unión(es)` : "Nada que unir (deben ser seguidas y en línea)", !n); });
      item("⟂", "Recortar", () => { try { W().__hekatanCadState?.setTool?.("trim"); } catch {} aviso("RECORTAR: clic en el contorno y luego en el trozo a quitar"); });
      item("⟶", "Alargar", () => { try { W().__hekatanCadState?.setTool?.("extend"); } catch {} aviso("ALARGAR: clic en el contorno y luego en la barra a alargar"); });
      item("▭", "Sección", undefined, (d) => chips(d, SECCIONES.map((n) => [n, () => A.seccion(n)] as [string, () => void])));
    }
    if (nn || nb) item("▲", "Apoyo", undefined, (d) => chips(d, APOYOS.map(([n, , ic], k) => [`${ic} ${n}`, () => A.apoyo(k)] as [string, () => void])));
    item("⬇", "Carga", undefined, (d) => campo(d, nb ? "q ↓ en kN/m (0 = quitar)" : na ? "q ↓ en kN/m² (0 = quitar)" : "P ↓ en kN (0 = quitar)", "10", (t) => { const v = parseFloat(t.replace(",", ".")); if (!isFinite(v)) return "Número";
      if (nb) A.cargaBarra(v); else if (na) A.cargaArea(v); else A.cargaNudo(v); return null; }, "decimal"));
    item("≡", "Designar similares", () => similares());
    item("🗑", "Borrar", () => { try { W().__hekatanDeleteSelected?.(); } catch {} refrescarTodo(); aviso("✓ Borrado"); });
    item("⚙", "Propiedades", () => { panelAbierto = true; firma = ""; tic(); });
    menu.style.display = "block";
    const r = menu.getBoundingClientRect();
    menu.style.left = Math.max(8, Math.min(x + 4, innerWidth - r.width - 8)) + "px";
    if (dedo) {
      // con el dedo: el menú NO cae bajo el dedo (al levantarlo, el «click» del toque elegiría lo que hubiera debajo)
      const abajo = y + 40, arriba = y - 40 - r.height;
      menu.style.top = (abajo + r.height < innerHeight - 8 ? abajo : arriba > 8 ? arriba : Math.max(8, innerHeight - r.height - 8)) + "px";
    } else menu.style.top = Math.max(8, Math.min(y + 4, innerHeight - r.height - 8)) + "px";
  };
  const menuSobre = (x: number, y: number, dedo: boolean): boolean => {
    if (!enSeleccion()) return false;
    const el = elementoEn(x, y, dedo); if (!el) return false;
    if (!estaDesignado(el)) designar([idDe(el)]);
    firma = ""; tic(); abrirMenu(x, y, dedo); return true;
  };
  // PC: clic derecho sobre un elemento (antes de que main.ts abra su menú «Assign» o drawing.ts cancele)
  window.addEventListener("contextmenu", (e: MouseEvent) => {
    if (!esLienzo(e) || (e as any).__hkTactil) return;
    if (menuSobre(e.clientX, e.clientY, false)) pararTodo(e);
  }, true);
  // CELULAR: pulsación larga (550 ms quieto) sobre un elemento; el toque que sigue al levantar no designa nada
  let largo: { t: number; x: number; y: number } | null = null;
  window.addEventListener("touchstart", (e: TouchEvent) => {
    if (e.touches.length !== 1 || !esLienzo(e)) { if (largo) { clearTimeout(largo.t); largo = null; } return; }
    const t = e.touches[0]; const x = t.clientX, y = t.clientY;
    if (largo) clearTimeout(largo.t);
    largo = { x, y, t: window.setTimeout(() => { largo = null; if (arrastre?.activo) return; if (menuSobre(x, y, true)) { tragarToque = performance.now(); dedoMenu = true; arrastre = null; try { W().__hkTactil && (document.getElementById("hk-tactil-lupa")!.style.display = "none"); } catch {} } }, 550) };
  }, { capture: true, passive: true });
  window.addEventListener("touchmove", (e: TouchEvent) => { if (!largo) return; const t = e.touches[0]; if (!t || Math.hypot(t.clientX - largo.x, t.clientY - largo.y) > 10 || e.touches.length > 1) { clearTimeout(largo.t); largo = null; } }, { capture: true, passive: true });
  const finLargo = () => { if (largo) { clearTimeout(largo.t); largo = null; } };
  window.addEventListener("touchend", finLargo, { capture: true, passive: true }); window.addEventListener("touchcancel", finLargo, { capture: true, passive: true });
  // al levantar el dedo de la pulsación larga: ni el toque de tactil.ts ni el «click» nativo del navegador cuentan
  for (const tipo of ["pointerdown", "pointerup", "click"]) window.addEventListener(tipo, (e) => {
    if (!tragando()) return;
    if ((e as any).__hkTactil || tipo === "click") { pararTodo(e); if (tipo === "click" && !dedoMenu) tragarHasta = 0; }
  }, true);
  window.addEventListener("touchend", () => { if (dedoMenu) { dedoMenu = false; tragarHasta = performance.now() + 400; } }, { capture: true, passive: true });

  // ── PANEL DE PROPIEDADES (derecha en PC / hoja inferior en el celular) ─────────
  const panel = document.createElement("div"); panel.id = "hk-ed-props"; document.body.appendChild(panel);
  panel.addEventListener("pointerdown", (e) => e.stopPropagation());
  panel.addEventListener("keydown", (e) => e.stopPropagation());
  let panelAbierto = true;            // ✕ lo cierra hasta la próxima designación
  let firmaPanel = "";
  const colocarPanel = () => {
    if (panel.style.display === "none") return;
    if (movil()) {
      document.body.classList.add("hk-ed-hoja");
      const st = document.getElementById("hk-cad-status")?.getBoundingClientRect();
      const abajo = st && st.height && st.top > innerHeight * 0.7 ? innerHeight - st.top + 4 : 30;
      Object.assign(panel.style, { left: "6px", right: "6px", width: "auto", top: "auto", bottom: abajo + "px", maxHeight: "36vh" });
      return;
    }
    document.body.classList.remove("hk-ed-hoja");
    const nav = document.querySelector("#hk-revit .rv-nav") as HTMLElement | null; const nr = nav?.getBoundingClientRect();
    let top = 96; if (nr && nr.width && getComputedStyle(nav!).display !== "none" && nr.right > innerWidth - 60) top = nr.bottom + 8;
    // abajo: lo primero que haya a la derecha (Explícame, robot, línea de órdenes)
    let fondo = innerHeight - 10;
    for (const e of document.querySelectorAll("button, #hk3-cmdline, #hk-cad-status")) { if (panel.contains(e)) continue; const r = (e as HTMLElement).getBoundingClientRect(); if (!r.width || r.top < top + 40 || r.right < innerWidth - 290 || r.left > innerWidth - 28) continue; if (getComputedStyle(e as HTMLElement).visibility === "hidden") continue; fondo = Math.min(fondo, r.top - 8); }
    Object.assign(panel.style, { left: "auto", right: "28px", width: "250px", top: top + "px", bottom: "auto", maxHeight: Math.max(120, fondo - top) + "px" });
  };
  /** celular: si la hoja tapa lo designado, la vista sube (pan) lo justo para verlo encima de la hoja */
  const verSobreHoja = () => {
    if (!movil() || panel.style.display === "none") return;
    const c = ctx(), cv = lienzo(); if (!c || !cv) return;
    const ys = [...nudosDe()].map((i) => proy(pts()[i])?.y).filter((v): v is number => v != null); if (!ys.length) return;
    const tope = panel.getBoundingClientRect().top - 60, arriba = 110;
    const bajo = Math.max(...ys); if (bajo <= tope) return;
    const dy = Math.min(bajo - tope, Math.max(0, Math.min(...ys) - arriba)); if (dy < 4) return;
    const cam = c.camera as any, ctl = c.controls; const r = cv.getBoundingClientRect(); cam.updateMatrixWorld();
    const mpp = cam.isOrthographicCamera ? (cam.right - cam.left) / cam.zoom / r.width : (2 * cam.position.distanceTo(ctl?.target ?? new THREE.Vector3()) * Math.tan(((cam.fov ?? 50) * Math.PI) / 360)) / r.height;
    const arribaV = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 1).multiplyScalar(-dy * mpp);
    cam.position.add(arribaV); ctl?.target?.add(arribaV); cam.updateProjectionMatrix?.(); ctl?.update?.(); c.render?.();
  };
  const pintarPanel = () => {
    const s = leerSel(); const nb = s.barras.length, nn = s.nudos.length, na = s.areas.length;
    if (!enSeleccion() || (!nb && !nn && !na) || !panelAbierto) { panel.style.display = "none"; document.body.classList.remove("hk-ed-panel", "hk-ed-hoja"); return; }
    document.body.classList.add("hk-ed-panel");
    panel.innerHTML = ""; panel.style.display = "block";
    const t = document.createElement("div"); t.className = "t";
    const cols = s.barras.filter((b) => claseBarra(b) === "col").length, vigas = s.barras.filter((b) => claseBarra(b).startsWith("viga")).length;
    t.innerHTML = `<span>${[nb ? (cols && vigas ? `${nb} barras (${vigas} vigas, ${cols} col.)` : vigas ? `${vigas} viga${vigas > 1 ? "s" : ""}` : cols ? `${cols} columna${cols > 1 ? "s" : ""}` : `${nb} barra${nb > 1 ? "s" : ""}`) : "", nn ? `${nn} nudo${nn > 1 ? "s" : ""}` : "", na ? `${na} losa${na > 1 ? "s" : ""}` : ""].filter(Boolean).join(" · ")}</span>`;
    const x = document.createElement("button"); x.textContent = "✕"; x.title = "Cerrar (la designación sigue)"; x.onclick = () => { panelAbierto = false; pintarPanel(); }; t.appendChild(x);
    panel.appendChild(t);
    const fila = (lab: string, el: HTMLElement) => { const f = document.createElement("div"); f.className = "f"; const l = document.createElement("label"); l.textContent = lab; f.append(l, el); panel.appendChild(f); return f; };
    const sel_ = (ops: [string, string][], val: string, fn: (v: string) => void, id: string) => { const q = document.createElement("select"); q.dataset.ed = id;
      for (const [v, tx] of ops) { const o = document.createElement("option"); o.value = v; o.textContent = tx; q.appendChild(o); }
      if (!ops.some(([v]) => v === val)) { const o = document.createElement("option"); o.value = val; o.textContent = val || "— varios —"; q.insertBefore(o, q.firstChild); }
      q.value = val; q.onchange = () => { q.blur(); fn(q.value); }; return q; };
    const num = (val: number | null, fn: (v: number) => void, id: string) => { const i = document.createElement("input"); i.dataset.ed = id; i.setAttribute("inputmode", "decimal"); i.value = val == null ? "" : fmt(val); i.placeholder = val == null ? "varios" : "";
      const ok = () => { const v = parseFloat(i.value.replace(",", ".")); if (isFinite(v) && (val == null || Math.abs(v - val) > 1e-9)) fn(v); };
      i.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); ok(); i.blur(); } }; i.onchange = ok; i.onfocus = () => setTimeout(() => i.select(), 0); return i; };
    const comun = <T,>(arr: T[]): T | null => (arr.length && arr.every((v) => JSON.stringify(v) === JSON.stringify(arr[0])) ? arr[0] : null);
    if (nb && cols && vigas) {
      const c = document.createElement("div"); c.className = "chips";
      for (const [tx, fn] of [[`solo vigas (${vigas})`, (b: Barra) => claseBarra(b).startsWith("viga")], [`solo columnas (${cols})`, (b: Barra) => claseBarra(b) === "col"]] as [string, (b: Barra) => boolean][]) {
        const b = document.createElement("button"); b.textContent = tx; b.dataset.ed = tx.startsWith("solo vigas") ? "solo-vigas" : "solo-columnas";
        b.onclick = () => { designar(s.barras.filter(fn).map((q) => `seg:${q.P}:${q.S}`)); firma = ""; tic(); }; c.appendChild(b);
      }
      panel.appendChild(c);
    }
    if (nb) {
      const h = document.createElement("h4"); h.textContent = "Barra"; panel.appendChild(h);
      const secs = s.barras.map((b) => W().__hekatanManualSections?.get(claveSeg(b))?.name ?? "Por defecto");
      const sc = comun(secs); fila("Sección", sel_(SECCIONES.map((n) => [n, n]), sc ?? "", (v) => A.seccion(v), "seccion"));
      const mats = s.barras.map((b) => W().__hekatanManualMaterial?.get(claveSeg(b)) ?? "Del modelo");
      fila("Material", sel_(MATERIALES, comun(mats) ?? "", (v) => A.material(v), "material"));
      const qs = s.barras.map((b) => { const v = W().__hekatanManualDistLoads?.get(claveSeg(b)); return v ? -v[2] : 0; });
      fila("Carga ↓ kN/m", num(comun(qs), (v) => A.cargaBarra(v), "carga-barra"));
      const rel = s.barras.map((b) => { const r = W().__hekatanManualReleases?.get(claveSeg(b)); if (!r) return 0; const i = r.i.some(Boolean), j = r.j.some(Boolean); return i && j ? 3 : i ? 1 : j ? 2 : 0; });
      fila("Extremos", sel_(EXTREMOS.map(([n], k) => [String(k), n]), String(comun(rel) ?? ""), (v) => A.extremos(+v), "extremos"));
      if (nb === 1) { const c = cotasBarra(s.barras[0])[0]; if (c) fila(c.tipo === "h" ? "Altura (m)" : "Longitud (m)", num(c.valor, (v) => { const e = c.aplicar(v); if (e) aviso(e, true); else { firma = ""; aviso(`✓ ${fmt(v)} m`); } }, "longitud")); }
    }
    if (nn) {
      const h = document.createElement("h4"); h.textContent = "Nudo"; panel.appendChild(h);
      const sup = s.nudos.map((i) => { const v = W().__hekatanManualSupports?.get(i); if (!v) return -1; return APOYOS.findIndex(([, d]) => JSON.stringify(d) === JSON.stringify(v.map(Boolean))); });
      const cs = comun(sup); const seg = document.createElement("div"); seg.className = "seg";
      APOYOS.forEach(([n, , ic], k) => { const b = document.createElement("button"); b.textContent = ic; b.title = n; b.dataset.ed = "apoyo-" + n; if (cs === k) b.classList.add("on"); b.onclick = () => A.apoyo(k); seg.appendChild(b); });
      fila("Apoyo", seg);
      const ps = s.nudos.map((i) => { const v = W().__hekatanManualLoads?.get(i); return v ? -v[2] : 0; });
      fila("Carga ↓ kN", num(comun(ps), (v) => A.cargaNudo(v), "carga-nudo"));
      if (nn === 1 && !nb) { const p = pts()[s.nudos[0]]; ["X", "Y", "Z"].forEach((c, k) => fila(`${c} (m)`, num(p[k], (v) => { const d = [0, 0, 0] as P3; d[k] = v - p[k]; moverNudos([s.nudos[0]], d); firma = ""; aviso(`✓ ${c} = ${fmt(v)} m`); }, "coord-" + c))); }
    }
    if (na) {
      const h = document.createElement("h4"); h.textContent = "Losa"; panel.appendChild(h);
      const ts = s.areas.map((a) => W().__hekatanManualArea?.get(a)?.thickness ?? null);
      fila("Espesor (m)", num(comun(ts) ?? (ts.every((v) => v == null) ? 0.2 : null), (v) => A.espesor(v), "espesor"));
      const qs = s.areas.map((a) => { const v = W().__hekatanManualAreaLoads?.get(a); return v ? -v : 0; });
      fila("Carga ↓ kN/m²", num(comun(qs), (v) => A.cargaArea(v), "carga-area"));
    }
    const pie = document.createElement("div"); pie.className = "pie";
    const mas = document.createElement("button"); mas.textContent = "⋯ Más"; mas.title = "Todas las propiedades (resortes, masa, modificadores, ejes locales…)";
    mas.onclick = () => { document.body.classList.toggle("hk-ed-mas"); try { W().__hekatanRefreshPropsPane?.(); } catch {} };
    const bor = document.createElement("button"); bor.textContent = "🗑 Borrar"; bor.onclick = () => { try { W().__hekatanDeleteSelected?.(); } catch {} refrescarTodo(); aviso("✓ Borrado"); };
    pie.append(mas, bor); panel.appendChild(pie);
    colocarPanel(); setTimeout(verSobreHoja, 30);
  };

  // ── ↩ ↪ visibles en el celular (junto a ⟳ y 🔓 de la Fase 1) ─────────────────
  const ponerDeshacer = () => {
    const caja = document.getElementById("hk-tactil-botones"); if (!caja) { setTimeout(ponerDeshacer, 800); return; }
    if (caja.querySelector(".hk-ed-undo")) return;
    for (const [t, ti, fn] of [["↩", "Deshacer (Ctrl+Z)", () => W().__hekatanUndo?.()], ["↪", "Rehacer (Ctrl+Y)", () => W().__hekatanRedo?.()]] as [string, string, () => void][]) {
      const b = document.createElement("button"); b.type = "button"; b.className = "hk-ed-undo"; b.id = t === "↩" ? "hk-ed-deshacer" : "hk-ed-rehacer"; b.textContent = t; b.title = ti;
      b.addEventListener("click", () => { try { fn(); } catch {} firma = ""; setTimeout(tic, 50); }); caja.appendChild(b);
    }
  };
  ponerDeshacer();

  // ── bucle: repinta cotas y panel solo si algo cambió (designación, cámara, modelo) ─────────
  let firmaSel = "";
  function tic() {
    document.body.classList.toggle("hk-ed-tactil", tactilDisp());
    if (arrastre?.activo) return;
    const c = ctx(); const cam: any = c?.camera;
    const ids = [...sel()].sort().join(",");
    if (ids !== firmaSel) { firmaSel = ids; panelAbierto = true; }
    const f = ids + "|" + herramienta() + "|" + marcaCambio + "|" + (cam ? cam.matrixWorld.elements.map((v: number) => v.toFixed(4)).join(",") + cam.zoom + (cam.top ?? "") : "") + "|" + innerWidth + "x" + innerHeight + "|" + (W().__hekatanDrawingPoints?.rawVal ? pts().length : 0) + "|" + (W().__hekatanDrawingPoints?.rawVal === ultPts ? "" : Math.random());
    ultPts = W().__hekatanDrawingPoints?.rawVal;
    if (f === firma) return; firma = f;
    const fp = ids + "|" + marcaCambio + "|" + panelAbierto + "|" + herramienta();
    if (fp !== firmaPanel && !(panel.contains(document.activeElement) && document.activeElement?.tagName === "INPUT")) { firmaPanel = fp; pintarPanel(); }
    else colocarPanel();
    if (!editando) cotas = cotasDeSel();
    pintarCotas();
  }
  let ultPts: any = null;
  setInterval(tic, 120);

  // ── API (tactil.ts y pruebas) ────────────────────────────────────────────────
  W().__hkEditar = {
    /** 1 dedo: ¿empieza un arrastre? solo sobre lo YA designado (para no mover nada sin querer) */
    agarrar(x: number, y: number): boolean {
      if (!enSeleccion()) return false; const el = elementoEn(x, y, true); if (!el || !estaDesignado(el)) return false;
      candidato = { e: el, x, y }; return true;
    },
    mover(x: number, y: number, xd: number, yd: number) {
      if (!candidato) return;
      if (!arrastre) { if (Math.hypot(xd - candidato.x, yd - candidato.y) < 10) return; arrastre = empezarArrastre(candidato.e, candidato.x, candidato.y, true); if (!arrastre) return; arrastre.activo = true; }
      resolver(arrastre, x, y);
    },
    soltar(): boolean { const A2 = arrastre; candidato = null; if (!A2) return false; soltarArrastre(A2); return true; },
    cancelar() { candidato = null; arrastre = null; pista.style.display = "none"; limpiarSvg(); firma = ""; },
    etiqueta: () => (arrastre?.activo ? arrastre.snap || "suelta para mover" : ""),
    arrastrando: () => !!arrastre?.activo,
    cotas: () => ([...capa.children] as HTMLInputElement[]).filter((i) => i.style.display !== "none").map((i) => { const r = i.getBoundingClientRect(); return { tipo: i.dataset.tipo, valor: i.value, armada: i.classList.contains("armada"), x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height }; }),
    elementoEn, proy: (p: P3) => proy(p), enPlano: (x: number, y: number, por: P3) => enPlano(x, y, por), ejeVista, dividir: (n: number) => dividir(leerSel().barras, (L) => Array.from({ length: n - 1 }, (_, j) => (L * (j + 1)) / n)), unir, similares,
    menu: (x: number, y: number) => menuSobre(x, y, false), tic: () => { firma = ""; tic(); },
  };
}
