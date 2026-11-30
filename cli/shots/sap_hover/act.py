# uso: python act.py salida.png accion... ; acciones: c:x,y (clic, coords de la imagen mostrada 2420) | m:x,y (mover) | k:tecla | t:texto | w:seg | d:x,y (doble)
import ctypes, time, sys, warnings; warnings.filterwarnings("ignore")
from pywinauto import Desktop, keyboard
from PIL import ImageGrab
u=ctypes.windll.user32; S=2560/2420
w=[x for x in Desktop(backend="win32").windows() if x.window_text().startswith("SAP2000")][0]
for _ in range(3):
    if u.GetForegroundWindow()==w.handle: break
    try: w.set_focus()
    except Exception: pass
    u.keybd_event(0x12,0,0,0); u.SetForegroundWindow(w.handle); u.keybd_event(0x12,0,2,0); time.sleep(0.8)
print("frente", u.GetForegroundWindow()==w.handle)
def mv(x,y):
    X,Y=int(float(x)*S),int(float(y)*S)
    for i in range(1,9): 
        p=ctypes.wintypes.POINT() if False else None
    u.SetCursorPos(X-20,Y-20); time.sleep(0.1)
    for i in range(1,11): u.SetCursorPos(X-20+2*i,Y-20+2*i); time.sleep(0.03)
import ctypes.wintypes
for a in sys.argv[2:]:
    t,v=a.split(":",1)
    if t in("c","d","m"):
        x,y=v.split(",")
        fg=u.GetForegroundWindow(); pid=ctypes.c_ulong(); u.GetWindowThreadProcessId(fg,ctypes.byref(pid))
        sp=ctypes.c_ulong(); u.GetWindowThreadProcessId(w.handle,ctypes.byref(sp))
        if pid.value!=sp.value: print("ABORT: foreground no es SAP2000 antes de",a); break
        mv(x,y); time.sleep(0.2)
        if t!="m":
            for _ in range(2 if t=="d" else 1): u.mouse_event(2,0,0,0,0); u.mouse_event(4,0,0,0,0); time.sleep(0.08)
        time.sleep(0.8)
    elif t=="k": keyboard.send_keys(v); time.sleep(0.6)
    elif t=="t": keyboard.send_keys(v,with_spaces=True); time.sleep(0.4)
    elif t=="w": time.sleep(float(v))
time.sleep(0.5); ImageGrab.grab().save(sys.argv[1])
