"""
ETABS 22 por OAPI: el modelo mínimo de PESO PROPIO (viga_pp.heks) nudo a nudo y, a continuación, el pórtico de 15 pisos
CON peso propio (tests/secuencia/etabs_secuencia.py --pp: de una vez y staged construction por pisos). 1-dic-2026.
   V30x60 (T3 = 0.60, T2 = 0.30), E = 2.5e7, ν = 0.2, γ = 2.4·9.80665 kN/m³, patrón Dead con self weight 1, sin brazos.
Escribe tests/datos/peso_propio_etabs.json (estaciones x/L con M3 y V2 del diagrama de ETABS, reacciones) y
tests/datos/secuencia_etabs_pp.json. Abre ETABS oculto y lo CIERRA al final.
Uso:  python tests/peso_propio/etabs_peso_propio.py
"""
import json, os, sys, time
AQUI = os.path.dirname(os.path.abspath(__file__))
SEC = os.path.join(AQUI, "..", "secuencia")
RAIZ = os.path.abspath(os.path.join(AQUI, "..", "..", ".."))
sys.argv = [sys.argv[0], "--pp"]          # el módulo del pórtico lee --pp al importarse
sys.path.insert(0, os.path.join(RAIZ, "galpon-bodega-electoral")); sys.path.insert(0, SEC)
from etabs_api import llamar, recorta
import etabs_secuencia as ES

E_, NU, GAMMA, Z = 2.5e7, 0.2, 2.4 * 9.80665, 3.0
NODOS = {1: (0, 0), 2: (6, 0), 11: (0, 5), 12: (3, 5), 21: (0, 10), 22: (3, 10), 23: (6, 10), 31: (0, 15), 32: (6, 15)}
APOYOS = [1, 2, 11, 21, 23, 31, 32]
BARRAS = {1: (1, 2), 3: (11, 12), 5: (21, 22), 6: (22, 23), 7: (31, 32)}

def modelo_minimo(obj):
    import comtypes.gen.ETABSv1 as E
    sm = obj.SapModel
    sm.InitializeNewModel(6)
    sm.File.NewGridOnly(1, Z, Z, 2, 2, 6.0, 6.0)
    sm.PropMaterial.SetMaterial("C25", 2)
    sm.PropMaterial.SetMPIsotropic("C25", E_, NU, 1e-5)
    sm.PropMaterial.SetWeightAndMass("C25", 1, GAMMA)
    sm.PropFrame.SetRectangle("V30x60", "C25", 0.60, 0.30)
    pn = {n: sm.PointObj.AddCartesian(x, y, Z, "", f"N{n}")[0] for n, (x, y) in NODOS.items()}
    for n in APOYOS: sm.PointObj.SetRestraint(pn[n], [True] * 6)
    fn = {}
    for i, (a, b) in BARRAS.items():
        fn[i] = sm.FrameObj.AddByPoint(pn[a], pn[b], "", "V30x60", f"B{i}")[0]
        sm.FrameObj.SetEndLengthOffset(fn[i], False, 0.0, 0.0, 0.0)
        sm.FrameObj.SetOutputStations(fn[i], 2, 0.0, 8, False, False)
    print("release", sm.FrameObj.SetReleases(fn[7], [False] * 6, [False] * 4 + [True, True], [0.0] * 6, [0.0] * 6))
    pats = [str(x) for x in sm.LoadPatterns.GetNameList()[1]]
    if "Dead" not in pats: sm.LoadPatterns.Add("Dead", 1, 1.0, True)
    sm.LoadPatterns.SetSelfWTMultiplier("Dead", 1.0)
    ruta = os.path.join(AQUI, "etabs"); os.makedirs(ruta, exist_ok=True)
    sm.File.Save(os.path.join(ruta, "viga_pp.edb"))
    for c in [str(x) for x in sm.LoadCases.GetNameList()[1]]: sm.Analyze.SetRunCaseFlag(c, c == "Dead")
    print("run", sm.Analyze.RunAnalysis())
    R = sm.Results
    R.Setup.DeselectAllCasesAndCombosForOutput(); R.Setup.SetCaseSelectedForOutput("Dead")
    out = {"programa": "ETABS 22 (OAPI)", "gamma": GAMMA, "barras": {}, "reacciones": {}}
    for i, (a, b) in BARRAS.items():
        f = recorta(llamar(E.cAnalysisResults, R, "FrameForce", fn[i], 0))
        L = abs(NODOS[b][0] - NODOS[a][0])
        est = {}
        for q in range(f["NumberResults"]):
            x = round(f["ObjSta"][q] / L, 6)
            est.setdefault(x, {"x": x, "M3": f["M3"][q], "V2": f["V2"][q]})
        out["barras"][str(i)] = sorted(est.values(), key=lambda s: s["x"])
    for n in APOYOS:
        r = recorta(llamar(E.cAnalysisResults, R, "JointReact", pn[n], 0))
        out["reacciones"][str(n)] = {"xyz": [*NODOS[n], Z], "F3": r["F3"][0], "M1": r["M1"][0], "M2": r["M2"][0]}
    json.dump(out, open(os.path.join(RAIZ, "hekatan-struct", "tests", "datos", "peso_propio_etabs.json"), "w"), indent=1)
    print("viga_pp ok:", {k: [(s["x"], round(s["M3"], 4)) for s in v if s["x"] in (0, 0.5, 1)] for k, v in out["barras"].items()})

if __name__ == "__main__":
    obj, nuevo = ES.arrancar()
    try:
        modelo_minimo(obj)
        ES.main()                          # pórtico 15 pisos --pp (usa el ETABS ya abierto y no lo cierra)
    finally:
        try: obj.ApplicationExit(False)
        except Exception as e: print("exit", e)
