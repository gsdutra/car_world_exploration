// Transforma um modelo 3D qualquer em um carro pronto para dirigir:
// escala em metros, frente em +Z, encostado no chão, e com as quatro rodas separadas.
import * as THREE from 'three';
import { clone } from 'three/addons/utils/SkeletonUtils.js';

const DEFAULT_LENGTH = 4.4;
const FRONT = /front|headl|head_?light|hood|bonnet|grill|farol|diant|capo|(^|[_.\s-])f[lr]([_.\s-]|$)/i;
const REAR = /rear|back|tail|trunk|exhaust|tras|escap|(^|[_.\s-])[rb][lr]([_.\s-]|$)/i;
const GROUND = /shadow|ground|floor|sombra|ch[aã]o(?![a-z])/i;
const CALIPER = /call?ip|pin[cç]a|brake[ _.-]?pad|pastilha/i;
const NOT_WHEEL = /steer|volante|fender|body|carro[cs]|chassi/i;

/** Ajustes manuais que o jogador (ou cars/<nome>.json) pode aplicar por cima do automático. */
export const DEFAULT_ADJUST = { yaw: 0, pitch: 0, length: null, lift: 0 };

/**
 * @param source raiz do modelo, que não é modificada
 * Cada item de wheels esterça e sobe com a suspensão; o primeiro filho dele é a parte que gira.
 * @returns { group, wheels: Object3D[4] | null, wheelSpecs, dims, length, scaled }
 */
export function buildCar(source, adjust = {}) {
  const a = { ...DEFAULT_ADJUST, ...adjust };
  const model = clone(source);
  const root = new THREE.Group();
  root.add(model);

  stripExtras(model);
  hideGroundPlanes(root);
  if (visibleBox(root).isEmpty()) throw new Error('O arquivo não tem nenhuma malha 3D visível.');

  // 1. Orientação: em pé, comprimento no eixo Z, frente em +Z.
  rotateWorld(model, 'x', a.pitch * 90);
  const raw = visibleBox(root).getSize(new THREE.Vector3());
  if (raw.x > raw.z) rotateWorld(model, 'y', -90);
  if (frontIsBackwards(root)) rotateWorld(model, 'y', 180);
  rotateWorld(model, 'y', a.yaw * 90);

  // 2. Escala: respeita o arquivo se já parece estar em metros.
  let box = visibleBox(root);
  // Lado maior, e não o eixo Z: assim girar 90° não muda o tamanho do carro.
  const rawLength = Math.max(box.max.x - box.min.x, box.max.z - box.min.z);
  const rawWidth = Math.min(box.max.x - box.min.x, box.max.z - box.min.z);
  const plausible = rawLength > 2.5 && rawLength < 9 && rawWidth > 1.42;
  const length = a.length ?? (plausible ? rawLength : DEFAULT_LENGTH);
  root.scale.setScalar(length / rawLength);

  // 3. Posição: centro na origem, base em y = 0. Congela tudo num grupo sem escala.
  const group = new THREE.Group();
  group.add(root);
  box = visibleBox(group);
  root.position.set(-(box.min.x + box.max.x) / 2, -box.min.y + a.lift, -(box.min.z + box.max.z) / 2);
  box = visibleBox(group);
  const size = box.getSize(new THREE.Vector3());

  const found = extractWheels(group, box, size);
  const specs = found?.specs ?? guessWheels(size);
  if (found) {
    // Um retrovisor de um lado só desloca o centro da caixa; as rodas dão o centro verdadeiro.
    const offset = specs.reduce((sum, s) => sum + s.x, 0) / 4;
    group.children.forEach((child) => (child.position.x -= offset));
    specs.forEach((s) => (s.x -= offset));
  }
  return {
    group,
    wheels: found?.pivots ?? null,
    wheelSpecs: specs,
    dims: { width: size.x, height: size.y, length: size.z, clearance: specs[0].radius * 0.6 },
    length,
    scaled: !plausible,
  };
}

function rotateWorld(object, axis, degrees) {
  if (!degrees) return;
  const v = new THREE.Vector3(axis === 'x' ? 1 : 0, axis === 'y' ? 1 : 0, 0);
  const q = new THREE.Quaternion().setFromAxisAngle(v, THREE.MathUtils.degToRad(degrees));
  object.position.applyQuaternion(q);
  object.quaternion.premultiply(q);
  object.updateMatrixWorld(true);
}

function stripExtras(model) {
  const remove = [];
  model.traverse((o) => {
    if (o.isLight || o.isCamera || o.isLine || o.isPoints) remove.push(o);
    if (o.isMesh) {
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });
  remove.forEach((o) => o.removeFromParent());
}

function meshes(root) {
  const out = [];
  root.updateMatrixWorld(true);
  root.traverseVisible((o) => o.isMesh && o.geometry.attributes.position && out.push(o));
  return out;
}

function meshBox(mesh) {
  // Preciso (vértice a vértice): a caixa de uma malha rotacionada fica maior que ela.
  return new THREE.Box3().setFromObject(mesh, true);
}

function visibleBox(root) {
  const box = new THREE.Box3();
  meshes(root).forEach((m) => box.union(meshBox(m)));
  return box;
}

/** Muitos modelos trazem um chão ou sombra embaixo do carro, o que estragaria a escala. */
function hideGroundPlanes(root) {
  const all = meshes(root).map((mesh) => ({ mesh, box: meshBox(mesh) }));
  if (all.length < 2) return;
  for (const item of all) {
    const s = item.box.getSize(new THREE.Vector3());
    const dims = [s.x, s.y, s.z].sort((p, q) => p - q);
    if (dims[0] > dims[2] * 0.01) continue;
    if (GROUND.test(`${item.mesh.name} ${item.mesh.material?.name ?? ''}`)) {
      item.mesh.visible = false;
      continue;
    }
    const rest = new THREE.Box3();
    all.forEach((o) => o !== item && o.mesh.visible && rest.union(o.box));
    const r = rest.getSize(new THREE.Vector3());
    const biggest = Math.max(r.x, r.y, r.z);
    if (dims[2] > biggest * 1.02 && dims[1] > biggest * 0.4) item.mesh.visible = false;
  }
}

/** Procura pistas nos nomes das peças. Sem pistas, vale o padrão do glTF: frente em +Z. */
function frontIsBackwards(root) {
  let front = 0, rear = 0, fn = 0, rn = 0;
  const c = new THREE.Vector3();
  for (const mesh of meshes(root)) {
    const name = `${mesh.name} ${mesh.parent?.name ?? ''} ${mesh.material?.name ?? ''}`;
    const f = FRONT.test(name), r = REAR.test(name);
    if (f === r) continue;
    meshBox(mesh).getCenter(c);
    if (f) { front += c.z; fn++; } else { rear += c.z; rn++; }
  }
  const center = visibleBox(root).getCenter(c).z;
  const score = (fn ? front / fn - center : 0) - (rn ? rear / rn - center : 0);
  return score < 0;
}

/**
 * Acha as rodas pela forma, não pelo nome: peças redondas de lado, encostadas no chão, nos
 * quatro cantos. Cada malha é quebrada em "ilhas" (partes que não se tocam), então funciona
 * com rodas separadas, unidas por eixo ou fundidas na mesma malha da carroceria.
 */
function extractWheels(group, carBox, size) {
  const parts = meshes(group)
    .filter((m) => !m.isSkinnedMesh && !m.isInstancedMesh && !m.morphTargetInfluences)
    .map(measureIslands);

  const isTire = (box) => {
    const s = box.getSize(new THREE.Vector3());
    const c = box.getCenter(new THREE.Vector3());
    return (
      s.y > size.z * 0.09 && s.y < size.z * 0.28 &&
      Math.abs(s.y / s.z - 1) < 0.12 &&
      s.x < size.x * 0.35 && s.x > size.x * 0.03 &&
      box.min.y - carBox.min.y < s.y * 0.12 &&
      Math.abs(c.x) > size.x * 0.25 && Math.abs(c.z) > size.z * 0.15
    );
  };

  // Ilhas que formam o pneu de cada canto: [{ part, islands }].
  const rubber = [[], [], [], []];
  for (const part of parts) {
    // Pneu inteiro numa ilha só, ou feito de várias que juntas formam um.
    for (const q of [0, 1, 2, 3]) {
      const here = part.boxes.map((_, i) => i).filter((i) => quadrant(part.boxes[i]) === q);
      const whole = here.reduce((box, i) => box.union(part.boxes[i]), new THREE.Box3());
      const islands = !whole.isEmpty() && isTire(whole) ? here : here.filter((i) => isTire(part.boxes[i]));
      if (islands.length) rubber[q].push({ part, islands: new Set(islands) });
    }
  }
  if (rubber.some((list) => !list.length)) return null;

  // Alguns modelos vêm com as rodas da frente viradas. Endireita antes de tudo, senão elas
  // bamboleiam ao girar e entortam ao esterçar.
  const straighten = rubber.map(straightenWheel);
  const tires = rubber.map((list, q) => {
    const box = new THREE.Box3();
    for (const { part, islands } of list) {
      part.each((v, label) => islands.has(label) && box.expandByPoint(v.applyMatrix4(straighten[q])));
    }
    return box;
  });

  // Pneus modelados com o peso do carro são achatados embaixo: o eixo fica no centro do
  // círculo, um pouco abaixo do meio da caixa.
  const rounds = tires.map((t) => Math.max(t.max.z - t.min.z, t.max.y - t.min.y) / 2);
  const specs = tires.map((t, i) => {
    const c = t.getCenter(new THREE.Vector3());
    const y = t.max.y - rounds[i];
    return { x: c.x, y, z: c.z, radius: y - t.min.y, width: t.max.x - t.min.x };
  });
  const radii = specs.map((s) => s.radius);
  if (Math.max(...radii) > Math.min(...radii) * 1.35) return null;

  const pivots = specs.map((s, i) => {
    const pivot = new THREE.Group();
    pivot.name = `wheel_${i}`;
    pivot.position.set(s.x, s.y, s.z);
    pivot.add(new THREE.Group());
    group.add(pivot);
    return pivot;
  });
  group.updateMatrixWorld(true);

  // Aros, discos e parafusos: tudo o que cabe dentro do cilindro do pneu gira junto.
  for (const part of parts) {
    if (NOT_WHEEL.test(part.mesh.name)) continue;
    const { reach, boxes } = part.around(specs, straighten);
    const owner = boxes.map((box, i) => {
      const q = part.quadrants[i];
      const width = tires[q].max.x - tires[q].min.x;
      const fits =
        reach[i] < rounds[q] * 1.05 &&
        box.min.x > tires[q].min.x - width * 0.35 && box.max.x < tires[q].max.x + width * 0.35;
      return fits ? q : -1;
    });
    if (owner.every((q) => q < 0)) continue;
    const parents = pivots.map((pivot, q) => (isCaliper(part.mesh, boxes, owner, q, specs[q], rounds[q]) ? pivot : pivot.children[0]));
    splitMesh(part, owner, parents, straighten);
  }
  return { pivots, specs };
}

/** A pinça de freio fica só de um lado do eixo. Aro, disco e parafusos ficam em volta dele. */
function isCaliper(mesh, boxes, owner, q, axle, round) {
  if (CALIPER.test(`${mesh.name} ${mesh.material?.name ?? ''}`)) return true;
  const box = new THREE.Box3();
  boxes.forEach((b, i) => owner[i] === q && box.union(b));
  if (box.isEmpty()) return false;
  const gap = (min, max, v) => Math.max(min - v, 0, v - max);
  const distance = Math.hypot(gap(box.min.y, box.max.y, axle.y), gap(box.min.z, box.max.z, axle.z));
  const extent = Math.max(box.max.y - box.min.y, box.max.z - box.min.z);
  return distance > round * 0.2 && extent > round * 0.3;
}

/**
 * Matriz que deixa a roda reta, girando em torno do próprio centro. O eixo é a direção em que o
 * pneu é mais fino; pesar pela área dos triângulos evita que partes mais detalhadas puxem o resultado.
 */
function straightenWheel(tire) {
  let area = 0;
  const mean = new THREE.Vector3();
  const box = new THREE.Box3();
  const faces = [];
  for (const { part, islands } of tire) {
    part.each((v, label) => islands.has(label) && box.expandByPoint(v));
    part.eachFace((a, b, c, label) => {
      if (!islands.has(label)) return;
      const center = a.clone().add(b).add(c).divideScalar(3);
      const weight = b.clone().sub(a).cross(c.clone().sub(a)).length();
      area += weight;
      mean.addScaledVector(center, weight);
      faces.push({ center, weight });
    });
  }
  const identity = new THREE.Matrix4();
  if (!area) return identity;
  mean.divideScalar(area);

  // Iteração de potência sobre (traço · I − covariância), que converge para a direção mais fina.
  const cov = [0, 0, 0, 0, 0, 0]; // xx yy zz xy xz yz
  for (const { center, weight } of faces) {
    const { x, y, z } = center.sub(mean);
    [x * x, y * y, z * z, x * y, x * z, y * z].forEach((v, i) => (cov[i] += (v * weight) / area));
  }
  const [xx, yy, zz, xy, xz, yz] = cov;
  const axis = new THREE.Vector3(1, 0, 0);
  for (let i = 0; i < 200; i++) {
    const { x, y, z } = axis;
    axis.set((yy + zz) * x - xy * y - xz * z, (xx + zz) * y - xy * x - yz * z, (xx + yy) * z - xz * x - yz * y).normalize();
  }
  if (axis.x < 0) axis.negate();
  // Menos de meio grau é ruído da medida; mais de 50 não parece uma roda.
  const tilt = THREE.MathUtils.radToDeg(Math.acos(Math.min(1, axis.x)));
  if (!(tilt > 0.5 && tilt < 50)) return identity;
  const center = box.getCenter(new THREE.Vector3());
  return identity
    .makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(axis, new THREE.Vector3(1, 0, 0)))
    .multiply(new THREE.Matrix4().makeTranslation(center.clone().negate()))
    .premultiply(new THREE.Matrix4().makeTranslation(center));
}

/** DE, DD, TE, TD */
function quadrant(box) {
  return (box.min.z + box.max.z >= 0 ? 0 : 2) + (box.min.x + box.max.x >= 0 ? 0 : 1);
}

function splitMesh({ mesh, labels }, owner, parents, straighten) {
  const { index, attributes } = mesh.geometry;
  const count = index ? index.count : attributes.position.count;
  const pieces = new Map();
  for (let i = 0; i + 2 < count; i += 3) {
    const vertices = [0, 1, 2].map((k) => (index ? index.getX(i + k) : i + k));
    const q = owner[labels[vertices[0]]];
    if (!pieces.has(q)) pieces.set(q, []);
    pieces.get(q).push(...vertices);
  }
  for (const [q, list] of pieces) {
    const geometry = new THREE.BufferGeometry();
    for (const [key, attribute] of Object.entries(attributes)) geometry.setAttribute(key, attribute);
    geometry.setIndex(list);
    const piece = new THREE.Mesh(geometry, mesh.material);
    piece.name = mesh.name;
    piece.castShadow = piece.receiveShadow = true;
    // Matriz direta: uma decomposição perderia cisalhamento de hierarquias com escala não uniforme.
    const parent = parents[q] ?? mesh.parent;
    piece.matrixAutoUpdate = false;
    piece.matrix.copy(parent.matrixWorld).invert();
    if (parents[q]) piece.matrix.multiply(straighten[q]);
    piece.matrix.multiply(mesh.matrixWorld);
    parent.add(piece);
  }
  mesh.children.slice().forEach((child) => mesh.parent.attach(child));
  mesh.removeFromParent();
}

// As ilhas dependem só da geometria, então valem para todos os ajustes de escala e giro.
const islandCache = new WeakMap();

/** Agrupa os vértices ligados por triângulos. Vértices na mesma posição contam como um só. */
function findIslands(geometry) {
  if (islandCache.has(geometry)) return islandCache.get(geometry);
  const { index, attributes: { position } } = geometry;
  const n = position.count;
  const parent = new Uint32Array(n).map((_, i) => i);
  const find = (i) => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  const union = (a, b) => {
    a = find(a);
    b = find(b);
    if (a !== b) parent[Math.max(a, b)] = Math.min(a, b);
  };

  const box = new THREE.Box3().setFromBufferAttribute(position);
  const extent = box.getSize(new THREE.Vector3());
  const grid = 100000 / (Math.max(extent.x, extent.y, extent.z) || 1);
  const seen = new Map();
  for (let i = 0; i < n; i++) {
    const x = Math.round((position.getX(i) - box.min.x) * grid);
    const y = Math.round((position.getY(i) - box.min.y) * grid);
    const z = Math.round((position.getZ(i) - box.min.z) * grid);
    const key = x + y * 2 ** 17 + z * 2 ** 34;
    const twin = seen.get(key);
    if (twin === undefined) seen.set(key, i);
    else union(twin, i);
  }
  const count = index ? index.count : n;
  for (let i = 0; i + 2 < count; i += 3) {
    const a = index ? index.getX(i) : i;
    union(a, index ? index.getX(i + 1) : i + 1);
    union(a, index ? index.getX(i + 2) : i + 2);
  }

  const labels = new Int32Array(n);
  const ids = new Map();
  for (let i = 0; i < n; i++) {
    const root = find(i);
    if (!ids.has(root)) ids.set(root, ids.size);
    labels[i] = ids.get(root);
  }
  const result = { labels, count: ids.size };
  islandCache.set(geometry, result);
  return result;
}

function measureIslands(mesh) {
  const { labels, count } = findIslands(mesh.geometry);
  const { position } = mesh.geometry.attributes;
  const boxes = Array.from({ length: count }, () => new THREE.Box3());
  const vertex = new THREE.Vector3();
  const each = (visit) => {
    for (let i = 0; i < position.count; i++) {
      visit(vertex.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld), labels[i]);
    }
  };
  each((v, label) => boxes[label].expandByPoint(v));
  const quadrants = boxes.map(quadrant);
  return {
    mesh, labels, boxes, quadrants, each,
    eachFace(visit) {
      const { index } = mesh.geometry;
      const total = index ? index.count : position.count;
      const corners = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
      for (let i = 0; i + 2 < total; i += 3) {
        const ids = [0, 1, 2].map((k) => (index ? index.getX(i + k) : i + k));
        ids.forEach((id, k) => corners[k].fromBufferAttribute(position, id).applyMatrix4(mesh.matrixWorld));
        visit(...corners, labels[ids[0]]);
      }
    },
    /** Com a roda já reta: caixa de cada ilha e a maior distância dela até o eixo do seu canto. */
    around(specs, straighten) {
      const reach = new Float32Array(count);
      const straight = boxes.map(() => new THREE.Box3());
      each((v, label) => {
        const q = quadrants[label];
        v.applyMatrix4(straighten[q]);
        straight[label].expandByPoint(v);
        reach[label] = Math.max(reach[label], Math.hypot(v.y - specs[q].y, v.z - specs[q].z));
      });
      return { reach, boxes: straight };
    },
  };
}

function guessWheels(size) {
  const radius = THREE.MathUtils.clamp(size.z * 0.075, 0.2, 0.6);
  const x = size.x * 0.42;
  const z = size.z * 0.3;
  return [[x, z], [-x, z], [x, -z], [-x, -z]].map(([px, pz]) => ({ x: px, y: radius, z: pz, radius, width: radius * 0.62 }));
}

export function disposeSource(source) {
  source.traverse((o) => {
    if (!o.isMesh) return;
    o.geometry.dispose();
    for (const material of [o.material].flat()) {
      for (const value of Object.values(material)) if (value?.isTexture) value.dispose();
      material.dispose();
    }
  });
}
