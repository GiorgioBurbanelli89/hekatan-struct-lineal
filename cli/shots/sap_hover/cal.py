import ctypes, time, sys, json, warnings; warnings.filterwarnings("ignore")
from pywinauto import Desktop
from PIL import ImageGrab, Image, ImageDraw
u=ctypes.windll.user32
P=json.loads(sys.argv[1])
w=[x for x in Desktop(backend="win32").windows() if x.window_text().startswith("SAP2000")][0]
try: w.set_focus()
except Exception: pass
time.sleep(0.5)
T=[]
for px,py in P:
    u.SetCursorPos(px-3,py-3); time.sleep(0.1); u.SetCursorPos(px,py); time.sleep(0.7)
    T.append(ImageGrab.grab(bbox=(2080,1496,2290,1528)))
W=Image.new("RGB",(210,46*len(T)),"white"); d=ImageDraw.Draw(W)
for i,t in enumerate(T): d.text((2,46*i),f"{P[i]}",fill="black"); W.paste(t,(0,46*i+14))
W.save("hv/cal.png")
