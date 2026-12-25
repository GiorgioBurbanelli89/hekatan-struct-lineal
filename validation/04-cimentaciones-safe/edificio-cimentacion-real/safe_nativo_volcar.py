# -*- coding: utf-8 -*-
"""Abre el .fdb nativo en un SAFE NUEVO, analiza y vuelca tablas crudas a JSON (sin emparejar por nombre).

    python safe_nativo_volcar.py [modelo.fdb] [salida.json]
Tablas: Joint Displacements, Objects and Elements - Joints (coordenadas del elemento), Point Object Connectivity.
"""
import sys, json, time
from pathlib import Path
import clr  # type: ignore
clr.AddReference(r"C:\Program Files\Computers and Structures\SAFE 20\SAFEv1.dll")
from SAFEv1 import cHelper, Helper, cOAPI, cSapModel, cFile, cAnalyze, cDatabaseTables, eUnits, cPropArea, eSlabType, eShellType  # type: ignore

AQUI = Path(__file__).resolve().parent
fdb = Path(sys.argv[1]) if len(sys.argv) > 1 else AQUI / "Edificio_Cimentacion_via_API.fdb"
out = Path(sys.argv[2]) if len(sys.argv) > 2 else AQUI / "safe_nativo_tablas.json"
TABLAS = ["Joint Displacements", "Objects and Elements - Joints", "Point Object Connectivity",
          "Frame Assignments - End Length Offsets", "Joint Reactions"]
# tablas extra: HK_TABLAS="Tabla 1;Tabla 2" (las secciones y modificadores con que SAFE analiza de verdad)
import os
if os.environ.get("HK_TABLAS"): TABLAS = [t.strip() for t in os.environ["HK_TABLAS"].split(";") if t.strip()]

helper = cHelper(Helper())
app = cOAPI(helper.CreateObjectProgID("CSI.SAFE.API.ETABSObject"))
app.ApplicationStart()
try:
    sap = cSapModel(app.SapModel)
    print("OpenFile", cFile(sap.File).OpenFile(str(fdb)))
    sap.SetPresentUnits(eUnits.kN_m_C)
    # HK_THIN=1: la losa «Footing» pasa a Shell-Thin (delgada contra delgada: la placa gruesa en malla gruesa no es juez)
    if os.environ.get("HK_THIN"):
        print("SetSlab Thin", cPropArea(sap.PropArea).SetSlab("Footing", eSlabType.Footing, eShellType.ShellThin, "4000Psi", 0.3, -1, "", ""))
    t0 = time.time(); print("RunAnalysis", cAnalyze(sap.Analyze).RunAnalysis(), f"{time.time()-t0:.1f}s")
    db = cDatabaseTables(sap.DatabaseTables)
    res = {"fdb": str(fdb), "unidades": int(sap.GetPresentUnits())}
    for t in TABLAS:
        fk = []; g = ""; ver = 0; fi = []; n = 0; td = []
        try:
            r = db.GetTableForDisplayArray(t, fk, g, ver, fi, n, td)
            ret, g, ver, fi, n, td = r
            fi = list(fi or []); td = list(td or []); c = len(fi)
            res[t] = {"campos": fi, "filas": [td[i*c:(i+1)*c] for i in range(n)] if c else []}
            print(f"{t}: {n} filas, campos {fi[:10]}")
        except Exception as e:
            res[t] = {"error": str(e)}; print(t, "ERROR", e)
    out.write_text(json.dumps(res, ensure_ascii=False, indent=0), encoding="utf-8"); print("->", out)
finally:
    app.ApplicationExit(False)
