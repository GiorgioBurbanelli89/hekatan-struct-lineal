import * as THREE from "three";
import { Node } from "hekatan-fem";
import { Text } from "../Text";
import { IResultObject } from "./IResultObject";
import { getTheme } from "../../../theme";

/**
 * Diagrama de barra por ESTACIONES (1-dic-2026): el momento con carga de vano es una PARÁBOLA (peso propio, frameload),
 * no la recta entre los extremos que dibuja LinearResult; y el cortante, una recta que cambia de signo. Se dibuja como
 * ETABS: relleno azul (+) / rojo (−) cortado en los ceros, contorno, y rótulos en los extremos y en el pico interior.
 *
 * xs   estaciones 0 … L desde el nudo i
 * vals valor del DIAGRAMA (signo de ETABS) en cada estación
 * ex, ey  eje de la barra y lado hacia el que se pinta un valor positivo (globales, unitarios)
 */
export class CurvaResult extends THREE.Group implements IResultObject {
  private partes: Array<THREE.Mesh | THREE.Line> = [];
  private textos: Array<{ t: Text; x: number; vn: number }> = [];
  private readonly n1: THREE.Vector3;
  private readonly ex: THREE.Vector3;
  private readonly ey: THREE.Vector3;

  constructor(node1: Node, rotation: THREE.Matrix4, ex: THREE.Vector3, ey: THREE.Vector3,
              xs: number[], vals: number[], maxAbs: number, etiqueta: (v: number) => string) {
    super();
    this.n1 = new THREE.Vector3(...node1);
    this.ex = ex.clone().normalize();
    this.ey = ey.clone().normalize();
    const m = maxAbs > 0 ? maxAbs : 1;
    const vn = vals.map((v) => v / m);
    // relleno: un trapecio por tramo, partido en el cero si cambia de signo
    const pos: number[] = [], neg: number[] = [];
    const tri = (dst: number[], a: number[], b: number[], c: number[]) => dst.push(...a, 0, ...b, 0, ...c, 0);
    for (let k = 0; k + 1 < xs.length; k++) {
      const x0 = xs[k], x1 = xs[k + 1], y0 = vn[k], y1 = vn[k + 1];
      const quad = (xa: number, ya: number, xb: number, yb: number) => {
        const dst = (ya + yb) >= 0 ? pos : neg;
        tri(dst, [xa, 0], [xb, 0], [xb, yb]);
        tri(dst, [xa, 0], [xb, yb], [xa, ya]);
      };
      if (y0 * y1 < 0) {
        const xc = x0 + (x1 - x0) * (y0 / (y0 - y1));
        quad(x0, y0, xc, 0); quad(xc, 0, x1, y1);
      } else quad(x0, y0, x1, y1);
    }
    const malla = (arr: number[], color: number) => {
      if (!arr.length) return;
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(arr, 3));
      const me = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }));
      this.partes.push(me);
    };
    malla(pos, 0x005f73);
    malla(neg, 0xae2012);
    // contorno: eje + curva
    const pts = [new THREE.Vector3(0, 0, 0), ...xs.map((x, k) => new THREE.Vector3(x, vn[k], 0)),
                 new THREE.Vector3(xs[xs.length - 1], 0, 0)];
    this.partes.push(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts),
                                    new THREE.LineBasicMaterial({ color: getTheme().resultOutline })));
    for (const p of this.partes) {
      p.position.copy(this.n1);
      p.rotation.setFromRotationMatrix(rotation);
      this.add(p);
    }
    // rótulos: extremos y el pico interior (si lo hay)
    const idx = new Set<number>([0, xs.length - 1]);
    let kMax = -1;
    for (let k = 1; k < xs.length - 1; k++) if (kMax < 0 || Math.abs(vals[k]) > Math.abs(vals[kMax])) kMax = k;
    if (kMax > 0 && Math.abs(vals[kMax]) > Math.max(Math.abs(vals[0]), Math.abs(vals[xs.length - 1])) * 1.001 + 1e-9) idx.add(kMax);
    else if (kMax > 0 && vals[0] * vals[xs.length - 1] > 0 && vals[kMax] * vals[0] < 0) idx.add(kMax);   // cambia de signo dentro
    for (const k of idx) {
      const t = new Text(etiqueta(vals[k]));
      this.textos.push({ t, x: xs[k], vn: vn[k] });
      this.add(t);
    }
  }

  updateScale(scale: number) {
    for (const p of this.partes) p.scale.set(1, scale * 2, 1);
    for (const { t, x, vn } of this.textos) {
      t.updateScale(scale * 0.6);
      const off = vn * scale * 2 + Math.sign(vn || 1) * scale * 0.5;
      t.position.copy(this.n1).addScaledVector(this.ex, x).addScaledVector(this.ey, off);
    }
  }

  dispose() {
    for (const p of this.partes) {
      p.geometry.dispose();
      (p.material as THREE.Material).dispose();
    }
    for (const { t } of this.textos) t.dispose();
  }
}
