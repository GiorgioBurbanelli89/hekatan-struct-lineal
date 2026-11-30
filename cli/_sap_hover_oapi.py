# -*- coding: utf-8 -*-
"""Abre un .s2k en el SAP2000 ya abierto, corre DEAD y vuelca joints por area (AreaForceShell = sin promediar),
coordenadas de los puntos y JointDispl. python cli/_sap_hover_oapi.py modelo.s2k salida.json"""
import sys, os, json, comtypes.client
s2k = os.path.abspath(sys.argv[1]); outj = os.path.abspath(sys.argv[2])
obj = comtypes.client.GetActiveObject("CSI.SAP2000.API.SapObject"); M = obj.SapModel
print("OpenFile", M.File.OpenFile(s2k))
d = os.path.join(os.path.dirname(s2k), "sap"); os.makedirs(d, exist_ok=True)
print("Save", M.File.Save(os.path.join(d, os.path.splitext(os.path.basename(s2k))[0] + ".sdb")))
M.Analyze.SetRunCaseFlag("MODAL", False); M.Analyze.SetRunCaseFlag("DEAD", True)
print("Run", M.Analyze.RunAnalysis())
M.Results.Setup.DeselectAllCasesAndCombosForOutput(); M.Results.Setup.SetCaseSelectedForOutput("DEAD")
pts = {}
r = M.PointObj.GetNameList()
for n in r[1]:
    c = M.PointObj.GetCoordCartesian(n, 0, 0, 0); pts[n] = c[:3]
areas = {}
r = M.AreaObj.GetNameList()
for a in r[1]: areas[a] = list(M.AreaObj.GetPoints(a)[1])
jd = M.Results.JointDispl("All", 2)
disp = {jd[1][k]: jd[8][k] for k in range(jd[0])}
af = M.Results.AreaForceShell("All", 2)
J = [dict(area=af[1][k], joint=af[3][k], M11=af[14][k], M22=af[15][k], M12=af[16][k]) for k in range(af[0])]
json.dump(dict(unidades=M.GetPresentUnits(), puntos=pts, areas=areas, uz=disp, joints=J), open(outj, "w"), indent=1)
print(len(J), "joints;", len(pts), "puntos")
