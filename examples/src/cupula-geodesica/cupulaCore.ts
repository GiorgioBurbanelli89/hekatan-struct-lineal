/**
 * Cúpula geodésica de doble capa — NÚCLEO de cálculo (sin DOM, se usa igual en el
 * navegador, en los tests de Node y para escribir el modelo del oráculo OpenSees).
 *
 * Reconstrucción, a partir de la DESCRIPCIÓN publicada por el Ing. Ruben J. Gonzalez P.
 * («Cúpula geodésica de 145 m en SAP2000»), no de su modelo:
 *   - una cara de cubo proyectada sobre una esfera de R = 88.79 m, flecha 38 m;
 *   - doble capa de 1.5 m, barras articuladas, tubos de aluminio 6061-T6 Ø89…Ø457;
 *   - 4 apoyos (1 nudo o bloque de 6 nudos por esquina);
 *   - sismo E.030 (Perú) por espectro con vectores de Ritz, cortante escalado al 90 % del estático;
 *   - verificación AA-LRFD 2000 simplificada (tracción, pandeo con K = 1).
 *
 * GEOMETRÍA. La cara z = 1 del cubo [−a, a]² se proyecta (gnomónica) sobre la esfera:
 *   P(u, v) = R·(u, v, 1)/√(u² + v² + 1) − (0, 0, R·cos θc),   cos θc = 1/√(2a² + 1) = 1 − f/R.
 * Con a = 1 (cara de cubo EXACTA) la flecha es R(1 − 1/√3) = 37.53 m y la luz entre esquinas
 * opuestas 2R·sin θc = 145.0 m: los 145 m de la publicación son la DIAGONAL. Con f = 38 m la
 * cara se abre un poco (a = 1.0139).
 *
 * DOBLE CAPA (patrón 0, «cuadrado sobre cuadrado desplazado», por defecto): la capa exterior
 * son los (n+1)² nudos de la malla sobre R; la interior, n² nudos en el CENTRO de cada celda
 * sobre R − h; cada nudo interior es la punta de una semi-pirámide (4 diagonales).
 *   barras = 2n(n+1) cordón sup + 2n(n−1) cordón inf + 4n² diagonales = 8n².
 *   n = 34 → 9 248 barras (la publicación dice 9 216 = 8·34² − 32: +0.35 %).
 * Patrón 1 («cuadrado sobre cuadrado» con montantes): capa interior bajo la exterior,
 *   (n+1)² montantes, una diagonal por cara vertical y una diagonal en cada celda de la
 *   capa EXTERIOR (sin ella cada cuadro es un mecanismo) → (n+1)(7n+1) + n².
 *
 * Unidades: kN, m, t, s.  g = 9.80665 m/s².
 */

export const G = 9.80665;

/** Aluminio 6061-T6 (AA, Tabla 3.3-1; Fty/Ftu de la publicación). kN/m² y t/m³. */
export const ALU = {
  E: 68.9e6, nu: 0.33, rho: 2.7,
  Fty: 241e3, Ftu: 290e3, Fcy: 241e3,
};

/** Constantes de pandeo de columnas para temple artificialmente envejecido (T6):
 *  AA Specification for Aluminum Structures 2000, Tabla 3.3-4:
 *    Bc = Fcy·(1 + √(Fcy/2250)),  Dc = (Bc/10)·√(Bc/E),  Cc = 0.41·Bc/Dc   (ksi).
 *  6061-T6: Bc = 39.4 ksi, Dc = 0.246 ksi, Cc = 66 (los valores que trae la tabla del ADM). */
export function constantesPandeo(Fcy_kPa = ALU.Fcy, E_kPa = ALU.E) {
  const KSI = 6894.757;                         // kPa por ksi
  const fcy = Fcy_kPa / KSI, e = E_kPa / KSI;
  const Bc = fcy * (1 + Math.sqrt(fcy / 2250));
  const Dc = (Bc / 10) * Math.sqrt(Bc / e);
  const Cc = 0.41 * Bc / Dc;
  const S1 = (Bc - fcy) / Dc;
  return { Bc: Bc * KSI, Dc: Dc * KSI, Cc, S1 };
}

/** Catálogo de tubos (Ø exterior, espesor) en mm, de Ø89 a Ø457 como en la publicación.
 *  D/t ≤ 33: el pandeo local de la pared (AA 3.4.10, S1 = Rb/t ≈ 33 para 6061-T6) no reduce. */
export const CATALOGO: Array<[number, number]> = [
  [88.9, 3.2], [101.6, 3.6], [114.3, 4.0], [141.3, 4.5], [168.3, 5.6], [219.1, 7.0],
  [273.1, 8.5], [323.9, 10.0], [355.6, 11.0], [406.4, 12.5], [457.0, 14.0],
];

export interface Tubo { D: number; t: number; A: number; I: number; r: number; J: number }
/** Propiedades de un tubo circular (D, t en mm → m, m², m⁴). */
export function tubo(Dmm: number, tmm: number): Tubo {
  const D = Dmm / 1000, t = Math.min(tmm, Dmm / 2) / 1000, d = D - 2 * t;
  const A = (Math.PI / 4) * (D * D - d * d);
  const I = (Math.PI / 64) * (D ** 4 - d ** 4);
  return { D: Dmm, t: tmm, A, I, r: Math.sqrt(I / A), J: 2 * I };
}

export const GRUPOS = ["Cordón exterior", "Cordón interior", "Diagonal", "Montante", "Diagonal de capa"] as const;

export interface ParamsGeo {
  R: number; f: number; n: number; h: number;
  /** 0 = desplazado (semi-pirámides), 1 = cuadrado sobre cuadrado con montantes */
  patron: number;
  /** 0 = gnomónica equidistante (la cara del cubo dividida en partes iguales), 1 = equiangular */
  mapeo: number;
}

export interface Geo {
  nodes: number[][];
  elements: [number, number][];
  grupo: Int8Array;
  nExt: number;
  /** área tributaria de cada nudo de la capa exterior (m², sobre la superficie) */
  areaTrib: Float64Array;
  /** apoyos: 1 nudo por esquina / bloque de 6 nudos por esquina */
  apoyos1: number[];
  apoyos6: number[];
  a: number;          // semilado gnomónico
  luzDiag: number;    // luz entre esquinas opuestas
  luzLado: number;    // cuerda entre esquinas contiguas
}

export function generarCupula(p: ParamsGeo): Geo {
  const n = Math.max(2, Math.round(p.n));
  const R = p.R, h = p.h;
  const cosC = Math.min(0.999, Math.max(0.05, 1 - p.f / R));
  const a = Math.sqrt((1 / (cosC * cosC) - 1) / 2);
  const z0 = R * cosC;
  const alfa = Math.atan(a);
  // coordenada gnomónica del índice k (0..n), o de un medio índice (centros de celda)
  const g = (k: number) => p.mapeo === 1 ? Math.tan(-alfa + 2 * alfa * k / n) : -a + 2 * a * k / n;
  const punto = (u: number, v: number, rad: number) => {
    const s = 1 / Math.sqrt(u * u + v * v + 1);
    return [rad * u * s, rad * v * s, rad * s - z0];
  };
  const nodes: number[][] = [];
  const ext = (i: number, j: number) => i * (n + 1) + j;
  for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) nodes.push(punto(g(i), g(j), R));
  const nExt = nodes.length;
  const elements: [number, number][] = [];
  const grupo: number[] = [];
  const add = (a1: number, b1: number, gr: number) => { elements.push([a1, b1]); grupo.push(gr); };
  // cordones exteriores
  for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) {
    if (i < n) add(ext(i, j), ext(i + 1, j), 0);
    if (j < n) add(ext(i, j), ext(i, j + 1), 0);
  }
  let apoyos1: number[], apoyos6: number[];
  const esquinas: Array<[number, number, number, number]> = [[0, 0, 1, 1], [n, 0, -1, 1], [0, n, 1, -1], [n, n, -1, -1]];
  apoyos1 = esquinas.map(([i, j]) => ext(i, j));
  if (p.patron === 1) {
    const inn = (i: number, j: number) => nExt + i * (n + 1) + j;
    for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) nodes.push(punto(g(i), g(j), R - h));
    for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) {
      if (i < n) add(inn(i, j), inn(i + 1, j), 1);
      if (j < n) add(inn(i, j), inn(i, j + 1), 1);
      add(ext(i, j), inn(i, j), 3);
    }
    // diagonales en las caras verticales, simétricas respecto del centro (tipo Pratt)
    for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) {
      if (i < n) { if (i < n / 2) add(ext(i, j), inn(i + 1, j), 2); else add(ext(i + 1, j), inn(i, j), 2); }
      if (j < n) { if (j < n / 2) add(ext(i, j), inn(i, j + 1), 2); else add(ext(i, j + 1), inn(i, j), 2); }
    }
    // diagonal de capa en cada celda exterior (alternada por cuadrante)
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const q = (i < n / 2) === (j < n / 2);
      if (q) add(ext(i, j), ext(i + 1, j + 1), 4); else add(ext(i + 1, j), ext(i, j + 1), 4);
    }
    apoyos6 = [];
    for (const [i, j, di, dj] of esquinas) apoyos6.push(ext(i, j), ext(i + di, j), ext(i, j + dj), inn(i, j), inn(i + di, j), inn(i, j + dj));
  } else {
    const inn = (i: number, j: number) => nExt + i * n + j;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      // centro de la celda en la coordenada gnomónica (media de los bordes)
      nodes.push(punto((g(i) + g(i + 1)) / 2, (g(j) + g(j + 1)) / 2, R - h));
    }
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      if (i < n - 1) add(inn(i, j), inn(i + 1, j), 1);
      if (j < n - 1) add(inn(i, j), inn(i, j + 1), 1);
    }
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const c = inn(i, j);
      add(c, ext(i, j), 2); add(c, ext(i + 1, j), 2); add(c, ext(i, j + 1), 2); add(c, ext(i + 1, j + 1), 2);
    }
    apoyos6 = [];
    for (const [i, j, di, dj] of esquinas) {
      const ci = i === 0 ? 0 : n - 1, cj = j === 0 ? 0 : n - 1;
      apoyos6.push(ext(i, j), ext(i + di, j), ext(i, j + dj), inn(ci, cj), inn(ci + di, cj), inn(ci, cj + dj));
    }
  }
  // área tributaria de los nudos exteriores: cada celda (2 triángulos) reparte 1/4 a sus esquinas
  const areaTrib = new Float64Array(nExt);
  const tri = (A: number[], B: number[], C: number[]) => {
    const u = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], v = [C[0] - A[0], C[1] - A[1], C[2] - A[2]];
    const c = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    return 0.5 * Math.hypot(c[0], c[1], c[2]);
  };
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const k = [ext(i, j), ext(i + 1, j), ext(i + 1, j + 1), ext(i, j + 1)];
    const A = tri(nodes[k[0]], nodes[k[1]], nodes[k[2]]) + tri(nodes[k[0]], nodes[k[2]], nodes[k[3]]);
    for (const q of k) areaTrib[q] += A / 4;
  }
  const c0 = nodes[ext(0, 0)], c1 = nodes[ext(n, n)], c2 = nodes[ext(n, 0)];
  return {
    nodes, elements, grupo: Int8Array.from(grupo), nExt, areaTrib, apoyos1, apoyos6, a,
    luzDiag: Math.hypot(c1[0] - c0[0], c1[1] - c0[1]), luzLado: Math.hypot(c2[0] - c0[0], c2[1] - c0[1]),
  };
}

// ════════════════════════════════════════════════════════════════════════════
//  Solver de cercha espacial (3 GDL por nudo): K en banda, LDLᵀ, Ritz
// ════════════════════════════════════════════════════════════════════════════

export interface Cercha {
  nodes: number[][];
  elements: [number, number][];
  EA: Float64Array;          // E·A por barra
  apoyos: number[];          // nudos con Ux, Uy, Uz fijos
}

/** Cuthill-McKee inverso sobre el grafo de nudos: banda mínima (≈ 2 filas de la malla). */
export function ordenRCM(nn: number, elements: [number, number][]): Int32Array {
  const ady: number[][] = Array.from({ length: nn }, () => []);
  for (const [i, j] of elements) { ady[i].push(j); ady[j].push(i); }
  const visto = new Uint8Array(nn), orden: number[] = [];
  while (orden.length < nn) {
    // arranque: el nudo sin visitar de MENOR grado (periférico)
    let s0 = -1;
    for (let k = 0; k < nn; k++) if (!visto[k] && (s0 < 0 || ady[k].length < ady[s0].length)) s0 = k;
    visto[s0] = 1; orden.push(s0);
    for (let h = orden.length - 1; h < orden.length; h++) {
      const vec = ady[orden[h]].filter((q) => !visto[q]).sort((a, b) => ady[a].length - ady[b].length);
      for (const q of vec) if (!visto[q]) { visto[q] = 1; orden.push(q); }
    }
  }
  return Int32Array.from(orden.reverse());
}

interface Banda { neq: number; bw: number; Kb: Float64Array; eq: Int32Array; perm: Int32Array }

/** Numera ecuaciones (orden por x creciente: banda ≈ 2 filas de la malla) y arma K en banda. */
function armarK(c: Cercha): Banda {
  const nn = c.nodes.length;
  const fijo = new Uint8Array(nn);
  for (const k of c.apoyos) fijo[k] = 1;
  const perm = ordenRCM(nn, c.elements);
  const eq = new Int32Array(3 * nn).fill(-1);
  let neq = 0;
  for (const k of perm) if (!fijo[k]) for (let d = 0; d < 3; d++) eq[3 * k + d] = neq++;
  let bw = 0;
  for (const [i, j] of c.elements) {
    let lo = Infinity, hi = -1;
    for (const q of [i, j]) for (let d = 0; d < 3; d++) { const e = eq[3 * q + d]; if (e >= 0) { lo = Math.min(lo, e); hi = Math.max(hi, e); } }
    if (hi >= 0) bw = Math.max(bw, hi - lo);
  }
  bw += 1;
  const Kb = new Float64Array(neq * bw);   // Kb[i*bw + (j−i)], j ≥ i
  for (let e = 0; e < c.elements.length; e++) {
    const [i, j] = c.elements[e];
    const A = c.nodes[i], B = c.nodes[j];
    const dx = B[0] - A[0], dy = B[1] - A[1], dz = B[2] - A[2];
    const L = Math.hypot(dx, dy, dz);
    const cs = [dx / L, dy / L, dz / L];
    const k = c.EA[e] / L;
    const g = [eq[3 * i], eq[3 * i + 1], eq[3 * i + 2], eq[3 * j], eq[3 * j + 1], eq[3 * j + 2]];
    for (let p = 0; p < 6; p++) {
      const gp = g[p]; if (gp < 0) continue;
      for (let q = 0; q < 6; q++) {
        const gq = g[q]; if (gq < gp) continue;
        const v = k * cs[p % 3] * cs[q % 3] * ((p < 3) === (q < 3) ? 1 : -1);
        Kb[gp * bw + (gq - gp)] += v;
      }
    }
  }
  return { neq, bw, Kb, eq, perm };
}

/** Factoriza en sitio K = LDLᵀ (banda). Devuelve false si hay pivote ≤ 0 (mecanismo). */
function factorizar(b: Banda): { ok: boolean; peor: number } {
  const { neq, bw, Kb } = b;
  let peor = -1;
  for (let i = 0; i < neq; i++) {
    const di = Kb[i * bw];
    if (!(di > 1e-9 * (Math.abs(Kb[0]) || 1))) { peor = i; return { ok: false, peor }; }
    const fin = Math.min(neq, i + bw);
    for (let j = i + 1; j < fin; j++) {
      const lij = Kb[i * bw + (j - i)];
      if (lij === 0) continue;
      const f = lij / di;
      const rowj = j * bw;
      for (let k = j; k < fin; k++) Kb[rowj + (k - j)] -= f * Kb[i * bw + (k - i)];
    }
    for (let j = i + 1; j < fin; j++) Kb[i * bw + (j - i)] /= di;   // guarda L (ij) = l_ji
  }
  return { ok: true, peor };
}

function resolver(b: Banda, rhs: Float64Array): Float64Array {
  const { neq, bw, Kb } = b;
  const x = Float64Array.from(rhs);
  for (let i = 0; i < neq; i++) {           // L y = b
    const xi = x[i]; if (xi === 0) continue;
    const fin = Math.min(neq, i + bw);
    for (let j = i + 1; j < fin; j++) x[j] -= Kb[i * bw + (j - i)] * xi;
  }
  for (let i = 0; i < neq; i++) x[i] /= Kb[i * bw];
  for (let i = neq - 1; i >= 0; i--) {      // Lᵀ x = y
    const fin = Math.min(neq, i + bw);
    let s = x[i];
    for (let j = i + 1; j < fin; j++) s -= Kb[i * bw + (j - i)] * x[j];
    x[i] = s;
  }
  return x;
}

export interface SolverCercha {
  neq: number; bw: number; ok: boolean;
  /** desplazamientos (3 por nudo, ceros en apoyos) por cargas nodales (3 por nudo) */
  estatico(F: Float64Array): Float64Array;
  axiles(u: Float64Array): Float64Array;
  reacciones(u: Float64Array, F: Float64Array): Map<number, [number, number, number]>;
  /** K·v en el espacio de ecuaciones (para Rayleigh-Ritz) */
  Kv(v: Float64Array): Float64Array;
  eq: Int32Array;
}

export function solverCercha(c: Cercha): SolverCercha {
  const b = armarK(c);
  // copia de K sin factorizar para los productos K·v
  const K0 = Float64Array.from(b.Kb);
  const fac = factorizar(b);
  const nn = c.nodes.length;
  const L = new Float64Array(c.elements.length), cs = new Float64Array(3 * c.elements.length);
  c.elements.forEach(([i, j], e) => {
    const A = c.nodes[i], B = c.nodes[j];
    const dx = B[0] - A[0], dy = B[1] - A[1], dz = B[2] - A[2];
    L[e] = Math.hypot(dx, dy, dz); cs[3 * e] = dx / L[e]; cs[3 * e + 1] = dy / L[e]; cs[3 * e + 2] = dz / L[e];
  });
  const aGlobal = (x: Float64Array) => {
    const u = new Float64Array(3 * nn);
    for (let k = 0; k < 3 * nn; k++) { const e = b.eq[k]; if (e >= 0) u[k] = x[e]; }
    return u;
  };
  const axiles = (u: Float64Array) => {
    const N = new Float64Array(c.elements.length);
    c.elements.forEach(([i, j], e) => {
      let s = 0;
      for (let d = 0; d < 3; d++) s += (u[3 * j + d] - u[3 * i + d]) * cs[3 * e + d];
      N[e] = c.EA[e] / L[e] * s;            // tracción +
    });
    return N;
  };
  return {
    neq: b.neq, bw: b.bw, ok: fac.ok, eq: b.eq,
    estatico(F) {
      const rhs = new Float64Array(b.neq);
      for (let k = 0; k < 3 * nn; k++) { const e = b.eq[k]; if (e >= 0) rhs[e] = F[k]; }
      return aGlobal(resolver(b, rhs));
    },
    axiles,
    reacciones(u, F) {
      const N = axiles(u);
      const R = new Map<number, [number, number, number]>();
      for (const k of c.apoyos) R.set(k, [-F[3 * k], -F[3 * k + 1], -F[3 * k + 2]]);
      c.elements.forEach(([i, j], e) => {
        for (const [q, s] of [[i, 1], [j, -1]] as Array<[number, number]>) {
          const r = R.get(q); if (!r) continue;
          // fuerza que la barra hace sobre el nudo: +N·e en i, −N·e en j; la reacción la equilibra
          for (let d = 0; d < 3; d++) r[d] -= s * N[e] * cs[3 * e + d];
        }
      });
      return R;
    },
    Kv(v) {
      const out = new Float64Array(b.neq);
      const { neq, bw } = b;
      for (let i = 0; i < neq; i++) {
        const fin = Math.min(neq, i + bw);
        out[i] += K0[i * bw] * v[i];
        for (let j = i + 1; j < fin; j++) {
          const k = K0[i * bw + (j - i)]; if (k === 0) continue;
          out[i] += k * v[j]; out[j] += k * v[i];
        }
      }
      return out;
    },
    /** resolución en el espacio de ecuaciones (para Ritz) */
    ...( { _res: (r: Float64Array) => resolver(b, r) } as any),
  } as SolverCercha;
}

/** Autovalores/vectores de una matriz simétrica densa (Jacobi cíclico). */
export function jacobi(Ain: number[][]): { val: number[]; vec: number[][] } {
  const n = Ain.length;
  const A = Ain.map((r) => r.slice());
  const V = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)));
  for (let barrido = 0; barrido < 100; barrido++) {
    let off = 0, diag = 0;
    for (let i = 0; i < n; i++) { diag += A[i][i] * A[i][i]; for (let j = i + 1; j < n; j++) off += A[i][j] * A[i][j]; }
    if (off <= 1e-30 * diag) break;
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) {
      const apq = A[p][q];
      if (Math.abs(apq) < 1e-300) continue;
      const th = (A[q][q] - A[p][p]) / (2 * apq);
      const t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1));
      const cth = 1 / Math.sqrt(t * t + 1), s = t * cth;
      for (let k = 0; k < n; k++) {
        const akp = A[k][p], akq = A[k][q];
        A[k][p] = cth * akp - s * akq; A[k][q] = s * akp + cth * akq;
      }
      for (let k = 0; k < n; k++) {
        const apk = A[p][k], aqk = A[q][k];
        A[p][k] = cth * apk - s * aqk; A[q][k] = s * apk + cth * aqk;
      }
      for (let k = 0; k < n; k++) {
        const vkp = V[k][p], vkq = V[k][q];
        V[k][p] = cth * vkp - s * vkq; V[k][q] = s * vkp + cth * vkq;
      }
    }
  }
  const idx = Array.from({ length: n }, (_, i) => i).sort((i, j) => A[i][i] - A[j][j]);
  return { val: idx.map((i) => A[i][i]), vec: idx.map((i) => V.map((r) => r[i])) };
}

export interface Modos {
  /** ω² ascendentes, periodos y modos (3 por nudo, normalizados a ΦᵀMΦ = 1) */
  w2: number[]; T: number[]; phi: Float64Array[];
  /** factores de participación Γ por dirección (x, y, z) y masa efectiva relativa */
  gamma: number[][]; masaEf: number[][]; masaLibre: number;
}

/**
 * VECTORES DE RITZ dependientes de la carga (Wilson, Yuan y Dickens 1982; «Three-Dimensional
 * Static and Dynamic Analysis of Structures», cap. 14) — lo que usa SAP2000 con «Ritz».
 * Bloque inicial K⁻¹·M·rx, K⁻¹·M·ry (y z si se pide); cada bloque siguiente K⁻¹·M·X_{k−1};
 * M-ortogonalización (Gram-Schmidt 2 veces) y Rayleigh-Ritz: (XᵀKX) z = λ z.
 */
export function modosRitz(s: SolverCercha, masa: Float64Array, nModos: number, dirs: number[] = [0, 1]): Modos {
  const neq = s.neq;
  const res = (s as any)._res as (r: Float64Array) => Float64Array;
  const m = new Float64Array(neq);
  const nn = masa.length;
  for (let k = 0; k < nn; k++) for (let d = 0; d < 3; d++) { const e = s.eq[3 * k + d]; if (e >= 0) m[e] = masa[k]; }
  const X: Float64Array[] = [];
  const mdot = (a: Float64Array, b2: Float64Array) => { let t = 0; for (let i = 0; i < neq; i++) t += a[i] * m[i] * b2[i]; return t; };
  const agregar = (v: Float64Array) => {
    const n0 = Math.sqrt(mdot(v, v));
    for (let pasada = 0; pasada < 2; pasada++)
      for (const x of X) { const c = mdot(x, v); for (let i = 0; i < neq; i++) v[i] -= c * x[i]; }
    const nv = Math.sqrt(mdot(v, v));
    if (!(nv > 1e-8 * n0)) return false;
    for (let i = 0; i < neq; i++) v[i] /= nv;
    X.push(v);
    return true;
  };
  let bloque: Float64Array[] = [];
  for (const d of dirs) {
    const r = new Float64Array(neq);
    for (let k = 0; k < nn; k++) { const e = s.eq[3 * k + d]; if (e >= 0) r[e] = masa[k]; }
    const v = res(r);
    if (agregar(v)) bloque.push(v);
  }
  while (X.length < nModos && bloque.length) {
    const nuevo: Float64Array[] = [];
    for (const x of bloque) {
      if (X.length >= nModos) break;
      const r = new Float64Array(neq);
      for (let i = 0; i < neq; i++) r[i] = m[i] * x[i];
      const v = res(r);
      if (agregar(v)) nuevo.push(v);
    }
    bloque = nuevo;
  }
  const q = X.length;
  const KX = X.map((x) => s.Kv(x));
  const Kr: number[][] = Array.from({ length: q }, () => new Array(q).fill(0));
  for (let i = 0; i < q; i++) for (let j = i; j < q; j++) {
    let t = 0; const a = X[i], b2 = KX[j];
    for (let k = 0; k < neq; k++) t += a[k] * b2[k];
    Kr[i][j] = Kr[j][i] = t;
  }
  const { val, vec } = jacobi(Kr);
  const phi: Float64Array[] = [], w2: number[] = [], T: number[] = [], gamma: number[][] = [], masaEf: number[][] = [];
  let masaLibre = 0;
  for (let k = 0; k < nn; k++) if (s.eq[3 * k] >= 0) masaLibre += masa[k];
  for (let p = 0; p < q; p++) {
    const z = vec[p];
    const ph = new Float64Array(neq);
    for (let i = 0; i < q; i++) { const zi = z[i]; if (zi === 0) continue; const x = X[i]; for (let k = 0; k < neq; k++) ph[k] += zi * x[k]; }
    const full = new Float64Array(3 * nn);
    for (let k = 0; k < 3 * nn; k++) { const e = s.eq[k]; if (e >= 0) full[k] = ph[e]; }
    // signo: componente mayor positiva (estable entre corridas)
    let big = 0; for (let k = 0; k < full.length; k++) if (Math.abs(full[k]) > Math.abs(big)) big = full[k];
    if (big < 0) for (let k = 0; k < full.length; k++) full[k] = -full[k];
    const g3 = [0, 1, 2].map((d) => { let t = 0; for (let k = 0; k < nn; k++) t += masa[k] * full[3 * k + d]; return t; });
    phi.push(full); w2.push(val[p]); T.push(2 * Math.PI / Math.sqrt(Math.max(val[p], 1e-30)));
    gamma.push(g3); masaEf.push(g3.map((gm) => gm * gm / masaLibre));
  }
  return { w2, T, phi, gamma, masaEf, masaLibre };
}

// ════════════════════════════════════════════════════════════════════════════
//  E.030 (Perú, 2018/2019): espectro de pseudo-aceleraciones
// ════════════════════════════════════════════════════════════════════════════
export const E030 = {
  Z: { 1: 0.10, 2: 0.25, 3: 0.35, 4: 0.45 } as Record<number, number>,          // Tabla 1
  // Tabla 3: S por zona (columnas S0..S3); Tabla 4: Tp, TL por suelo
  S: { 4: [0.80, 1.00, 1.05, 1.10], 3: [0.80, 1.00, 1.15, 1.20], 2: [0.80, 1.00, 1.20, 1.40], 1: [0.80, 1.00, 1.60, 2.00] } as Record<number, number[]>,
  Tp: [0.3, 0.4, 0.6, 1.0], TL: [3.0, 2.5, 2.0, 1.6],
};
export interface ParamsE030 { zona: number; suelo: number; U: number; R: number }
export function e030(p: ParamsE030) {
  const Z = E030.Z[p.zona] ?? 0.45, S = (E030.S[p.zona] ?? E030.S[4])[p.suelo] ?? 1, Tp = E030.Tp[p.suelo], TL = E030.TL[p.suelo];
  /** factor de amplificación C (Art. 14) */
  const C = (T: number) => T < Tp ? 2.5 : T < TL ? 2.5 * Tp / T : 2.5 * Tp * TL / (T * T);
  /** Sa = Z·U·C·S/R · g (Art. 29.2.1), m/s² */
  const Sa = (T: number) => Z * p.U * C(T) * S / p.R * G;
  return { Z, S, Tp, TL, U: p.U, R: p.R, C, Sa };
}

/** Coeficiente de correlación CQC (Der Kiureghian, ζ igual en todos los modos). */
export function rhoCQC(wi: number, wj: number, z = 0.05) {
  const r = wj / wi;
  return 8 * z * z * (1 + r) * Math.pow(r, 1.5) / ((1 - r * r) ** 2 + 4 * z * z * r * (1 + r) ** 2);
}

// ════════════════════════════════════════════════════════════════════════════
//  AA-LRFD 2000 (simplificada) por barra
// ════════════════════════════════════════════════════════════════════════════
export const PHI = { y: 0.95, u: 0.85 };
/** Resistencias de diseño (kN) de una barra de longitud L (m), K = 1. */
export function resistencia(tb: Tubo, L: number, K = 1) {
  const A = tb.A;
  // Tracción AA-LRFD 3.4.1: φy·Fty·Ag y φu·Ftu·Ae (Ae = Ag: uniones sin agujeros en la sección neta)
  const Pt = Math.min(PHI.y * ALU.Fty * A, PHI.u * ALU.Ftu * A);
  // Compresión AA-LRFD 3.4.7: S = KL/r; λ = (S/π)√(Fcy/E); φcc = 1 − 0.21λ ≤ 0.95 (λ ≤ 1.2), 0.14λ + 0.58 ≤ 0.95 (λ > 1.2)
  const cp = constantesPandeo();
  const S = K * L / tb.r;
  const lam = (S / Math.PI) * Math.sqrt(ALU.Fcy / ALU.E);
  const phic = Math.min(0.95, lam <= 1.2 ? 1 - 0.21 * lam : 0.14 * lam + 0.58);
  const Fn = S <= cp.S1 ? ALU.Fcy : S <= cp.Cc ? cp.Bc - cp.Dc * S : Math.PI ** 2 * ALU.E / (S * S);
  const Pc = phic * Fn * A;
  return { Pt, Pc, S, lam, phic, Fn };
}

// ════════════════════════════════════════════════════════════════════════════
//  Análisis completo: D, L, Ritz, E.030 CQC escalado, combinaciones, ratios
// ════════════════════════════════════════════════════════════════════════════
export interface ParamsAnalisis extends ParamsE030 {
  qD: number;         // carga muerta adicional (kN/m², sobre la superficie)
  qL: number;         // carga viva de techo (kN/m²)
  nModos: number;
  escala: number;     // 0.9 (irregular) o 0.8 (regular), Art. 29.4.3
}
export interface Resultado {
  geo: Geo; sec: Tubo[]; apoyos: number[];
  L: Float64Array; peso: number; pesoSismico: number;
  uD: Float64Array; ND: Float64Array; NL: Float64Array;
  modos: Modos;
  NE: Float64Array[];                 // axiles sísmicos CQC escalados, por dirección (x, y)
  uE: Float64Array[];
  Vdin: number[]; Vest: number[]; fEsc: number[]; Tdir: number[];
  ratio: Float64Array; combo: Int8Array; Nu: Float64Array;
  ratioMax: number; barraMax: number;
  reacD: Map<number, [number, number, number]>;
  masa: Float64Array; masaPart: number[];
  FD: Float64Array; FL: Float64Array;
  ok: boolean;
}
export const COMBOS = ["1.4D", "1.2D+1.6L", "1.2D+0.5L+Ex", "1.2D+0.5L−Ex", "1.2D+0.5L+Ey", "1.2D+0.5L−Ey", "0.9D+Ex", "0.9D−Ex", "0.9D+Ey", "0.9D−Ey"];

export function analizar(geo: Geo, sec: Tubo[], apoyos: number[], p: ParamsAnalisis): Resultado {
  const { nodes, elements } = geo;
  const nn = nodes.length, ne = elements.length;
  const L = new Float64Array(ne);
  elements.forEach(([i, j], e) => { const A = nodes[i], B = nodes[j]; L[e] = Math.hypot(B[0] - A[0], B[1] - A[1], B[2] - A[2]); });
  const EA = Float64Array.from(sec, (s) => ALU.E * s.A);
  const s = solverCercha({ nodes, elements, EA, apoyos });
  // cargas: peso propio a los nudos (½ por extremo, como la publicación), D y L de superficie en la capa exterior
  const FD = new Float64Array(3 * nn), FL = new Float64Array(3 * nn), masa = new Float64Array(nn);
  let peso = 0;
  elements.forEach(([i, j], e) => {
    const w = ALU.rho * sec[e].A * L[e];        // t
    peso += w;
    masa[i] += w / 2; masa[j] += w / 2;
    FD[3 * i + 2] -= w * G / 2; FD[3 * j + 2] -= w * G / 2;
  });
  for (let k = 0; k < geo.nExt; k++) {
    const A = geo.areaTrib[k];
    FD[3 * k + 2] -= p.qD * A; FL[3 * k + 2] -= p.qL * A;
    masa[k] += (p.qD + 0.25 * p.qL) * A / G;    // P = D + 0.25 L (E.030 Art. 26, categoría B)
  }
  let pesoSismico = 0; for (let k = 0; k < nn; k++) pesoSismico += masa[k] * G;
  const vacio = (): Resultado => ({ geo, sec, apoyos, L, peso, pesoSismico, uD: new Float64Array(3 * nn), ND: new Float64Array(ne), NL: new Float64Array(ne),
    modos: { w2: [], T: [], phi: [], gamma: [], masaEf: [], masaLibre: 0 }, NE: [], uE: [], Vdin: [], Vest: [], fEsc: [], Tdir: [],
    ratio: new Float64Array(ne), combo: new Int8Array(ne), Nu: new Float64Array(ne), ratioMax: NaN, barraMax: -1, reacD: new Map(), masa, masaPart: [], FD, FL, ok: false });
  if (!s.ok) return vacio();
  const uD = s.estatico(FD), ND = s.axiles(uD), NL = s.axiles(s.estatico(FL));
  const reacD = s.reacciones(uD, FD);
  const modos = modosRitz(s, masa, p.nModos, [0, 1]);
  const esp = e030(p);
  const w = modos.w2.map((x) => Math.sqrt(Math.max(x, 1e-30)));
  const nm = w.length;
  const rho: number[][] = Array.from({ length: nm }, (_, i) => Array.from({ length: nm }, (_, j) => rhoCQC(w[i], w[j])));
  const NE: Float64Array[] = [], uE: Float64Array[] = [], Vdin: number[] = [], Vest: number[] = [], fEsc: number[] = [], Tdir: number[] = [];
  for (const d of [0, 1]) {
    // respuesta modal: q = Γ·Sa/ω²
    const qn = modos.gamma.map((g3, k) => g3[d] * esp.Sa(modos.T[k]) / modos.w2[k]);
    const Vn = modos.gamma.map((g3, k) => g3[d] * g3[d] * esp.Sa(modos.T[k]));   // cortante basal modal (kN)
    const cqc = (r: ArrayLike<number>) => { let t = 0; for (let i = 0; i < nm; i++) { if (!r[i]) continue; for (let j = 0; j < nm; j++) t += rho[i][j] * r[i] * r[j]; } return Math.sqrt(Math.max(t, 0)); };
    const vd = cqc(Vn);
    // estático Art. 28.2: V = Z·U·C·S/R·P con T del modo de mayor masa en esa dirección; C/R ≥ 0.11
    let kd = 0; for (let k = 1; k < nm; k++) if (modos.masaEf[k][d] > modos.masaEf[kd][d]) kd = k;
    const T = modos.T[kd] ?? 0;
    const CR = Math.max(esp.C(T) / esp.R, 0.11);
    const ve = esp.Z * esp.U * CR * esp.S * pesoSismico;
    const fe = Math.max(1, p.escala * ve / Math.max(vd, 1e-12));
    // axiles modales y CQC por barra
    const Nm = modos.phi.map((ph, k) => s.axiles(ph.map((x) => x * qn[k]) as unknown as Float64Array));
    const NEd = new Float64Array(ne), uEd = new Float64Array(3 * nn), tmp = new Float64Array(nm);
    for (let e = 0; e < ne; e++) { for (let k = 0; k < nm; k++) tmp[k] = Nm[k][e]; NEd[e] = fe * cqc(tmp); }
    for (let q = 0; q < 3 * nn; q++) { for (let k = 0; k < nm; k++) tmp[k] = modos.phi[k][q] * qn[k]; uEd[q] = fe * cqc(tmp); }
    NE.push(NEd); uE.push(uEd); Vdin.push(vd); Vest.push(ve); fEsc.push(fe); Tdir.push(T);
  }
  // combinaciones y ratios
  const ratio = new Float64Array(ne), combo = new Int8Array(ne), Nu = new Float64Array(ne);
  let ratioMax = 0, barraMax = 0;
  for (let e = 0; e < ne; e++) {
    const r = resistencia(sec[e], L[e]);
    const D = ND[e], Lv = NL[e], Ex = NE[0][e], Ey = NE[1][e];
    const cs = [1.4 * D, 1.2 * D + 1.6 * Lv, 1.2 * D + 0.5 * Lv + Ex, 1.2 * D + 0.5 * Lv - Ex, 1.2 * D + 0.5 * Lv + Ey, 1.2 * D + 0.5 * Lv - Ey,
                0.9 * D + Ex, 0.9 * D - Ex, 0.9 * D + Ey, 0.9 * D - Ey];
    let best = 0, bc = 0;
    cs.forEach((N, k) => { const rr = N >= 0 ? N / r.Pt : -N / r.Pc; if (rr > best) { best = rr; bc = k; } });
    ratio[e] = best; combo[e] = bc; Nu[e] = cs[bc];
    if (best > ratioMax) { ratioMax = best; barraMax = e; }
  }
  const masaPart = [0, 1, 2].map((d) => modos.masaEf.reduce((t, m) => t + m[d], 0));
  return { geo, sec, apoyos, L, peso, pesoSismico, uD, ND, NL, modos, NE, uE, Vdin, Vest, fEsc, Tdir, ratio, combo, Nu, ratioMax, barraMax, reacD, masa, masaPart, FD, FL, ok: true };
}

/**
 * Dimensionado por barra con el catálogo: la sección más liviana que deja el ratio ≤ objetivo,
 * repitiendo el análisis (las fuerzas cambian con la rigidez y con la masa) hasta que ninguna
 * barra cambia o `maxIter`. Las barras nunca bajan de talla entre vueltas (convergencia monótona).
 */
export function dimensionar(geo: Geo, apoyos: number[], p: ParamsAnalisis, objetivo = 0.95, Dmin = 88.9, Dmax = 457, maxIter = 10) {
  const cat = CATALOGO.filter(([D]) => D >= Dmin - 0.05 && D <= Dmax + 0.05).map(([D, t]) => tubo(D, t));
  const ne = geo.elements.length;
  const idx = new Int8Array(ne);                // índice en `cat`
  let res: Resultado | null = null;
  let iter = 0;
  for (; iter < maxIter; iter++) {
    const sec = Array.from(idx, (k) => cat[k]);
    res = analizar(geo, sec, apoyos, p);
    if (!res.ok) break;
    let cambios = 0;
    for (let e = 0; e < ne; e++) {
      const Ns = [1.4 * res.ND[e], 1.2 * res.ND[e] + 1.6 * res.NL[e]];
      const base = 1.2 * res.ND[e] + 0.5 * res.NL[e], b9 = 0.9 * res.ND[e];
      for (const E of [res.NE[0][e], res.NE[1][e]]) Ns.push(base + E, base - E, b9 + E, b9 - E);
      let k = idx[e];
      // las fuerzas de esta vuelta, con la talla que haga falta (sin bajar)
      while (k < cat.length - 1) {
        const r = resistencia(cat[k], res.L[e]);
        const rr = Math.max(...Ns.map((N) => (N >= 0 ? N / r.Pt : -N / r.Pc)));
        if (rr <= objetivo) break;
        k++;
      }
      if (k !== idx[e]) { idx[e] = k; cambios++; }
    }
    if (!cambios) break;
  }
  // si se acabaron las vueltas con cambios, el resultado tiene que ser el de las tallas FINALES
  if (iter === maxIter && res?.ok) res = analizar(geo, Array.from(idx, (k) => cat[k]), apoyos, p);
  return { res: res!, idx, cat, iter: Math.min(iter + 1, maxIter) };
}
