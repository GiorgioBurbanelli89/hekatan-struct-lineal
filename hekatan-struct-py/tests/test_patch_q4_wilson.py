"""Patch test de 4 elementos distorsionados para el Q4 con modos incompatibles de Wilson.

Taylor, Beresford & Wilson (1976): modos derivados con J0 del centro Y escalados por
dJ0/dJ. Sin el factor (hasta el 1-dic-2026 en `_k_membrana`) |R5| = 5.61.
"""
import numpy as np
from hekatan_struct.elements import shell_q4_motor as sq

E, NU = 30000.0, 0.25
P = np.array([[0, 0], [2, 0], [4, 0], [0, 1.4], [2.3, 1.7], [4, 1.6], [0, 3], [2, 3], [4, 3]], float)
EL = [[1, 2, 5, 4], [2, 3, 6, 5], [4, 5, 8, 7], [5, 6, 9, 8]]


def _residuo(kf, campo, nd):
    R = np.zeros(nd)
    for e in EL:
        X = P[np.array(e) - 1]
        U = np.concatenate([campo(*X[i]) for i in range(4)])
        j = e.index(5)
        R += (kf(X) @ U)[nd * j:nd * j + nd]
    return np.linalg.norm(R)


def test_membrana_q4_wilson_pasa_patch_distorsionado():
    r = _residuo(lambda X: sq._k_membrana(X[:, 0], X[:, 1], E, NU, 1.0),
                 lambda x, y: [1e-3 * (2 * x + y), 1e-3 * (x + 3 * y)], 2)
    assert r < 1e-10


def test_flexion_mitc4_wilson_pasa_patch_distorsionado(monkeypatch):
    monkeypatch.setattr(sq, "BENDING_MODOS_INCOMPATIBLES", True)
    def campo(x, y):
        return [1e-3 * (x * x + x * y + y * y) / 2, 1e-3 * (2 * x + y) / 2, 1e-3 * (x + 2 * y) / 2]
    for t in (0.05, 1.0):
        assert _residuo(lambda X: sq._k_flexion(X[:, 0], X[:, 1], E, NU, t), campo, 3) < 1e-10
