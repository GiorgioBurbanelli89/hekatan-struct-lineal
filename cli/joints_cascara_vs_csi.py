"""Fuerzas de cascara ELEMENTO a ELEMENTO y JOINT a JOINT: Hekatan contra el JSON de plantillas_etabs.py / plantillas_sap2000.py.
   python cli/joints_cascara_vs_csi.py REF.json HEK.json [salida.txt]
   REF  = JSON del programa CSI (claves puntos, areas, shells)   HEK = volcado de cli/_dump_joints_art.mjs
   Error de cada joint sobre el maximo |ref| de su familia (muros / losas). Ordenado por desviacion."""
import json, sys, collections
ref = json.load(open(sys.argv[1])); hek = json.load(open(sys.argv[2])); out = open(sys.argv[3], "w", encoding="utf-8") if len(sys.argv) > 3 else None
def pr(*a):
    s = " ".join(str(x) for x in a); print(s); out and out.write(s + "\n")
if not ref.get("shells"): raise SystemExit("el JSON de referencia no trae 'shells': " + str(ref.get("shells_error")))
key = lambda c: tuple(round(x, 3) for x in c)
P = {p["n"]: key((p["x"], p["y"], p["z"])) for p in ref["puntos"]}
E = {}
for a in ref["areas"]:
    rows = ref["shells"].get(a["n"])
    if rows: E[frozenset(P[n] for n in a["pts"])] = {P[r[0]]: r[1:] for r in rows}
N = hek["nodes"]; COLS = {"F11": 0, "F22": 1, "F12": 2, "M11": 3, "M22": 4, "M12": 5}
H = {k: dict(hek[k.lower()]) for k in COLS if hek.get(k.lower())}; COL = {k: COLS[k] for k in H}
R = []; sin = 0
for e in hek["els"]:
    i, ns = e[0], e[1:]; cs = [key(N[n]) for n in ns]; r = E.get(frozenset(cs))
    if not r: sin += 1; continue
    fam = "muro" if len({c[2] for c in cs}) > 1 else "losa"
    for k, c in enumerate(cs):
        for nom in COL: R.append((nom, fam, i, c, H[nom][i][k], r[c][COL[nom]]))
pr("elementos sin pareja:", sin, " filas:", len(R))
for nom in COL:
    for fam in ("muro", "losa"):
        S = [r for r in R if r[0] == nom and r[1] == fam]
        if not S: continue
        mx = max(abs(r[5]) for r in S)
        S.sort(key=lambda r: -abs(r[4] - r[5]))
        den = sum(abs(r[4] - r[5]) / mx < 5e-4 for r in S)
        el = collections.defaultdict(list)
        for r in S: el[r[2]].append(r)
        med = sorted(abs(sum(x[4] - x[5] for x in v)) / 4 / mx * 100 for v in el.values())
        pr(f"\n{nom} {fam}: max|ref| {mx:.6g}  min/max ref {min(r[5] for r in S):.6g} / {max(r[5] for r in S):.6g}  hek {min(r[4] for r in S):.6g} / {max(r[4] for r in S):.6g}")
        pr(f"   dentro de 0.05 %: {den}/{len(S)}   peor joint {abs(S[0][4]-S[0][5])/mx*100:.4f} %   media por elemento: mediana {med[len(med)//2]:.4f} %  peor {med[-1]:.4f} %")
        for r in S[:8]: pr(f"   elem {r[2]:5d} joint {r[3]}  Hek {r[4]:.6g}  ref {r[5]:.6g}  {abs(r[4]-r[5])/mx*100:.4f} %")
