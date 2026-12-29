import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { buildCar } from '../src/car-model.js';
import { createPlaceholder } from './fixtures/simple-cars.js';

const wrap = (child, fn) => { const g = new THREE.Group(); g.add(child); fn(g); return g; };
const check = (car, { length, radius }) => {
  assert.ok(car.wheels, 'rodas detectadas');
  assert.ok(Math.abs(car.dims.length - length) < 0.05, `comprimento ${car.dims.length}`);
  car.wheelSpecs.forEach((w, i) => {
    assert.ok(Math.abs(w.radius - radius) < 0.01, `raio ${w.radius}`);
    assert.equal(Math.sign(w.z), i < 2 ? 1 : -1);
    assert.equal(Math.sign(w.x), i % 2 ? -1 : 1);
    assert.ok(car.wheels[i].children[0].children.length >= 1);
  });
  const lights = new THREE.Vector3();
  car.group.traverse((o) => { if (/headlight/.test(o.name)) new THREE.Box3().setFromObject(o).getCenter(lights); });
  assert.ok(lights.z > 0, 'frente em +Z');
};
const hatch = { length: 4.06, radius: 0.32 };

for (const [kind, radius] of [['hatch', 0.32], ['esportivo', 0.34], ['picape', 0.41]]) {
  test(`placeholder ${kind}`, () => {
    const car = buildCar(createPlaceholder(kind));
    assert.ok(car.wheels);
    assert.ok(Math.abs(car.wheelSpecs[0].radius - radius) < 0.01);
    car.wheels.forEach((w) => assert.equal(w.children[0].children.length, 8, 'pneu, tambor, 5 raios e cubo'));
    console.log('  ', kind, car.dims);
  });
}

test('de costas, de lado e deslocado da origem', () => {
  for (const deg of [90, 180, 270]) {
    const src = wrap(createPlaceholder('hatch'), (g) => { g.rotation.y = THREE.MathUtils.degToRad(deg); g.position.set(7, 3, -5); });
    check(buildCar(src), hatch);
  }
});

test('em centímetros: aplica o comprimento padrão', () => {
  const car = buildCar(wrap(createPlaceholder('hatch'), (g) => g.scale.setScalar(100)));
  assert.ok(car.scaled);
  check(car, { length: 4.4, radius: 0.32 * (4.4 / hatch.length) });
});

test('ajustes manuais: comprimento e meia-volta', () => {
  const car = buildCar(createPlaceholder('hatch'), { length: 5, yaw: 2 });
  assert.ok(Math.abs(car.dims.length - 5) < 1e-3);
  assert.ok(car.wheels);
});

test('ignora um chão grande embaixo do carro', () => {
  const src = wrap(createPlaceholder('hatch'), (g) => {
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(30, 30), new THREE.MeshBasicMaterial());
    floor.rotation.x = -Math.PI / 2; g.add(floor);
  });
  check(buildCar(src), hatch);
});

test('tudo unido por material (rodas numa malha só) e sem nomes', () => {
  const src = createPlaceholder('hatch');
  src.updateMatrixWorld(true);
  const byMaterial = new Map();
  src.traverse((o) => {
    if (!o.isMesh) return;
    const g = (o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone()).applyMatrix4(o.matrixWorld);
    const key = /headlight/.test(o.name) ? 'headlight' : o.material.name + (/under|bed/.test(o.name) ? '2' : '');
    byMaterial.set(key, [...(byMaterial.get(key) ?? []), g]);
  });
  const merged = new THREE.Group();
  for (const [key, list] of byMaterial) {
    const mesh = new THREE.Mesh(mergeGeometries(list), new THREE.MeshBasicMaterial());
    if (key === 'headlight') mesh.name = key; else mesh.name = 'Object_1';
    merged.add(mesh);
  }
  check(buildCar(merged), hatch);
});

test('sem rodas reconhecíveis ainda dá para dirigir', () => {
  const car = buildCar(new THREE.Mesh(new THREE.BoxGeometry(1.8, 1.4, 4.2), new THREE.MeshBasicMaterial()));
  assert.equal(car.wheels, null);
  assert.equal(car.wheelSpecs.length, 4);
});

test('girar 90° à mão não muda o tamanho', () => {
  const car = buildCar(createPlaceholder('hatch'), { yaw: 1, length: 5 });
  assert.ok(Math.abs(car.dims.width - 5) < 1e-3);
  assert.ok(car.dims.length < 3);
});

test('rodas fundidas na mesma malha da carroceria', () => {
  const src = createPlaceholder('hatch');
  src.updateMatrixWorld(true);
  const all = [];
  const merged = new THREE.Group();
  src.traverse((o) => {
    if (!o.isMesh) return;
    const g = (o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone()).applyMatrix4(o.matrixWorld);
    if (o.name === 'headlight') {
      const mesh = new THREE.Mesh(g, o.material);
      mesh.name = 'headlight';
      merged.add(mesh);
    } else all.push(g);
  });
  merged.add(new THREE.Mesh(mergeGeometries(all), new THREE.MeshBasicMaterial()));
  check(buildCar(merged), hatch);
});

test('pinça de freio acompanha a roda, mas não gira', () => {
  const src = createPlaceholder('hatch');
  for (const x of [0.75, -0.75]) for (const z of [1.27, -1.27]) {
    const pad = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.16, 0.08), new THREE.MeshBasicMaterial());
    pad.name = 'Object_99';
    pad.position.set(x, 0.32, z + 0.14);
    src.add(pad);
  }
  buildCar(src).wheels.forEach((w) => {
    assert.equal(w.children.length, 2);
    assert.equal(w.children[1].name, 'Object_99');
    assert.equal(w.children[0].children.length, 8);
  });
});

test('modelo exportado com as rodas da frente viradas: endireita', () => {
  const reference = buildCar(createPlaceholder('hatch'));
  for (const [toe, camber] of [[33, 0], [-20, 0], [25, 4], [0, -6]]) {
    const src = createPlaceholder('hatch');
    src.updateMatrixWorld(true);
    // Gira cada roda da frente em torno do próprio centro, como um modelo posado para foto.
    const wheels = [new THREE.Group(), new THREE.Group()];
    const front = [];
    reference.wheelSpecs.slice(0, 2).forEach((spec, i) => {
      wheels[i].position.set(spec.x, spec.y, spec.z);
      src.add(wheels[i]);
      src.updateMatrixWorld(true);
      src.traverse((o) => {
        if (!o.isMesh) return;
        const c = new THREE.Box3().setFromObject(o, true);
        const size = c.getSize(new THREE.Vector3());
        const m = c.getCenter(new THREE.Vector3());
        if (size.length() < 1.1 && Math.hypot(m.y - spec.y, m.z - spec.z) < spec.radius && Math.abs(m.x - spec.x) < 0.2) front.push([wheels[i], o]);
      });
    });
    assert.equal(front.length, 16);
    front.forEach(([wheel, o]) => wheel.attach(o));
    wheels.forEach((w) => w.rotation.set(0, THREE.MathUtils.degToRad(toe), THREE.MathUtils.degToRad(camber)));

    const car = buildCar(src);
    check(car, hatch);
    car.wheels.forEach((wheel, i) => {
      assert.equal(wheel.children[0].children.length, 8, `peças da roda ${i} com ${toe}/${camber}`);
      const width = (w) => new THREE.Box3().setFromObject(w, true).getSize(new THREE.Vector3()).x;
      assert.ok(Math.abs(width(wheel) - width(reference.wheels[i])) < 0.005, `roda ${i} reta com ${toe}/${camber}`);
    });
  }
});
