import json,re
exec(open('cmp_all.py').read().split("out=[]")[0])
C=json.load(open('cmp_all.json')); d=json.load(open('struct_hover.json'))
lab={'bendingXX':'M11','bendingYY':'M22','bendingXY':'M12'}
live={}
for r in d['res']:
    comp=lab[r['campo']]; m=re.search(comp+r' = (-?[\d.]+(?:e[-+]?\d+)?)',r['txt'])
    live[(r['modo'],comp,r['x'],r['y'])]=(float(m.group(1))*9.80665,r['punto'])
MX=7.384061
L=["| comp | P | x, y (m) | elem | SAP At All Joints | Struct At All Joints | dif % | SAP None | Struct None | dif % | Struct bilineal (antes) None | dif % |","|---|---|---|---|---|---|---|---|---|---|---|---|"]
pa=pn=pb=po=0
for c in C:
    pct=lambda a,b:100*abs(a-b)/MX
    da=pct(c['hov_avg'],c['hekA_tri']); dn=pct(c['hov_el'],c['hekN_tri']); db=pct(c['hov_el'],c['hekN_bil'])
    pa=max(pa,da); pn=max(pn,dn); pb=max(pb,db)
    o=live[('objeto',c['comp'],c['x'],c['y'])][0]; t=live[('todos',c['comp'],c['x'],c['y'])][0]; po=max(po,abs(o-t))
    L.append(f"| {c['comp']} | {c['p']} | {c['x']:.3f}, {c['y']:.3f} | {c['area']} | {c['hov_avg']:.6f} | {c['hekA_tri']:.6f} | {da:.4f} | {c['hov_el']:.6f} | {c['hekN_tri']:.6f} | {dn:.4f} | {c['hekN_bil']:.6f} | {db:.4f} |")
json.dump(dict(pa=pa,pn=pn,pb=pb,po=po),open('resumen.json','w'))
open('tabla.md','w',encoding='utf-8').write("\n".join(L)+"\n")
print(pa,pn,pb,po)
