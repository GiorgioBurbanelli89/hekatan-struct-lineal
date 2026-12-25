# cimentación 9 zapatas con malla n×n por zapata y muelle de ÁREA nodal (el de SAFE). Uso: gen.py n salida [offped]
import sys, re
n = int(sys.argv[1]); out = sys.argv[2]; offped = len(sys.argv) > 3
base = open('tests/datos/cimentacion_9zapatas.heks', encoding='utf-8').read().splitlines()
cols = [(0,0,1.3),(5,0,2.2),(10,0,1.3),(0,5,2.2),(5,5,1.6),(10,5,2.2),(0,10,1.3),(5,10,2.2),(10,10,1.3)]
L = [f"# 9 zapatas malla {n}x{n}, muelle de area nodal ks 1030 (SAFE)"]; nid = 0; sid = 0; tops = []; S = []; base_n = []
for (x, y, B) in cols:
    ids = {}
    for j in range(n+1):
        for i in range(n+1):
            nid += 1; ids[(i,j)] = nid
            L.append(f"node {nid} {x - B/2 + B*i/n:.6g} {y - B/2 + B*j/n:.6g} -0.5")
    c = ids[(n//2, n//2)]; base_n.append(c)
    for j in range(n):
        for i in range(n):
            sid += 1; S.append((sid, ids[(i,j)], ids[(i+1,j)], ids[(i+1,j+1)], ids[(i,j+1)]))
    nid += 1; tops.append(nid); L.append(f"node {nid} {x} {y} 0")
fr = [l for l in base if l.startswith('frame ')]
mapa = {}  # tope viejo -> nuevo
viejos = [26,52,78,104,130,156,182,208,234]
for k, v in enumerate(viejos): mapa[v] = tops[k]
for k, l in enumerate(fr):
    t = l.split(); i, j = int(t[2]), int(t[3])
    if k < 9: i, j = base_n[k], tops[k]
    else: i, j = mapa[i], mapa[j]
    t[2], t[3] = str(i), str(j); L.append(' '.join(t))
nf = len(fr)
for (s, a, b, c, d) in S:
    e = nf + s; L.append(f"shell {e} {a} {b} {c} {d} 0.3 2.4855e+07 0 2.44732")
L.append(f"shelltype {nf+1}-{nf+len(S)} thick")
for (s, *_ ) in S: L.append(f"areaspring {nf+s} 1030 nodal")
L.append(f"support {mapa[130]} 1 1 0 0 0 1")
for l in base:
    if l.startswith('load '):
        t = l.split(); t[1] = str(mapa[int(t[1])]); L.append(' '.join(t))
for f in range(10, 22): L.append(f"endoffset {f} 0.2 0.2 0")
if offped:
    for f in range(1, 10): L.append(f"endoffset {f} 0 0.4 0")
L += ["selfweight 1", "solve"]
open(out, 'w').write('\n'.join(L) + '\n')
