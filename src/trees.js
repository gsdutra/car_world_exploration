// A mata do mapa real. Perto do carro, árvores de verdade: tronco, galhos e ramos fotografados. Mais longe,
// cada árvore é uma foto dela mesma, tirada na hora em que o mapa abre, sempre virada para a câmera.
import * as THREE from 'three';
import { PATCH } from './wild.js';
import { daylight } from './air.js';
import { PHOTO, SNOW, leafMaterial, photoAt } from './plants.js';

export const TREE_CELL = 64; // cada grupo de árvores desenhado junto
const VISIBLE = 1100; // metros
const SHADES = 300; // só árvore mais perto que isto aparece na sombra de longe (stage.js)
const VIEWS = 4; // fotos de cada espécie
const PIXELS = 320;

/** Sorteio com semente: a mesma árvore em todo carregamento. */
const dice = (seed) => () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
};
const UP = new THREE.Vector3(0, 1, 0);

/** Junta tubos (tronco e galhos) e ramos (fotos recortadas) numa malha só. A árvore tem 1 m de altura. */
class Builder {
  constructor(seed) {
    Object.assign(this, { random: dice(seed), position: [], normal: [], uv: [], color: [], give: [], index: [] });
  }

  between(a, b) {
    return a + this.random() * (b - a);
  }

  #vertex(p, n, uv, color, give) {
    this.position.push(p.x, p.y, p.z);
    this.normal.push(n.x, n.y, n.z);
    this.uv.push(...uv);
    this.color.push(...color);
    this.give.push(give);
    return this.give.length - 1;
  }

  /** sides: sempre par. A casca vai e volta em torno do tubo; com um lado sobrando, ela esticaria nele. */
  tube(points, radii, sides, shade = 1) {
    const rings = points.map((p, k) => {
      const along = (points[k + 1] ?? p).clone().sub(points[k - 1] ?? p).normalize();
      const side = new THREE.Vector3(1, 0, 0).addScaledVector(along, -along.x).normalize();
      const other = along.clone().cross(side);
      return Array.from({ length: sides + 1 }, (_, s) => {
        const a = (s / sides) * Math.PI * 2;
        const n = side.clone().multiplyScalar(Math.cos(a)).addScaledVector(other, Math.sin(a));
        const u = Math.abs(((s / sides) * 2) % 2 - 1); // vai e volta, para emendar
        const light = shade * (0.55 + 0.45 * Math.min(1, p.y * 5));
        return this.#vertex(p.clone().addScaledVector(n, radii[k]), n, photoAt(PHOTO.bark, u, k % 2), [light, light, light], p.y * 0.25);
      });
    });
    for (let k = 1; k < rings.length; k++) for (let s = 0; s < sides; s++) {
      const [a, b, c, d] = [rings[k - 1][s], rings[k - 1][s + 1], rings[k][s], rings[k][s + 1]];
      this.index.push(a, c, b, b, c, d);
    }
  }

  /** Um ramo: a foto cresce de `from` na direção `out`, com o lado em `side`; droop: quanto a ponta cai. */
  spray(photo, from, out, side, long, wide, { droop = 0, shade = 1, center, parts = 2, tint = [1, 1, 1], reach = 1 } = {}) {
    const rows = [];
    for (let k = 0; k <= parts; k++) {
      const t = k / parts;
      const p = from.clone().addScaledVector(out, long * t);
      p.y -= droop * long * t * t;
      rows.push([-0.5, 0.5].map((s) => {
        const q = p.clone().addScaledVector(side, s * wide);
        const n = q.clone().sub(center).normalize().addScaledVector(UP, 0.45).normalize();
        const light = shade * (0.62 + 0.38 * t);
        return this.#vertex(q, n, photoAt(photo, s + 0.5, t * reach), tint.map((c) => c * light), 0.3 + 0.7 * t);
      }));
    }
    for (let k = 0; k < parts; k++) this.index.push(rows[k][0], rows[k][1], rows[k + 1][0], rows[k + 1][0], rows[k][1], rows[k + 1][1]);
  }

  build() {
    const g = new THREE.BufferGeometry();
    for (const [name, size] of [['position', 3], ['normal', 3], ['uv', 2], ['color', 3], ['give', 1]]) g.setAttribute(name, new THREE.Float32BufferAttribute(this[name], size));
    g.setIndex(this.index);
    return g;
  }
}

/** Copa larga: tronco que se abre em galhos, cada um com um tufo de ramos na ponta. */
function broadleaf(seed, { fork, radius, crown, photos, tint, clumps, tuft }) {
  const b = new Builder(seed);
  const lean = [b.between(-0.04, 0.04), b.between(-0.04, 0.04)];
  const top = new THREE.Vector3(lean[0], fork, lean[1]);
  const center = new THREE.Vector3(lean[0], 1 - crown.high, lean[1]);
  b.tube([new THREE.Vector3(0, -0.02, 0), new THREE.Vector3(lean[0] * 0.2, 0.05, 0), new THREE.Vector3(lean[0] * 0.7, fork * 0.55, lean[1] * 0.4), top], [radius * 1.7, radius * 1.05, radius * 0.85, radius * 0.7], 8);
  for (let k = 0; k < clumps; k++) {
    // Pontos espalhados por igual na metade de cima e na cintura da copa.
    const y = 1 - ((k + 0.5) / clumps) * 1.45;
    const a = k * 2.39996 + b.between(-0.3, 0.3);
    const r = Math.sqrt(Math.max(0, 1 - y * y)) * b.between(0.8, 1.05);
    const spot = new THREE.Vector3(Math.cos(a) * r * crown.wide, y * crown.high, Math.sin(a) * r * crown.wide);
    const out = spot.clone().normalize().addScaledVector(UP, 0.35).normalize();
    const tip = center.clone().addScaledVector(spot, 0.62);
    if (k % 2 === 0) b.tube([top.clone().multiplyScalar(b.between(0.8, 1)), top.clone().lerp(tip, 0.55).add(new THREE.Vector3(0, -0.02, 0)), tip], [radius * 0.42, radius * 0.26, radius * 0.1], 4, 0.8);
    const side = new THREE.Vector3(b.random() - 0.5, b.random() - 0.5, b.random() - 0.5).cross(out).normalize();
    const size = tuft * b.between(0.85, 1.2);
    const shade = 0.55 + 0.45 * Math.max(0, Math.min(1, (y + 0.6) / 1.4));
    const look = { center, shade, tint, droop: 0.08 };
    const photo = photos[k % photos.length];
    b.spray(photo, tip.clone().addScaledVector(out, -size * 0.32), out, side, size, size, look);
    b.spray(photo, tip.clone().addScaledVector(out, -size * 0.32), out, side.clone().cross(out), size, size, look);
    // Uma foto de cima, deitada, fecha a copa para quem olha de frente para o tufo.
    const flat = side.clone().multiplyScalar(-1);
    b.spray(PHOTO.broadTop, tip.clone().addScaledVector(out, size * 0.3).addScaledVector(flat, -size * 0.6), flat, side.clone().cross(out), size * 1.2, size * 1.2, { ...look, droop: 0 });
  }
  return b.build();
}

/** Copa em andares, como rimu e kahikatea: galhos em volta do tronco, caindo mais ou menos. */
function conifer(seed, { base, wide, droop, levels, around, tint, taper }) {
  const b = new Builder(seed);
  const center = new THREE.Vector3(0, 0.45, 0);
  b.tube([0, 0.05, 0.4, 0.75, 0.96].map((y) => new THREE.Vector3(0, y - 0.02, 0)), [0.034, 0.021, 0.016, 0.009, 0.002], 8);
  for (let k = 0; k < levels; k++) {
    const t = k / (levels - 1);
    const y = base + (0.93 - base) * t;
    const long = wide * Math.max(0.22, Math.sin(Math.PI * Math.min(1, 0.32 + t * taper))) * b.between(0.8, 1.15);
    for (let j = 0; j < around; j++) {
      const a = k * 1.1 + (j / around) * Math.PI * 2 + b.between(-0.25, 0.25);
      const out = new THREE.Vector3(Math.cos(a), b.between(0.05, 0.4), Math.sin(a)).normalize();
      const flat = new THREE.Vector3(-Math.sin(a), b.between(-0.35, 0.35), Math.cos(a)).normalize();
      const from = new THREE.Vector3(0, y + b.between(-0.02, 0.02), 0);
      const look = { center, droop, shade: 0.6 + 0.4 * t, tint };
      b.spray(j % 2 ? PHOTO.fir : PHOTO.firSmall, from, out, flat, long, long * 0.85, look);
      b.spray(PHOTO.fir, from.clone().addScaledVector(out, long * 0.2), out, flat.clone().cross(out).normalize(), long * 0.75, long * 0.6, look);
    }
  }
  for (const side of [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, 1)]) b.spray(PHOTO.fir, new THREE.Vector3(0, 0.8, 0), UP, side, 0.2, 0.15, { center, tint });
  return b.build();
}

/** Samambaia-árvore (mamaku e ponga): tronco fino e um guarda-chuva de folhas. */
function treeFern(seed) {
  const b = new Builder(seed);
  const top = new THREE.Vector3(0.03, 0.78, -0.02);
  const center = top.clone().setY(0.55);
  b.tube([new THREE.Vector3(0, -0.02, 0), new THREE.Vector3(0.01, 0.3, 0), new THREE.Vector3(0.03, 0.6, -0.02), top], [0.034, 0.02, 0.017, 0.024], 8, 0.45);
  const ring = (count, lift, long, droop, tint, shade) => {
    for (let k = 0; k < count; k++) {
      const a = (k / count) * Math.PI * 2 + lift + b.between(-0.15, 0.15);
      const out = new THREE.Vector3(Math.cos(a), lift, Math.sin(a)).normalize();
      const side = new THREE.Vector3(-Math.sin(a), b.between(-0.2, 0.2), Math.cos(a)).normalize();
      b.spray(PHOTO.frond, top, out, side, long * b.between(0.85, 1.1), long * 0.42, { droop, center, parts: 4, tint, shade });
    }
  };
  ring(11, 0.55, 0.52, 0.75, [0.8, 1, 0.65], 0.95);
  ring(7, 1.3, 0.4, 0.7, [0.95, 1.1, 0.7], 1.1);
  ring(5, -0.5, 0.36, 0.9, [1, 0.62, 0.35], 0.6); // folhas velhas, secas, penduradas
  return b.build();
}

/** Lariço no inverno: tronco reto e galhos finos, sem folha nenhuma. */
function bareLarch(seed) {
  const b = new Builder(seed);
  b.tube([0, 0.05, 0.4, 0.75, 1].map((y) => new THREE.Vector3(0, y - 0.02, 0)), [0.026, 0.017, 0.013, 0.007, 0.002], 8, 1.3);
  for (let k = 0; k < 84; k++) {
    const t = k / 83;
    const a = k * 2.4 + b.between(-0.3, 0.3);
    const long = (0.025 + 0.16 * (1 - t) ** 0.75) * b.between(0.7, 1.15);
    const from = new THREE.Vector3(0, 0.14 + 0.83 * t, 0);
    const out = (r, rise, turn = 0) => from.clone().add(new THREE.Vector3(Math.cos(a + turn) * long * r, long * rise, Math.sin(a + turn) * long * r));
    b.tube([from, out(0.55, -0.08), out(1, 0.06)], [0.0036, 0.0022, 0.0007], 3, 1.1);
    for (const [r, turn] of [[0.45, 0.42], [0.62, -0.34]]) b.tube([out(r, -0.07), out(r + 0.28, -0.16, turn)], [0.0017, 0.0006], 3, 1.1);
  }
  return b.build();
}

/** As matas, na ordem de FLORA, em wild.js. */
const SPECIES = {
  alpes: () => [
    conifer(21, { base: 0.09, wide: 0.17, droop: 0.42, levels: 17, around: 6, tint: [0.5, 0.62, 0.52], taper: 0.64 }), // abeto alto
    conifer(22, { base: 0.13, wide: 0.24, droop: 0.5, levels: 14, around: 6, tint: [0.46, 0.6, 0.46], taper: 0.62 }), // abeto largo
    bareLarch(23),
    conifer(24, { base: 0.04, wide: 0.3, droop: 0.25, levels: 11, around: 6, tint: [0.56, 0.7, 0.55], taper: 0.64 }), // abeto novo
  ],
  'nova-zelandia': () => [
  broadleaf(3, { fork: 0.42, radius: 0.02, crown: { wide: 0.3, high: 0.3 }, photos: [PHOTO.bushA, PHOTO.bushC, PHOTO.bushB], tint: [0.62, 0.78, 0.5], clumps: 20, tuft: 0.3 }), // kamahi
  broadleaf(8, { fork: 0.5, radius: 0.026, crown: { wide: 0.36, high: 0.24 }, photos: [PHOTO.broadB, PHOTO.broadA, PHOTO.bushC], tint: [0.72, 0.9, 0.62], clumps: 22, tuft: 0.32 }), // rata
  conifer(5, { base: 0.34, wide: 0.27, droop: 0.75, levels: 9, around: 5, tint: [0.72, 0.82, 0.42], taper: 0.66 }), // rimu
  conifer(6, { base: 0.42, wide: 0.17, droop: 0.12, levels: 10, around: 5, tint: [0.6, 0.78, 0.5], taper: 0.7 }), // kahikatea
  treeFern(7),
  ],
};

/** Tira VIEWS fotos de cada espécie, sem luz: a cor é iluminada depois, no material de longe. */
function photograph(renderer, species, map, snow) {
  const target = new THREE.WebGLRenderTarget(PIXELS * VIEWS, PIXELS * species.length, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter });
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-0.5, 0.5, 1.02, -0.02, 0.01, 10);
  const material = new THREE.MeshBasicMaterial({ map, vertexColors: true, alphaTest: 0.4, side: THREE.DoubleSide, toneMapped: false });
  if (snow) material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>\n${SNOW.head}`).replace('#include <begin_vertex>', `#include <begin_vertex>\n${SNOW.vertex}`);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>\n${SNOW.head}`).replace('#include <color_fragment>', `#include <color_fragment>\n${SNOW.fragment}`);
  };
  // O fundo é transparente, mas verde: senão surge uma borda preta quando a foto encolhe.
  const back = new THREE.Mesh(new THREE.PlaneGeometry(3, 3), new THREE.MeshBasicMaterial({ color: snow ? 0x5c6a66 : 0x27331a, opacity: 0, transparent: true, blending: THREE.NoBlending, depthWrite: false, toneMapped: false }));
  const model = new THREE.Mesh(species[0], material);
  back.renderOrder = -1;
  back.position.z = -3;
  camera.position.z = 5;
  scene.add(back, model);
  renderer.setRenderTarget(target);
  renderer.clear();
  const { autoClear } = renderer;
  renderer.autoClear = false;
  species.forEach((geometry, row) => {
    model.geometry = geometry;
    for (let col = 0; col < VIEWS; col++) {
      target.viewport.set(col * PIXELS, row * PIXELS, PIXELS, PIXELS);
      renderer.setRenderTarget(target); // só aqui o recorte passa a valer
      model.rotation.y = (col / VIEWS) * Math.PI * 2;
      model.visible = false;
      back.visible = true;
      renderer.render(scene, camera);
      model.visible = true;
      back.visible = false;
      renderer.render(scene, camera);
    }
  });
  renderer.autoClear = autoClear;
  renderer.setRenderTarget(null);
  material.dispose();
  back.geometry.dispose();
  back.material.dispose();
  return target;
}

const FACE = (toward) => `
  vec3 facing = ${toward};
  facing.y = 0.0;
  facing = normalize( facing );
  vec3 across = vec3( facing.z, 0.0, - facing.x );`;
const TO_CAMERA = FACE('cameraPosition - ( modelMatrix * instanceMatrix * vec4( 0.0, 0.0, 0.0, 1.0 ) ).xyz');
const TO_SUN = FACE('sunWay');
const TURNED = 'transformed = across * position.x + vec3( 0.0, position.y, 0.0 );';
const pickShot = (rows) => `vMapUv = ( uv + shot ) / vec2( ${VIEWS}.0, ${rows}.0 );`;

export class TreeView {
  /** detail: até que distância as árvores são de verdade, em metros (ver quality.js). */
  constructor(wild, map, renderer, detail, { flora = 'nova-zelandia', winter = false } = {}) {
    Object.assign(this, { wild, detail, group: new THREE.Group(), cells: new Map(), shades: new Map(), queue: [], arrived: 0, winter, species: SPECIES[flora]() });
    const PICK = pickShot(this.species.length);
    this.material = leafMaterial({ name: 'tree', map, head: 'attribute float give;', sway: 0.012, suns: [1], winter, snow: winter });
    this.shots = photograph(renderer, this.species, map, winter);
    this.quad = new THREE.PlaneGeometry(1, 1.04).translate(0, 0.5, 0);
    this.farMaterial = leafMaterial({
      name: `far-tree-${flora}`, winter, flat: true, map: this.shots.texture, vertexColors: false, suns: [1], size: PIXELS * VIEWS, cut: 0.36, head: 'attribute vec2 shot;',
      normal: `${TO_CAMERA}\nobjectNormal = normalize( across * position.x * 1.5 + vec3( 0.0, position.y - 0.25, 0.0 ) + facing * 0.45 );`,
      vertex: `${TURNED}\n${PICK}`,
    });
    // A sombra de longe é a mesma foto, virada para o sol.
    this.farShadow = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: this.shots.texture, alphaTest: 0.36, side: THREE.DoubleSide });
    this.farShadow.onBeforeCompile = (shader) => {
      shader.uniforms.sunWay = daylight.sunWay;
      shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 shot;\nuniform vec3 sunWay;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>\n${TO_SUN}\n${TURNED}\n${PICK}`);
    };
  }

  update({ x, z }, budget = 1) {
    const { wild } = this;
    const [u, v] = [x - wild.x0, z - wild.z0];
    if (!this.at || Math.hypot(this.at[0] - u, this.at[1] - v) >= 8) {
      this.at = [u, v];
      this.#plan(u, v);
    }
    if (!this.queue.length) return;
    // Sortear as árvores custa um pouco: só um tanto por quadro, menos ao entrar no mapa.
    const until = performance.now() + (this.queue.length > 200 ? 5 : 1.5) * budget;
    const later = [];
    let k = 0;
    while (k < this.queue.length && performance.now() < until) {
      const item = this.queue[k++];
      const { key, a, b, d, near } = item;
      const list = [];
      const per = TREE_CELL / PATCH;
      let ready = true;
      for (let j = 0; j < per; j++) for (let i = 0; i < per; i++) {
        const trees = wild.trees(a * per + i, b * per + j);
        if (trees) list.push(...trees);
        else ready = false;
      }
      if (!ready) {
        later.push(item);
        continue;
      }
      const old = this.cells.get(key);
      if (old) this.#remove(key, old);
      else if (d < SHADES) this.arrived++;
      this.cells.set(key, { near, meshes: list.length ? this.#create(list, near, a, b) : [] });
    }
    this.queue = [...later, ...this.queue.slice(k)];
  }

  /** O que falta montar em volta deste ponto, do mais perto para o mais longe. */
  #plan(u, v) {
    const { wild, detail } = this;
    const keep = new Set();
    this.queue = [];
    for (let b = Math.floor((v - VISIBLE) / TREE_CELL); b <= Math.floor((v + VISIBLE) / TREE_CELL); b++) {
      for (let a = Math.floor((u - VISIBLE) / TREE_CELL); a <= Math.floor((u + VISIBLE) / TREE_CELL); a++) {
        if (a < 0 || b < 0 || a * TREE_CELL >= wild.width || b * TREE_CELL >= wild.length) continue;
        const d = Math.hypot(Math.max(0, a * TREE_CELL - u, u - (a + 1) * TREE_CELL), Math.max(0, b * TREE_CELL - v, v - (b + 1) * TREE_CELL));
        if (d >= VISIBLE) continue;
        const key = `${a},${b}`;
        keep.add(key);
        const cell = this.cells.get(key);
        // Só simplifica um pouco depois de detalhar, para não ficar trocando na divisa.
        const near = d < detail + (cell?.near ? 12 : 0);
        if (cell?.near !== near) this.queue.push({ key, a, b, d, near });
      }
    }
    this.queue.sort((p, q) => p.d - q.d);
    for (const [key, cell] of this.cells) if (!keep.has(key)) this.#remove(key, cell);
  }

  #create(list, near, a, b) {
    const { wild, winter } = this;
    const origin = new THREE.Vector3(wild.x0 + a * TREE_CELL, 0, wild.z0 + b * TREE_CELL);
    const [m, q, color] = [new THREE.Matrix4(), new THREE.Quaternion(), new THREE.Color()];
    const make = (trees, geometry, material) => {
      const mesh = new THREE.InstancedMesh(geometry, material, trees.length);
      mesh.position.copy(origin);
      trees.forEach(({ x, y, z, size, turn, tint }, k) => {
        const wide = size * (0.85 + tint * 0.4);
        if (near) q.setFromAxisAngle(UP, turn);
        m.compose(new THREE.Vector3(x - origin.x, y - 0.15, z - origin.z), q, new THREE.Vector3(wide, size, wide));
        mesh.setMatrixAt(k, m);
        const light = 0.56 + ((tint * 7) % 1) * 0.34;
        if (winter) color.setScalar(0.62 + light * 0.45);
        else color.setRGB(light * (0.8 + tint * 0.3), light, light * 0.78);
        mesh.setColorAt(k, color);
      });
      mesh.computeBoundingSphere();
      this.group.add(mesh);
      return mesh;
    };
    // shot: que foto usar em cada árvore.
    const geometry = this.quad.clone();
    geometry.setAttribute('shot', new THREE.InstancedBufferAttribute(new Float32Array(list.flatMap(({ kind, turn }) => [Math.floor((turn / 6.2832) * VIEWS) % VIEWS, kind])), 2));
    const flat = make(list, geometry, this.farMaterial);
    flat.customDepthMaterial = this.farShadow;
    if (near) {
      // Na sombra que é refeita a cada quadro (a que cai no carro), basta a foto: folha por folha pesaria muito.
      const count = list.length;
      Object.assign(flat, { castShadow: true, count: 0, onBeforeShadow: () => { flat.count = count; }, onAfterShadow: () => { flat.count = 0; } });
      this.shades.set(`${a},${b}`, flat);
      return this.species.map((geometry, kind) => {
        const some = list.filter((tree) => tree.kind === kind);
        return some.length ? make(some, geometry, this.material) : null;
      }).filter(Boolean);
    }
    return [flat];
  }

  #remove(key, { near, meshes }) {
    const flat = near ? this.shades.get(key) : meshes[0];
    for (const mesh of near && flat ? [...meshes, flat] : meshes) {
      mesh.removeFromParent();
      mesh.dispose();
    }
    flat?.geometry.dispose();
    this.shades.delete(key);
    this.cells.delete(key);
  }

  dispose() {
    for (const [key, cell] of this.cells) this.#remove(key, cell);
    for (const thing of [...this.species, this.quad, this.material, this.farMaterial, this.farShadow, this.shots]) thing.dispose();
  }
}
