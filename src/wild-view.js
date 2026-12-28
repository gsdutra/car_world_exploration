// Desenha um mapa real (wild.js): detalhado perto do carro, simples ao longe, e o horizonte em volta.
import * as THREE from 'three';
import { Roads, blank } from './road.js';
import { createSplat, loadGround, splatSteps, wildMaterial } from './ground.js';
import { NEXT_FRAME, finish } from './steps.js';
import { BLOCK, FINE } from './soil.js';
import { PATCH } from './wild.js';
import { riverMaterial } from './water.js';
import { TREE_CELL, TreeView } from './trees.js';
import { breeze, loadPlants } from './plants.js';
import { Undergrowth } from './undergrowth.js';
import { HouseView, loadWalls } from './houses.js';

const CLOSE = 260; // até aqui, um ponto a cada 2 m
const MIDDLE = 2300; // até aqui, um ponto a cada 8 m; depois, a cada 32 m
const FORGET = 3400;
const FAINT = 0.004; // sulcos mais rasos que isto não são desenhados
const CUT = (BLOCK * FINE); // metros por bloco de sulco

/** Índices de uma grade com n pontos por lado, mais a saia que tampa as frestas entre pedaços vizinhos. */
function gridIndex(n) {
  const list = [];
  for (let j = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) {
    const a = j * n + i;
    list.push(a, a + n, a + 1, a + 1, a + n, a + n + 1);
  }
  const edge = (from, step, base) => {
    for (let k = 0; k < n - 1; k++) {
      const [a, b, c, d] = [from + k * step, from + (k + 1) * step, base + k, base + k + 1];
      list.push(a, c, b, b, c, d, a, b, c, b, d, c);
    }
  };
  edge(0, 1, n * n);
  edge(n * (n - 1), 1, n * n + n);
  edge(0, n, n * n + 2 * n);
  edge(n - 1, n, n * n + 3 * n);
  return new Uint32Array(list);
}
const indexes = new Map();
const sharedIndex = (n) => {
  if (!indexes.has(n)) indexes.set(n, gridIndex(n));
  return indexes.get(n);
};

/** Malha de n × n pontos, a cada `step` metros. height(i, j) aceita i e j uma casa fora da grade. */
const gridGeometry = (...args) => finish(gridSteps(...args));
/** O mesmo, aos poucos (ver steps.js). */
function* gridSteps(n, step, height, drop, uv = (i) => (i + 0.5) / n, ownIndex = false) {
  const total = n * n + 4 * n;
  const position = new Float32Array(total * 3);
  const normal = new Float32Array(total * 3);
  const uvs = new Float32Array(total * 2);
  const put = (k, i, j, down) => {
    const [dx, dz] = [height(i - 1, j) - height(i + 1, j), height(i, j - 1) - height(i, j + 1)];
    const size = Math.hypot(dx, 2 * step, dz);
    position[k * 3] = i * step;
    position[k * 3 + 1] = height(i, j) - down;
    position[k * 3 + 2] = j * step;
    normal[k * 3] = dx / size;
    normal[k * 3 + 1] = (2 * step) / size;
    normal[k * 3 + 2] = dz / size;
    uvs[k * 2] = uv(i);
    uvs[k * 2 + 1] = uv(j);
  };
  for (let j = 0; j < n; j++) {
    yield;
    for (let i = 0; i < n; i++) put(j * n + i, i, j, 0);
  }
  for (let k = 0; k < n; k++) {
    put(n * n + k, k, 0, drop);
    put(n * n + n + k, k, n - 1, drop);
    put(n * n + 2 * n + k, 0, k, drop);
    put(n * n + 3 * n + k, n - 1, k, drop);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(new THREE.BufferAttribute(ownIndex ? sharedIndex(n).slice() : sharedIndex(n), 1));
  return geometry;
}

/** Manchas e grãos que dão textura ao chão de perto; de longe somem. */
function grain() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const c = canvas.getContext('2d');
  c.fillStyle = '#808080';
  c.fillRect(0, 0, size, size);
  for (let k = 0; k < 5200; k++) {
    const r = 0.5 + Math.random() ** 3 * 5;
    const [x, y] = [Math.random() * size, Math.random() * size];
    c.fillStyle = Math.random() < 0.5 ? `rgba(255,255,255,${0.05 + Math.random() * 0.14})` : `rgba(0,0,0,${0.05 + Math.random() * 0.16})`;
    for (const ox of [-size, 0, size]) for (const oy of [-size, 0, size]) {
      if (x + ox < -r || x + ox > size + r || y + oy < -r || y + oy > size + r) continue;
      c.beginPath();
      c.arc(x + ox, y + oy, r, 0, 7);
      c.fill();
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 4;
  return texture;
}

// O chão é o mais caro de pintar e quase sempre está atrás de alguma coisa: depois das árvores e do mato,
// a placa de vídeo pula o que eles já cobriram.
const GROUND_ORDER = 2;

async function loadSky({ sky }) {
  const texture = await new THREE.TextureLoader().loadAsync(`/texturas/${sky}.avif`);
  return Object.assign(texture, { colorSpace: THREE.SRGBColorSpace, mapping: THREE.EquirectangularReflectionMapping, minFilter: THREE.LinearFilter, generateMipmaps: false });
}

export class WildView {
  /** quality: ver quality.js; hour: ver HOURS, em air.js. */
  static async open(wild, url, renderer, quality, hour) {
    const anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    const loader = new THREE.TextureLoader();
    const image = async (name) => {
      const t = await loader.loadAsync(url + name);
      t.colorSpace = THREE.SRGBColorSpace;
      t.flipY = false;
      t.anisotropy = anisotropy;
      return t;
    };
    const { winter, flora, houses } = wild.info;
    const [far, outer, guide, ground, plants, walls, sky] = await Promise.all([image('longe.webp'), image('fora.webp'), wild.read('guia.json'), loadGround(quality, Math.min(4, anisotropy)), loadPlants(anisotropy), houses && loadWalls(anisotropy), loadSky(hour)]);
    ground.winter = Boolean(winter);
    wild.roads = new Roads(JSON.parse(new TextDecoder().decode(await wild.read('estradas.json'))), wild);
    const view = new WildView(wild, image, far, outer, ground);
    view.renderer = renderer;
    Object.assign(view, { hour, sky: { value: sky } });
    view.plants = plants;
    view.water = riverMaterial(view.sky, view.ground.ripples);
    Object.assign(view.ground, { sky: view.sky, time: breeze.time });
    view.trees = new TreeView(wild, plants, renderer, quality.trees, { flora, winter });
    view.low = new Undergrowth(wild, view, quality.plants);
    view.homes = new HouseView(wild, walls, ground);
    view.group.add(view.trees.group, view.low.group, view.homes.group);
    // Para o minimapa.
    view.#warmUp();
    const { x0, z0, width, length } = wild;
    view.overview = { x0, z0, width, length, image: far.image, guide: JSON.parse(new TextDecoder().decode(guide)), houses: wild.houses, real: true };
    return view;
  }

  constructor(wild, image, far, outer, ground) {
    Object.assign(this, { wild, image, ground, group: new THREE.Group(), tiles: new Map(), grain: grain(), jobs: [], fresh: [], built: 0 });
    this.group.name = 'mapa real';
    this.farMaterial = wildMaterial({ map: far });
    this.#createFar();
    this.#createOuter(outer);
    this.warm = new THREE.Group();
    this.group.add(this.warm);
  }

  #createFar() {
    const { info, far, level } = this.wild;
    const per = info.tile / info.far.step;
    const [cols, rows] = [info.far.cols, info.far.rows];
    for (let j = 0; j < info.nz; j++) for (let i = 0; i < info.nx; i++) {
      const at = (a, b) => far[Math.max(0, Math.min(rows - 1, j * per + b)) * cols + Math.max(0, Math.min(cols - 1, i * per + a))] - level;
      const geometry = gridGeometry(per + 1, info.far.step, at, 40);
      const uv = geometry.attributes.uv;
      for (let k = 0; k < uv.count; k++) uv.setXY(k, (i + geometry.attributes.position.getX(k) / info.tile) / info.nx, (j + geometry.attributes.position.getZ(k) / info.tile) / info.nz);
      const mesh = new THREE.Mesh(geometry, this.farMaterial);
      mesh.renderOrder = GROUND_ORDER;
      mesh.position.set(this.wild.x0 + i * info.tile, 0, this.wild.z0 + j * info.tile);
      this.group.add(mesh);
      this.tiles.set(`${i},${j}`, { i, j, far: mesh, detail: 0 });
    }
  }

  /** O relevo em volta do mapa, só para ver. */
  #createOuter(map) {
    const { info, outer, level, width, length } = this.wild;
    const { cols, rows, step, margin } = info.outer;
    const position = [];
    const uv = [];
    const index = [];
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
      const [x, z] = [i * step - margin, j * step - margin];
      const inside = x > 0 && z > 0 && x < width && z < length;
      position.push(x, outer[j * cols + i] - level - (inside ? 60 : 4), z);
      uv.push(i / (cols - 1), j / (rows - 1));
      if (i === cols - 1 || j === rows - 1 || (x >= 0 && z >= 0 && x + step <= width && z + step <= length)) continue;
      const a = j * cols + i;
      index.push(a, a + cols, a + 1, a + 1, a + cols, a + cols + 1);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geometry.setIndex(index);
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, wildMaterial({ map }));
    mesh.position.set(this.wild.x0, 0, this.wild.z0);
    this.group.add(mesh);
  }

  /**
   * Um triângulo invisível com cada material que só aparece mais adiante. A placa de vídeo prepara todos ao
   * entrar no mapa; senão o jogo trava no meio da corrida, no primeiro trecho que usa um deles.
   */
  #warmUp() {
    const geometry = new THREE.BufferGeometry();
    for (const name of ['position', 'normal', 'color', 'flow']) geometry.setAttribute(name, new THREE.Float32BufferAttribute(new Float32Array(9), 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(6), 2));
    const splat = (...near) => createSplat({ kinds: [0, 0, 0, 0], heights: [0, 0, 0, 0] }, 2, 1, 1, ...near);
    const near = splat(new Uint8Array(4), blank());
    this.warmSplats = [splat(), near];
    const look = { map: this.farMaterial.map, ground: this.ground, grain: this.grain, origin: new THREE.Vector3() };
    for (const material of [wildMaterial({ ...look, splat: this.warmSplats[0] }), wildMaterial({ ...look, splat: near }), wildMaterial({ ...look, splat: near, vertexColors: true }), this.water]) {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.frustumCulled = false;
      this.warm.add(mesh);
    }
  }

  *#waterSteps(tile) {
    const { step } = this.wild.info;
    const n = this.wild.side;
    const at = new Map();
    const position = [];
    const flow = []; // para onde a água corre, em m/s, e quanto ela é funda, de 0 a 1
    const index = [];
    const { water, heights } = tile;
    const surface = (i, j) => {
      const k = Math.max(0, Math.min(n - 1, j)) * n + Math.max(0, Math.min(n - 1, i));
      return water[k] ? heights[k] + water[k] * 0.05 : null;
    };
    /** Descida da superfície numa direção, olhando alguns metros para os dois lados. */
    const fall = (i, j, di, dj) => {
      let [sum, count] = [0, 0];
      for (const r of [1, 2, 4]) {
        const [a, b] = [surface(i - di * r, j - dj * r), surface(i + di * r, j + dj * r)];
        if (a === null || b === null) continue;
        sum += (a - b) / (2 * r * step);
        count++;
      }
      return count ? sum / count : 0;
    };
    const point = (i, j, level) => {
      const k = j * n + i;
      if (!at.has(k)) {
        at.set(k, position.length / 3);
        position.push(i * step, (water[k] ? heights[k] + water[k] * 0.05 : level) - this.wild.level, j * step);
        const [fx, fz] = [fall(i, j, 1, 0), fall(i, j, 0, 1)];
        const steep = Math.hypot(fx, fz);
        // Quanto mais inclinado, mais rápido; mesmo quase plano, corre um pouco.
        const pace = steep ? (0.35 + Math.min(1.9, Math.sqrt(steep) * 5)) / steep : 0;
        flow.push(fx * pace, fz * pace, water[k] ? 0.12 + 0.88 * Math.min(1, (water[k] * 0.05) / 0.9) : 0);
      }
      return at.get(k);
    };
    for (let j = 0; j < n - 1; j++) {
      yield;
      for (let i = 0; i < n - 1; i++) {
        const wet = [j * n + i, j * n + i + 1, (j + 1) * n + i, (j + 1) * n + i + 1].filter((k) => water[k]);
        if (!wet.length) continue;
        const level = Math.min(...wet.map((k) => heights[k] + water[k] * 0.05));
        const [a, b, c, d] = [point(i, j, level), point(i, j + 1, level), point(i + 1, j, level), point(i + 1, j + 1, level)];
        index.push(a, b, c, c, b, d);
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    geometry.setAttribute('flow', new THREE.Float32BufferAttribute(flow, 3));
    yield;
    geometry.setIndex(index);
    geometry.computeVertexNormals();
    return new THREE.Mesh(geometry, this.water);
  }

  /** Troca o nível de detalhe de um pedaço. detail: 0 longe, 1 médio, 2 perto. */
  async #refine(view, detail) {
    view.wanted = detail;
    if (view.busy || view.detail === detail) return;
    view.busy = true;
    try {
      const { i, j } = view;
      if (detail && !view.texture) view.texture = await this.image(`${i}_${j}.webp`);
      const tile = detail && (await this.wild.load(i, j));
      if (this.closed) return view.texture?.dispose();
      this.jobs.push({ view, tile });
    } catch {
      view.busy = false; // sem internet: tenta de novo no próximo quadro em que precisar
    }
  }

  /** Monta um pedaço aos poucos (ver steps.js) e só no fim troca o que está na tela. */
  *#build(view, tile, detail) {
    if (detail === view.detail || !detail) {
      view.busy = false;
      if (detail === view.detail) return;
      this.#clear(view);
      view.detail = 0;
      view.far.visible = true;
      view.texture?.dispose();
      view.texture = null;
      return;
    }
    const n = this.wild.side;
    const close = detail === 2;
    const skip = close ? 1 : 4;
    const { step } = this.wild.info;
    const at = (a, b) => tile.heights[Math.max(0, Math.min(n - 1, b * skip)) * n + Math.max(0, Math.min(n - 1, a * skip))] - this.wild.level;
    const points = (n - 1) / skip + 1;
    const near = close ? [yield* this.wild.puddleSteps(tile), yield* this.wild.roads.textureSteps(tile)] : [];
    const splat = yield* splatSteps(tile, n, skip, step, ...near);
    const geometry = yield* gridSteps(points, step * skip, at, close ? 3 : 12, (i) => (i * skip + 0.5) / n, close);
    const water = tile.wet && !view.water ? yield* this.#waterSteps(tile) : view.water;
    if (close) {
      // As texturas vão uma por quadro para a placa de vídeo.
      for (const texture of [splat.first, splat.second, splat.pools, splat.road]) {
        this.renderer.initTexture(texture);
        yield NEXT_FRAME;
      }
    }
    view.busy = false;
    view.water = null; // a água é a mesma nos dois níveis: fica de uma troca para a outra
    this.#clear(view);
    view.detail = detail;
    view.far.visible = false;
    view.splat = splat;
    const look = { map: view.texture, splat, ground: this.ground, grain: this.grain, origin: new THREE.Vector3(view.far.position.x, 0, view.far.position.z) };
    view.material = wildMaterial(look);
    view.mesh = new THREE.Mesh(geometry, view.material);
    view.mesh.position.copy(view.far.position);
    view.mesh.renderOrder = GROUND_ORDER;
    this.group.add(view.mesh);
    if (water) {
      view.water = water;
      water.position.copy(view.far.position);
      this.group.add(water);
    }
    if (close) {
      view.ruts = new Map();
      view.rutMaterial = wildMaterial({ ...look, vertexColors: true });
      this.fresh.push(view);
      this.built++;
      this.heavy = true;
      yield NEXT_FRAME;
    }
  }

  #clear(view) {
    for (const mesh of [view.mesh, view.water, ...(view.ruts?.values() ?? [])]) {
      mesh?.removeFromParent();
      mesh?.geometry.dispose();
    }
    view.material?.dispose();
    view.rutMaterial?.dispose();
    view.splat?.dispose();
    view.mesh = view.water = view.ruts = view.material = view.rutMaterial = view.splat = null;
  }

  /** Um pouco das montagens em andamento, primeiro a mais perto do carro. */
  #work(budget) {
    this.heavy = false; // este quadro ganhou um pedaço detalhado: a sombra de longe espera o próximo
    if (!this.jobs.length && !this.working) return;
    const opening = this.jobs.length > 20; // acabou de entrar no mapa: vale gastar mais
    const until = performance.now() + (opening ? 10 : 2.5) * budget;
    do {
      if (!this.working) {
        if (!this.jobs.length) return;
        const half = this.wild.info.tile / 2;
        const far = ({ view: { far: { position: p } } }) => Math.hypot(p.x + half - this.at.x, p.z + half - this.at.z);
        this.jobs.sort((a, b) => far(a) - far(b));
        const { view, tile } = this.jobs.shift();
        this.working = this.#build(view, tile, view.wanted);
      }
      const { done, value } = this.working.next();
      if (done) this.working = null;
      if (value === NEXT_FRAME && !opening) return;
    } while (performance.now() < until);
  }

  /** Escolhe o que desenhar em volta do carro. Chame a cada quadro. */
  update(position, budget = 1) {
    const { x, z } = position;
    if (!this.at || Math.hypot(this.at.x - x, this.at.z - z) > 12 || this.pending) {
      this.at = { x, z };
      const near = new Map(this.wild.around(x, z, MIDDLE).map(([i, j, d]) => [`${i},${j}`, d]));
      this.pending = false;
      for (const [key, view] of this.tiles) {
        const d = near.get(key) ?? Infinity;
        // Só simplifica um pouco depois de detalhar, para não ficar trocando na divisa.
        const detail = d < CLOSE || (view.detail === 2 && d < CLOSE + 60) ? 2 : d < Infinity ? 1 : 0;
        if (view.detail !== detail || view.busy) {
          this.pending = true;
          this.#refine(view, detail);
        }
      }
      this.wild.forget(x, z, FORGET);
    }
    this.#work(budget);
    breeze.time.value = performance.now() / 1000;
    breeze.car.value.copy(position);
    this.trees.update(position, budget);
    this.low.update(position, budget);
    this.homes.update(position, budget);
  }

  /** O que faz sombra ao longe, além do que já faz de perto: o relevo e todas as árvores. */
  get casters() {
    const list = [];
    for (const { mesh, detail } of this.tiles.values()) if (mesh && detail === 2) list.push(mesh);
    for (const { meshes } of this.trees.cells.values()) list.push(...meshes);
    list.push(...this.homes.casters);
    return list;
  }

  /** Muda quando a sombra de longe ficou velha: chegou relevo, árvore ou casa perto do carro. */
  get shadeVersion() {
    return this.built + this.trees.arrived + this.homes.arrived;
  }

  get settled() {
    return !this.pending && !this.jobs.length && !this.working;
  }

  /** Leva os sulcos novos para a tela. */
  updateSoil(soil) {
    const blocks = new Map();
    const mark = (ci, cj, box) => {
      const key = cj * soil.wide + ci;
      const old = blocks.get(key);
      blocks.set(key, old ? [ci, cj, Math.min(old[2], box[0]), Math.min(old[3], box[1]), Math.max(old[4], box[2]), Math.max(old[5], box[3])] : [ci, cj, ...box]);
    };
    if (this.fresh.length) {
      // Um pedaço acabou de ganhar detalhe: redesenha os sulcos que já existiam nele.
      const per = this.wild.info.tile / CUT;
      for (const [key, depth] of soil.blocks) {
        const [ci, cj] = [key % soil.wide, Math.floor(key / soil.wide)];
        if (this.fresh.some(({ i, j }) => i === Math.floor(ci / per) && j === Math.floor(cj / per)) && depth.some((d) => Math.abs(d) > FAINT)) mark(ci, cj, [0, 0, BLOCK, BLOCK]);
      }
      this.fresh.length = 0;
    }
    for (const [i0, j0, i1, j1] of soil.dirty) {
      for (let cj = Math.max(0, Math.ceil((j0 - 1) / BLOCK) - 1); cj <= Math.floor((j1 + 1) / BLOCK); cj++) for (let ci = Math.max(0, Math.ceil((i0 - 1) / BLOCK) - 1); ci <= Math.floor((i1 + 1) / BLOCK); ci++) {
        mark(ci, cj, [Math.max(0, i0 - 1 - ci * BLOCK), Math.max(0, j0 - 1 - cj * BLOCK), Math.min(BLOCK, i1 + 1 - ci * BLOCK), Math.min(BLOCK, j1 + 1 - cj * BLOCK)]);
      }
    }
    soil.dirty.length = 0;
    for (const [key, [ci, cj, i0, j0, i1, j1]] of blocks) {
      const per = this.wild.info.tile / CUT;
      const view = this.tiles.get(`${Math.floor(ci / per)},${Math.floor(cj / per)}`);
      if (!view?.ruts) continue;
      const known = view.ruts.get(key);
      const mesh = known ?? this.#createRut(view, key, ci, cj);
      this.#writeRut(mesh, soil, ci, cj, known ? [i0, j0, i1, j1] : [0, 0, BLOCK, BLOCK]);
    }
  }

  #createRut(view, key, ci, cj) {
    const n = BLOCK + 1;
    const { wild } = this;
    const { tile, step } = wild.info;
    const [x0, z0] = [wild.x0 + ci * CUT, wild.z0 + cj * CUT];
    // Uma casa a mais em volta, para a inclinação ficar igual à do vizinho.
    const wide = n + 2;
    const base = new Float32Array(wide * wide);
    for (let j = 0; j < wide; j++) for (let i = 0; i < wide; i++) base[j * wide + i] = wild.heightAt(x0 + (i - 1) * FINE, z0 + (j - 1) * FINE);
    const geometry = gridGeometry(n, FINE, (i, j) => base[Math.max(0, Math.min(wide - 1, j + 1)) * wide + Math.max(0, Math.min(wide - 1, i + 1))], 0.1);
    const uv = geometry.attributes.uv;
    const position = geometry.attributes.position;
    const [ox, oz] = [x0 - view.far.position.x, z0 - view.far.position.z];
    const points = tile / step + 1;
    for (let k = 0; k < uv.count; k++) uv.setXY(k, ((ox + position.getX(k)) / step + 0.5) / points, ((oz + position.getZ(k)) / step + 0.5) / points);
    geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(position.count * 3).fill(1), 3));
    for (const name of ['position', 'normal', 'color']) geometry.attributes[name].setUsage(THREE.DynamicDrawUsage);
    const mesh = new THREE.Mesh(geometry, view.rutMaterial);
    mesh.position.set(x0, 0, z0);
    mesh.renderOrder = GROUND_ORDER;
    mesh.userData = { base, wide };
    this.group.add(mesh);
    view.ruts.set(key, mesh);
    // Abre o buraco na malha de 2 m, zerando os triângulos daqueles quadrados.
    const side = wild.side - 1;
    const cells = CUT / step;
    const [ci0, cj0] = [Math.round(ox / step), Math.round(oz / step)];
    const index = view.mesh.geometry.index;
    for (let j = 0; j < cells; j++) {
      const from = ((cj0 + j) * side + ci0) * 6;
      index.array.fill(0, from, from + cells * 6);
      index.addUpdateRange(from, cells * 6);
    }
    index.needsUpdate = true;
    return mesh;
  }

  #writeRut(mesh, soil, ci, cj, [i0, j0, i1, j1]) {
    const n = BLOCK + 1;
    const { base, wide } = mesh.userData;
    const { position, normal, color } = mesh.geometry.attributes;
    const [gi, gj] = [ci * BLOCK, cj * BLOCK];
    const height = (i, j) => base[(j + 1) * wide + i + 1] - soil.at(Math.max(0, gi + i), Math.max(0, gj + j));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const k = j * n + i;
      position.array[k * 3 + 1] = height(i, j);
      const [dx, dz] = [height(i - 1, j) - height(i + 1, j), height(i, j - 1) - height(i, j + 1)];
      const size = Math.hypot(dx, 2 * FINE, dz);
      normal.array.set([dx / size, (2 * FINE) / size, dz / size], k * 3);
      const d = soil.at(gi + i, gj + j);
      color.array.fill(d > 0 ? 1 - Math.min(0.55, d * 5) : 1 + Math.min(0.12, -d * 2), k * 3, k * 3 + 3);
    }
    for (const attribute of [position, normal, color]) {
      attribute.addUpdateRange(j0 * n * 3, (j1 - j0 + 1) * n * 3);
      attribute.needsUpdate = true;
    }
  }

  /** Troca o céu; o anterior sai da placa de vídeo depois que o palco pegar o novo (ver Stage.setHour). */
  async setHour(hour) {
    const sky = await loadSky(hour);
    if (this.closed) return sky.dispose();
    const old = this.sky.value;
    this.hour = hour;
    this.sky.value = sky;
    return old;
  }

  dispose() {
    this.closed = true;
    for (const view of this.tiles.values()) {
      this.#clear(view);
      view.texture?.dispose();
    }
    this.trees.dispose();
    this.low.dispose();
    this.homes.dispose();
    this.group.traverse((o) => {
      o.geometry?.dispose();
      o.material?.map?.dispose();
      o.material?.dispose();
    });
    for (const splat of this.warmSplats) splat.dispose();
    this.grain.dispose();
    this.ground.dispose();
    this.sky.value.dispose();
    this.water.dispose();
    this.plants.dispose();
    this.group.removeFromParent();
  }
}

if (TREE_CELL % PATCH) throw new Error('TREE_CELL precisa ser múltiplo de PATCH');
