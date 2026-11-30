# -*- coding: utf-8 -*-
"""Abre en SAP2000 24 el .s2k que exporta Hekatan Struct del patch test 2-001, lo corre y vuelca resultados.
   python cli/_sap_2001_oapi.py cli/shots/sap_verif/2-001_patch_dke.s2k cli/shots/sap_verif/2-001_sap.json
   Deja SAP2000 ABIERTO con el modelo (no lo cierra)."""
import sys, os, json, time, comtypes.client
s2k = os.path.abspath(sys.argv[1]); outj = os.path.abspath(sys.argv[2])
try:
    obj = comtypes.client.GetActiveObject("CSI.SAP2000.API.SapObject"); print("conectado a SAP2000 abierto")
except Exception:
    helper = comtypes.client.CreateObject("SAP2000v1.Helper")
    helper = helper.QueryInterface(comtypes.gen.SAP2000v1.cHelper)
    obj = helper.CreateObjectProgID("CSI.SAP2000.API.SapObject")
    obj.ApplicationStart(6, True); print("SAP2000 arrancado")
M = obj.SapModel
t0 = time.time(); ret = M.File.OpenFile(s2k); print("OpenFile", ret, f"{time.time()-t0:.1f}s")
d = os.path.join(os.path.dirname(s2k), "sap"); os.makedirs(d, exist_ok=True)
sdb = os.path.join(d, os.path.splitext(os.path.basename(s2k))[0] + ".sdb")
print("Save", M.File.Save(sdb))
# seccion: tipo de shell
r = M.PropArea.GetShell_1("SSEC1"); tipos = {1: "Shell-Thin", 2: "Shell-Thick", 3: "Plate-Thin", 4: "Plate-Thick", 5: "Membrane", 6: "Shell-Layered"}
print("seccion SSEC1:", tipos.get(r[0], r[0]), "t", r[5], r[6])
# ground displacement leida
gd = M.PointObj.GetLoadDispl("All", 1) if False else None
M.Analyze.SetRunCaseFlag("MODAL", False); M.Analyze.SetRunCaseFlag("DEAD", True)
print("RunAnalysis", M.Analyze.RunAnalysis())
M.Results.Setup.DeselectAllCasesAndCombosForOutput(); M.Results.Setup.SetCaseSelectedForOutput("DEAD")
jd = M.Results.JointDispl("All", 2)
nud = [dict(n=jd[1][k], uz=jd[8][k] if False else jd[8+0][k], u1=jd[6][k], u2=jd[7][k], u3=jd[8][k], r1=jd[9][k], r2=jd[10][k], r3=jd[11][k]) for k in range(jd[0])]
af = M.Results.AreaForceShell("All", 2)
# salida: NumberResults, Obj, Elm, PointElm, LoadCase, StepType, StepNum, F11 F22 F12 FMax FMin FAngle FVM M11 M22 M12 MMax MMin MAngle V13 V23 VMax VAngle
ar = [dict(area=af[1][k], joint=af[3][k], M11=af[14][k], M22=af[15][k], M12=af[16][k], F11=af[7][k]) for k in range(af[0])]
# vista: modelo entero
try: M.View.RefreshView(0, False)
except Exception as e: print("RefreshView", e)
json.dump(dict(seccion=tipos.get(r[0], r[0]), nudos=nud, joints=ar, unidades=M.GetPresentUnits()), open(outj, "w"), indent=1)
for a in ar: print(a)
for n in nud: print(n)
print("listo; SAP2000 queda abierto")
