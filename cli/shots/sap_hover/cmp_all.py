import json, numpy as np
D=json.load(open(r"C:/Users/j-b-j/Documents/Hekatan Calc 1.0.0/hekatan-struct/cli/shots/sap_hover/placa_comp.json"))
W=json.load(open('world.json')); L=json.load(open('lecturas.json'))
def area(i,j): return str(1+i+4*j)
def lin(P3,V3,a,b):
    A=np.array([[p[0],p[1],1] for p in P3]); co=np.linalg.solve(A,V3); return co[0]*a+co[1]*b+co[2]
def bil(a,b,v): return (1-a)*(1-b)*v[0]+a*(1-b)*v[1]+a*b*v[2]+(1-a)*b*v[3]
def tri4(a,b,v):
    c=sum(v)/4; C=(0.5,0.5)
    if b<=a and b<=1-a: return lin([(0,0),(1,0),C],[v[0],v[1],c],a,b)
    if b<=a: return lin([(1,0),(1,1),C],[v[1],v[2],c],a,b)
    if b>=1-a: return lin([(1,1),(0,1),C],[v[2],v[3],c],a,b)
    return lin([(0,1),(0,0),C],[v[3],v[0],c],a,b)
out=[]
for comp in ("M11","M22","M12"):
    avgS={(round(o['x']),round(o['y'])):o['sapAvg_'+comp] for o in D['nudos']}
    avgH={(round(o['x']),round(o['y'])):o['hekAvg_'+comp] for o in D['nudos']}
    el={}
    for f in D['filas']: el.setdefault(f['area'],{})[(round(f['x']),round(f['y']))]=(f['sap_'+comp],f['hek_'+comp])
    for k,(x,y) in enumerate(W):
        i,j=min(int(x),3),min(int(y),3); a,b=x-i,y-j; K=[(i,j),(i+1,j),(i+1,j+1),(i,j+1)]
        r=dict(comp=comp,p=k,x=x,y=y,area=area(i,j),hov_avg=L[comp]['avg'][k],hov_el=L[comp]['el'][k])
        for tag,vs in (("sapA",[avgS[q] for q in K]),("hekA",[avgH[q] for q in K]),("sapN",[el[area(i,j)][q][0] for q in K]),("hekN",[el[area(i,j)][q][1] for q in K])):
            r[tag+"_tri"]=tri4(a,b,vs); r[tag+"_bil"]=bil(a,b,vs)
        out.append(r)
json.dump(out,open('cmp_all.json','w'),indent=1)
mx=max(abs(v) for c in L.values() for m in c.values() for v in m)
for tag in ("tri","bil"):
    eA=max(abs(r['hov_avg']-r['sapA_'+tag]) for r in out); eN=max(abs(r['hov_el']-r['sapN_'+tag]) for r in out)
    print(tag,"max|hover-pred| avg %.4f none %.4f  (%%max %.3f / %.3f)"%(eA,eN,100*eA/7.384,100*eN/7.384))
print("hek vs sap tri", max(abs(r['hekA_tri']-r['sapA_tri'])+abs(r['hekN_tri']-r['sapN_tri']) for r in out))
