"""
ETABS 22 por OAPI: viga_fl_release.heks nudo a nudo (frameload sobre barras con RELEASE). 1-dic-2026.
   V30x60 (T3 = 0.60, T2 = 0.30), E = 2.5e7, nu = 0.2, sin peso propio, sin brazos, L = 6.
   Dead: 10 kN/m en -Z (barras 1-5) y 5 kN/m en +Y (barra 6); Live: 8 kN/m en -Z (barra 7).
Escribe tests/datos/carga_barra_release_etabs.json y tests/datos/carga_barra_release.e2k (el $et del modelo) (estaciones x/L con M3, V2, M2, V3 de ETABS por caso).
Abre ETABS oculto y lo CIERRA al final (solo si lo abrió él).
Uso:  python tests/carga_barra_release/etabs_carga_release.py
"""
import json, os, sys
AQUI = os.path.dirname(os.path.abspath(__file__))
RAIZ = os.path.abspath(os.path.join(AQUI, "..", "..", ".."))
sys.path.insert(0, os.path.join(RAIZ, "galpon-bodega-electoral")); sys.path.insert(0, os.path.join(AQUI, "..", "secuencia"))
from etabs_api import llamar, recorta
import etabs_secuencia as ES

E_, NU, Z = 2.5e7, 0.2, 3.0
Y = {1: 0, 2: 5, 3: 10, 4: 15, 5: 20, 6: 25, 7: 30, 8: 35}
F, T = False, True
# releases (U1 U2 U3 R1 R2 R3) de I y de J
REL = {1: ([F] * 6, [F] * 4 + [T, T]), 2: ([F] * 4 + [T, T], [F] * 6), 3: ([F] * 4 + [T, T], [F] * 4 + [T, T]),
       4: ([F] * 6, [F] * 4 + [T, F]), 5: ([F] * 6, [F] * 5 + [T]), 6: ([F] * 6, [F] * 4 + [T, F]), 7: ([F] * 6, [F] * 4 + [T, T]), 8: ([F] * 6, [F] * 4 + [T, T])}
# (patrón, Dir global, x0/L, x1/L, valor0, valor1): Dir 6 = Z, 5 = Y. Barra 8: TRAPECIAL PARCIAL (solo por el e2k)
CARGA = {1: ("Dead", 6, 0, 1, -10, -10), 2: ("Dead", 6, 0, 1, -10, -10), 3: ("Dead", 6, 0, 1, -10, -10),
         4: ("Dead", 6, 0, 1, -10, -10), 5: ("Dead", 6, 0, 1, -10, -10), 6: ("Dead", 5, 0, 1, 5, 5),
         7: ("Live", 6, 0, 1, -8, -8), 8: ("Dead", 6, 0.2, 0.8, 0, -12)}

def modelo(obj):
    import comtypes.gen.ETABSv1 as E
    sm = obj.SapModel
    sm.InitializeNewModel(6)
    sm.File.NewGridOnly(1, Z, Z, 2, 2, 6.0, 6.0)
    sm.PropMaterial.SetMaterial("C25", 2)
    sm.PropMaterial.SetMPIsotropic("C25", E_, NU, 1e-5)
    sm.PropMaterial.SetWeightAndMass("C25", 1, 0.0)
    sm.PropFrame.SetRectangle("V30x60", "C25", 0.60, 0.30)
    pats = [str(x) for x in sm.LoadPatterns.GetNameList()[1]]
    if "Dead" not in pats: sm.LoadPatterns.Add("Dead", 1, 0.0, True)
    sm.LoadPatterns.SetSelfWTMultiplier("Dead", 0.0)
    if "Live" not in pats: sm.LoadPatterns.Add("Live", 3, 0.0, True)
    fn, pn = {}, {}
    for b, y in Y.items():
        a = sm.PointObj.AddCartesian(0, y, Z, "", f"A{b}")[0]; c = sm.PointObj.AddCartesian(6, y, Z, "", f"B{b}")[0]
        for p in (a, c): sm.PointObj.SetRestraint(p, [True] * 6)
        pn[b] = (a, c)
        fn[b] = sm.FrameObj.AddByPoint(a, c, "", "V30x60", f"F{b}")[0]
        sm.FrameObj.SetEndLengthOffset(fn[b], False, 0.0, 0.0, 0.0)
        sm.FrameObj.SetOutputStations(fn[b], 2, 0.0, 8, False, False)
        ri, rj = REL[b]
        print("release", b, sm.FrameObj.SetReleases(fn[b], ri, rj, [0.0] * 6, [0.0] * 6))
        pat, d, x0, x1, v0, v1 = CARGA[b]
        print("carga", b, sm.FrameObj.SetLoadDistributed(fn[b], pat, 1, d, x0, x1, v0, v1, "Global", True, True))
    ruta = os.path.join(AQUI, "etabs"); os.makedirs(ruta, exist_ok=True)
    sm.File.Save(os.path.join(ruta, "viga_fl_release.edb"))
    # el $et que ETABS escribe al guardar ES el e2k del modelo: para probar el importador (LINELOAD UNIFF/TRAPF + RELEASE)
    import shutil
    et = os.path.join(ruta, "viga_fl_release.$et")
    if os.path.exists(et): shutil.copy(et, os.path.join(RAIZ, "hekatan-struct", "tests", "datos", "carga_barra_release.e2k"))
    for c in [str(x) for x in sm.LoadCases.GetNameList()[1]]: sm.Analyze.SetRunCaseFlag(c, c in ("Dead", "Live"))
    print("run", sm.Analyze.RunAnalysis())
    R = sm.Results
    out = {"programa": "ETABS 22 (OAPI)", "casos": {}}
    for caso in ("Dead", "Live"):
        R.Setup.DeselectAllCasesAndCombosForOutput(); R.Setup.SetCaseSelectedForOutput(caso)
        oc = out["casos"][caso] = {"barras": {}, "reacciones": {}}
        for b in Y:
            f = recorta(llamar(E.cAnalysisResults, R, "FrameForce", fn[b], 0))
            est = {}
            for q in range(f["NumberResults"]):
                x = round(f["ObjSta"][q] / 6.0, 6)
                est.setdefault(x, {"x": x, "M3": f["M3"][q], "V2": f["V2"][q], "M2": f["M2"][q], "V3": f["V3"][q]})
            oc["barras"][str(b)] = sorted(est.values(), key=lambda s: s["x"])
            for lado, p in zip("ij", pn[b]):
                r = recorta(llamar(E.cAnalysisResults, R, "JointReact", p, 0))
                oc["reacciones"][f"{b}{lado}"] = {k: r[k][0] for k in ("F1", "F2", "F3", "M1", "M2", "M3")}
    json.dump(out, open(os.path.join(RAIZ, "hekatan-struct", "tests", "datos", "carga_barra_release_etabs.json"), "w"), indent=1)
    for caso, oc in out["casos"].items():
        print(caso, {k: [(s["x"], round(s["M3"], 4), round(s["M2"], 4)) for s in v if s["x"] in (0, 0.5, 1)] for k, v in oc["barras"].items()})

if __name__ == "__main__":
    obj, nuevo = ES.arrancar()
    if not nuevo:
        raise SystemExit("Hay un ETABS abierto (de otro): no lo toco. Ciérralo y vuelve a correr.")
    try:
        modelo(obj)
    finally:
        try: obj.ApplicationExit(False)
        except Exception as e: print("exit", e)
