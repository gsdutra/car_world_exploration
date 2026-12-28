// Vegetação rasteira e pedras soltas em volta do carro. Cada quadrado de CELL metros é sorteado com semente,
// então a mesma moita está sempre no mesmo lugar. Um tipo inteiro é desenhado de uma vez só.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { sunlight } from './ground.js';
import { PHOTO, leafMaterial, photoAt } from './plants.js';
import { chance } from './chance.js';

const CELL = 12;
const [PASTURE, DIRT, GRAVEL, ROCK, ICE, FOREST, BED, SHRUBS, SWAMP] = [0, 2, 3, 4, 6, 7, 8, 9, 10];

/** Sorteio com semente (mulberry32): os números de um quadrado não têm relação com os do vizinho. */
const dice = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/** Fotos em pé, cruzadas. low: até que altura da foto há planta. */
function crossed(count, wide, high, low, lean = 0) {
  return mergeGeometries(Array.from({ length: count }, (_, k) => {
    const g = new THREE.PlaneGeometry(wide, high, 1, 1).translate(0, high / 2, 0);
    if (lean) g.rotateX(lean);
    g.rotateY((k / count) * Math.PI + 0.2);
    const { position, uv, normal } = g.attributes;
    const give = [];
    for (let i = 0; i < position.count; i++) {
      give.push(position.getY(i) > high * 0.3 ? 1 : 0);
      uv.setXY(i, uv.getX(i), uv.getY(i) * low);
      normal.setXYZ(i, position.getX(i) * 0.5, 1, position.getZ(i) * 0.5);
    }
    g.setAttribute('give', new THREE.Float32BufferAttribute(give, 1));
    return g;
  }));
}

/** Samambaia: a foto de cima, em forma de tigela, com duas de lado por dentro. */
function fern() {
  const top = new THREE.PlaneGeometry(1, 1, 4, 4).rotateX(-Math.PI / 2);
  const { position, normal, uv } = top.attributes;
  const give = [];
  for (let i = 0; i < position.count; i++) {
    const r = Math.hypot(position.getX(i), position.getZ(i));
    position.setY(i, 0.08 + 0.62 * r - 0.75 * r * r);
    normal.setXYZ(i, position.getX(i), 1, position.getZ(i));
    uv.setX(i, uv.getX(i) - 1); // a foto ao lado, à esquerda
    give.push(r);
  }
  top.setAttribute('give', new THREE.Float32BufferAttribute(give, 1));
  return mergeGeometries([top, crossed(2, 0.95, 0.42, 0.44)]);
}

function stone(seed) {
  const g = new THREE.IcosahedronGeometry(0.5, 1);
  const { position, normal } = g.attributes;
  const p = new THREE.Vector3();
  const place = (v) => {
    const { x, y, z } = v;
    const bump = 1 + 0.16 * Math.sin(x * 5 + seed) * Math.cos(z * 6 + seed * 2) + 0.12 * Math.sin(y * 9 + x * 4 + seed * 3);
    return v.multiplyScalar(bump).multiply(new THREE.Vector3(1.15, 0.72, 0.92));
  };
  for (let i = 0; i < position.count; i++) {
    place(p.fromBufferAttribute(position, i));
    position.setXYZ(i, p.x, p.y, p.z);
    p.multiply(new THREE.Vector3(1, 1.6, 1.2)).normalize();
    normal.setXYZ(i, p.x, p.y, p.z);
  }
  g.deleteAttribute('uv');
  return g;
}

/** Pedra com a mesma textura dos barrancos, vista por três lados. */
function stoneMaterial(ground) {
  const material = new THREE.MeshStandardMaterial({ roughness: 0.85 });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.groundColor = { value: ground.color };
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vStone;\nvarying vec3 vFace;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        transformed *= fade( instanceMatrix );
        vStone = ( modelMatrix * instanceMatrix * vec4( position, 1.0 ) ).xyz - ( modelMatrix * instanceMatrix * vec4( 0.0, 0.0, 0.0, 1.0 ) ).xyz * 0.7;
        vFace = normalize( mat3( instanceMatrix ) * normal );`);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nuniform highp sampler2DArray groundColor;\nvarying vec3 vStone;\nvarying vec3 vFace;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec3 side = pow( abs( vFace ), vec3( 4.0 ) );
        side /= side.x + side.y + side.z;
        vec3 grit = texture( groundColor, vec3( vStone.zy * 0.7, 4.0 ) ).rgb * side.x + texture( groundColor, vec3( vStone.xz * 0.7, 4.0 ) ).rgb * side.y + texture( groundColor, vec3( vStone.xy * 0.7, 4.0 ) ).rgb * side.z;
        diffuseColor.rgb *= grit / 0.22;`)
      .replace('#include <aomap_fragment>', `reflectedLight.indirectDiffuse *= 0.55 + 0.45 * smoothstep( -0.6, 0.5, vFace.y );\n${sunlight(0, 1)}`);
  };
  return material;
}

// verge: distância da beirada da estrada, em metros; near: até onde aparece, em metros; most: quantos por m² no chão mais denso; on: densidade em cada tipo de chão.
const TYPES = [
  { name: 'grama', verge: 0.7, near: 46, most: 2.6, on: { [PASTURE]: 2.6, [SHRUBS]: 1.5, [FOREST]: 0.5, [SWAMP]: 1.2 }, size: [0.75, 1.7], photos: [PHOTO.grass, PHOTO.grass, PHOTO.grassTall], shape: () => crossed(3, 0.68, 0.34, 0.5), sway: 0.05, tint: [0.42, 0.56, 0.27] },
  { name: 'samambaia', verge: 1.6, near: 75, most: 0.2, on: { [FOREST]: 0.2, [SHRUBS]: 0.05, [PASTURE]: 0.004 }, size: [0.8, 1.9], photos: [PHOTO.fernSide], shape: fern, sway: 0.03, tint: [0.55, 0.72, 0.42] },
  { name: 'moita', verge: 2.4, near: 95, most: 0.1, on: { [SHRUBS]: 0.1, [FOREST]: 0.05, [PASTURE]: 0.003, [DIRT]: 0.008 }, size: [0.9, 2.3], photos: [PHOTO.bushA, PHOTO.bushB, PHOTO.bushC, PHOTO.broadA], shape: () => crossed(3, 0.9, 0.9, 1), sway: 0.03, tint: [0.36, 0.46, 0.28] },
  { name: 'folhagem', verge: 1.2, near: 40, most: 0.22, on: { [FOREST]: 0.22, [SHRUBS]: 0.1 }, size: [0.35, 0.8], photos: [PHOTO.weed, PHOTO.nettle], shape: () => crossed(2, 1, 0.9, 1, 0.2), sway: 0.02, tint: [0.55, 0.68, 0.42] },
  { name: 'pedra', verge: 0.9, near: 80, most: 0.1, on: { [GRAVEL]: 0.08, [BED]: 0.1, [ROCK]: 0.06, [DIRT]: 0.01, [ICE]: 0.004, [FOREST]: 0.006, [PASTURE]: 0.002 }, size: [0.12, 0.62], stone: true },
];

/** Um tipo: uma malha com um espaço reservado para cada quadrado em volta do carro. */
class Kind {
  constructor(type, view, amount) {
    Object.assign(this, { type, near: type.near * (0.6 + 0.4 * amount), amount, slots: new Map(), used: new Map() });
    this.per = Math.ceil(type.most * amount * CELL * CELL * 1.05);
    const cells = Math.ceil(Math.PI * (this.near / CELL + 1.6) ** 2);
    this.free = Array.from({ length: cells }, (_, k) => k);
    const reach = { value: this.near };
    // Encolhe até sumir no limite da distância, para nada brotar do nada na frente do carro.
    const fade = `uniform float reach;
      float fade( mat4 place ) {
        return 1.0 - smoothstep( 0.72, 1.0, distance( ( modelMatrix * place[ 3 ] ).xyz, car ) / reach );
      }`;
    let geometry;
    let material;
    if (type.stone) {
      geometry = stone(1);
      material = stoneMaterial(view.ground);
      const compile = material.onBeforeCompile;
      material.onBeforeCompile = (shader) => {
        compile(shader);
        Object.assign(shader.uniforms, { reach, car: view.center });
        shader.vertexShader = shader.vertexShader.replace('varying vec3 vStone;', `varying vec3 vStone;\nuniform vec3 car;\n${fade}`);
      };
    } else {
      geometry = type.shape();
      const { uv } = geometry.attributes;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, ...photoAt([0, 0], uv.getX(i), uv.getY(i)));
      this.pick = new THREE.InstancedBufferAttribute(new Float32Array(cells * this.per * 2), 2);
      geometry.setAttribute('pick', this.pick);
      material = leafMaterial({
        name: `low-${type.name}`, map: view.plants, vertexColors: false, sway: type.sway, uniforms: { reach }, head: `attribute float give;\nattribute vec2 pick;\n${fade}`,
        vertex: `
          vMapUv += pick * 0.25;
          transformed *= fade( instanceMatrix );
          // O carro deita o que está embaixo e em volta dele.
          vec3 apart = ( modelMatrix * instanceMatrix * vec4( 0.0, 0.0, 0.0, 1.0 ) ).xyz - car;
          float press = 1.0 - smoothstep( 0.9, 2.3, length( apart ) );
          transformed.y *= 1.0 - 0.75 * press;`,
      });
    }
    this.mesh = new THREE.InstancedMesh(geometry, material, cells * this.per);
    this.mesh.instanceMatrix.array.fill(0);
    this.mesh.setColorAt(0, new THREE.Color());
    this.mesh.frustumCulled = false;
    this.mesh.onAfterRender = () => { this.shown = true; };
    this.mesh.renderOrder = 1; // depois das árvores, antes do chão (ver wild-view.js)
  }

  fill(slot, wild, ci, cj) {
    const { type, per, mesh, pick } = this;
    const { instanceMatrix, instanceColor } = mesh;
    const random = dice(Math.floor(chance(ci, cj, TYPES.indexOf(type) + 20) * 4294967296));
    const [m, q, turn, color] = [new THREE.Matrix4(), new THREE.Quaternion(), new THREE.Quaternion(), new THREE.Color()];
    const from = slot * per;
    let used = 0;
    for (let k = 0; k < per; k++) {
      const [x, z] = [(ci + random()) * CELL + wild.x0, (cj + random()) * CELL + wild.z0];
      const kind = wild.kindAt(x, z);
      if (random() * type.most > (type.on[kind] ?? 0)) continue;
      const normal = wild.normalAt(x, z);
      if (normal.y < 0.72 || wild.waterAt(x, z) !== null || wild.puddleAt(x, z) > 0.3) continue;
      if (wild.roads.edgeAt(x, z) < type.verge) continue;
      // Pedra: muitas pequenas e poucas grandes. Mato: de altura variada, em manchas.
      const size = type.size[0] + (type.size[1] - type.size[0]) * (type.stone ? random() ** 4 : random() * (0.5 + 0.5 * chance(Math.floor(x / 5), Math.floor(z / 5), 90)));
      turn.setFromAxisAngle(new THREE.Vector3(0, 1, 0), random() * 6.283);
      q.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(normal.x, normal.y, normal.z)).multiply(turn);
      m.compose(new THREE.Vector3(x, wild.heightAt(x, z) - (type.stone ? size * 0.12 : 0.03), z), q, new THREE.Vector3(size, size, size));
      m.toArray(instanceMatrix.array, (from + used) * 16);
      const light = 0.75 + random() * 0.5;
      if (type.stone) color.setRGB(0.2 * light, 0.2 * light, 0.195 * light);
      else {
        color.setRGB(type.tint[0] * light * (0.9 + random() * 0.35), type.tint[1] * light, type.tint[2] * light);
        pick.array.set(type.photos[Math.floor(random() * type.photos.length)], (from + used) * 2);
      }
      color.toArray(instanceColor.array, (from + used) * 3);
      used++;
    }
    this.used.set(slot, used);
    instanceMatrix.array.fill(0, (from + used) * 16, (from + per) * 16);
    for (const attribute of [instanceMatrix, instanceColor, pick]) {
      if (!attribute) continue;
      attribute.addUpdateRange(from * attribute.itemSize, per * attribute.itemSize);
      attribute.needsUpdate = true;
    }
  }

  /** Traz os quadrados que entraram no alcance. Devolve quantos fez. */
  update(wild, u, v, budget) {
    const wanted = [];
    const r = this.near;
    for (let j = Math.floor((v - r) / CELL); j <= Math.floor((v + r) / CELL); j++) for (let i = Math.floor((u - r) / CELL); i <= Math.floor((u + r) / CELL); i++) {
      const d = Math.hypot(Math.max(0, i * CELL - u, u - (i + 1) * CELL), Math.max(0, j * CELL - v, v - (j + 1) * CELL));
      if (d < r) wanted.push([`${i},${j}`, i, j, d]);
    }
    const keep = new Set(wanted.map(([key]) => key));
    for (const [key, slot] of this.slots) if (!keep.has(key)) {
      this.free.push(slot);
      this.slots.delete(key);
      this.used.delete(slot);
    }
    let done = 0;
    for (const [key, i, j] of wanted.sort((p, q) => p[3] - q[3])) {
      if (this.slots.has(key) || !this.free.length) continue;
      if (done >= budget || !wild.tileAt((i + 0.5) * CELL + wild.x0, (j + 0.5) * CELL + wild.z0)) {
        this.missing = true;
        continue;
      }
      const slot = this.free.pop();
      this.slots.set(key, slot);
      this.fill(slot, wild, i, j);
      done++;
    }
    // Na neve não há samambaia: nem manda desenhar. Mas uma vez, ao entrar, sim: a placa de vídeo já fica pronta.
    this.mesh.visible = !this.shown || [...this.used.values()].some(Boolean);
    return done;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.mesh.dispose();
  }
}

export class Undergrowth {
  /** view: { ground, plants }; amount: 1 é tudo, menos que isso ralo e mais perto. */
  constructor(wild, { ground, plants }, amount) {
    this.wild = wild;
    this.group = new THREE.Group();
    this.center = { value: new THREE.Vector3() };
    this.kinds = TYPES.map((type) => new Kind(type, { ground, plants, center: this.center }, amount));
    this.group.add(...this.kinds.map((kind) => kind.mesh));
  }

  update(position, budget = 1) {
    this.center.value.copy(position);
    const [u, v] = [position.x - this.wild.x0, position.z - this.wild.z0];
    if (this.at && Math.hypot(this.at[0] - u, this.at[1] - v) < 3 && !this.missing) return;
    this.at = [u, v];
    this.missing = false;
    let left = 4 * budget;
    for (const kind of this.kinds) {
      kind.missing = false;
      left -= kind.update(this.wild, u, v, Math.max(1, left));
      this.missing ||= kind.missing;
    }
  }

  dispose() {
    for (const kind of this.kinds) kind.dispose();
    this.group.removeFromParent();
  }
}
