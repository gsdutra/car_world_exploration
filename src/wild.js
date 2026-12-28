// Mapa de um lugar real, em pedaços de 512 m carregados aos poucos. Só dados: não depende do Three.js nem do Rapier.
//
// Os arquivos são gerados por tools/mapa-real/gerar.py. No jogo, a largada fica na origem: +X é leste,
// +Z é sul, e Y é a altura em relação à largada.
import { finish } from './steps.js';
import { SOILS, Soil } from './soil.js';

/**
 * Os tipos de chão, na ordem usada pelos arquivos. soil: como cede (soil.js). soft: o quanto cede; 0 é firme.
 * grip: aderência em relação ao asfalto.
 */
export const KINDS = [
  { name: 'Pasto', soil: 'mud', soft: 0, grip: 0.95 },
  { name: 'Asfalto', soil: 'gravel', soft: 0, grip: 1 },
  { name: 'Terra', soil: 'gravel', soft: 0.12, grip: 0.82 },
  { name: 'Cascalho', soil: 'gravel', soft: 1, grip: 0.8 },
  { name: 'Pedra', soil: 'gravel', soft: 0, grip: 0.9 },
  { name: 'Neve', soil: 'snow', soft: 0.8, grip: 0.6 },
  { name: 'Gelo', soil: 'snow', soft: 0, grip: 0.42 },
  { name: 'Mata', soil: 'mud', soft: 0, grip: 0.95 },
  { name: 'Leito do rio', soil: 'gravel', soft: 0.6, grip: 0.7 },
  { name: 'Arbustos', soil: 'mud', soft: 0, grip: 0.95 },
  { name: 'Brejo', soil: 'mud', soft: 1, grip: 0.7 },
];
export const FOREST = 7;
const GROW = 5.8; // metros entre uma árvore e outra
export const PATCH = 64; // lado, em metros, dos quadrados de árvores e de física

/** Lê uma grade gravada como diferenças entre vizinhos. */
function decode(bytes, offset, cols, rows, scale) {
  const base = new DataView(bytes.buffer, bytes.byteOffset + offset, 4).getFloat32(0, true);
  const count = cols * rows;
  const low = offset + 4;
  const sum = new Int32Array(cols);
  const out = new Float32Array(count);
  for (let j = 0, k = 0; j < rows; j++) {
    let line = 0;
    for (let i = 0; i < cols; i++, k++) {
      line = (line + bytes[low + k] + (bytes[low + count + k] << 8)) & 0xffff;
      sum[i] = (sum[i] + line) & 0xffff;
      out[k] = base + sum[i] * scale;
    }
  }
  return out;
}

/** Sorteio de 0 a 1, sempre igual para os mesmos três inteiros. */
export const chance = (a, b, c) => {
  let h = Math.imul(a, 374761393) ^ Math.imul(b, 668265263) ^ Math.imul(c, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

/** Ruído suave, de 0 a 1, com ondas de `size` metros. */
function noise(x, z, size, seed) {
  const [u, v] = [x / size, z / size];
  const [i, j] = [Math.floor(u), Math.floor(v)];
  const ease = (t) => t * t * (3 - 2 * t);
  const [s, t] = [ease(u - i), ease(v - j)];
  const at = (a, b) => chance(i + a, j + b, seed);
  return (at(0, 0) * (1 - s) + at(1, 0) * s) * (1 - t) + (at(0, 1) * (1 - s) + at(1, 1) * s) * t;
}
// Poças: quanto do ruído precisa passar em cada tipo de chão; os que faltam não empoçam.
const POOLS = { 2: 0.6, 3: 0.69, 8: 0.66, 10: 0.45 };

export class Wild {
  /** read(nome): promessa com os bytes já descomprimidos. start: { x, z, yaw em graus }, em metros a partir do canto noroeste. */
  static async open(read, start) {
    const info = JSON.parse(new TextDecoder().decode(await read('mapa.json')));
    const wild = new Wild(read, start, info);
    const { far, outer } = info;
    const [near, around] = await Promise.all([read('longe.bin'), read('fora.bin')]);
    wild.far = decode(near, 0, far.cols, far.rows, 0.05);
    wild.outer = decode(around, 0, outer.cols, outer.rows, 0.1);
    await wild.prepare(0, 0, 200);
    wild.level = wild.heightAt(0, 0);
    return wild;
  }

  constructor(read, start, info) {
    Object.assign(this, { read, info, start, tiles: new Map(), waiting: new Map(), level: 0, yaw: (start.yaw * Math.PI) / 180 });
    this.width = info.nx * info.tile;
    this.length = info.nz * info.tile;
    this.side = info.tile / info.step + 1; // pontos por lado de um pedaço
    this.x0 = -start.x;
    this.z0 = -start.z;
    this.forests = new Map();
  }

  contains(x, z, margin = 0) {
    return x > this.x0 + margin && z > this.z0 + margin && x < this.x0 + this.width - margin && z < this.z0 + this.length - margin;
  }

  load(i, j) {
    const key = `${i},${j}`;
    if (this.tiles.has(key)) return Promise.resolve(this.tiles.get(key));
    if (this.waiting.has(key)) return this.waiting.get(key);
    const job = this.read(`${i}_${j}.bin`).then((bytes) => {
      const n = this.side;
      const from = 4 + n * n * 2;
      const tile = { i, j, x: this.x0 + i * this.info.tile, z: this.z0 + j * this.info.tile, heights: decode(bytes, 0, n, n, 0.02), kinds: bytes.slice(from, from + n * n), water: bytes.slice(from + n * n, from + 2 * n * n) };
      tile.wet = tile.water.some(Boolean);
      this.tiles.set(key, tile);
      return tile;
    }).finally(() => this.waiting.delete(key));
    this.waiting.set(key, job);
    return job;
  }

  /** Os pedaços a até `reach` metros de um ponto, do mais perto para o mais longe: [i, j, distância]. */
  around(x, z, reach) {
    const { tile, nx, nz } = this.info;
    const [u, v] = [x - this.x0, z - this.z0];
    const out = [];
    for (let j = Math.max(0, Math.floor((v - reach) / tile)); j <= Math.min(nz - 1, Math.floor((v + reach) / tile)); j++) {
      for (let i = Math.max(0, Math.floor((u - reach) / tile)); i <= Math.min(nx - 1, Math.floor((u + reach) / tile)); i++) {
        const d = Math.hypot(Math.max(0, i * tile - u, u - (i + 1) * tile), Math.max(0, j * tile - v, v - (j + 1) * tile));
        if (d <= reach) out.push([i, j, d]);
      }
    }
    return out.sort((a, b) => a[2] - b[2]);
  }

  prepare(x, z, reach) {
    return Promise.all(this.around(x, z, reach).map(([i, j]) => this.load(i, j)));
  }

  ready(x, z, reach) {
    return this.around(x, z, reach).every(([i, j]) => this.tiles.has(`${i},${j}`));
  }

  /** Esquece os pedaços longe do carro. */
  forget(x, z, reach) {
    const keep = new Set(this.around(x, z, reach).map(([i, j]) => `${i},${j}`));
    for (const key of this.tiles.keys()) if (!keep.has(key)) this.tiles.delete(key);
    if (this.forests.size > 1500) this.forests.clear();
  }

  tileAt(x, z) {
    const { tile, nx, nz } = this.info;
    const i = Math.max(0, Math.min(nx - 1, Math.floor((x - this.x0) / tile)));
    const j = Math.max(0, Math.min(nz - 1, Math.floor((z - this.z0) / tile)));
    if (this.last?.i === i && this.last.j === j && this.tiles.has(`${i},${j}`)) return this.last;
    return (this.last = this.tiles.get(`${i},${j}`));
  }

  /** Quadrado da grade em que o ponto está: índice do canto e posição dentro dele, de 0 a 1. */
  #cell(tile, x, z) {
    const { step } = this.info;
    const u = Math.max(0, Math.min(this.side - 1 - 1e-6, (x - tile.x) / step));
    const v = Math.max(0, Math.min(this.side - 1 - 1e-6, (z - tile.z) / step));
    const [i, j] = [Math.floor(u), Math.floor(v)];
    return [j * this.side + i, u - i, v - j];
  }

  /** Altura do chão, seguindo os mesmos triângulos do desenho e da física. */
  heightAt(x, z) {
    const tile = this.tileAt(x, z);
    if (!tile) return 0;
    const [a, s, t] = this.#cell(tile, x, z);
    const h = tile.heights;
    const n = this.side;
    const [p, q, r, d] = [h[a], h[a + 1], h[a + n], h[a + n + 1]];
    return (s + t < 1 ? p + (q - p) * s + (r - p) * t : d + (r - d) * (1 - s) + (q - d) * (1 - t)) - this.level;
  }

  normalAt(x, z) {
    const e = 1.5;
    const nx = this.heightAt(x - e, z) - this.heightAt(x + e, z);
    const nz = this.heightAt(x, z - e) - this.heightAt(x, z + e);
    const size = Math.hypot(nx, 2 * e, nz);
    return { x: nx / size, y: (2 * e) / size, z: nz / size };
  }

  kindAt(x, z) {
    const tile = this.tileAt(x, z);
    if (!tile) return 0;
    const [a, s, t] = this.#cell(tile, x, z);
    return tile.kinds[a + (s > 0.5 ? 1 : 0) + (t > 0.5 ? this.side : 0)];
  }

  softAt(x, z) {
    const tile = this.tileAt(x, z);
    if (!tile) return 0;
    const [a, s, t] = this.#cell(tile, x, z);
    const soft = (k) => KINDS[tile.kinds[k]].soft;
    const n = this.side;
    return (soft(a) * (1 - s) + soft(a + 1) * s) * (1 - t) + (soft(a + n) * (1 - s) + soft(a + n + 1) * s) * t;
  }

  /** Altura da superfície da água, ou null onde é seco. */
  waterAt(x, z) {
    const tile = this.tileAt(x, z);
    if (!tile?.wet) return null;
    const [a, s, t] = this.#cell(tile, x, z);
    const k = a + (s > 0.5 ? 1 : 0) + (t > 0.5 ? this.side : 0);
    return tile.water[k] ? tile.heights[k] + tile.water[k] * 0.05 - this.level : null;
  }

  /** Quanto de poça há em cada ponto de um pedaço, de 0 a 255. Só onde é plano; nos lugares baixos, mais. */
  puddles(tile) {
    return tile.pools ?? finish(this.puddleSteps(tile));
  }

  /** O mesmo, aos poucos (ver steps.js). */
  *puddleSteps(tile) {
    if (tile.pools) return tile.pools;
    const n = this.side;
    const { heights: h, kinds, water } = tile;
    const { step } = this.info;
    const pools = new Uint8Array(n * n);
    const [ox, oz] = [tile.x - this.x0, tile.z - this.z0];
    for (let j = 0; j < n; j++) {
      yield;
      for (let i = 0; i < n; i++) {
        const k = j * n + i;
        const need = POOLS[kinds[k]];
        if (!need || water[k]) continue;
        const near = (r) => [h[j * n + Math.max(0, i - r)], h[j * n + Math.min(n - 1, i + r)], h[Math.max(0, j - r) * n + i], h[Math.min(n - 1, j + r) * n + i]];
        const [a, b, c, d] = near(1);
        // A descida mais forte para qualquer um dos lados: ao pé de um barranco também não empoça.
        const steep = Math.max(...[a, b, c, d].map((y) => Math.abs(y - h[k]))) / step;
        if (steep > 0.09) continue;
        const hollow = near(3).reduce((sum, y) => sum + y, 0) / 4 - h[k];
        const wet = noise(ox + i * step, oz + j * step, 17, 31) * 0.6 + noise(ox + i * step, oz + j * step, 6, 32) * 0.4 + Math.max(-0.1, Math.min(0.15, hollow));
        pools[k] = 255 * Math.max(0, Math.min(1, (wet - need) * 7 + 0.35)) * Math.min(1, (0.09 - steep) * 30);
      }
    }
    tile.pools = pools;
    return pools;
  }

  /** De 0 (seco) a 1 (dentro de uma poça). */
  puddleAt(x, z) {
    const tile = this.tileAt(x, z);
    if (!tile) return 0;
    const [a, s, t] = this.#cell(tile, x, z);
    const p = this.puddles(tile);
    const n = this.side;
    return ((p[a] * (1 - s) + p[a + 1] * s) * (1 - t) + (p[a + n] * (1 - s) + p[a + n + 1] * s) * t) / 255;
  }

  /** Os quatro pontos em volta são mata? */
  #insideForest(tile, x, z) {
    const [a] = this.#cell(tile, x, z);
    return [a, a + 1, a + this.side, a + this.side + 1].every((k) => tile.kinds[k] === FOREST);
  }

  /** Tem estrada ou trilha a até uns 5 m? As trilhas têm um ponto só de largura, então olha ponto por ponto. */
  #nearRoad(tile, x, z) {
    const { step } = this.info;
    const n = this.side;
    const [i, j] = [Math.round((x - tile.x) / step), Math.round((z - tile.z) / step)];
    for (let b = Math.max(0, j - 2); b <= Math.min(n - 1, j + 2); b++) {
      for (let a = Math.max(0, i - 2); a <= Math.min(n - 1, i + 2); a++) if (tile.kinds[b * n + a] === 1 || tile.kinds[b * n + a] === 2) return true;
    }
    return false;
  }

  /**
   * As árvores de um quadrado de PATCH metros. A mata é real; a posição de cada árvore é sorteada, sempre
   * igual. Devolve null enquanto o pedaço não carregou.
   */
  trees(ci, cj) {
    const key = ci * 4096 + cj;
    const known = this.forests.get(key);
    if (known) return known;
    const [x0, z0] = [this.x0 + ci * PATCH, this.z0 + cj * PATCH];
    const tile = this.contains(x0 + 1, z0 + 1) && this.tileAt(x0 + 1, z0 + 1);
    if (!tile) return null;
    const list = [];
    const count = Math.floor(PATCH / GROW);
    for (let b = 0; b < count; b++) for (let a = 0; a < count; a++) {
      const [i, j] = [ci * count + a, cj * count + b];
      const x = x0 + ((a + 0.15 + chance(i, j, 1) * 0.7) * PATCH) / count;
      const z = z0 + ((b + 0.15 + chance(i, j, 2) * 0.7) * PATCH) / count;
      if (chance(i, j, 3) > 0.9 || !this.#insideForest(tile, x, z)) continue;
      if (this.#nearRoad(tile, x, z)) continue;
      if (this.normalAt(x, z).y < 0.6) continue;
      const y = this.heightAt(x, z);
      // Perto do limite da mata, na altitude, as árvores são menores.
      const high = Math.max(0.3, Math.min(1, (1250 - y - this.level) / 600));
      // Kamahi, rata, rimu, kahikatea e samambaia-árvore; esta só cresce embaixo, longe do frio.
      const pick = chance(i, j, 7);
      const kind = y + this.level < 700 && pick > 0.76 ? 4 : pick < 0.36 ? 0 : pick < 0.54 ? 1 : pick < 0.68 ? 2 : 3;
      const grown = chance(i, j, 4) ** 2;
      const size = kind === 4 ? 4 + grown * 5 : (kind < 2 ? 9 + grown * 9 : 12 + grown * 13) * high;
      list.push({ x, y, z, kind, size, turn: chance(i, j, 5) * 6.28, tint: chance(i, j, 6) });
    }
    this.forests.set(key, list);
    return list;
  }
}

/** O chão do mapa real para a física de afundar. A memória dos sulcos é a mesma dos outros terrenos. */
export class WildSoil extends Soil {
  constructor(wild) {
    super({ soil: 'gravel', x0: wild.x0, z0: wild.z0, width: wild.width, length: wild.length });
    this.wild = wild;
  }

  typeAt(x, z) {
    return SOILS[KINDS[this.wild.kindAt(x, z)].soil];
  }

  nameAt(x, z) {
    return KINDS[this.wild.kindAt(x, z)].soil;
  }

  gripAt(x, z) {
    return KINDS[this.wild.kindAt(x, z)].grip;
  }

  softness(x, z) {
    return this.wild.softAt(x, z);
  }
}
