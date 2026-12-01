/**
 * CAMPOS NUMÉRICOS que no tropiezan (Fase 1 de dibujo, 1-dic-2026).
 *
 * Medido en la auditoría (registros/2026-12-01_struct_ux_dibujo_plan.md): clic en un campo + escribir
 * CONCATENABA (6.0 → «6.05», 4 → «420» pisos), sin aviso. En ETABS, Revit y AutoCAD, entrar en un campo
 * deja el valor SELECCIONADO: lo que se escribe lo reemplaza. Aquí igual, en todos los formularios
 * (Tweakpane de plantillas y propiedades, Rejilla, cotas, niveles):
 *   · al enfocar (clic, toque o Tab) se selecciona todo;
 *   · Tab / Mayús+Tab = siguiente / anterior campo del mismo formulario;
 *   · Enter dentro de un formulario con botón `data-hk-aceptar` = pulsarlo (Crear / Aplicar).
 * La línea de órdenes y la entrada dinámica NO entran: ahí se teclea una orden, no un dato.
 */
const NO = new Set(["hk3-cmd-input", "hk-dyn-input", "hk3-dyn-input"]);
// valor «de número»: cifras, signo, punto/coma, separadores y las formas «4x6», «3@5», «1e-3»
const PARECE_NUMERO = /^[\s\d.,;+\-x*@eE]*$/;

const esCampo = (t: EventTarget | null): t is HTMLInputElement => {
  if (!(t instanceof HTMLInputElement)) return false;
  if (NO.has(t.id) || t.readOnly || t.disabled) return false;
  if (t.type !== "text" && t.type !== "number" && t.type !== "") return false;
  return PARECE_NUMERO.test(t.value ?? "");
};

export function instalarCamposNumericos(): void {
  if ((window as any).__hkCamposNumericos) return;
  (window as any).__hkCamposNumericos = true;
  let recien: HTMLInputElement | null = null;
  const seleccionar = (i: HTMLInputElement) => { try { i.select(); } catch { /* type=number en algunos navegadores */ } };
  document.addEventListener("focusin", (e) => {
    const t = e.target; if (!esCampo(t)) return;
    recien = t; seleccionar(t); setTimeout(() => { if (document.activeElement === t) seleccionar(t); }, 0);
  }, true);
  // el mouseup/pointerup del MISMO clic que dio el foco deshacía la selección (pone el cursor): se anula una vez
  const soltar = (e: Event) => { if (recien && e.target === recien) { e.preventDefault(); seleccionar(recien); } recien = null; };
  document.addEventListener("mouseup", soltar, true);
  document.addEventListener("touchend", (e) => { const t = recien; if (t && e.target === t) setTimeout(() => seleccionar(t), 0); recien = null; }, true);

  document.addEventListener("keydown", (e) => {
    const t = e.target; if (!(t instanceof HTMLInputElement) || NO.has(t.id)) return;
    const form = t.closest("[data-hk-form]") as HTMLElement | null;
    if (!form) return;
    if (e.key === "Tab") {
      const L = [...form.querySelectorAll<HTMLElement>("input:not([type=hidden]):not([disabled]), select")]
        .filter((x) => x.offsetParent !== null);
      const k = L.indexOf(t); if (k < 0) return;
      e.preventDefault(); e.stopPropagation();
      const sig = L[(k + (e.shiftKey ? -1 : 1) + L.length) % L.length]; sig.focus();
      if (sig instanceof HTMLInputElement) seleccionar(sig);
    } else if (e.key === "Enter") {
      const b = form.querySelector<HTMLButtonElement>("[data-hk-aceptar]");
      if (!b) return;
      e.preventDefault(); e.stopPropagation();
      t.dispatchEvent(new Event("change", { bubbles: true }));
      b.click();
    }
  }, true);
}
