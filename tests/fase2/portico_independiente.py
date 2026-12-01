"""Juez INDEPENDIENTE de la edición «mover la columna C 1 m» (Fase 2, 1-dic-2026).

Pórtico plano XZ escrito A MANO (no se lee la geometría de Struct): ejes x = 0, 5, 10|11, 15; niveles z = 0, 3, 6;
columnas 0.40×0.40, vigas 0.30×0.50, E = 25 GPa, ν = 0.2, q = 10 kN/m hacia abajo en las 6 vigas, bases empotradas.
Rigidez directa 2D (u, w, θy por nudo), Euler-Bernoulli y Timoshenko (As = 5/6·A). Se compara con lo que resolvió Struct
tras editar en la interfaz (fem_struct.json de verificar_fem.mjs): reacciones en las bases y momentos de extremo de vigas.
"""
import json, sys
import numpy as np

E, nu = 25e6, 0.2
G = E / (2 * (1 + nu))

def resolver(xs, zs, q=10.0, I_viga=None, timo=False):
    nod = [(x, z) for x in xs for z in zs]
    idx = {p: i for i, p in enumerate(nod)}
    els = []
    for x in xs:
        for z0, z1 in zip(zs[:-1], zs[1:]):
            els.append((idx[(x, z0)], idx[(x, z1)], 0.4 * 0.4, 0.4 ** 4 / 12, 0.0))
    for z in zs[1:]:
        for x0, x1 in zip(xs[:-1], xs[1:]):
            els.append((idx[(x0, z)], idx[(x1, z)], 0.3 * 0.5, I_viga, q))
    n = len(nod); K = np.zeros((3 * n, 3 * n)); F = np.zeros(3 * n); locales = []
    for a, b, A, I, w in els:
        (xa, za), (xb, zb) = nod[a], nod[b]
        L = np.hypot(xb - xa, zb - za); c, s = (xb - xa) / L, (zb - za) / L
        phi = 12 * E * I / (G * (5 / 6) * A * L ** 2) if timo else 0.0
        k1 = E * A / L; k = E * I / (L ** 3 * (1 + phi))
        kl = np.array([[k1, 0, 0, -k1, 0, 0],
                       [0, 12 * k, 6 * L * k, 0, -12 * k, 6 * L * k],
                       [0, 6 * L * k, (4 + phi) * L * L * k, 0, -6 * L * k, (2 - phi) * L * L * k],
                       [-k1, 0, 0, k1, 0, 0],
                       [0, -12 * k, -6 * L * k, 0, 12 * k, -6 * L * k],
                       [0, 6 * L * k, (2 - phi) * L * L * k, 0, -6 * L * k, (4 + phi) * L * L * k]])
        T = np.zeros((6, 6)); R = np.array([[c, s, 0], [-s, c, 0], [0, 0, 1]]); T[:3, :3] = R; T[3:, 3:] = R
        # empotramiento de la carga q (local, perpendicular, hacia -z en la viga horizontal)
        fe = np.array([0, -w * L / 2, -w * L * L / 12, 0, -w * L / 2, w * L * L / 12])
        d = [3 * a, 3 * a + 1, 3 * a + 2, 3 * b, 3 * b + 1, 3 * b + 2]
        K[np.ix_(d, d)] += T.T @ kl @ T; F[d] += T.T @ fe
        locales.append((a, b, kl, T, fe, d))
    fijos = [3 * i + j for i, (x, z) in enumerate(nod) if z == 0 for j in range(3)]
    libres = [i for i in range(3 * n) if i not in fijos]
    u = np.zeros(3 * n); u[libres] = np.linalg.solve(K[np.ix_(libres, libres)], F[libres])
    Rr = K @ u - F
    reac = {nod[i]: Rr[3 * i:3 * i + 3] for i in range(n) if nod[i][1] == 0}
    mom = {}
    for a, b, kl, T, fe, d in locales:
        f = kl @ T @ u[d] - fe            # fuerzas de extremo en ejes locales
        mom[(nod[a], nod[b])] = (f[2], f[5])
    return nod, u, reac, mom

def comparar(etq, xs, js):
    P = js["nodes"]; R = js["reactions"]
    print(f"\n== {etq}: ejes x = {xs}")
    print(" Struct nudos x:", sorted({round(p[0], 4) for p in P}))
    for nombre, Iv, timo in [("viga I=b·h³/12, Euler-Bernoulli", 0.3 * 0.5 ** 3 / 12, False), ("viga I=b·h³/12, Timoshenko", 0.3 * 0.5 ** 3 / 12, True),
                             ("viga I=h·b³/12, Euler-Bernoulli", 0.5 * 0.3 ** 3 / 12, False), ("viga I=h·b³/12, Timoshenko", 0.5 * 0.3 ** 3 / 12, True)]:
        nod, u, reac, mom = resolver(xs, [0, 3, 6], 10.0, Iv, timo)
        err = 0; filas = []
        for (x, z), r in reac.items():
            i = min(range(len(P)), key=lambda k: abs(P[k][0] - x) + abs(P[k][2] - z))
            rs = R[str(i)]
            hk = np.array([rs[0], rs[2], rs[4]])
            # Struct: My con el giro sobre +Y global; aquí θ positivo de x hacia z → My = −M
            ind = np.array([r[0], r[1], -r[2]])
            e = np.abs(hk - ind).max() / max(1e-9, np.abs(ind).max()); err = max(err, e)
            filas.append(f"   base x={x:>4}: Struct Fx {hk[0]:9.4f} Fz {hk[1]:9.4f} My {hk[2]:9.4f} | indep. Fx {ind[0]:9.4f} Fz {ind[1]:9.4f} My {ind[2]:9.4f} | {100*e:.4f} %")
        print(f" [{nombre}] peor diferencia en reacciones: {100*err:.4f} %")
        if err < 1e-3:
            print("\n".join(filas))
            # momentos de extremo de TODAS las barras: Struct (bendingsY / bendingsZ, f = k·u del extremo) contra el independiente
            el = js["elements"]; peor = 0; muestra = []
            for (pa, pb), (mi, mj) in mom.items():
                ia = min(range(len(P)), key=lambda k: abs(P[k][0] - pa[0]) + abs(P[k][2] - pa[1]))
                ib = min(range(len(P)), key=lambda k: abs(P[k][0] - pb[0]) + abs(P[k][2] - pb[1]))
                ei = next(k for k, q in enumerate(el) if sorted(q) == sorted([ia, ib]))
                cand = [js["My"][str(ei)], js["Mz"][str(ei)]]
                mejor = min((max(abs(abs(c[0]) - abs(mi)), abs(abs(c[1]) - abs(mj))), k) for k, c in enumerate(cand))
                peor = max(peor, mejor[0] / max(1e-9, abs(mi), abs(mj)))
                if pa[1] == pb[1] == 3: muestra.append(f"[{pa[0]}-{pb[0]}] {mi:8.3f} {mj:8.3f} | Struct {cand[mejor[1]][0]:8.3f} {cand[mejor[1]][1]:8.3f}")
            print(f"   momentos de extremo, {len(mom)} barras: peor diferencia {100*peor:.4f} %")
            print("   vigas z=3 (kN·m, indep. | Struct):")
            for t in muestra: print("     " + t)
    return

if __name__ == "__main__":
    js = json.load(open(sys.argv[1], encoding="utf-8"))
    comparar("ANTES (luces 5-5-5)", [0, 5, 10, 15], js["antes"])
    comparar("DESPUÉS de mover la columna C 1 m (luces 5-6-4)", [0, 5, 11, 15], js["despues"])
