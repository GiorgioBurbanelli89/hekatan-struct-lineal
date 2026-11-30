# SAP2000 Verificación 2-001 · patch test de placa a flexión · Shell-Thin (DKE)

Modelo: `2-001_patch_dke.heks` (Hekatan Struct) → `2-001_patch_dke.s2k` (exportador de Struct) → SAP2000 24.1.0 (OAPI, `sap/2-001_patch_dke.sdb`).
Unidades lb, in (el .s2k dice «KN, m»: el exportador no convierte; los números son coherentes y el resultado es el mismo número).
Carga: caso PlBend del manual, Uz, Rx, Ry impuestos en los nudos 1, 2, 7 y 8 (`grounddisp` / JOINT LOADS - GROUND DISPLACEMENT).

Exacta: Mxx = Myy = D(1+ν)/1000 = 1.1111e-7, Mxy = D(1−ν)/2000 = 3.3333e-8 lb·in/in (D = Et³/12(1−ν²)).

## Momentos por área (Struct: centro del elemento · SAP2000: media de sus 4 joints)

| Área | M11 Struct | M11 SAP2000 | M22 Struct | M22 SAP2000 | M12 Struct | M12 SAP2000 |
|---|---|---|---|---|---|---|
| 1 | 1.11111e-07 | 1.11111e-07 | 1.11111e-07 | 1.11111e-07 | 3.33333e-08 | 3.33333e-08 |
| 2 | 1.11111e-07 | 1.11111e-07 | 1.11111e-07 | 1.11111e-07 | 3.33333e-08 | 3.33333e-08 |
| 3 | 1.11111e-07 | 1.11111e-07 | 1.11111e-07 | 1.11111e-07 | 3.33333e-08 | 3.33333e-08 |
| 4 | 1.11111e-07 | 1.11111e-07 | 1.11111e-07 | 1.11111e-07 | 3.33333e-08 | 3.33333e-08 |
| 5 | 1.11111e-07 | 1.11111e-07 | 1.11111e-07 | 1.11111e-07 | 3.33333e-08 | 3.33333e-08 |

| Exacta | 1.11111e-7 | | 1.11111e-7 | | 3.33333e-8 | |

## Error (20 joints × 3 momentos, el peor)

| Comparación | peor error % |
|---|---|
| Struct vs SAP2000 | 1.8e-10 % |
| Struct vs exacta | 1.9e-10 % |
| SAP2000 vs exacta | 5.8e-12 % |

## Desplazamientos de los nudos interiores (Uz, in)

| Nudo | Struct | SAP2000 | exacta (x²+xy+y²)/2000 |
|---|---|---|---|
| 3 | 1.400000e-06 | 1.400000e-06 | 1.400000e-06 |
| 4 | 9.600000e-06 | 9.600000e-06 | 9.600000e-06 |
| 5 | 1.935000e-05 | 1.935000e-05 | 1.935000e-05 |
| 6 | 2.240000e-05 | 2.240000e-05 | 2.240000e-05 |

Sección en SAP2000 leída por OAPI: **Shell-Thin**. Struct: `shelltype 1-5 thin` (DKE).
