# Hekatan Struct

[![Demo en vivo](https://img.shields.io/badge/%E2%96%B6%20demo-en%20vivo-2ea44f)](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/)
[![Stars](https://img.shields.io/github/stars/GiorgioBurbanelli89/hekatan-struct-lineal?style=social)](https://github.com/GiorgioBurbanelli89/hekatan-struct-lineal)
[![Licencia MIT](https://img.shields.io/badge/licencia-MIT-green)](LICENSE)

**Análisis estructural por elementos finitos en el navegador: pórticos, losas, muros y cimentaciones, comparado nudo a nudo con SAP2000, ETABS y SAFE.**

### ▶ Pruébalo ya · Try it now
**https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/** — sin instalar nada, sin servidor.

![Edificio de hormigón de 3 pisos con losas: momento en las losas](docs/img/edificio_hormigon.png)

---

## Español

### Qué hace
- **Pórticos 3D** (viga Timoshenko, liberaciones, brazos rígidos, ejes locales CSI), **armaduras** y **sólidos H8**.
- **Losas y muros**: Shell-Thin (DKQ, Batoz-Tahar), Shell-Thick (MITC4 + modos incompatibles de Wilson) y membrana con giro normal (Ibrahimbegović-Taylor-Wilson 1990).
- **Cimentaciones sobre Winkler**: zapatas aisladas, combinadas, vigas y losas de cimentación (muelles nodales, de línea, de área y de giro).
- **Modal**: periodos, masa participativa en 6 direcciones, diafragma rígido, animación de modos.
- **Patrones, casos y combinaciones** como SAP2000; exporta **.e2k / .s2k / .f2k** para abrir el mismo modelo en ETABS, SAP2000 y SAFE.
- Solver **C++/Eigen compilado a WebAssembly**; visor 3D con three.js; mandos deslizantes que recalculan al instante.

![Zapata aislada sobre muelles de Winkler](docs/img/zapata_winkler.png)

### Ejemplos (se abren directo)
| Ejemplo | Enlace |
|---|---|
| Edificio de hormigón (pórticos + losas) | [`?t=edificio-hormigon`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=edificio-hormigon) |
| Zapata aislada sobre Winkler, validación contra SAFE | [`?t=zapata-aislada-validacion`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=zapata-aislada-validacion) |
| Losa de cimentación 6×8 m (contra SAFE) | [`?t=safe-bench-losa-cimentacion`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=safe-bench-losa-cimentacion) |
| Galpón industrial | [`?t=galpon`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=galpon) |
| Membrana CSI con giro normal (drilling) | [`?t=membrana-csi`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=membrana-csi) |
| Viga de cimentación, Ej. 7 del libro de Guerra | [`?t=viga-cim-guerra-ej7`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=viga-cim-guerra-ej7) |

Lista completa de ejemplos: [docs/EJEMPLOS.md](docs/EJEMPLOS.md)

### Cómo se verifica
Cada número se compara con **otro programa**, mismo modelo y misma malla nudo a nudo, brazos rígidos en cero; primero SAP2000, luego ETABS y SAFE. Algunos cierres (detalle en [`ESTADO_VS_ETABS.md`](ESTADO_VS_ETABS.md)):

| Qué | Juez | Diferencia |
|---|---|---|
| Galpón, solo pórticos, 609 nudos | SAP2000 24 · ETABS 22 | 0.001 % · 0.000 % |
| Modal, Paz & Leigh 6.3, 6 modos | ETABS 22 | 0.00 % |
| Shell-Thin, placa 8×8, 5 espesores | ETABS 22 | 0.000 % |
| Edificio con muros, 6 pisos (3333 / 3981 nudos) | SAP2000 24 · ETABS 22 | 0.0000 % en cada nudo |
| Cimentación real (9 zapatas, 225 muelles) leída del archivo | SAP2000 · ETABS · SAFE | 1.2e-8 % · 1.4e-8 % · 1.5e-3 % |
| Membrana, celda 12×12, 10 geometrías | ETABS 22 | 1.42 % medio |

Pruebas de regresión: `npm test` (552 pruebas según el README anterior).

---

## English

**Finite-element structural analysis in the browser — frames, slabs, walls and foundations — checked node by node against SAP2000, ETABS and SAFE.**

**▶ Try it now:** https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/

- 3D Timoshenko frames, trusses, H8 solids; Shell-Thin (DKQ), Shell-Thick (MITC4 + Wilson incompatible modes), membrane with drilling DOF (ITW 1990).
- Foundations on Winkler springs (nodal, line, area, rotational); modal analysis with 6-direction participating mass and rigid diaphragms.
- Load patterns, cases and combos as in SAP2000; exports `.e2k` / `.s2k` / `.f2k`.
- C++/Eigen solver compiled to WebAssembly; three.js viewer; sliders recompute instantly.
- **Verification:** same model, same mesh, compared with SAP2000 first, then ETABS and SAFE (table above; full detail in [`ESTADO_VS_ETABS.md`](ESTADO_VS_ETABS.md)). Shell formulations and sources: [`docs/ALGORITMOS_SHELL.md`](docs/ALGORITMOS_SHELL.md).
- Examples open by URL: `?t=edificio-hormigon`, `?t=zapata-aislada-validacion`, `?t=galpon` … (table above).

---

## Familia Hekatan · Hekatan family
| Programa | Para qué · What for | Abrir |
|---|---|---|
| **Hekatan Struct** | Estructuras FEM · structural FEM | [web](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/) |
| **Hekatan Geotechnic** | Taludes y muros (GeoFEM) · slopes & walls | [web](https://giorgioburbanelli89.github.io/hekatan-geotechnic/) |
| **Hekatan CAE (demos)** | Conexiones y piezas, resultados ya calculados · connections, precomputed results | [web](https://giorgioburbanelli89.github.io/hekatan-cae-demos/) |
| **Hekatan LISP** | Hojas de cálculo simbólicas · symbolic worksheets | [web](https://giorgioburbanelli89.github.io/hekatan-lisp/) |
| **Hekatan Math Studio** | Ecuaciones por nodos, simbólico, CAD · node-based equations | [web](https://giorgioburbanelli89.github.io/hekatan-mathstudio-web/) |
| **Hekatan Lab** | MATLAB `.m` → reporte · MATLAB `.m` → report | [web](https://giorgioburbanelli89.github.io/hekatan-lab/) · [Windows](https://github.com/GiorgioBurbanelli89/hekatan-lab/releases/latest) |
| **Hekatan Code** | Una hoja en 20+ lenguajes · one sheet, 20+ languages | [web](https://giorgioburbanelli89.github.io/hekatan-code/) |
| **Hekatan Modelos** | Formatos de archivo para escribir modelos (también con IA) · file formats | [repo](https://github.com/GiorgioBurbanelli89/hekatan-modelos) |

## Canales · Channels
[YouTube @hekatanengineers](https://www.youtube.com/@hekatanengineers) ·
[Telegram Hekatan Struct](https://t.me/+O8LNWA-kfuszZmI5) ·
[Telegram Hekatan Engineers](https://t.me/+q4ncaHE85t43Yjgx) ·
[LinkedIn — Jorge Burbano](https://www.linkedin.com/in/jorge-burbano-037444113/) ·
[TikTok @hekatan.engineers](https://www.tiktok.com/@hekatan.engineers)

## OpenSees

**ES.** Algunos archivos son traducciones/portes de OpenSees u otros programas con fines académicos y de verificación; conservan el aviso de copyright original © The Regents of the University of California y se rigen por la licencia de OpenSees (uso no comercial), no por la licencia de este repositorio (los de FEAPpv: © The Regents of the University of California, licencia de FEAPpv). El resto es código propio. OpenSees no está incluido (sin binarios); para correr los scripts, consigue OpenSees de la fuente oficial: [github.com/OpenSees/OpenSees](https://github.com/OpenSees/OpenSees) o [opensees.berkeley.edu](https://opensees.berkeley.edu), o `pip install openseespy`.

**EN.** Some files are translations/ports of OpenSees or other programs for academic and verification purposes; they keep the original copyright notice © The Regents of the University of California and are governed by the OpenSees license (non-commercial use), not by this repository's license (FEAPpv ones: © The Regents of the University of California, FEAPpv license). The rest is original code. OpenSees is not included (no binaries); to run the scripts, get OpenSees from the official source: [github.com/OpenSees/OpenSees](https://github.com/OpenSees/OpenSees) or [opensees.berkeley.edu](https://opensees.berkeley.edu), or `pip install openseespy`.

- `hekatan-fem/src/cpp/materials/Concrete02.cpp` — basado en Concrete02 de OpenSees · based on OpenSees Concrete02 (licencia OpenSees).
- `hekatan-fem/src/utils/placaAT.ts`, `validation/placa-navier/banco/placa_auricchio_taylor.py` y la función `getBendingK_AT` de `hekatan-fem/src/cpp/utils/shellQ4.cpp` — placa de Auricchio & Taylor (1994) transcrita de FEAPpv · transcribed from FEAPpv (licencia FEAPpv).
- `validation/opensees/` — modelos `.tcl`/`.py` propios y resultados de OpenSees (`.json`/`.csv`) para verificar · own scripts and OpenSees results for verification.
- `examples/src/shared/openseesIO.ts`, `tclIO.ts`, `examples/src/zapata-aislada/tclExporter.ts`, `opsPyExporter.ts` — exportan el modelo a OpenSees (Tcl/OpenSeesPy); no lo ejecutan · export only, they do not run OpenSees.

Abaqus®, SAP2000®, ETABS®, GEO5® son marcas de sus dueños; se nombran solo para comparar resultados, sin afiliación. · Abaqus®, SAP2000®, ETABS®, GEO5® are trademarks of their owners; named only to compare results, no affiliation.

## Licencia · License
MIT — ver [LICENSE](LICENSE). Es una ayuda de ingeniería: la revisión con la norma y la firma son del ingeniero responsable.
