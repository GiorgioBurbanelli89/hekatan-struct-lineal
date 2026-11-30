# Hover de SAP2000 vs Hekatan Struct · promediado (At All Joints) y sin promediar (None) · 30-nov-2026

**Modelo**: placa 4×4 m simplemente apoyada, malla 4×4 Shell-Thin (DKE), t = 0.2 m, E = 25e6 kN/m², ν = 0.2,
q = −10 kN/m² en cargas nodales (`placa_4x4_thin.heks` → `.s2k` con `cli/heks_a_csi.mjs`; SAP2000 24.1.0 por OAPI,
`sap/placa_4x4_thin.sdb`). Unidades kN, m. |M|max = 7.384061 kN·m/m (centro, M11 = M22).

## 1. Datos (sin ratón): los joints son los mismos

`cli/_sap_hover_oapi.py` (AreaForceShell = joints SIN promediar) + `cli/_sap_hover_comparar.mjs`:
64 joints × M11/M22/M12 → **7.6e-13 %**; 25 nudos promediados (media de los joints que tocan el nudo) → **4.6e-13 %**; Uz igual.

## 2. Cómo interpola SAP2000 dentro del elemento (medido con el hover)

SAP2000 (F9 · Display Shell Stresses) dibuja el valor con un **tooltip de 6 decimales**. 13 puntos interiores
(a ≥ 25 px de los nudos: más cerca SAP **engancha el cursor al nudo** y da el valor del nudo) × M11/M22/M12 ×
None / At All Joints = 78 lecturas. La coordenada exacta de cada píxel se leyó de la barra de estado (vista F4, 3 decimales).

| regla dentro del Q4 | peor |hover − regla| | % de |M|max |
|---|---|---|
| **4 triángulos por el centro**: centro = media de los 4 joints, lineal en cada triángulo | 0.0020 | 0.027 % (= redondeo de la coordenada, 0.0005 m × gradiente) |
| bilineal de los 4 joints (lo que hacía Struct hasta hoy) | 0.29 | 3.95 % |

Ajustando un desplazamiento (dx, dy) del cursor: con 4 triángulos sale (−1e-4, −4e-5) m ≈ 0 y residuo 0.0016;
con bilineal no hay desplazamiento que lo arregle (rms 0.089). En el dibujo se ve: la «X» de rombos de SAP.

- **Stress Averaging**: None = los joints del elemento (AreaForceShell); At All Joints = media en el nudo de todos los
  elementos; Over Objects and Groups = media solo dentro del grupo/plano (en una placa plana = At All Joints).
- **Show Continuous Contours (Enhanced Graphics)**: cambia SOLO el pintado (mezcla RGB entre bandas); el número del hover
  es el mismo (13/13 puntos idénticos, `sap_tooltips_M11_none_cont.png`).

## 3. Hekatan Struct, cambiado para ser igual

- `hekatan-ui/src/viewer/objects/hover.ts`: el valor en el punto del cursor = **4 triángulos por el centro** (pesos λᵢ + λc/4)
  en la geometría sin deformar; 6 decimales como SAP2000; muestra el punto (x, y, z); «Over Objects and Groups» promedia
  ahora por plano (antes daba los joints sin promediar).
- `hekatan-ui/src/color-map/getColorMap.ts`: el colormap por esquinas usa los mismos 4 triángulos (antes 6×6 bilineal);
  `contornosContinuos` = «Show Continuous Contours».
- Settings: «⊞ Stress Averaging» con los nombres de SAP2000 (None / At All Joints / Over Objects and Groups) y la casilla
  «Show Continuous Contours».

Hover REAL de Struct (puppeteer moviendo el ratón, `cli/_struct_hover_puntos.mjs`, 117 lecturas en los 3 modos):
= la regla de 4 triángulos en su punto a **5e-6** (redondeo de 6 decimales en tonf). Over Objects and Groups = At All Joints: 0.0e+00.

## 4. Tabla: SAP2000 hover vs Struct en el mismo punto (kN·m/m, dif % de |M|max)

Struct = su regla de hover (verificada contra el hover vivo) evaluada en la coordenada exacta del cursor de SAP2000.
Peor: At All Joints **0.0265 %**, None **0.0274 %** (lo que da la coordenada a 3 decimales). La bilineal de
antes: **3.9525 %**.

| comp | P | x, y (m) | elem | SAP At All Joints | Struct At All Joints | dif % | SAP None | Struct None | dif % | Struct bilineal (antes) None | dif % |
|---|---|---|---|---|---|---|---|---|---|---|---|
| M11 | 0 | 1.496, 1.512 | 6 | 5.885016 | 5.885339 | 0.0044 | 5.862357 | 5.862681 | 0.0044 | 5.863557 | 0.0163 |
| M11 | 1 | 0.498, 0.525 | 1 | 1.215767 | 1.216410 | 0.0087 | 1.194912 | 1.195551 | 0.0086 | 1.200578 | 0.0767 |
| M11 | 2 | 1.252, 2.610 | 10 | 5.449049 | 5.449148 | 0.0013 | 5.408621 | 5.408725 | 0.0014 | 5.396284 | 0.1671 |
| M11 | 3 | 3.403, 0.714 | 4 | 2.092129 | 2.090174 | 0.0265 | 2.099136 | 2.097144 | 0.0270 | 1.950339 | 2.0151 |
| M11 | 4 | 0.830, 0.825 | 1 | 3.416516 | 3.417005 | 0.0066 | 3.457180 | 3.457726 | 0.0074 | 3.165356 | 3.9521 |
| M11 | 5 | 1.185, 0.825 | 2 | 3.867380 | 3.868550 | 0.0159 | 3.843410 | 3.844553 | 0.0155 | 3.897690 | 0.7351 |
| M11 | 6 | 1.185, 1.180 | 6 | 5.065925 | 5.066644 | 0.0097 | 5.009899 | 5.010626 | 0.0098 | 4.985177 | 0.3348 |
| M11 | 7 | 0.830, 1.180 | 5 | 3.955107 | 3.954162 | 0.0128 | 3.995655 | 3.994688 | 0.0131 | 4.070110 | 1.0083 |
| M11 | 8 | 1.828, 1.823 | 6 | 6.852508 | 6.853143 | 0.0086 | 6.844592 | 6.845221 | 0.0085 | 6.820286 | 0.3292 |
| M11 | 9 | 2.183, 1.823 | 7 | 6.839603 | 6.840213 | 0.0083 | 6.831371 | 6.831992 | 0.0084 | 6.806809 | 0.3326 |
| M11 | 10 | 2.183, 2.177 | 11 | 6.839604 | 6.840213 | 0.0082 | 6.831372 | 6.831992 | 0.0084 | 6.806809 | 0.3327 |
| M11 | 11 | 1.828, 2.177 | 10 | 6.852509 | 6.853143 | 0.0086 | 6.844593 | 6.845221 | 0.0085 | 6.820286 | 0.3292 |
| M11 | 12 | 3.824, 3.807 | 16 | 0.575253 | 0.574835 | 0.0057 | 0.566692 | 0.566270 | 0.0057 | 0.280345 | 3.8779 |
| M22 | 0 | 1.496, 1.512 | 6 | 5.873357 | 5.874122 | 0.0104 | 5.850884 | 5.851643 | 0.0103 | 5.852519 | 0.0221 |
| M22 | 1 | 0.498, 0.525 | 1 | 1.217236 | 1.217840 | 0.0082 | 1.193293 | 1.193973 | 0.0092 | 1.199000 | 0.0773 |
| M22 | 2 | 1.252, 2.610 | 10 | 5.351889 | 5.352403 | 0.0070 | 5.313012 | 5.313523 | 0.0069 | 5.301081 | 0.1616 |
| M22 | 3 | 3.403, 0.714 | 4 | 2.098295 | 2.096371 | 0.0261 | 2.092333 | 2.090306 | 0.0274 | 1.943502 | 2.0156 |
| M22 | 4 | 0.830, 0.825 | 1 | 3.416223 | 3.416740 | 0.0070 | 3.457504 | 3.458019 | 0.0070 | 3.165648 | 3.9525 |
| M22 | 5 | 1.185, 0.825 | 2 | 3.933273 | 3.934470 | 0.0162 | 3.973520 | 3.974725 | 0.0163 | 4.051152 | 1.0513 |
| M22 | 6 | 1.185, 1.180 | 6 | 5.069811 | 5.070149 | 0.0046 | 5.013723 | 5.014075 | 0.0048 | 4.988626 | 0.3399 |
| M22 | 7 | 0.830, 1.180 | 5 | 3.891080 | 3.889925 | 0.0156 | 3.866300 | 3.865197 | 0.0149 | 3.917635 | 0.6952 |
| M22 | 8 | 1.828, 1.823 | 6 | 6.856394 | 6.856648 | 0.0034 | 6.848417 | 6.848671 | 0.0034 | 6.823736 | 0.3343 |
| M22 | 9 | 2.183, 1.823 | 7 | 6.835717 | 6.836007 | 0.0039 | 6.827546 | 6.827853 | 0.0042 | 6.802669 | 0.3369 |
| M22 | 10 | 2.183, 2.177 | 11 | 6.835718 | 6.836007 | 0.0039 | 6.827547 | 6.827853 | 0.0041 | 6.802669 | 0.3369 |
| M22 | 11 | 1.828, 2.177 | 10 | 6.856395 | 6.856648 | 0.0034 | 6.848417 | 6.848671 | 0.0034 | 6.823736 | 0.3343 |
| M22 | 12 | 3.824, 3.807 | 16 | 0.576134 | 0.575735 | 0.0054 | 0.565720 | 0.565277 | 0.0060 | 0.279352 | 3.8782 |
| M12 | 0 | 1.496, 1.512 | 6 | -0.579383 | -0.579575 | 0.0026 | -0.667485 | -0.667287 | 0.0027 | -0.667287 | 0.0027 |
| M12 | 1 | 0.498, 0.525 | 1 | -3.542268 | -3.542459 | 0.0026 | -4.259336 | -4.259398 | 0.0008 | -4.259398 | 0.0008 |
| M12 | 2 | 1.252, 2.610 | 10 | 1.149626 | 1.149649 | 0.0003 | 0.904403 | 0.904284 | 0.0016 | 0.904284 | 0.0016 |
| M12 | 3 | 3.403, 0.714 | 4 | 3.185478 | 3.185822 | 0.0047 | 4.042587 | 4.042850 | 0.0036 | 4.042850 | 0.0036 |
| M12 | 4 | 0.830, 0.825 | 1 | -2.787903 | -2.788037 | 0.0018 | -3.784156 | -3.784196 | 0.0005 | -3.784196 | 0.0005 |
| M12 | 5 | 1.185, 0.825 | 2 | -2.029394 | -2.029476 | 0.0011 | -2.079195 | -2.079270 | 0.0010 | -2.079270 | 0.0010 |
| M12 | 6 | 1.185, 1.180 | 6 | -1.722425 | -1.722098 | 0.0044 | -1.083887 | -1.083651 | 0.0032 | -1.083651 | 0.0032 |
| M12 | 7 | 0.830, 1.180 | 5 | -2.039597 | -2.038678 | 0.0124 | -2.086569 | -2.085921 | 0.0088 | -2.085921 | 0.0088 |
| M12 | 8 | 1.828, 1.823 | 6 | -0.204101 | -0.204276 | 0.0024 | -0.251084 | -0.250924 | 0.0022 | -0.250924 | 0.0022 |
| M12 | 9 | 2.183, 1.823 | 7 | 0.210685 | 0.210215 | 0.0064 | 0.258264 | 0.258047 | 0.0029 | 0.258047 | 0.0029 |
| M12 | 10 | 2.183, 2.177 | 11 | -0.210684 | -0.210215 | 0.0064 | -0.258263 | -0.258047 | 0.0029 | -0.258047 | 0.0029 |
| M12 | 11 | 1.828, 2.177 | 10 | 0.204101 | 0.204276 | 0.0024 | 0.251084 | 0.250924 | 0.0022 | 0.250924 | 0.0022 |
| M12 | 12 | 3.824, 3.807 | 16 | -4.489614 | -4.489474 | 0.0019 | -4.751189 | -4.751141 | 0.0006 | -4.751141 | 0.0006 |

## 5. Patch test 2-001 (`../sap_verif/`)

Momento constante: los 4 joints valen lo mismo, 4 triángulos = bilineal = media, y None = At All Joints. Nada que
distinguir con el hover (en lb·in el tooltip de 6 decimales daría 0.000000); la comparación por datos ya estaba a 1.8e-10 %.

## Imágenes

`sap_dialogo_display_shell.png` (el diálogo), `sap_hover_M11_todos.png` / `sap_hover_M11_none.png` (+ M22, M12),
`sap_hover_M11_none_cont.png` (continuos), `sap_tooltips_*.png` (los 13 tooltips de cada modo), `sap_barrido_y1.5_M11_todos.png`
(barrido de 25 px: lineal, sin escalones), `struct_hover_todos.png` / `struct_hover_ninguno.png` / `struct_hover_objeto.png`,
`struct_continuo_ninguno.png`.

Reproducir: `python cli/_sap_hover_oapi.py …`, `node cli/_sap_hover_comparar.mjs …`, `node cli/_struct_hover_puntos.mjs
cli/shots/sap_hover/placa_4x4_thin.heks cli/shots/sap_hover/world.json cli/shots/sap_hover/struct_hover.json`,
`python cmp_all.py && python hacer_tabla.py` (en esta carpeta; `act.py`/`sweep.py`/`cal.py`/`hover.py` = ratón en SAP2000).
