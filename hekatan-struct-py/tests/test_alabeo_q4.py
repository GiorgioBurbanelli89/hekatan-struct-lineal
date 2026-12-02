"""Enlace rigido de ALABEO del Q4 (2-dic-2026), espejo de tests/casos/alabeo_viga_torcida.mjs.

Viga torcida de MacNeal-Harder (1985) 12x2: sin el enlace -72 % (Z) / -64 % (Y); con el, <= 1 %.
Y los 6 modos rigidos de un Q4 muy alabeado (h = 0.18) en el nucleo de la K.
"""
import math

import numpy as np
import pytest

from hekatan_struct.data_model import ElementInputs, NodeInputs
from hekatan_struct.solver import _shell_k_global, deform


def _torcida(nl, nw, carga, pf, warp=True):
    L, w, t, E, nu = 12.0, 1.1, 0.32, 29.0e6, 0.22
    idx = lambda i, j: i * (nw + 1) + j
    nodes = []
    for i in range(nl + 1):
        x = L * i / nl
        ph = math.pi / 2 * x / L
        for j in range(nw + 1):
            s = -w / 2 + w * j / nw
            nodes.append([x, s * math.cos(ph), s * math.sin(ph)])
    quads = [[idx(i, j), idx(i + 1, j), idx(i + 1, j + 1), idx(i, j + 1)] for i in range(nl) for j in range(nw)]
    k = 2 if carga == "z" else 1
    sup = {idx(0, j): [True] * 6 for j in range(nw + 1)}
    loads = {}
    for j in range(nw + 1):
        f = [0.0] * 6
        f[k] = (1.0 / nw) * (0.5 if j in (0, nw) else 1.0)
        loads[idx(nl, j)] = f
    ne = len(quads)
    ei = ElementInputs(elasticities={i: E for i in range(ne)}, poissons_ratios={i: nu for i in range(ne)},
                       thicknesses={i: t for i in range(ne)}, plate_formulations={i: pf for i in range(ne)})
    ei.shell_warp = warp
    out = deform(nodes, quads, NodeInputs(supports=sup, loads=loads), ei)
    return out.deformations[idx(nl, nw // 2)][k]


@pytest.mark.parametrize("carga,ref", [("z", 5.424e-3), ("y", 1.754e-3)])
def test_viga_torcida_12x2_thick(carga, ref):
    u = _torcida(12, 2, carga, 0)
    assert abs(u / ref - 1) <= 0.01
    u0 = _torcida(12, 2, carga, 0, warp=False)        # el motor de antes: bloqueado
    assert u0 / ref < 0.5


def test_modos_rigidos_q4_alabeado():
    nodes = [[0, 0, 0], [2, 0, 0.3], [2.2, 1.5, -0.2], [-0.1, 1.4, 0.25]]
    ei = ElementInputs(elasticities={0: 2e8}, poissons_ratios={0: 0.3}, thicknesses={0: 0.05}, plate_formulations={0: 0})
    K = _shell_k_global(nodes, [0, 1, 2, 3], ei, 0)
    c = np.mean(nodes, axis=0)
    for k in range(6):
        u = np.zeros(24)
        for i, p in enumerate(nodes):
            if k < 3:
                u[6 * i + k] = 1
            else:
                wv = np.zeros(3); wv[k - 3] = 1
                u[6 * i:6 * i + 3] = np.cross(wv, np.asarray(p) - c)
                u[6 * i + 3:6 * i + 6] = wv
        assert np.linalg.norm(K @ u) / np.abs(K).max() < 1e-10
