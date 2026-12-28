// O mapa real dentro da física: só existe um pedaço pequeno em volta do carro, refeito conforme ele anda.
import RAPIER from '@dimforge/rapier3d-compat';
import { hullOf, towerOf } from './house-plan.js';
import { PATCH, WildSoil } from './wild.js';

const NEAR = 40; // metros em volta do carro que precisam existir
const TREES = 0x0002;
const BORDER = 0x0004;

export class WildGround {
  constructor(world, map) {
    this.world = world;
    this.map = map;
    this.patches = new Map();
    this.soil = new WildSoil(map);
    world.soils.push(this.soil);
    const { x0, z0, width, length } = map;
    // Paredes invisíveis na beira do mapa.
    for (const [x, z, w, l] of [[x0 + 4, z0 + length / 2, 1, length], [x0 + width - 4, z0 + length / 2, 1, length], [x0 + width / 2, z0 + 4, width, 1], [x0 + width / 2, z0 + length - 4, width, 1]]) {
      world.createCollider(RAPIER.ColliderDesc.cuboid(w / 2, 4000, l / 2).setTranslation(x, 0, z).setFriction(0).setCollisionGroups((BORDER << 16) | 0xffff));
    }
  }

  /** Para a câmera, árvore não conta como parede. */
  solid = (collider) => collider.collisionGroups() >>> 16 !== TREES;

  border = (collider) => collider.collisionGroups() >>> 16 === BORDER;

  update(p, v) {
    const { map } = this;
    // Olha um pouco para a frente, conforme a velocidade.
    const [x, z] = [p.x + v.x * 0.4 - map.x0, p.z + v.z * 0.4 - map.z0];
    const reach = NEAR + Math.hypot(v.x, v.z) * 0.4;
    const span = [Math.floor((x - reach) / PATCH), Math.floor((x + reach) / PATCH), Math.floor((z - reach) / PATCH), Math.floor((z + reach) / PATCH)];
    if (this.span?.every((k, i) => k === span[i]) && !this.missing) return;
    this.span = span;
    this.missing = false;
    const keep = new Set();
    for (let cj = span[2]; cj <= span[3]; cj++) for (let ci = span[0]; ci <= span[1]; ci++) {
      if (ci < 0 || cj < 0 || ci * PATCH >= map.width || cj * PATCH >= map.length) continue;
      const key = ci * 4096 + cj;
      keep.add(key);
      if (!this.patches.has(key)) this.#create(key, ci, cj);
    }
    for (const [key, colliders] of this.patches) {
      if (keep.has(key)) continue;
      for (const c of colliders) this.world.removeCollider(c, false);
      this.patches.delete(key);
    }
  }

  #create(key, ci, cj) {
    const { map } = this;
    const { step } = map.info;
    const trees = map.trees(ci, cj);
    if (!trees) {
      this.missing = true;
      return;
    }
    const n = PATCH / step;
    const [x0, z0] = [ci * PATCH + map.x0, cj * PATCH + map.z0];
    const tile = map.tileAt(x0 + 1, z0 + 1);
    const [oi, oj] = [Math.round((x0 - tile.x) / step), Math.round((z0 - tile.z) / step)];
    const positions = new Float32Array((n + 1) ** 2 * 3);
    const indices = new Uint32Array(n * n * 6);
    for (let j = 0, k = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
      positions[k++] = i * step;
      positions[k++] = tile.heights[(oj + j) * map.side + oi + i] - map.level;
      positions[k++] = j * step;
    }
    for (let j = 0, k = 0; j < n; j++) for (let i = 0; i < n; i++, k += 6) {
      const a = j * (n + 1) + i;
      const b = a + n + 1;
      indices.set([a, b, a + 1, a + 1, b, b + 1], k);
    }
    const colliders = [this.world.createCollider(RAPIER.ColliderDesc.trimesh(positions, indices, RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES).setTranslation(x0, 0, z0).setFriction(0.15))];
    for (const { x, y, z, size } of trees) {
      colliders.push(this.world.createCollider(RAPIER.ColliderDesc.cylinder(2.5, 0.12 + size * 0.014).setTranslation(x, y + 2, z).setFriction(0.2).setCollisionGroups((TREES << 16) | 0xffff)));
    }
    for (const h of map.blocks.get(key) ?? []) {
      colliders.push(this.world.createCollider(RAPIER.ColliderDesc.convexHull(hullOf(h, map.level)).setTranslation(map.x0 + h.x, 0, map.z0 + h.z).setFriction(0.2)));
      if (h.kind !== 3) continue;
      const { half, z, top } = towerOf(h);
      const tall = (top - h.low) / 2 + 1;
      colliders.push(this.world.createCollider(RAPIER.ColliderDesc.cuboid(half, tall, half)
        .setTranslation(map.x0 + h.x + Math.sin(h.yaw) * z, top - tall - map.level, map.z0 + h.z + Math.cos(h.yaw) * z)
        .setRotation({ x: 0, y: Math.sin(h.yaw / 2), z: 0, w: Math.cos(h.yaw / 2) }).setFriction(0.2)));
    }
    this.patches.set(key, colliders);
  }
}
