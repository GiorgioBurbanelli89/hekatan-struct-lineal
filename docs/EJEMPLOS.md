# Hekatan Struct · Lista completa de ejemplos

Se abren directo con `?t=<id>` en https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/ . Volver a la [portada](../README.md).

_(Lista movida del README anterior; texto original en inglés.)_

Jump directly to any example with `?t=<id>` (122 examples total). The most relevant grouped by category:

**Plates & Shells**
- [`?t=plane`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=plane) — Plane Q4 cantilever wall (plane stress) w/ Wilson incompatible modes
- [`?t=plate-thin`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=plate-thin) — Kirchhoff thin plate (BFS Q4, 16-DOF)
- [`?t=plate-thick`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=plate-thick) — Mindlin-Reissner (MITC4) — ⚠️ needs a fine mesh, [see status](#validation-status)
- [`?t=plate-thick-validacion`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=plate-thick-validacion) — MITC4 validation vs SAP 2000
- [`?t=plate-q4`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=plate-q4) — Generic Q4 plate solver
- [`?t=triangular-plate`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=triangular-plate) — DKT triangular plate element
- [`?t=shell-thin`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=shell-thin) / [`?t=shell-thick`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=shell-thick) — Thin/Thick shell elements
- [`?t=layered-shell`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=layered-shell) — Composite layered shell
- [`?t=membrana-csi`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=membrana-csi) — CSI Shell-Membrane with drilling DOF
- [`?t=membrana-pstress`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=membrana-pstress) — Plane-stress membrane
- [`?t=shear-wall-q4`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=shear-wall-q4) — Shear wall meshed with Q4
- [`?t=cantilever-beam-q4`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=cantilever-beam-q4) / [`?t=placa-cantilever-q4`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=placa-cantilever-q4) — Cantilever benchmarks
- [`?t=membrana`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=membrana) — Membrane (plane stress) — Hekatan vs SAP -0.23%
- [`?t=plate-with-beams`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=plate-with-beams) — Plate + perimeter beams (vs SAP benchmark)
- [`?t=slab-beams-columns`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=slab-beams-columns) — Slab + perimeter beams + columns (1-story benchmark)
- [`?t=benchmark-safe-ex01-plate`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=benchmark-safe-ex01-plate) — SAFE Ex.1 · Rectangular SS plate (Timoshenko)
- [`?t=benchmark-safe-ex04-plate-beams`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=benchmark-safe-ex04-plate-beams) — SAFE Ex.4 · Plate + elastic beams (Timoshenko, λ=4)
- [`?t=plate`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=plate) — Generic plate (legacy)

**Foundations & Soil**
- [`?t=zapata-aislada`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=zapata-aislada) — Isolated footing + Winkler springs (11 soil types, NEC-SE-GC)
- [`?t=zapata-aislada-validacion`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=zapata-aislada-validacion) — Isolated footing validation vs SAFE
- [`?t=zapata-viga-amarre`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=zapata-viga-amarre) — Strap-beam footing
- [`?t=safe-bench-viga-cimentacion`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=safe-bench-viga-cimentacion) — Strip footing: shell + frame beam + pedestals (composite model)
- [`?t=viga-cim-guerra-ej7`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=viga-cim-guerra-ej7) — **Ejercicio 7 Libro Guerra MDI** (L=17.20m, 4 cols c/M, shell+frame model)
- [`?t=viga-cim-guerra-ej7-tinv`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=viga-cim-guerra-ej7-tinv) — **Ej.7 Guerra, variante T invertida** (Hetényi · frame T-section + pedestales, sin shell)
- [`?t=safe-bench-losa-cimentacion`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=safe-bench-losa-cimentacion) — Mat foundation 6×8m (cross-validated vs SAFE)
- [`?t=safe-bench-zapata-combinada`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=safe-bench-zapata-combinada) — Combined footing 4×2m
- [`?t=safe-bench-zapata-conectada`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=safe-bench-zapata-conectada) — Connected footings 5×1m, variable t
- [`?t=safe-bench-zapata-comparativa`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=safe-bench-zapata-comparativa) — 🎓 ISSE comparativa: Empotrada vs Winkler vs Vesic (5 autores)

**📚 Libros · SAFE - Marcelo Guerra MDI** (cimentaciones validadas contra libro Guerra)
- [`?t=guerra-ej1-zapata-cuadrada`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=guerra-ej1-zapata-cuadrada) — Ej.1 · Zapata aislada cuadrada 3.45×3.45×0.45m
- [`?t=guerra-ej2-zapata-rectangular-sismo`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=guerra-ej2-zapata-rectangular-sismo) — Ej.2 · Zapata rectangular + sismo 4.60×4.00 (e>L/6)
- [`?t=guerra-ej3-zapata-rectangular-eccentricidad-grande`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=guerra-ej3-zapata-rectangular-eccentricidad-grande) — Ej.3 · Excentricidad GRANDE (e=1.29m, M_live=96 t·m)
- [`?t=guerra-ej4-zapata-combinada-rectangular`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=guerra-ej4-zapata-combinada-rectangular) — Ej.4 · Combinada rectangular (2 cols 90/100, L=7.50m)
- [`?t=guerra-ej5-zapata-combinada-trapezoidal`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=guerra-ej5-zapata-combinada-trapezoidal) — Ej.5 · Combinada **trapezoidal** (B1=3.75 → B2=1.60)
- [`?t=guerra-ej6-zapata-unida-viga-amarre`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=guerra-ej6-zapata-unida-viga-amarre) — Ej.6 · Zapata unida con **viga de amarre** (2 zapatas + frame V45×95)
- [`?t=guerra-ej7-viga-cimentacion-new`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=guerra-ej7-viga-cimentacion-new) — Ej.7 NEW · Viga de cimentación L=17.20m, 4 cols (shell único)
- [`?t=viga-cim-guerra-ej7`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=viga-cim-guerra-ej7) — Ej.7 · Variante shell+frame+pedestal
- [`?t=viga-cim-guerra-ej7-tinv`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=viga-cim-guerra-ej7-tinv) — Ej.7 · Variante **T invertida** (Hetényi)
- [`?t=guerra-ej8-losa-cimentacion`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=guerra-ej8-losa-cimentacion) — Ej.8 · Losa de cimentación (raft 23×21m, 16 cols grid 4×4)

- [`?t=placa-base`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=placa-base) — Steel column base plate
- [`?t=placa-base-cft`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=placa-base-cft) — CFT column base plate
- [`?t=placa-base-h`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=placa-base-h) / [`?t=placa-base-hueca`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=placa-base-hueca) — H + hollow profile bases
- [`?t=viga-medio-elastico`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=viga-medio-elastico) — Beam on elastic foundation (Winkler)
- [`?t=bulbo-presiones-suelo`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=bulbo-presiones-suelo) — Soil pressure bulb diagram
- [`?t=slope-stability`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=slope-stability) — Slope stability analysis

**Convención de modelado para cimentaciones compuestas (z=0 cara inferior):**
Para `safe-bench-viga-cimentacion`, `viga-cim-guerra-ej7` y `viga-cim-guerra-ej7-tinv` (modelos shell+frame y T-section), todos los frames y el shell de la zapata comparten el plano `z=0` (cara INFERIOR de la cimentación, donde se anclan los aceros longitudinal de viga y vertical de columna). Cada elemento se extruye HACIA ARRIBA con sus dimensiones reales: zapata → z=t_zap, viga → z=h_viga, pedestal → z=h_viga+h_ped. La unión es automática por compartir nodos en z=0 (sin rigid links). Las cargas P,M se aplican en el TOP del pedestal. Ver `insertion-points-preview.html` para diagramas explicativos de la sección transversal y vista lateral.

**Building variants** (AISC 360-22 / ACI 318-22 / ASCE 7-22)
- [`?t=edificio-hormigon`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=edificio-hormigon) — Concrete moment frame (IMF/SMF)
- [`?t=edificio-acero-v2`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=edificio-acero-v2) — Steel W moment frame (OMF/IMF/SMF)
- [`?t=edificio-mixto`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=edificio-mixto) — Composite (concrete columns + steel W beams)
- [`?t=edificio-muros`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=edificio-muros) — Concrete + Special RC shear walls (ACI 318-22 §18.10)
- [`?t=edificio-dual`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=edificio-dual) — Dual system (composite + walls + braces, R=7)
- [`?t=edificio-aporticado`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=edificio-aporticado) — Generic frame building
- [`?t=edificio-con-losa`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=edificio-con-losa) — Building with slab membrane
- [`?t=edificio-con-muros`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=edificio-con-muros) — Variant with embedded walls
- [`?t=edificio-ladera`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=edificio-ladera) — Building on slope (asymmetric supports)
- [`?t=edificio-comparativa-fem`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=edificio-comparativa-fem) — Side-by-side FEM comparison
- [`?t=edif-acero`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=edif-acero) — Steel building (legacy)
- [`?t=mezanine`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=mezanine) / [`?t=galpon`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=galpon) — Mezzanine + industrial warehouse

All buildings support the **Rigid Diaphragm** toggle (ASCE 7-22 §12.3.1) in the *Avanzado* folder, adjustable *Secciones por Piso* / *Luces por Vano* via `dynamicParams`, and separate XY / Z deform scales in Settings.

**Frames, beams & trusses**
- [`?t=1d-mesh`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=1d-mesh) / [`?t=2d-mesh`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=2d-mesh) / [`?t=3d-structure`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=3d-structure) — Mesh tutorials (1D/2D/3D)
- [`?t=truss`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=truss) / [`?t=advanced-truss`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=advanced-truss) / [`?t=truss-gen`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=truss-gen) — Truss systems
- [`?t=portico-2d`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=portico-2d) — 2D portal frame
- [`?t=beams`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=beams) / [`?t=viga-doble-t`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=viga-doble-t) — Beam elements
- [`?t=axial-bar`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=axial-bar) / [`?t=barra-axial`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=barra-axial) — Axial bar elements
- [`?t=releases-demo`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=releases-demo) — Member end releases
- [`?t=cerramiento`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=cerramiento) — Cerramiento (pórtico plano N vanos, construcción cotidiana)

**CFT (Concrete-Filled Tubes)**
- [`?t=columna-cft`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=columna-cft) — CFT column (beam element, AISC 360-22 §I)
- [`?t=columna-cft-h8`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=columna-cft-h8) — CFT column with H8 solid elements
- [`?t=benchmark-cft`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=benchmark-cft) / [`?t=benchmark-cft-cantilever`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=benchmark-cft-cantilever) — Validation vs ETABS

**Steel & RC connections**
- [`?t=conexion-bfp`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=conexion-bfp) — Bolted Flange Plate (AISC 358 §7)
- [`?t=conexion-rbs`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=conexion-rbs) — Reduced Beam Section (AISC 358 §5)
- [`?t=conexion-end-plate`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=conexion-end-plate) — End-Plate Moment Connection
- [`?t=conexion-diafragma-cft`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=conexion-diafragma-cft) — Diaphragm-through CFT connection
- [`?t=bolt-hole-detail`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=bolt-hole-detail) — Bolt hole detail visualization

**Benchmarks (validation against textbooks + commercial software)**
- [`?t=benchmark-3way`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=benchmark-3way) — 3-way comparison (Hekatan / ETABS / hand calc)
- [`?t=benchmark-concrete-beam`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=benchmark-concrete-beam) / [`?t=benchmark-concrete-cantilever`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=benchmark-concrete-cantilever) — Concrete beam tests
- [`?t=benchmark-steel-beam`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=benchmark-steel-beam) / [`?t=benchmark-steel-cantilever`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=benchmark-steel-cantilever) — Steel beam tests

*Vigas W1 / W2 — n-DOF axial & flexion benchmarks*
- [`?t=W1_barra_axial`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=W1_barra_axial) — W1 · Barra axial genérica (1 DOF)
- [`?t=W2_viga_axial_concrete_cantilever`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=W2_viga_axial_concrete_cantilever) — Viga axial Hormigón 30×30 (1 DOF)
- [`?t=W2_viga_axial_cantilever`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=W2_viga_axial_cantilever) — Viga axial Acero I-450 (1 DOF)
- [`?t=W2_viga_axial_composite_cantilever`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=W2_viga_axial_composite_cantilever) — Viga axial Compuesta Slab (IPE+losa colaborante) (1 DOF)
- [`?t=W2_viga_axial_composite_encased_cantilever`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=W2_viga_axial_composite_encased_cantilever) — Viga axial Compuesta SRC Encased (1 DOF)
- [`?t=W2_viga_flexion_concrete_cantilever`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=W2_viga_flexion_concrete_cantilever) — Viga flexión Hormigón 30×60 (2 DOF)
- [`?t=W2_viga_flexion_steel_cantilever`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=W2_viga_flexion_steel_cantilever) — Viga flexión Acero IPE 300 (2 DOF)
- [`?t=W2_viga_flexion_composite_slab_cantilever`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=W2_viga_flexion_composite_slab_cantilever) — Viga flexión Compuesta Slab (2 DOF)
- [`?t=W2_viga_flexion_composite_encased_cantilever`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=W2_viga_flexion_composite_encased_cantilever) — Viga flexión Compuesta SRC Encased (2 DOF)

*Mario Paz "Structural Dynamics" 6ª ed.*
- [`?t=benchmark-paz-4-1`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=benchmark-paz-4-1) — Paz 4.1 (1-DOF rectangular impulse)
- [`?t=benchmark-paz-6-1`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=benchmark-paz-6-1) — Paz 6.1 (Newmark-β canónico 1-DOF)
- [`?t=benchmark-paz-7-1`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=benchmark-paz-7-1) — Paz 7.1 (2-story shear building)
- [`?t=benchmark-paz-8-1`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=benchmark-paz-8-1) — Paz 8.1 (2-DOF triangular impulse)
- [`?t=benchmark-paz-9-3`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=benchmark-paz-9-3) — Paz 9.3 (4-story uniform shear building)
- [`?t=benchmark-paz-10-7`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=benchmark-paz-10-7) — Paz 10.7 (fixed-fixed beam, 4 elementos)
- [`?t=benchmark-paz-11-1`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=benchmark-paz-11-1) — Paz 11.1 (plane frame inclinado 45°)
- [`?t=benchmark-paz-12-1`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=benchmark-paz-12-1) — Paz 12.1 (grid frame 3D horizontal)
- [`?t=benchmark-paz-13-1`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=benchmark-paz-13-1) — Paz 13.1 (space frame 3D, 5 nodos)

**Iconic 3D structures**
- [`?t=burj-khalifa`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=burj-khalifa) / [`?t=twisted-tower`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=twisted-tower) / [`?t=tower-3d`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=tower-3d) — Tower models
- [`?t=cable-stayed-bridge`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=cable-stayed-bridge) / [`?t=tablero-puente`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=tablero-puente) — Bridge models
- [`?t=sydney-opera`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=sydney-opera) — Sydney Opera House shells
- [`?t=gateway-arch`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=gateway-arch) — Gateway Arch catenary
- [`?t=diagrid`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=diagrid) — Diagrid structural system
- [`?t=pergola`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=pergola) — Pergola / canopy

**Slabs & design**
- [`?t=slab-designer`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=slab-designer) — Slab design module
- [`?t=building`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=building) — Generic building generator
- [`?t=solid-cube-fem`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=solid-cube-fem) — Solid H8 cube FEM

**CAD & Modeling tools**
- [`?t=new-blank`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=new-blank) — **Blank canvas** for drawing from scratch (see CAD Tools section below)
- [`?t=cad-draw`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=cad-draw) / [`?t=cad-editor`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=cad-editor) — CAD-style drawing tools
- [`?t=drawing`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=drawing) — Basic 2D drawing
- [`?t=cli-modeler`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=cli-modeler) — CLI-style parametric modeling

**Utilities & tutorials**
- [`?t=fem-explained`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=fem-explained) — Step-by-step FEM explainer
- [`?t=calc-editor`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=calc-editor) — Calc editor (Calcpad integration)
- [`?t=report`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=report) — Auto-generated reports
- [`?t=color-map`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=color-map) / [`?t=curves`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=curves) / [`?t=tables`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=tables) — UI components
- [`?t=tutorials`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=tutorials) — Tutorial index
- [`?t=csi-importer`](https://giorgioburbanelli89.github.io/hekatan-struct-lineal/workspace/?t=csi-importer) — Import E2K / S2K files
