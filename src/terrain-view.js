// Desenha um terreno que cede (soil.js). O mapa inteiro usa uma malha simples; os pedaços por onde uma
// roda passou ganham uma malha fina, em que só os pontos mexidos são atualizados.
import * as THREE from 'three';
import { CELL, FINE, terrainHeight } from './soil.js';

const CHUNK = 10; // metros
const SIDE = CHUNK / FINE + 1; // pontos por lado de um pedaço fino
const COLORS = {
  sand: { base: 0xe9d3a4, deep: 0xb08c55, dust: 0xdcc391 },
  snow: { base: 0xe4edf7, deep: 0x96adc8, dust: 0xffffff },
  mud: { base: 0x9a7857, deep: 0x46311f, dust: 0x5b412b },
  gravel: { base: 0xc4beb2, deep: 0x7c766c, dust: 0xa39d92 },
};
const PAPER = new THREE.Color(0xf4f6f8);
export const dustColor = (soil) => new THREE.Color(COLORS[soil].dust);

let fineIndex;
function gridIndex(side) {
  const list = [];
  for (let j = 0; j < side - 1; j++) for (let i = 0; i < side - 1; i++) {
    const a = j * side + i;
    list.push(a, a + side, a + 1, a + 1, a + side, a + side + 1);
  }
  return new THREE.BufferAttribute(new Uint16Array(list), 1);
}

export class TerrainView {
  constructor(area, material) {
    this.area = area;
    this.material = material;
    this.group = new THREE.Group();
    this.base = new THREE.Color(COLORS[area.soil].base);
    this.deep = new THREE.Color(COLORS[area.soil].deep);
    this.chunks = new Map();
    this.#slopes();
    this.#createCoarse();
  }

  /** Inclinação do relevo em cada ponto da grade de 1 m, para o sombreado ficar liso. */
  #slopes() {
    const { nx, nz, heights } = this.area;
    this.dx = new Float32Array(heights.length);
    this.dz = new Float32Array(heights.length);
    const at = (i, j) => heights[Math.max(0, Math.min(nz, j)) * (nx + 1) + Math.max(0, Math.min(nx, i))];
    for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) {
      const k = j * (nx + 1) + i;
      this.dx[k] = (at(i + 1, j) - at(i - 1, j)) / (2 * CELL);
      this.dz[k] = (at(i, j + 1) - at(i, j - 1)) / (2 * CELL);
    }
  }

  #lerp(field, x, z) {
    const { nx, nz, x0, z0 } = this.area;
    const u = Math.max(0, Math.min(nx - 1e-6, (x - x0) / CELL));
    const v = Math.max(0, Math.min(nz - 1e-6, (z - z0) / CELL));
    const [i, j] = [Math.floor(u), Math.floor(v)];
    const [s, t] = [u - i, v - j];
    const a = j * (nx + 1) + i;
    const b = a + nx + 1;
    return (field[a] * (1 - s) + field[a + 1] * s) * (1 - t) + (field[b] * (1 - s) + field[b + 1] * s) * t;
  }

  /** Cor de um ponto: mais escura onde é mais mole, e mais ainda onde já afundou. */
  #color(soft, depth, out) {
    const wet = this.area.soil === 'mud' ? Math.max(0, soft - 0.62) * 1.3 : 0;
    const worn = Math.max(0, Math.min(1, depth / (this.area.soil === 'snow' ? 0.14 : 0.07)));
    out.copy(PAPER).lerp(this.base, Math.min(1, soft * 2.5)).lerp(this.deep, Math.max(-0.15, Math.min(0.95, wet + worn * 0.8 - (depth < 0 ? 0.1 : 0))));
  }

  #createCoarse() {
    const { area } = this;
    const { positions, indices, softness } = area;
    const count = positions.length / 3;
    const normals = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const uvs = new Float32Array(count * 2);
    const color = new THREE.Color();
    const n = new THREE.Vector3();
    for (let k = 0; k < count; k++) {
      n.set(-this.dx[k], 1, -this.dz[k]).normalize().toArray(normals, k * 3);
      this.#color(softness[k], 0, color);
      color.toArray(colors, k * 3);
      uvs[k * 2] = positions[k * 3] / 10;
      uvs[k * 2 + 1] = positions[k * 3 + 2] / 10;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geometry.setIndex(indices);
    this.coarse = new THREE.Mesh(geometry, this.material);
    this.group.add(this.coarse);
  }

  /** Tira da malha simples os quadrados que já têm malha fina. */
  #cutCoarse() {
    const { nx, nz } = this.area;
    const list = [];
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      if (this.chunks.has(`${Math.floor((i * CELL) / CHUNK)},${Math.floor((j * CELL) / CHUNK)}`)) continue;
      const a = j * (nx + 1) + i;
      const b = a + nx + 1;
      list.push(a, b, a + 1, a + 1, b, b + 1);
    }
    this.coarse.geometry.setIndex(list);
  }

  #createChunk(ci, cj, soil) {
    const { x0, z0, softness } = this.area;
    const geometry = new THREE.BufferGeometry();
    const make = (size) => new THREE.BufferAttribute(new Float32Array(SIDE * SIDE * size), size).setUsage(THREE.DynamicDrawUsage);
    const chunk = { ci, cj, position: make(3), normal: make(3), color: make(3), soft: new Float32Array(SIDE * SIDE), height: new Float32Array(SIDE * SIDE), sx: new Float32Array(SIDE * SIDE), sz: new Float32Array(SIDE * SIDE) };
    const uv = make(2);
    for (let j = 0; j < SIDE; j++) for (let i = 0; i < SIDE; i++) {
      const k = j * SIDE + i;
      const x = x0 + ci * CHUNK + i * FINE;
      const z = z0 + cj * CHUNK + j * FINE;
      chunk.height[k] = terrainHeight(this.area, x, z);
      chunk.sx[k] = this.#lerp(this.dx, x, z);
      chunk.sz[k] = this.#lerp(this.dz, x, z);
      chunk.soft[k] = this.#lerp(softness, x, z);
      chunk.position.setXYZ(k, x, chunk.height[k], z);
      uv.setXY(k, x / 10, z / 10);
    }
    geometry.setAttribute('position', chunk.position);
    geometry.setAttribute('normal', chunk.normal);
    geometry.setAttribute('color', chunk.color);
    geometry.setAttribute('uv', uv);
    geometry.setIndex(fineIndex ??= gridIndex(SIDE));
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(x0 + (ci + 0.5) * CHUNK, 2, z0 + (cj + 0.5) * CHUNK), CHUNK);
    chunk.mesh = new THREE.Mesh(geometry, this.material);
    this.group.add(chunk.mesh);
    this.chunks.set(`${ci},${cj}`, chunk);
    this.#write(chunk, soil, 0, 0, SIDE - 1, SIDE - 1);
    this.#cutCoarse();
  }

  /** Reescreve os pontos i0..i1, j0..j1 de um pedaço a partir da grade de sulcos. */
  #write(chunk, soil, i0, j0, i1, j1) {
    const { cols, rows } = soil;
    const ox = (chunk.ci * CHUNK) / FINE;
    const oz = (chunk.cj * CHUNK) / FINE;
    const at = (i, j) => soil.at(Math.max(0, Math.min(cols - 1, i)), Math.max(0, Math.min(rows - 1, j)));
    const n = new THREE.Vector3();
    const color = new THREE.Color();
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const k = j * SIDE + i;
      const [gi, gj] = [ox + i, oz + j];
      const d = at(gi, gj);
      chunk.position.setY(k, chunk.height[k] - d);
      n.set((at(gi + 1, gj) - at(gi - 1, gj)) / (2 * FINE) - chunk.sx[k], 1, (at(gi, gj + 1) - at(gi, gj - 1)) / (2 * FINE) - chunk.sz[k]).normalize();
      chunk.normal.setXYZ(k, n.x, n.y, n.z);
      this.#color(chunk.soft[k], d, color);
      chunk.color.setXYZ(k, color.r, color.g, color.b);
    }
    for (const attribute of [chunk.position, chunk.normal, chunk.color]) {
      attribute.addUpdateRange(j0 * SIDE * 3, (j1 - j0 + 1) * SIDE * 3);
      attribute.needsUpdate = true;
    }
  }

  /** Leva para a tela o que mudou no solo desde o último quadro. */
  update(soil) {
    const per = CHUNK / FINE;
    for (const [i0, j0, i1, j1] of soil.dirty) {
      // Um ponto a mais em volta, porque a inclinação dos vizinhos também muda.
      const [a, b, c, d] = [Math.max(0, i0 - 1), Math.max(0, j0 - 1), Math.min(soil.cols - 1, i1 + 1), Math.min(soil.rows - 1, j1 + 1)];
      for (let cj = Math.max(0, Math.ceil(b / per) - 1); cj <= Math.min(this.area.length / CHUNK - 1, Math.floor(d / per)); cj++) {
        for (let ci = Math.max(0, Math.ceil(a / per) - 1); ci <= Math.min(this.area.width / CHUNK - 1, Math.floor(c / per)); ci++) {
          const chunk = this.chunks.get(`${ci},${cj}`);
          if (!chunk) this.#createChunk(ci, cj, soil);
          else this.#write(chunk, soil, Math.max(0, a - ci * per), Math.max(0, b - cj * per), Math.min(SIDE - 1, c - ci * per), Math.min(SIDE - 1, d - cj * per));
        }
      }
    }
    soil.dirty.length = 0;
  }

  /** Apaga os sulcos. */
  reset() {
    if (!this.chunks.size) return;
    for (const { mesh } of this.chunks.values()) {
      mesh.removeFromParent();
      mesh.geometry.dispose();
    }
    this.chunks.clear();
    this.#cutCoarse();
  }
}
