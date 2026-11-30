import json,re,sys
sys.path.insert(0,'.')
D=json.load(open('placa_comp.json')); d=json.load(open('struct_hover.json'))
exec(open('cmp_all.py').read().split("out=[]")[0].replace("W=json.load(open('world.json')); L=json.load(open('lecturas.json'))",""))
lab={'bendingXX':'M11','bendingYY':'M22','bendingXY':'M12'}
def field(comp,mode):
    if mode=="todos": return lambda K,i,j:[ {(round(o['x']),round(o['y'])):o['hekAvg_'+comp] for o in D['nudos']}[q] for q in K]
    el={}
    for f in D['filas']: el.setdefault(f['area'],{})[(round(f['x']),round(f['y']))]=f['hek_'+comp]
    return lambda K,i,j:[el[area(i,j)][q] for q in K]
mx=0
for r in d['res']:
    comp=lab[r['campo']]; m=re.search(comp+r' = (-?[\d.]+(?:e[-+]?\d+)?)',r['txt']); v=float(m.group(1))*9.80665
    x,y=r['punto']; i,j=min(int(x),3),min(int(y),3); K=[(i,j),(i+1,j),(i+1,j+1),(i,j+1)]
    mode="ninguno" if r['modo']=="ninguno" else "todos"
    p=tri4(x-i,y-j,field(comp,mode)(K,i,j)); mx=max(mx,abs(p-v))
    if abs(p-v)>1e-3: print(r["modo"],comp,x,y,round(p,5),round(v,5))
print("max |Struct hover vivo - regla 4 triángulos en su punto| =",mx)
