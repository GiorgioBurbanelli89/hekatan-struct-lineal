import * as THREE from "three";
import van, { State } from "vanjs-core";
import { AnalyzeOutputs, Node } from "hekatan-fem";
import { Mesh } from "hekatan-fem";
import { Settings } from "../settings/getSettings";

import { ejesCSI, diagramaCSI, ladoPositivo, valorEnX, esCurvo } from "./utils/diagramaCSI";
import { CurvaResult } from "./resultObjects/CurvaResult";
import { ConstantResult } from "./resultObjects/ConstantResult";
import { unidades, num } from "../../unidades";
import { LinearResult } from "./resultObjects/LinearResult";
import { IResultObject } from "./resultObjects/IResultObject";

enum ResultType {
  normals = "normals",
  shearsY = "shearsY",
  shearsZ = "shearsZ",
  torsions = "torsions",
  bendingsY = "bendingsY",
  bendingsZ = "bendingsZ",
}

export function frameResults(
  mesh: Mesh,
  settings: Settings,
  derivedNodes: State<Node[]>,
  deridedDisplayScale: State<number>
): THREE.Group {
  /**
   * El tamaño del diagrama sale del MODELO, no de la rejilla.
   *
   * Antes era `0.05 · gridSize`: con la rejilla de 30 m que trae el lienzo, un
   * pórtico de 6 m salía con un diagrama de metro y medio y el rótulo encima —
   * tapaba la estructura entera y había que irse a «Display scale» a bajarlo a
   * mano. Va con la diagonal de lo que hay dibujado, que es lo que hacen ETABS y
   * SAP: el diagrama se ve igual de grande en un edificio que en una viga.
   * `displayScale` sigue mandando encima, para el que quiera más o menos.
   */
  const tamañoBase = (): number => {
    const N = derivedNodes.rawVal;
    if (!N?.length) return 0.05 * settings.gridSize.rawVal;
    const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
    for (const n of N) for (let i = 0; i < 3; i++) {
      if (n[i] < mn[i]) mn[i] = n[i];
      if (n[i] > mx[i]) mx[i] = n[i];
    }
    const diag = Math.hypot(mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]);
    if (!isFinite(diag) || diag <= 0) return 0.05 * settings.gridSize.rawVal;
    return 0.025 * diag;
  };

  // init
  const group = new THREE.Group();
  const resultObjects = {
    [ResultType.normals]: ConstantResult,
    [ResultType.shearsY]: ConstantResult,
    [ResultType.shearsZ]: ConstantResult,
    [ResultType.torsions]: ConstantResult,
    [ResultType.bendingsY]: LinearResult,
    [ResultType.bendingsZ]: LinearResult,
  };

  // on settings.elementResults & deformedShape, model clear and create visuals
  van.derive(() => {
    settings.deformedShape.val; // triggers update
    derivedNodes.val; // triggers update

    if (settings.frameResults.val == "none") return;

    group.children.forEach((c) => (c as IResultObject).dispose());
    group.clear();

    const resultType =
      ResultType[settings.frameResults.rawVal as keyof typeof ResultType];

    // N, V2, V3 en fuerza; T, M2, M3 en F·L del sistema elegido (antes SI crudo con 4 decimales, sin unidad)
    const U = unidades();
    const esMomento = resultType === ResultType.torsions || resultType === ResultType.bendingsY || resultType === ResultType.bendingsZ;
    const etiqueta = (v: number) => esMomento ? `${num(U.momento(v))} ${U.uM}` : `${num(U.fuerza(v))} ${U.uF}`;
    // escala común: el mayor |valor| del diagrama, también DENTRO de las barras (el centro de una viga cargada)
    const maxDiagrama = maxConVano(mesh, resultType);
    mesh.analyzeOutputs?.rawVal[resultType]?.forEach((result, index) => {
      const element = mesh.elements?.rawVal[index] ?? [0, 1]; // TODO: improve this
      const node1 = derivedNodes.rawVal[element[0]];
      const node2 = derivedNodes.rawVal[element[1]];
      // ⚠️ Si el nudo no está, `new THREE.Vector3(...node2)` revienta con
      // «a is not iterable» y se lleva por delante TODO el visor. Pasa al pedir un
      // diagrama en un modelo que aún no se ha calculado, o dibujado a mano en el
      // CAD: hay salidas de una corrida anterior y no hay nudos que las sostengan.
      // Se salta ese elemento y se sigue, que es lo que espera quien pulsa la tecla.
      if (!node1 || !node2) return;
      const length = new THREE.Vector3(...node2).distanceTo(
        new THREE.Vector3(...node1)
      );
      // Los ejes y el signo de ETABS (ver utils/diagramaCSI.ts). Antes iba la tríada
      // vieja con un `flipAxis` por tipo: V2 y M3 salían en HORIZONTAL, fuera
      // del plano del pórtico, y el momento con el signo cambiado.
      const ang = (mesh as any).elementInputs?.rawVal?.localAngles?.get?.(index) ?? 0;
      const ejes = ejesCSI(node1, node2, ang);
      const lado = ladoPositivo(resultType, ejes);
      const ex = new THREE.Vector3(...ejes.e1), ey = new THREE.Vector3(...lado);
      // la figura se dibuja en su plano x-y: x a lo largo de la barra, y hacia el lado
      // donde va un valor positivo
      const rotation = new THREE.Matrix4().makeBasis(ex, ey, ex.clone().cross(ey));
      // CON CARGA DE VANO (peso propio, frameload): el momento es una parábola y el cortante cambia de signo dentro;
      // se dibuja por estaciones (1-dic-2026). Antes: recta entre extremos y el cortante como una constante.
      const q = (mesh.analyzeOutputs?.rawVal as any)?.cargaVano?.get?.(index);
      const planoCargado = esCurvo(resultType, q) ||
        (resultType === ResultType.shearsY && Math.abs(q?.[1] ?? 0) > 1e-12) ||
        (resultType === ResultType.shearsZ && Math.abs(q?.[2] ?? 0) > 1e-12) ||
        (resultType === ResultType.normals && Math.abs(q?.[0] ?? 0) > 1e-12);
      if (planoCargado) {
        const NE = 16, xs = Array.from({ length: NE + 1 }, (_, k) => (k / NE) * length);
        const vals = xs.map((x) => valorEnX(resultType, result, q, length, x));
        const obj = new CurvaResult(node1, rotation, ex, ey, xs, vals, maxDiagrama, etiqueta);
        obj.updateScale(tamañoBase() * deridedDisplayScale.rawVal);
        group.add(obj);
        return;
      }
      const [di, dj] = diagramaCSI(resultType, result);
      // LinearResult escribe result[0] en el nudo i y −result[1] en el j;
      // ConstantResult escribe result[1]
      const res: [number, number] = resultObjects[resultType] === LinearResult ? [di, -dj] : [di, dj];
      const normalizedResult = res.map((n) => n / (maxDiagrama === 0 ? 1 : maxDiagrama));
      const resultObject = new resultObjects[resultType](
        node1,
        node2,
        length,
        rotation,
        res,
        normalizedResult,
        false,
        etiqueta,
      );

      resultObject.updateScale(tamañoBase() * deridedDisplayScale.rawVal);

      group.add(resultObject);
    });
  });

  // on deridedDisplayScale update scale
  van.derive(() => {
    deridedDisplayScale.val; // trigger updates

    if (settings.frameResults.rawVal == "none") return;

    settings.gridSize.val;   // se sigue mirando: si no hay nada dibujado, manda la rejilla
    const size = tamañoBase();
    group.children.forEach((c) =>
      (c as IResultObject).updateScale(size * deridedDisplayScale.rawVal)
    );
  });

  // on settings.elementResults update viability
  van.derive(() => {
    group.visible = settings.frameResults.val != "none";
  });

  return group;
}

function maxConVano(mesh: Mesh, clave: string): number {
  const A: any = mesh.analyzeOutputs?.rawVal ?? {};
  let max = findMax(A[clave]);
  const N = mesh.nodes?.rawVal ?? [], E = mesh.elements?.rawVal ?? [];
  A.cargaVano?.forEach?.((q: number[], e: number) => {
    const r = A[clave]?.get?.(e), el = E[e];
    if (!r || !el || el.length !== 2 || !esCurvo(clave, q)) return;
    const a = N[el[0]], b = N[el[1]];
    if (!a || !b) return;
    const L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    for (let k = 1; k < 16; k++) max = Math.max(max, Math.abs(valorEnX(clave, r, q, L, (k / 16) * L)));
  });
  return max;
}

function findMax(nodeOutputs: AnalyzeOutputs[ResultType]): number {
  let max: number = 0;

  // ⚠️ En VALOR ABSOLUTO. Con `Math.max` a secas, un diagrama entero NEGATIVO
  // —el momento de un pórtico bajo viento, sin ir más lejos— dejaba el máximo en
  // 0, no se normalizaba nada y se dibujaban los kN·m EN CRUDO: picos de cientos
  // de metros tapando el edificio. El axil y el cortante se salvaban por poco.
  nodeOutputs?.forEach((node) => {
    const maxInNode = Math.max(...(node ?? [0, 0]).map((v) => Math.abs(v)));
    if (maxInNode > max) max = maxInNode;
  });

  return max;
}
