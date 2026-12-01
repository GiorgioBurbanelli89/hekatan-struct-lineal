// SOLO para pruebas (1-dic-2026): el mismo vite.config.ts sin HMR ni recarga en :4601 — otra sesión edita el repo a la vez
// y cada guardado recargaba la página en medio de una prueba de toques.
import base from "./vite.config";
const b: any = typeof base === "function" ? (base as any)({ command: "serve", mode: "development" }) : base;
export default { ...b, server: { ...(b.server ?? {}), port: 4601, hmr: false, watch: null } };
