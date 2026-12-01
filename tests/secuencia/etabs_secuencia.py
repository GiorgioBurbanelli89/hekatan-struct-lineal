"""
ETABS 22 por OAPI: el MISMO pórtico de modelo_secuencia.py (nudo a nudo, brazos rígidos anulados, sin peso propio,
As = 5/6 A de la sección rectangular) con dos casos:
   DEADSDL  Linear Static  Dead 1 + SDL 1                  («de una vez»)
   SECCONS  Nonlinear Staged Construction, SIN no linealidad geométrica: etapa k = agregar el grupo del piso k y
            cargarlo con Dead 1 + SDL 1 (= lo que arma «Auto Construction Sequence» por pisos)
Escribe tests/datos/secuencia_etabs.json en el formato del juez (F = [N_i,V_i,M_i,N_j,V_j,M_j], U = [ux, uz, θ]).
Uso:  python etabs_secuencia.py [--pp]   (--pp: CON peso propio → secuencia_etabs_pp.json; deja el .edb en tests/secuencia/etabs/ y CIERRA ETABS)
"""
import json, os, sys, time
AQUI = os.path.dirname(os.path.abspath(__file__))
RAIZ = os.path.abspath(os.path.join(AQUI, "..", "..", ".."))
sys.path.insert(0, os.path.join(RAIZ, "galpon-bodega-electoral"))
sys.path.insert(0, AQUI)
import comtypes.client
from etabs_api import llamar, recorta
import modelo_secuencia as MS

def arrancar():
    try:
        o = comtypes.client.GetActiveObject("CSI.ETABS.API.ETABSObject"); _ = o.SapModel.GetModelIsLocked()
        return o, False
    except Exception:
        pass
    # Si ETABSv1.Helper no está registrado («Cadena clase no válida»): correr una vez
    # «C:\Program Files\Computers and Structures\ETABS 22\RegisterETABS.exe» (1-dic-2026)
    import comtypes.gen.ETABSv1 as E
    h = comtypes.client.CreateObject("ETABSv1.Helper").QueryInterface(E.cHelper)
    o = h.CreateObjectProgID("CSI.ETABS.API.ETABSObject")
    o.ApplicationStart(); time.sleep(5)
    try: o.Hide()
    except Exception: pass
    return o, True

def main():
    import comtypes.gen.ETABSv1 as E
    nodos, barras = MS.modelo()
    obj, nuevo = arrancar()
    sm = obj.SapModel
    sm.InitializeNewModel(6)                       # kN, m, C
    sm.File.NewGridOnly(MS.NP, MS.H, MS.H, 3, 2, MS.L, MS.L)
    sm.PropMaterial.SetMaterial("C25", 2)
    sm.PropMaterial.SetMPIsotropic("C25", MS.E, 0.2, 1e-5)
    # --pp (1-dic-2026): CON peso propio, γ = ρ·g = 2.4·9.80665 kN/m³ en el patrón Dead (multiplicador 1)
    sm.PropMaterial.SetWeightAndMass("C25", 1, MS.RHO * MS.G0)
    for s, (b, h) in MS.SEC.items():
        # columnas: eje local 2 = +X → T3 (canto en el plano XZ) = h; vigas: eje 2 = +Z → T3 = h
        sm.PropFrame.SetRectangle(s, "C25", h, b)
    pn = {}
    for n, (x, y, z) in nodos.items():
        r = sm.PointObj.AddCartesian(x, y, z, "", str(n)); pn[n] = r[0]
    for j in range(3): sm.PointObj.SetRestraint(pn[MS.nid(0, j)], [True] * 6)
    fn = {}
    for (i, a, b, s, t) in barras:
        r = sm.FrameObj.AddByPoint(pn[a], pn[b], "", s, str(i)); fn[i] = r[0]
        sm.FrameObj.SetEndLengthOffset(fn[i], False, 0.0, 0.0, 0.0)
    # grupos por piso (la base va al 1)
    for k in range(1, MS.NP + 1): sm.GroupDef.SetGroup(f"P{k:02d}")
    for (i, a, b, s, t) in barras:
        k = MS.nivel_de((i, a, b, s, t), nodos); sm.FrameObj.SetGroupAssign(fn[i], f"P{k:02d}")
    for n, (x, y, z) in nodos.items():
        k = max(1, int(round(z / MS.H))); sm.PointObj.SetGroupAssign(pn[n], f"P{k:02d}")
    # patrones y cargas
    sm.LoadPatterns.Add("Dead", 1, 0.0, True) if "Dead" not in [str(x) for x in sm.LoadPatterns.GetNameList()[1]] else None
    sm.LoadPatterns.SetSelfWTMultiplier("Dead", 1.0 if MS.PP else 0.0)
    sm.LoadPatterns.Add("SDL", 2, 0.0, True)
    sm.LoadPatterns.Add("Live", 3, 0.0, True)
    for (i, a, b, s, t) in barras:
        if t != "viga": continue
        for pat, w in MS.CARGA.items():
            sm.FrameObj.SetLoadDistributed(fn[i], pat, 1, 6, 0.0, 1.0, -w, -w, "Global", True, True)
    sm.PointObj.SetLoadForce(pn[MS.nid(MS.NP, 1)], "Dead", [0, 0, MS.NODAL_DEAD_TECHO, 0, 0, 0], True)
    # casos
    sm.LoadCases.StaticLinear.SetCase("DEADSDL")
    sm.LoadCases.StaticLinear.SetLoads("DEADSDL", 2, ["Load", "Load"], ["Dead", "SDL"], [1.0, 1.0])
    st = sm.LoadCases.StaticNonlinearStaged
    st.SetCase("SECCONS")
    st.SetGeometricNonlinearity("SECCONS", 0)
    N = MS.NP
    print("defs", st.SetStageDefinitions_2("SECCONS", N, [0] * N, [True] * N, [f"P{k:02d}" for k in range(1, N + 1)], [""] * N))
    for k in range(1, N + 1):
        g = f"P{k:02d}"
        r = st.SetStageData_2("SECCONS", k, 3, [1, 4, 4], ["Group"] * 3, [g] * 3, [0.0] * 3, ["", "Load", "Load"], ["", "Dead", "SDL"], [0.0, 1.0, 1.0])
        if k == 1: print("stage", r)
    ruta = os.path.join(AQUI, "etabs"); os.makedirs(ruta, exist_ok=True)
    sm.File.Save(os.path.join(ruta, f"edificio15_secuencia{MS.SUF}.edb"))
    for c in [str(x) for x in sm.LoadCases.GetNameList()[1]]:
        sm.Analyze.SetRunCaseFlag(c, c in ("DEADSDL", "SECCONS"))
    t0 = time.time(); print("run", sm.Analyze.RunAnalysis(), f"{time.time()-t0:.1f}s")
    out = {"programa": "ETABS 22 (OAPI)", "limite": 1e-3, "casos": {}, "crudo": {}}
    R = sm.Results
    for caso, nombre in [("DEADSDL", "DEAD_SDL_unavez"), ("SECCONS", "SECCONS")]:
        R.Setup.DeselectAllCasesAndCombosForOutput(); R.Setup.SetCaseSelectedForOutput(caso)
        try: R.Setup.SetOptionNLStatic(3)     # último paso
        except Exception as e: print("SetOptionNLStatic", e)
        U, F, crudoF = {}, {}, {}
        for n in nodos:
            d = recorta(llamar(E.cAnalysisResults, R, "JointDispl", pn[n], 0))
            if not d["NumberResults"]: continue
            k = d["NumberResults"] - 1
            U[str(n)] = [d["U1"][k], d["U3"][k], -d["R2"][k]]
        for (i, a, b, s, t) in barras:
            f = recorta(llamar(E.cAnalysisResults, R, "FrameForce", fn[i], 0))
            n_ = f["NumberResults"]
            # último paso: las filas del último StepNum
            pasos = f.get("StepNum", [0] * n_)
            ult = max(pasos) if pasos else 0
            filas = [q for q in range(n_) if (pasos[q] if pasos else 0) == ult]
            q0, q1 = filas[0], filas[-1]
            P0, P1, M0, M1 = f["P"][q0], f["P"][q1], f["M3"][q0], f["M3"][q1]
            V0, V1 = f["V2"][q0], f["V2"][q1]
            crudoF[str(i)] = {"P": [P0, P1], "V2": [V0, V1], "M3": [M0, M1], "sta": [f["ObjSta"][q0], f["ObjSta"][q1]]}
            sg = 1 if t == "viga" else -1
            F[str(i)] = [-P0, 0.0, sg * M0, P1, 0.0, -sg * M1]
            if MS.PP:   # estaciones de la viga (con peso propio el centro no es la recta de los extremos)
                crudoF[str(i)]["estaciones"] = {"sta": [f["ObjSta"][q] for q in filas], "M3": [f["M3"][q] for q in filas], "V2": [f["V2"][q] for q in filas]}
        out["casos"][nombre] = {"U": U, "F": F}
        out["crudo"][nombre] = crudoF
    json.dump(out, open(os.path.join(RAIZ, "hekatan-struct", "tests", "datos", f"secuencia_etabs{MS.SUF}.json"), "w"), indent=1)
    print("ok", {k: len(v["F"]) for k, v in out["casos"].items()})
    sm.File.Save(os.path.join(ruta, f"edificio15_secuencia{MS.SUF}.edb"))
    if nuevo:
        try: obj.ApplicationExit(False)
        except Exception: pass

if __name__ == "__main__":
    main()
