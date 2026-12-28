// Areia, neve e lama que as rodas jogam para trás.
import * as THREE from 'three';
import { dustColor } from './terrain-view.js';

const MAX = 900;
const GRAVITY = { sand: 9, snow: 4, mud: 9.8, gravel: 9.8 };

export class Spray {
  constructor(scene) {
    this.items = [];
    this.next = 0;
    const geometry = new THREE.BufferGeometry();
    this.positions = new THREE.BufferAttribute(new Float32Array(MAX * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.colors = new THREE.BufferAttribute(new Float32Array(MAX * 3), 3).setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('position', this.positions);
    geometry.setAttribute('color', this.colors);
    geometry.setDrawRange(0, 0);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 32;
    const c = canvas.getContext('2d');
    c.fillStyle = '#fff';
    c.arc(16, 16, 15, 0, Math.PI * 2);
    c.fill();
    this.points = new THREE.Points(geometry, new THREE.PointsMaterial({ size: 0.075, vertexColors: true, map: new THREE.CanvasTexture(canvas), alphaTest: 0.5, toneMapped: false }));
    this.points.frustumCulled = false;
    scene.add(this.points);
    this.tint = Object.fromEntries(Object.keys(GRAVITY).map((soil) => [soil, dustColor(soil)]));
  }

  /** wild: os dados do mapa real, ou nada nos outros mapas. */
  update(dt, vehicle, wild) {
    if (vehicle) this.#emit(dt, vehicle);
    if (vehicle && wild) this.#splash(dt, vehicle, wild);
    this.items = this.items.filter((p) => (p.life -= dt) > 0 && p.y > p.floor);
    this.items.forEach((p, i) => {
      p.vy -= p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      this.positions.setXYZ(i, p.x, p.y, p.z);
      this.colors.setXYZ(i, p.r, p.g, p.b);
    });
    this.points.geometry.setDrawRange(0, this.items.length);
    if (!this.items.length) return;
    this.positions.needsUpdate = true;
    this.colors.needsUpdate = true;
  }

  #emit(dt, vehicle) {
    const v = vehicle.body.linvel();
    const yaw = vehicle.yaw;
    vehicle.contacts.forEach((c, i) => {
      if (!c?.soil || c.soft < 0.2) return;
      const soil = c.ground;
      const pace = Math.hypot(v.x, v.z);
      // Patinando joga bastante para trás; só rolando, levanta um pouco para os lados.
      let count = (Math.max(0, Math.abs(c.spin) - 0.8) * 9 + pace * 1.5) * Math.min(1, c.soft) * dt + Math.random();
      const a = yaw + (i < 2 ? vehicle.steer : 0);
      const [fx, fz] = [Math.sin(a), Math.cos(a)];
      for (count = Math.min(6, Math.floor(count)); count > 0 && this.items.length < MAX; count--) {
        const back = c.spin * (0.25 + Math.random() * 0.4);
        const side = (Math.random() - 0.5) * (1.2 + pace * 0.12);
        const shade = 0.82 + Math.random() * 0.25;
        const { r, g, b } = this.tint[soil];
        const along = -Math.sign(c.spin || 1) * 0.18;
        this.items.push({
          x: c.x + fx * along + (Math.random() - 0.5) * 0.16, y: c.y + 0.04, z: c.z + fz * along + (Math.random() - 0.5) * 0.16, floor: c.y - 0.3,
          vx: v.x * 0.5 - fx * back + fz * side, vy: 0.6 + Math.abs(back) * (0.35 + Math.random() * 0.4) + pace * 0.05, vz: v.z * 0.5 - fz * back - fx * side,
          gravity: GRAVITY[soil], life: 0.5 + Math.random() * 0.8, r: r * shade, g: g * shade, b: b * shade,
        });
      }
    });
  }

  /** Poça ou água rasa: a roda abre a água para os lados. */
  #splash(dt, vehicle, wild) {
    const v = vehicle.body.linvel();
    const pace = Math.hypot(v.x, v.z);
    if (pace < 1.5) return;
    const [dx, dz] = [v.x / pace, v.z / pace];
    vehicle.contacts.forEach((c) => {
      if (!c || (wild.puddleAt(c.x, c.z) < 0.5 && wild.waterAt(c.x, c.z) === null)) return;
      let count = Math.min(16, Math.floor(pace * 22 * dt + Math.random()));
      for (; count > 0 && this.items.length < MAX; count--) {
        const way = Math.random() < 0.5 ? -1 : 1;
        const out = way * (0.5 + Math.random() * Math.min(5, pace * 0.32));
        const shade = 0.72 + Math.random() * 0.28;
        this.items.push({
          x: c.x - dz * way * 0.12, y: c.y + 0.05, z: c.z + dx * way * 0.12, floor: c.y - 0.1,
          vx: v.x * 0.35 - dz * out, vy: 0.8 + Math.random() * Math.min(4.5, pace * 0.26), vz: v.z * 0.35 + dx * out,
          gravity: 9.8, life: 0.4 + Math.random() * 0.6, r: 0.62 * shade, g: 0.66 * shade, b: 0.66 * shade,
        });
      }
    });
  }

  clear() {
    this.items = [];
    this.points.geometry.setDrawRange(0, 0);
  }
}
