// Kleiner Mesh-Sammler: Quader und Flaechen mit Vertexfarben in einer Geometrie.
import * as THREE from 'three';

const tmp = new THREE.Color();
export class Builder {
  constructor() { this.p = []; this.n = []; this.c = []; this.u = []; }
  // Ecken: unten links, unten rechts, oben rechts, oben links. shade: Helligkeit je Ecke
  quad(a, b, c, d, color, shade = [1, 1, 1, 1], uv = [0, 0, 1, 1]) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    tmp.set(color);
    const v = [a, b, c, d], t = [[uv[0], uv[1]], [uv[2], uv[1]], [uv[2], uv[3]], [uv[0], uv[3]]];
    for (const i of [0, 1, 2, 0, 2, 3]) {
      this.p.push(...v[i]);
      this.n.push(nx, ny, nz);
      this.c.push(tmp.r * shade[i], tmp.g * shade[i], tmp.b * shade[i]);
      this.u.push(...t[i]);
    }
    return this;
  }
  box(x0, y0, z0, x1, y1, z1, color, { front = [1, 1, 1, 1], top = [1, 1, 1, 1], skip = '' } = {}) {
    const q = (k, ...a) => skip.includes(k) || this.quad(...a);
    q('f', [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], color, front);
    q('b', [x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], color);
    q('r', [x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], color);
    q('l', [x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], color);
    q('t', [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], color, top);
    q('u', [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], color);
    return this;
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2));
    return g;
  }
}
