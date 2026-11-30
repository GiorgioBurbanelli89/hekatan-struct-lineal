# python sweep.py nombre "[[px,py],...]" : tooltips recortados en mosaico 4 col
import ctypes, ctypes.wintypes as wt, time, sys, json, warnings, os; warnings.filterwarnings("ignore")
from pywinauto import Desktop
from PIL import ImageGrab, Image, ImageDraw
u=ctypes.windll.user32
name=sys.argv[1]; P=json.loads(sys.argv[2]); dwell=float(sys.argv[3]) if len(sys.argv)>3 else 1.3
w=[x for x in Desktop(backend="win32").windows() if x.window_text().startswith("SAP2000")][0]
sp=ctypes.c_ulong(); u.GetWindowThreadProcessId(w.handle,ctypes.byref(sp))
def fgok():
    p=ctypes.c_ulong(); u.GetWindowThreadProcessId(u.GetForegroundWindow(),ctypes.byref(p)); return p.value==sp.value
tiles=[]; ok=[]
for (px,py) in P:
    for _ in range(3):
        if fgok(): break
        try: w.set_focus()
        except Exception: pass
        time.sleep(0.6)
    if not fgok(): print("ABORT foco"); break
    u.SetCursorPos(px-12,py-12); time.sleep(0.05)
    for k in range(1,7): u.SetCursorPos(px-12+2*k,py-12+2*k); time.sleep(0.02)
    time.sleep(dwell)
    im=ImageGrab.grab(bbox=(px+10,py-34,px+150,py-2)); tiles.append(im); ok.append(fgok())
tw,th=140,32+14
W=Image.new("RGB",(tw*4,th*((len(tiles)+3)//4)),"white"); d=ImageDraw.Draw(W)
for i,t in enumerate(tiles):
    ox,oy=tw*(i%4),th*(i//4); d.text((ox+2,oy),f"#{i} {P[i][0]},{P[i][1]}",fill="black"); W.paste(t,(ox,oy+14))
W.save(f"hv/{name}.png"); json.dump(dict(P=P,ok=ok),open(f"hv/{name}.json","w"))
print(len(tiles), all(ok))
