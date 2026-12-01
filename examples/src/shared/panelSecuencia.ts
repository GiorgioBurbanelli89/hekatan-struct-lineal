/**
 * Panel «🏗 Secuencia constructiva (auto)» del workspace (1-dic-2026): el «Auto Construction Sequence» de ETABS, LINEAL.
 *   Etapa k = pisos 1..k cargados con los patrones del caso (por defecto Dead + Super Dead) de los elementos del piso k;
 *   resultado = Σ etapas. Lo nuevo nace sin esfuerzo, así que el acortamiento axial de las columnas de abajo NO tuerce las
 *   vigas de arriba (de una vez: M de apoyo invertido en los pisos altos; δ diferencial → 6EIδ/L²).
 *   El cálculo es hekatan-fem/src/secuenciaConstructiva.ts. El caso es un caso más: va en combinaciones, diagramas y tablas.
 *   = rigidez directa por etapas independiente y ETABS 22 (tests/casos/secuencia_constructiva.mjs).
 */
import type { State } from "vanjs-core";

export const TIPO_SECUENCIA = "Construction Sequence";

interface Ctx {
  loadPatterns: State<any[]>; loadCases: State<any[]>; activeLoadCase: State<string>;
  alCambiar: () => void;   // persistir + reconstruir el panel de casos + rebuild
}

/** Patrones que entran por defecto: los de tipo Dead y Super Dead (lo que hay mientras se construye). */
export function patronesPorDefecto(pats: any[]): Array<{ pattern: string; scaleFactor: number }> {
  const out = pats.filter((p) => /^(dead|super dead|superdead)$/i.test(String(p.type ?? "")) || /^(dead|sdl|sdead|scm|dne|superdead)$/i.test(p.name))
    .map((p) => ({ pattern: p.name, scaleFactor: 1 }));
  return out.length ? out : [{ pattern: "Dead", scaleFactor: 1 }];
}

export function crearCasoSecuencia(ctx: Ctx, nombre = "SECCONS") {
  const pats = patronesPorDefecto(ctx.loadPatterns.val);
  const otros = ctx.loadCases.val.filter((c) => c.name !== nombre);
  ctx.loadCases.val = [...otros, { name: nombre, type: TIPO_SECUENCIA, patterns: pats, initialCondition: "Zero" }];
  return nombre;
}

export function montarSecuencia(folder: any, ctx: Ctx) {
  const f = folder.addFolder({ title: "🏗 Secuencia constructiva (auto)", expanded: false });
  const p = { info: "" };
  const texto = () => {
    const I = (globalThis as any).__hekatanSecuenciaInfo;
    const caso = ctx.loadCases.val.find((c) => c.type === TIPO_SECUENCIA);
    if (!caso) return "Sin caso. «➕ Crear caso» arma SECCONS = Dead + Super Dead por etapas (un piso por etapa), como el\nAuto Construction Sequence de ETABS (lineal).";
    const pats = (caso.patterns ?? []).map((q: any) => `${q.pattern}×${q.scaleFactor}`).join(" + ");
    if (!I) return `Caso ${caso.name} = ${pats}\nElígelo en Settings › Case results (o en una combinación).`;
    const et = I.etapas as Array<{ k: number; z: number; elementosNuevos: number; carga: number }>;
    const filas = et.slice(0, 8).map((e) => `  etapa ${e.k}: z = ${e.z.toFixed(2)} m · +${e.elementosNuevos} elem · ΣFz ${e.carga.toFixed(1)}`).join("\n");
    return `Caso ${caso.name} = ${pats}\n${et.length} etapas (niveles ${I.niveles.map((z: number) => z.toFixed(1)).join(", ").slice(0, 60)}…)\n${filas}${et.length > 8 ? "\n  …" : ""}` +
      (I.generico ? "\n⚠ modelo paramétrico: cargas por nivel de su nudo" : "") + (I.lineal ? "\n+ parte lineal de la combinación" : "");
  };
  p.info = texto();
  f.addButton({ title: "➕ Crear caso SECCONS (Dead + Super Dead)" }).on("click", () => {
    crearCasoSecuencia(ctx); ctx.alCambiar(); p.info = texto(); f.refresh();
  });
  f.addButton({ title: "▶ Ver secuencia constructiva" }).on("click", () => {
    const caso = ctx.loadCases.val.find((c) => c.type === TIPO_SECUENCIA) ?? (crearCasoSecuencia(ctx), ctx.loadCases.val.find((c) => c.type === TIPO_SECUENCIA));
    (globalThis as any).__hekatanElegirCaso?.(caso.name);
    setTimeout(() => { p.info = texto(); f.refresh(); }, 50);
  });
  f.addButton({ title: "◀ Ver de una vez (mismos patrones)" }).on("click", () => {
    const caso = ctx.loadCases.val.find((c) => c.type === TIPO_SECUENCIA);
    if (!caso) return;
    const nom = `${caso.name}_1vez`;
    if (!ctx.loadCases.val.some((c) => c.name === nom))
      ctx.loadCases.val = [...ctx.loadCases.val, { name: nom, type: "Linear Static", patterns: (caso.patterns ?? []).map((q: any) => ({ ...q })), initialCondition: "Zero" }];
    ctx.alCambiar();
    (globalThis as any).__hekatanElegirCaso?.(nom);
    setTimeout(() => { p.info = texto(); f.refresh(); }, 50);
  });
  f.addBinding(p, "info", { label: "", readonly: true, multiline: true, rows: 9 });
  return { folder: f, refrescar: () => { p.info = texto(); f.refresh(); } };
}
