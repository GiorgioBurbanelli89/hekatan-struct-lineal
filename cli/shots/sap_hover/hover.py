# python hover.py modo salida_dir : pasa el cursor por los puntos y recorta el tooltip
import ctypes, time, sys, json, warnings, os; warnings.filterwarnings("ignore")
from pywinauto import Desktop
from PIL import ImageGrab, Image, ImageDraw
u=ctypes.windll.user32
modo, out = sys.argv[1], sys.argv[2]; os.makedirs(out, exist_ok=True)
X0,SX,Y0,SY=398.3,135.75,1096.0,135.0
w=[x for x in Desktop(backend="win32").windows() if x.window_text().startswith("SAP2000")][0]
sp=ctypes.c_ulong(); u.GetWindowThreadProcessId(w.handle,ctypes.byref(sp))
def focus():
    for _ in range(3):
        p=ctypes.c_ulong(); u.GetWindowThreadProcessId(u.GetForegroundWindow(),ctypes.byref(p))
        if p.value==sp.value: return True
        try: w.set_focus()
        except Exception: pass
        time.sleep(0.6)
    return False
P=json.loads(sys.argv[3]) if len(sys.argv)>3 else [[1.5,1.5],[0.5,0.5],[1.25,2.6],[0.97,0.97],[1.03,0.97],[1.03,1.03],[0.97,1.03],[1.97,1.97],[2.03,1.97],[3.4,0.7]]
res=[]; tiles=[]
for i,(x,y) in enumerate(P):
    if not focus(): print("ABORT foco"); break
    px,py=round(X0+SX*x),round(Y0-SY*y)
    u.SetCursorPos(px-30,py-30); time.sleep(0.15)
    for k in range(1,16): u.SetCursorPos(px-30+2*k,py-30+2*k); time.sleep(0.02)
    time.sleep(1.6)
    p=ctypes.c_ulong(); u.GetWindowThreadProcessId(u.GetForegroundWindow(),ctypes.byref(p))
    cur=ctypes.wintypes.POINT() if hasattr(ctypes,'wintypes') else None
    import ctypes.wintypes as wt; cp=wt.POINT(); u.GetCursorPos(ctypes.byref(cp))
    im=ImageGrab.grab()
    if i==0: im.save(os.path.join(out,f"sap_{modo}_pantalla.png"))
    t=im.crop((px-60,py-110,px+260,py+20)); tiles.append(t)
    xr,yr=(px-X0)/SX,(Y0-py)/SY
    res.append(dict(i=i,x=xr,y=yr,px=px,py=py,cursor=[cp.x,cp.y],fg_sap=p.value==sp.value))
W=Image.new("RGB",(320*2,130*((len(tiles)+1)//2)),"white"); d=ImageDraw.Draw(W)
for i,t in enumerate(tiles):
    ox,oy=320*(i%2),130*(i//2); W.paste(t,(ox,oy)); d.text((ox+4,oy+4),f"#{i} ({res[i]['x']:.4f},{res[i]['y']:.4f})",fill="white")
W.save(os.path.join(out,f"sap_{modo}_tooltips.png")); json.dump(res,open(os.path.join(out,f"sap_{modo}_puntos.json"),"w"),indent=1)
print(json.dumps(res))
