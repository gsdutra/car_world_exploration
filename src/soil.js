// Terrenos que cedem: areia, neve e lama. Só contas, sem Three.js nem Rapier.
//
// O chão é uma grade fina que guarda o quanto cada ponto já afundou. Só o pedaço embaixo das rodas é
// calculado, então o custo não depende do tamanho do mapa. As fórmulas são as clássicas de veículos
// fora de estrada: pressão × afundamento (Bekker) e tração × patinada (Janosi e Hanamoto).

/**
 * n, kc, kphi: quanto o solo resiste a ser pressionado. c (Pa) e phi (graus): o máximo de tração que ele dá.
 * K: quanto a roda precisa patinar para chegar nesse máximo, em metros. depth: até onde dá para afundar.
 * dig: metros cavados por metro de patinada. settle: rapidez com que cede, por segundo.
 * density (kg/m³): o peso do que a roda precisa empurrar para o lado quando passa correndo.
 * wall: o máximo que a borda de um buraco segura, em relação ao peso na roda. Na lama ela desmorona.
 * crumble: metros por segundo que essa borda cede quando o carro empurra com força quase bastante para sair.
 * side: quanto a parede do sulco segura a roda de lado. pile: parte do que é cavado que vira monte ao lado.
 */
export const SOILS = {
  sand: { name: 'Areia', n: 1.1, kc: 990, kphi: 1528e3, c: 1040, phi: 28, K: 0.025, depth: 0.25, dig: 0.0028, settle: 45, side: 0.5, pile: 0.3, density: 1600, wall: 0.62, crumble: 0.1 },
  snow: { name: 'Neve', n: 1.6, kc: 4370, kphi: 196.7e3, c: 1030, phi: 19.7, K: 0.035, depth: 0.22, dig: 0.0018, settle: 45, side: 0.3, pile: 0.12, density: 300, wall: 0.55, crumble: 0.1 },
  gravel: { name: 'Cascalho', n: 0.9, kc: 6000, kphi: 2600e3, c: 300, phi: 33, K: 0.03, depth: 0.16, dig: 0.0012, settle: 60, side: 0.4, pile: 0.25, density: 1800, wall: 0.5, crumble: 0.1 },
  mud: { name: 'Lama', n: 0.7, kc: 16000, kphi: 800e3, c: 3200, phi: 17.5, K: 0.02, depth: 0.26, dig: 0.0026, settle: 28, side: 0.35, pile: 0.3, density: 1700, wall: 0.44, crumble: 0.1 },
};

export const CELL = 1; // metros por quadrado do relevo
const RAMP = 0.85; // a borda cede até esta parte da profundidade do buraco
export const FINE = 0.125; // metros por ponto da grade de sulcos
export const BLOCK = 64; // pontos por lado de cada bloco de memória dos sulcos (8 m)
const MAX_BLOCKS = 4000; // depois disso os sulcos mais antigos somem (uns 60 MB)

/**
 * Uma área de terreno. height(x, z) e soft(x, z) recebem metros a partir do canto `at`.
 * soft: 0 é chão firme, 1 é o terreno normal, acima disso é atoleiro.
 */
export function terrain({ soil, at: [x0, z0], size: [width, length], height = () => 0, soft = () => 1 }) {
  const nx = Math.round(width / CELL);
  const nz = Math.round(length / CELL);
  const heights = new Float32Array((nx + 1) * (nz + 1));
  const softness = new Float32Array((nx + 1) * (nz + 1));
  // Nas bordas o relevo e a moleza vão a zero, para emendar com o chão firme em volta.
  const fade = (x, z, reach) => {
    const t = Math.max(0, Math.min(1, Math.min(x, z, width - x, length - z) / reach));
    return t * t * (3 - 2 * t);
  };
  for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) {
    const [x, z] = [i * CELL, j * CELL];
    heights[j * (nx + 1) + i] = height(x, z) * fade(x, z, 8);
    softness[j * (nx + 1) + i] = soft(x, z) * fade(x, z, 4);
  }
  const positions = [];
  const indices = [];
  for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) positions.push(x0 + i * CELL, heights[j * (nx + 1) + i], z0 + j * CELL);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const a = j * (nx + 1) + i;
    const b = a + nx + 1;
    indices.push(a, b, a + 1, a + 1, b, b + 1);
  }
  return { soil, x0, z0, nx, nz, width, length, heights, softness, positions, indices };
}

/** Altura do relevo, seguindo os mesmos triângulos da malha que a física usa. */
export function terrainHeight(area, x, z) {
  const u = Math.max(0, Math.min(area.nx - 1e-6, (x - area.x0) / CELL));
  const v = Math.max(0, Math.min(area.nz - 1e-6, (z - area.z0) / CELL));
  const i = Math.floor(u);
  const j = Math.floor(v);
  const [s, t] = [u - i, v - j];
  const a = j * (area.nx + 1) + i;
  const h = area.heights;
  const [p, q, r, d] = [h[a], h[a + 1], h[a + area.nx + 1], h[a + area.nx + 2]];
  return s + t < 1 ? p + (q - p) * s + (r - p) * t : d + (r - d) * (1 - s) + (q - d) * (1 - t);
}

export const inside = (area, x, z) => x > area.x0 && z > area.z0 && x < area.x0 + area.width && z < area.z0 + area.length;

/** Uma área com a memória do que já passou por cima. */
export class Soil {
  constructor(area) {
    this.area = area;
    this.type = SOILS[area.soil];
    this.cols = Math.round(area.width / FINE) + 1;
    this.rows = Math.round(area.length / FINE) + 1;
    // A memória é criada em blocos só onde uma roda passa, então o tamanho do mapa não importa.
    this.blocks = new Map();
    this.wide = Math.ceil(this.cols / BLOCK) + 1;
    this.dirty = []; // retângulos mudados desde o último desenho: [i0, j0, i1, j1]
  }

  /** Solo, nome e aderência naquele ponto. Num mapa real mudam de lugar para lugar (ver wild.js). */
  typeAt() {
    return this.type;
  }

  nameAt() {
    return this.area.soil;
  }

  gripAt() {
    return 1;
  }

  contains(x, z) {
    return inside(this.area, x, z);
  }

  #block(ci, cj) {
    const key = cj * this.wide + ci;
    let block = this.blocks.get(key);
    if (!block) {
      block = new Float32Array(BLOCK * BLOCK); // positivo afundou, negativo é monte
      this.blocks.set(key, block);
      if (this.blocks.size > MAX_BLOCKS) this.blocks.delete(this.blocks.keys().next().value);
    }
    return block;
  }

  /** Quanto o ponto (i, j) da grade fina afundou, em metros. */
  at(i, j) {
    const block = this.blocks.get(Math.floor(j / BLOCK) * this.wide + Math.floor(i / BLOCK));
    return block ? block[(j % BLOCK) * BLOCK + (i % BLOCK)] : 0;
  }

  softness(x, z) {
    const { area } = this;
    const u = Math.max(0, Math.min(area.nx - 1e-6, (x - area.x0) / CELL));
    const v = Math.max(0, Math.min(area.nz - 1e-6, (z - area.z0) / CELL));
    const i = Math.floor(u);
    const j = Math.floor(v);
    const [s, t] = [u - i, v - j];
    const a = j * (area.nx + 1) + i;
    const m = area.softness;
    return (m[a] * (1 - s) + m[a + 1] * s) * (1 - t) + (m[a + area.nx + 1] * (1 - s) + m[a + area.nx + 2] * s) * t;
  }

  /** Passa pelos pontos embaixo de um retângulo girado. (dx, dz) é a direção do comprimento. */
  #patch(x, z, dx, dz, length, width, visit) {
    const { area, cols, rows } = this;
    const [hl, hw] = [length / 2, width / 2];
    const reach = hl + hw + FINE;
    const i0 = Math.max(0, Math.ceil((x - reach - area.x0) / FINE));
    const i1 = Math.min(cols - 1, Math.floor((x + reach - area.x0) / FINE));
    const j0 = Math.max(0, Math.ceil((z - reach - area.z0) / FINE));
    const j1 = Math.min(rows - 1, Math.floor((z + reach - area.z0) / FINE));
    let block;
    let last = -1;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const px = area.x0 + i * FINE - x;
      const pz = area.z0 + j * FINE - z;
      // Borda suave: sem ela a roda daria degraus ao passar de um ponto para outro.
      const u = (hl + FINE - Math.abs(px * dx + pz * dz)) / FINE;
      const v = (hw + FINE - Math.abs(px * dz - pz * dx)) / FINE;
      if (u <= 0 || v <= 0) continue;
      const [ci, cj] = [Math.floor(i / BLOCK), Math.floor(j / BLOCK)];
      if (cj * this.wide + ci !== last) {
        last = cj * this.wide + ci;
        block = this.#block(ci, cj);
      }
      visit(block, (j - cj * BLOCK) * BLOCK + i - ci * BLOCK, Math.min(1, u) * Math.min(1, v), i, j);
    }
  }

  mean(x, z, dx, dz, length, width) {
    let sum = 0;
    let weight = 0;
    this.#patch(x, z, dx, dz, length, width, (depth, k, w) => {
      sum += depth[k] * w;
      weight += w;
    });
    return weight ? sum / weight : 0;
  }

  /** Quanto a roda afunda só pelo peso, em metros (roda rígida de Bekker). */
  sinkage(load, radius, width, soft, type = this.type) {
    const { n, kc, kphi, depth } = type;
    const k = kc / width + kphi;
    const z = ((3 * load) / ((3 - n) * width * k * Math.sqrt(2 * radius))) ** (2 / (2 * n + 1));
    return Math.min(z, depth * 0.8) * soft;
  }

  /** Força para empurrar uma roda de um ponto que afundou `from` até onde ela está, em `to`. */
  resistance(from, to, width, soft, type = this.type) {
    const { n, kc, kphi } = type;
    const k = (kc / width + kphi) / Math.max(soft, 0.2);
    const work = (z) => Math.max(0, z) ** (n + 1);
    return Math.max(0, (width * k * (work(to) - work(from))) / (n + 1));
  }

  /** O que a roda faz com o chão neste passo. slip: velocidade com que o pneu raspa, em m/s. */
  press({ x, z, dx, dz, length, width }, load, radius, soft, slip, dt) {
    const type = this.typeAt(x, z);
    const { dig, settle, depth: limit, pile } = type;
    const rest = this.sinkage(load, radius, width, soft, type);
    const sink = 1 - Math.exp(-settle * dt);
    const bottom = limit * Math.min(1.2, soft);
    let dug = 0;
    let box = null;
    this.#patch(x, z, dx, dz, length, width, (depth, k, w, i, j) => {
      const before = depth[k];
      let after = before;
      if (after < rest) after += (rest - after) * sink * w;
      const spare = Math.max(0, 1 - Math.max(0, after) / Math.max(bottom, 0.01));
      after += dig * slip * dt * w * Math.sqrt(spare) * soft;
      if (after - before < 1e-6) return;
      depth[k] = after;
      dug += after - before;
      box = box ? [Math.min(box[0], i), Math.min(box[1], j), Math.max(box[2], i), Math.max(box[3], j)] : [i, j, i, j];
    });
    if (!box) return;
    // Parte do que saiu dali vira um monte dos dois lados.
    const cells = Math.max(1, (length / FINE) * 2);
    for (const side of [-1, 1]) {
      const off = side * (width / 2 + FINE * 1.6);
      this.#patch(x + dz * off, z - dx * off, dx, dz, length, FINE, (depth, k, w, i, j) => {
        if (depth[k] < -0.09 * soft) return;
        depth[k] -= ((dug * pile) / cells) * w * 0.5;
        box = [Math.min(box[0], i), Math.min(box[1], j), Math.max(box[2], i), Math.max(box[3], j)];
      });
    }
    this.dirty.push(box);
  }

  /** A borda do buraco desmorona e vira uma rampa, que a roda vai subindo aos poucos. way: 1 na frente da roda, -1 atrás. deep: fundo do buraco. */
  crumble({ x, z, dx, dz, length, width }, way, deep, amount) {
    const off = way * (length / 2 + 0.2);
    let box = null;
    this.#patch(x + dx * off, z + dz * off, dx, dz, 0.3, width, (depth, k, w, i, j) => {
      const room = deep * RAMP - depth[k];
      if (room <= 0) return;
      depth[k] += Math.min(room, amount * w);
      box = box ? [Math.min(box[0], i), Math.min(box[1], j), Math.max(box[2], i), Math.max(box[3], j)] : [i, j, i, j];
    });
    if (box) this.dirty.push(box);
  }

  reset() {
    this.blocks.clear();
    this.dirty.length = 0;
  }
}
