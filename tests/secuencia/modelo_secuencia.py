"""
Secuencia constructiva (Auto Construction Sequence de ETABS) - modelo de prueba y JUEZ independiente.

  Escribe  edificio15_secuencia.heks  (Struct)  y  oraculo_secuencia.json  (rigidez directa 2D propia, numpy).
  Pórtico plano XZ de 15 pisos (h = 3 m) y 2 vanos de 6 m:
     eje A  muro-columna 0.30 x 2.00  (EA muy grande)
     eje B  columna 0.40 x 0.40       (EA chica, el doble de área tributaria)  -> se ACORTA más
     eje C  columna 0.50 x 0.50
  vigas 0.30 x 0.60. Cargas en vigas (frameload): Dead 30, SDL 10, Live 15 kN/m. Nudo de techo B: Dead -50 kN.

  «De una vez»:   K u = F (todo el edificio, toda la carga).
  «Secuencial»:   etapa k = elementos con su nudo MÁS ALTO en el nivel k (columnas del piso k + vigas del nivel k),
                  K_k = pisos 1..k, F_k = cargas de los elementos de la etapa k (+ nodales del nivel k);
                  u = Σ Δu_k (los nudos que aún no existen: 0), esfuerzos de barra = Σ k_e·Δu_k (+ empotramiento
                  de su propia carga en la etapa en que nace). Lineal: nace SIN esfuerzo.
"""
import json, os, sys
import numpy as np

AQUI = os.path.dirname(os.path.abspath(__file__))
E = 25e6                     # kN/m2
NP, H, L = 15, 3.0, 6.0      # pisos, altura, luz
XS = [0.0, 6.0, 12.0]
SEC = {  # nombre: (b, h_en_el_plano) -> A, I33 (en el plano XZ), I22
    "MURO30x200": (0.30, 2.00), "C40x40": (0.40, 0.40), "C50x50": (0.50, 0.50), "V30x60": (0.30, 0.60)}
COLS = ["MURO30x200", "C40x40", "C50x50"]
CARGA = {"Dead": 30.0, "SDL": 10.0, "Live": 15.0}   # kN/m hacia abajo en todas las vigas
# --pp (1-dic-2026): CON PESO PROPIO (selfweight 1, patrón Dead) en TODAS las barras: w = ρ·g·A, ρ = 2.4 t/m³
PP = "--pp" in sys.argv
RHO, G0 = (2.4 if PP else 0.0), 9.80665
SUF = "_pp" if PP else ""
NODAL_DEAD_TECHO = -50.0                             # kN en el nudo de techo del eje B

def props(s):
    b, h = SEC[s]
    return b * h, b * h**3 / 12, h * b**3 / 12      # A, I33 (plano), I22

def nid(k, j): return 100 * k + j + 1               # nivel k (0..15), eje j (0..2)

def modelo():
    nodos = {nid(k, j): (XS[j], 0.0, k * H) for k in range(NP + 1) for j in range(3)}
    barras = []   # (id, ni, nj, sec, tipo)
    for k in range(1, NP + 1):
        for j in range(3): barras.append((1000 + 10 * k + j, nid(k - 1, j), nid(k, j), COLS[j], "col"))
        for j in range(2): barras.append((2000 + 10 * k + j, nid(k, j), nid(k, j + 1), "V30x60", "viga"))
    return nodos, barras

def escribir_heks(nodos, barras, ruta):
    L_ = ["# Secuencia constructiva: portico 15 pisos x 2 vanos (XZ). Muro A, columna B chica, columna C.",
          f"# Generado por tests/secuencia/modelo_secuencia.py{' --pp' if PP else ''} (juez: oraculo_secuencia{SUF}.json)",
          f"selfweight {1 if PP else 0}", "rigidzone off"]
    for n, (x, y, z) in nodos.items(): L_.append(f"node {n} {x:g} {y:g} {z:g}")
    for j in range(3): L_.append(f"support {nid(0, j)} fixed")
    for (i, a, b, s, t) in barras:
        A, I33, I22 = props(s)
        # frame ID nI nJ E A I22 I33 J nu rho   (convencion CSI: token 6 = I22, token 7 = I33)
        L_.append(f"frame {i} {a} {b} {E:g} {A:.6g} {I22:.8g} {I33:.8g} {0.1:g} 0.2 {RHO:g}  # {s}")
    for (i, a, b, s, t) in barras:
        if t != "viga": continue
        for pat, w in CARGA.items():
            L_.append(f"frameload {i} 0 0 {-w:g}" + ("" if pat == "Dead" else f" {pat}"))
    L_.append(f"load {nid(NP, 1)} 0 0 {NODAL_DEAD_TECHO:g} 0 0 0")
    L_.append("# caso de SECUENCIA CONSTRUCTIVA (auto, un piso por etapa) y combinaciones que lo usan")
    L_.append("secuencia SECCONS Dead 1 SDL 1")
    L_.append("combo DEAD_SDL Dead 1 SDL 1")
    L_.append("combo U1 SECCONS 1.2 Live 1.6")
    L_.append("solve")
    open(ruta, "w", encoding="utf-8").write("\n".join(L_) + "\n")

# ---------------- rigidez directa 2D (u_x, u_z, theta), Timoshenko ----------------
NU = 0.2
G = E / (2 * (1 + NU))
def k_local(EA, EI, Lb, GAs):
    """Timoshenko (As = 5/6 A, el defecto de Struct y de ETABS en secciones rectangulares)."""
    k = np.zeros((6, 6))
    ph = 12 * EI / (GAs * Lb**2)
    a = EA / Lb; b = 12 * EI / Lb**3 / (1 + ph); c = 6 * EI / Lb**2 / (1 + ph)
    d = (4 + ph) * EI / Lb / (1 + ph); e = (2 - ph) * EI / Lb / (1 + ph)
    k[np.ix_([0, 3], [0, 3])] = [[a, -a], [-a, a]]
    idx = [1, 2, 4, 5]
    k[np.ix_(idx, idx)] = [[b, -c, -b, -c], [-c, d, c, e], [-b, c, b, c], [-c, e, c, d]]
    return k
# convención local: eje s de i a j; v ⟂ (s girado +90 en el plano x-z hacia +z para una viga en +x); θ_y.
# Para tener la convención de signos explícita se usa el giro θ = -dw/dx (mano derecha alrededor de +y con x->z).
def T_mat(p, q):
    dx, dz = q[0] - p[0], q[2] - p[2]; Lb = np.hypot(dx, dz); c, s = dx / Lb, dz / Lb
    R = np.array([[c, s, 0], [-s, c, 0], [0, 0, 1]])
    T = np.zeros((6, 6)); T[:3, :3] = R; T[3:, 3:] = R
    return T, Lb

def resolver(nodos, barras, activos_b, cargas_barra, nodales, fijos, pp=None):
    """activos_b: ids de barra; cargas_barra: {id: w (kN/m, global z)}; nodales: {nudo: (Fx,Fz,My)}."""
    act_n = sorted({n for (i, a, b, s, t) in barras if i in activos_b for n in (a, b)})
    pos = {n: k for k, n in enumerate(act_n)}
    N = 3 * len(act_n); K = np.zeros((N, N)); F = np.zeros(N)
    fe = {}
    for (i, a, b, s, t) in barras:
        if i not in activos_b: continue
        A, I33, I22 = props(s)
        T, Lb = T_mat(nodos[a], nodos[b])
        kl = k_local(E * A, E * I33, Lb, G * A * 5 / 6)
        kg = T.T @ kl @ T
        dofs = [3 * pos[a] + q for q in range(3)] + [3 * pos[b] + q for q in range(3)]
        K[np.ix_(dofs, dofs)] += kg
        w = cargas_barra.get(i, 0.0)
        wp = (pp or {}).get(i, 0.0)     # peso propio (global z, kN/m), cualquier orientación: viga o columna
        if wp:
            cx = (nodos[b][0] - nodos[a][0]) / Lb
            f0g = np.array([0, wp * Lb / 2, -wp * Lb**2 / 12 * cx, 0, wp * Lb / 2, wp * Lb**2 / 12 * cx])
            fe[i] = fe.get(i, 0) - T @ f0g
            F[dofs] += f0g
        if w:
            # viga horizontal en +x con w global z (negativo = hacia abajo): empotramiento en locales
            f0 = np.array([0, w * Lb / 2, -w * Lb**2 / 12, 0, w * Lb / 2, w * Lb**2 / 12])   # fuerzas equivalentes (local = global aquí)
            fe[i] = fe.get(i, 0) - f0
            F[dofs] += T.T @ f0
    for n, v in nodales.items():
        if n in pos: F[3 * pos[n]:3 * pos[n] + 3] += v
    libres = [d for d in range(N) if act_n[d // 3] not in fijos]
    u = np.zeros(N)
    u[libres] = np.linalg.solve(K[np.ix_(libres, libres)], F[libres])
    U = {n: u[3 * pos[n]:3 * pos[n] + 3] for n in act_n}
    fz = {}
    for (i, a, b, s, t) in barras:
        if i not in activos_b: continue
        A, I33, I22 = props(s)
        T, Lb = T_mat(nodos[a], nodos[b])
        ul = T @ np.concatenate([U[a], U[b]])
        f = k_local(E * A, E * I33, Lb, G * A * 5 / 6) @ ul + fe.get(i, 0)
        fz[i] = f
    return U, fz

def nivel_de(barra, nodos):
    i, a, b, s, t = barra
    return int(round(max(nodos[a][2], nodos[b][2]) / H))

def caso(nodos, barras, factores, secuencial):
    fijos = {nid(0, j) for j in range(3)}
    cb = {}
    for (i, a, b, s, t) in barras:
        if t == "viga": cb[i] = -sum(f * CARGA[p] for p, f in factores.items())
    nod = {nid(NP, 1): np.array([0, factores.get("Dead", 0) * NODAL_DEAD_TECHO, 0])}
    pp = {i: -factores.get("Dead", 0) * RHO * G0 * props(s)[0] for (i, a, b, s, t) in barras} if RHO else {}
    if not secuencial:
        return resolver(nodos, barras, {b[0] for b in barras}, cb, nod, fijos, pp)
    Ut = {n: np.zeros(3) for n in nodos}; Ft = {b[0]: np.zeros(6) for b in barras}
    for k in range(1, NP + 1):
        act = {b[0] for b in barras if nivel_de(b, nodos) <= k}
        nuevas = {b[0] for b in barras if nivel_de(b, nodos) == k}
        cbk = {i: w for i, w in cb.items() if i in nuevas}
        nodk = {n: v for n, v in nod.items() if int(round(nodos[n][2] / H)) == k}
        U, fz = resolver(nodos, barras, act, cbk, nodk, fijos, {i: w for i, w in pp.items() if i in nuevas})
        for n, v in U.items(): Ut[n] += v
        for i, f in fz.items(): Ft[i] += f
    return Ut, Ft

def main():
    nodos, barras = modelo()
    escribir_heks(nodos, barras, os.path.join(AQUI, f"edificio15_secuencia{SUF}.heks"))
    out = {"descripcion": __doc__.strip().splitlines()[0], "nodos": {str(n): v for n, v in nodos.items()},
           "barras": [{"id": i, "ni": a, "nj": b, "sec": s, "tipo": t} for (i, a, b, s, t) in barras], "casos": {}}
    # local: f = [N_i, V_i, M_i, N_j, V_j, M_j] (fuerzas del NUDO sobre la barra, ejes locales, θ = mano derecha +y)
    for nombre, fac, sec in [("DEAD_SDL_unavez", {"Dead": 1, "SDL": 1}, False), ("SECCONS", {"Dead": 1, "SDL": 1}, True),
                             ("Live", {"Live": 1}, False)]:
        U, Fz = caso(nodos, barras, fac, sec)
        out["casos"][nombre] = {"U": {str(n): [float(x) for x in v] for n, v in U.items()},
                                "F": {str(i): [float(x) for x in f] for i, f in Fz.items()}}
    json.dump(out, open(os.path.join(AQUI, f"oraculo_secuencia{SUF}.json"), "w"), indent=1)
    # resumen: momento en el apoyo B (extremo j de la viga A-B) por piso
    print("piso  M_B(una vez)  M_B(secuencial)  [kN·m, extremo j de la viga A-B]   dUz(B-A) una vez")
    for k in range(1, NP + 1):
        i = 2000 + 10 * k
        m1 = out["casos"]["DEAD_SDL_unavez"]["F"][str(i)][5]; m2 = out["casos"]["SECCONS"]["F"][str(i)][5]
        du = out["casos"]["DEAD_SDL_unavez"]["U"][str(nid(k, 1))][1] - out["casos"]["DEAD_SDL_unavez"]["U"][str(nid(k, 0))][1]
        print(f"{k:4d}  {m1:12.4f}  {m2:14.4f}   {du*1000:9.3f} mm")

if __name__ == "__main__":
    main()
