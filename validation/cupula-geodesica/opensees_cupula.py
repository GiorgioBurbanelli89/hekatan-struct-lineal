"""Oráculo OpenSees de la cúpula geodésica (mismo modelo nudo a nudo que Hekatan Struct).

Lee el JSON que escribe tests/casos/cupula_geodesica.mjs (nudos, barras, E·A, apoyos, cargas D, masas)
y resuelve en OpenSees (openseespy): `truss` lineal 3D (ndm 3, ndf 3), estático lineal de D y
autovalores (los N primeros modos). Escribe el JSON de salida: u por nudo, N por barra, periodos.

  python validation/cupula-geodesica/opensees_cupula.py entrada.json salida.json [nModos]
"""
import json, sys, math
import openseespy.opensees as ops

ent, sal = sys.argv[1], sys.argv[2]
nmodos = int(sys.argv[3]) if len(sys.argv) > 3 else 12
m = json.load(open(ent))
ops.wipe()
ops.model("basic", "-ndm", 3, "-ndf", 3)
for k, (x, y, z) in enumerate(m["nodes"]):
    ops.node(k + 1, x, y, z)
for k in m["apoyos"]:
    ops.fix(k + 1, 1, 1, 1)
ops.uniaxialMaterial("Elastic", 1, 1.0)    # E = 1: el área lleva E·A
for e, (i, j) in enumerate(m["elements"]):
    ops.element("Truss", e + 1, i + 1, j + 1, m["EA"][e], 1)
for k, mk in enumerate(m["masa"]):
    if mk > 0 and k not in set(m["apoyos"]):
        ops.mass(k + 1, mk, mk, mk)
ops.timeSeries("Constant", 1)
ops.pattern("Plain", 1, 1)
F = m["FD"]
for k in range(len(m["nodes"])):
    f = F[3 * k:3 * k + 3]
    if any(abs(v) > 0 for v in f):
        ops.load(k + 1, *f)
ops.system("UmfPack")
ops.numberer("RCM")
ops.constraints("Plain")
ops.integrator("LoadControl", 1.0)
ops.algorithm("Linear")
ops.analysis("Static")
ops.analyze(1)
u = [ops.nodeDisp(k + 1) for k in range(len(m["nodes"]))]
N = [ops.basicForce(e + 1)[0] for e in range(len(m["elements"]))]
ops.wipeAnalysis()
lam = ops.eigen("-genBandArpack", nmodos)
T = [2 * math.pi / math.sqrt(l) for l in lam]
json.dump({"u": u, "N": N, "T": T}, open(sal, "w"))
print("OpenSees: T1..3", [round(t, 6) for t in T[:3]])
