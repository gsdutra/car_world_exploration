// Carros simples feitos em código, só para ter o que dirigir antes de importar os de verdade.
import * as THREE from 'three';

const paint = (color) => new THREE.MeshPhysicalMaterial({ name: 'paint', color, metalness: 0.1, roughness: 0.35, clearcoat: 1, clearcoatRoughness: 0.08 });
const glass = new THREE.MeshStandardMaterial({ name: 'glass', color: 0x14181d, metalness: 0.2, roughness: 0.08 });
const rubber = new THREE.MeshStandardMaterial({ name: 'rubber', color: 0x1a1b1d, roughness: 0.9 });
const rim = new THREE.MeshStandardMaterial({ name: 'rim', color: 0xc9ced4, metalness: 0.9, roughness: 0.28 });
const trim = new THREE.MeshStandardMaterial({ name: 'trim', color: 0x22252a, roughness: 0.7 });
const headlight = new THREE.MeshStandardMaterial({ name: 'headlight', color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0.6 });
const taillight = new THREE.MeshStandardMaterial({ name: 'taillight', color: 0xb3121c, emissive: 0xb3121c, emissiveIntensity: 0.5 });

// Perfis laterais em metros: [z, y], de trás para a frente. Frente em +Z.
const SPECS = {
  hatch: {
    color: 0xe0a21b, width: 1.74, axle: 1.27, radius: 0.32, tire: 0.21, floor: 0.24,
    body: [[-1.98, 0.45], [-1.96, 0.9], [-1.86, 0.98], [0.85, 0.98], [1.75, 0.84], [1.96, 0.7], [1.98, 0.4]],
    cabin: [[-1.84, 0.96], [-1.6, 1.4], [-1.45, 1.47], [0.0, 1.47], [0.2, 1.42], [0.95, 0.96]],
  },
  esportivo: {
    color: 0xc4161c, width: 1.92, axle: 1.32, radius: 0.34, tire: 0.27, floor: 0.17,
    body: [[-2.18, 0.5], [-2.2, 0.86], [-2.05, 0.9], [-1.1, 0.88], [0.75, 0.8], [1.7, 0.66], [2.18, 0.48], [2.22, 0.3]],
    cabin: [[-1.7, 0.87], [-0.75, 1.16], [-0.4, 1.2], [-0.1, 1.18], [0.95, 0.77]],
  },
  picape: {
    color: 0x2b5d8a, width: 1.96, axle: 1.7, radius: 0.41, tire: 0.27, floor: 0.42,
    body: [[-2.7, 0.6], [-2.7, 1.12], [-0.75, 1.12], [1.35, 1.12], [2.45, 1.06], [2.6, 0.95], [2.62, 0.55]],
    cabin: [[-0.85, 1.1], [-0.78, 1.72], [-0.65, 1.78], [0.55, 1.78], [0.7, 1.73], [1.35, 1.1]],
    bed: true,
  },
};

function extrude(shape, width, bevel) {
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: width - bevel * 2, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 3, curveSegments: 24,
  });
  geometry.translate(0, 0, -(width - bevel * 2) / 2);
  geometry.rotateY(-Math.PI / 2); // x do perfil vira +Z
  return geometry;
}

function add(parent, geometry, material, x = 0, y = 0, z = 0) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}

function wheel({ radius, tire }) {
  const g = new THREE.Group();
  const r = radius;
  const profile = [[r * 0.64, -0.5], [r * 0.93, -0.5], [r, -0.36], [r, 0.36], [r * 0.93, 0.5], [r * 0.64, 0.5], [r * 0.64, -0.5]];
  const tireGeometry = new THREE.LatheGeometry(profile.map(([px, py]) => new THREE.Vector2(px, py * tire)), 48);
  tireGeometry.rotateZ(Math.PI / 2);
  add(g, tireGeometry, rubber);
  const barrel = new THREE.CylinderGeometry(r * 0.65, r * 0.65, tire * 0.5, 40);
  barrel.rotateZ(Math.PI / 2);
  add(g, barrel, trim);
  for (let i = 0; i < 5; i++) {
    const spoke = add(g, new THREE.BoxGeometry(tire * 0.8, r * 0.62, r * 0.17), rim);
    const angle = (i / 5) * Math.PI * 2;
    spoke.position.set(0, Math.cos(angle) * r * 0.33, Math.sin(angle) * r * 0.33);
    spoke.rotation.x = angle;
  }
  const hub = new THREE.CylinderGeometry(r * 0.16, r * 0.16, tire * 0.86, 20);
  hub.rotateZ(Math.PI / 2);
  add(g, hub, rim);
  return g;
}

export function createPlaceholder(kind) {
  const s = SPECS[kind];
  const car = new THREE.Group();
  const bevel = 0.05;
  const material = paint(s.color);

  // Carroceria com os arcos das rodas recortados no perfil.
  const shape = new THREE.Shape();
  const arch = s.radius * 1.16;
  const dy = s.floor - s.radius;
  const half = Math.sqrt(arch * arch - dy * dy);
  const start = Math.atan2(dy, half);
  shape.moveTo(s.body[0][0], s.body[0][1]);
  s.body.slice(1).forEach(([z, y]) => shape.lineTo(z, y));
  shape.lineTo(s.body.at(-1)[0] - 0.1, s.floor);
  for (const z of [s.axle, -s.axle]) {
    shape.lineTo(z + half, s.floor);
    shape.absarc(z, s.radius, arch, start, Math.PI - start, false);
  }
  shape.lineTo(s.body[0][0] + 0.1, s.floor);
  shape.closePath();
  add(car, extrude(shape, s.width, bevel), material).name = 'body';

  // Miolo escuro para não ver através dos arcos.
  add(car, new THREE.BoxGeometry(s.width - s.tire * 2 - 0.16, 0.4, s.axle * 2 + s.radius * 2), trim, 0, s.floor + 0.22, 0).name = 'underbody';

  const cabinShape = new THREE.Shape(s.cabin.map(([z, y]) => new THREE.Vector2(z, y)));
  add(car, extrude(cabinShape, s.width * 0.82, 0.06), glass).name = 'cabin';
  const top = Math.max(...s.cabin.map(([, y]) => y));
  const roof = s.cabin.filter(([, y]) => y > top - 0.05).map(([z]) => z);
  const [z0, z1] = [Math.min(...roof), Math.max(...roof)];
  add(car, new THREE.BoxGeometry(s.width * 0.82 - 0.1, 0.04, z1 - z0), material, 0, top + 0.05, (z0 + z1) / 2).name = 'roof';

  if (s.bed) {
    add(car, new THREE.BoxGeometry(s.width - 0.3, 0.02, 1.65), trim, 0, 1.175, -1.78).name = 'bed';
  }

  const front = s.body.at(-2);
  const back = s.body[1];
  for (const side of [1, -1]) {
    add(car, new THREE.BoxGeometry(0.36, 0.09, 0.12), headlight, side * (s.width / 2 - 0.27), front[1] - 0.06, front[0] + 0.02).name = 'headlight';
    add(car, new THREE.BoxGeometry(0.4, 0.09, 0.1), taillight, side * (s.width / 2 - 0.28), back[1] - 0.1, back[0] - 0.02).name = 'taillight';
    for (const [axle, label] of [[s.axle, 'f'], [-s.axle, 'r']]) {
      const w = wheel(s);
      w.name = `wheel_${label}${side > 0 ? 'l' : 'r'}`;
      w.position.set(side * (s.width / 2 - s.tire / 2 - 0.01), s.radius, axle);
      car.add(w);
    }
  }
  return car;
}

export const PLACEHOLDERS = [
  { id: 'placeholder:hatch', name: 'Hatch', kind: 'hatch', tuning: { mass: 1100, power: 85, drive: 'fwd', grip: 1.0, engine: { cylinders: 4, redline: 6300, gears: 5 } } },
  { id: 'placeholder:esportivo', name: 'Esportivo', kind: 'esportivo', tuning: { mass: 1450, power: 320, drive: 'rwd', grip: 1.3, engine: { cylinders: 8, character: 'v8', redline: 7500, gears: 6 } } },
  { id: 'placeholder:picape', name: 'Picape', kind: 'picape', tuning: { mass: 2050, power: 150, drive: 'awd', grip: 0.95, engine: { cylinders: 6, idle: 700, redline: 4500, gears: 6 } } },
];
