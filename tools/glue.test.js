// Hiperglue: o carro sobe parede, anda no teto, fica parado sem cair e se solta quando desliga.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import RAPIER from '@dimforge/rapier3d-compat';
import { initPhysics, createWorld, Vehicle, STEP } from '../src/physics.js';
import { Wild } from '../src/wild.js';
import { files } from './wild-files.js';

await initPhysics();
const cars = JSON.parse(readFileSync(new URL('./fixtures/cars.json', import.meta.url)));
const car = (name) => cars.find((c) => c.name === name);
const idle = { throttle: 0, brake: 0, steer: 0, handbrake: false };
const enter = (world, c, tuning = {}) => {
  const v = new Vehicle(world, c.dims, c.wheels, { ...c.tuning, ...tuning });
  for (let i = 0; i < 60; i++) v.step(idle);
  v.glue.on = true;
  return v;
};
/** Um prédio de 60 × 30 m, com 20 m de altura, que começa em z. base: vão embaixo dele, em metros. */
const building = (world, z, base = 0) => world.createCollider(RAPIER.ColliderDesc.cuboid(30, 10, 15).setTranslation(0, 10 + base, z + 15).setFriction(0.3));
const cruise = (v, speed) => v.step({ ...idle, throttle: v.speed < speed ? 1 : 0, brake: v.speed > speed + 4 ? 0.4 : 0 });
const up = (v) => {
  const { x, y, z, w } = v.body.rotation();
  return { y: 1 - 2 * (x * x + z * z), z: 2 * (y * z + w * x) };
};
const until = (v, speed, seconds, done) => {
  for (let i = 0; i < seconds / STEP; i++) {
    cruise(v, speed);
    if (done(v.body.translation(), up(v))) return true;
  }
  return false;
};

test('todo carro sobe o prédio, passa por cima e desce do outro lado', () => {
  for (const c of cars) for (const [distance, speed] of [[8, 5], [60, 15]]) {
    const world = createWorld();
    building(world, distance);
    const v = enter(world, c);
    const name = `${c.name} a ${Math.round(speed * 3.6)} km/h`;
    assert.ok(until(v, speed, 20, (p, u) => p.y > 5 && u.z < -0.9), `${name}: subiu a parede`);
    assert.ok(until(v, speed, 20, (p, u) => p.y > 19.5 && u.y > 0.9), `${name}: chegou em cima`);
    assert.ok(until(v, speed, 20, (p, u) => u.z > 0.9), `${name}: virou para descer`);
    assert.ok(until(v, speed, 20, (p, u) => p.y < 1 && u.y > 0.95), `${name}: voltou ao chão`);
    v.dispose();
  }
});

test('parado na parede não escorrega; desligando, cai', () => {
  const world = createWorld();
  building(world, 8);
  const v = enter(world, car('Hatch'));
  assert.ok(until(v, 5, 20, (p, u) => p.y > 9 && u.z < -0.9));
  for (let i = 0; i < 240; i++) v.step({ ...idle, brake: v.speed > 0.6 ? 1 : 0, handbrake: true });
  const a = { ...v.body.translation() };
  for (let i = 0; i < 1200; i++) v.step(idle);
  const b = v.body.translation();
  assert.ok(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) < 0.1, `escorregou ${Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z).toFixed(2)} m`);
  v.glue.on = false;
  for (let i = 0; i < 360; i++) v.step(idle);
  assert.ok(!v.glued && v.body.translation().y < 3, `ficou a ${v.body.translation().y.toFixed(1)} m`);
  v.dispose();
});

test('anda de cabeça para baixo no teto e faz curva', () => {
  const world = createWorld();
  building(world, 8, 8); // vão de 8 m: desce pela parede do outro lado e entra por baixo
  const v = enter(world, car('Jeep Compass'));
  const h = car('Jeep Compass').dims.height;
  v.body.setTranslation({ x: 0, y: 7.95, z: 23 }, true);
  v.body.setRotation({ x: 0, y: 0, z: 1, w: 0 }, true);
  for (let i = 0; i < 120; i++) v.step(idle);
  assert.ok(v.contacts.every(Boolean) && up(v).y < -0.98, 'rodas no teto');
  const before = v.body.translation();
  for (let i = 0; i < 480; i++) v.step({ ...idle, throttle: v.speed < 5 ? 1 : 0, steer: 0.8 });
  const p = v.body.translation();
  assert.ok(p.y > 7.5 && up(v).y < -0.95, `altura ${p.y.toFixed(1)}, carro de ${h} m`);
  assert.ok(Math.hypot(p.x - before.x, p.z - before.z) > 1);
  v.dispose();
});

test('sobe parede de ré', () => {
  const world = createWorld();
  building(world, -38 - 5); // atrás do carro
  const v = enter(world, car('Picape'));
  let high = 0;
  for (let i = 0; i < 1800; i++) {
    v.step({ ...idle, brake: 1 });
    high = Math.max(high, v.body.translation().y);
  }
  assert.ok(high > 8, `subiu ${high.toFixed(1)} m`);
  v.dispose();
});

test('desligado, o carro anda exatamente como antes', () => {
  const run = (touch) => {
    const v = new Vehicle(createWorld(), car('Hatch').dims, car('Hatch').wheels, car('Hatch').tuning);
    if (touch) {
      v.glue.on = true;
      for (let i = 0; i < 30; i++) v.step(idle);
      v.glue.on = false;
      v.reset();
    }
    for (let i = 0; i < 600; i++) v.step({ ...idle, throttle: 1, steer: i > 300 ? 0.3 : 0 });
    const p = v.body.translation();
    v.dispose();
    return p;
  };
  const [a, b] = [run(false), run(true)];
  assert.ok(Math.hypot(a.x - b.x, a.z - b.z) < 0.5, `${Math.hypot(a.x - b.x, a.z - b.z).toFixed(2)} m de diferença`);
});

test('no mapa real sobe paredão sem desgrudar nem atravessar o chão', async () => {
  const wild = await Wild.open(files('franz-josef'), { x: 3700, z: 2600, yaw: -90 });
  wild.trees = () => [];
  const v = enter(createWorld(wild), car('Hatch'));
  let steepest = 0;
  for (let i = 0; i < 60 / STEP; i++) {
    const p = v.body.translation();
    if (i % 60 === 0) await wild.prepare(p.x, p.z, 250);
    cruise(v, 20);
    if (v.contacts.every(Boolean)) steepest = Math.max(steepest, Math.acos(wild.normalAt(p.x, p.z).y) * 57.3);
    assert.ok(v.glued, 'desgrudou');
    assert.ok(p.y > wild.heightAt(p.x, p.z) - 1.5, 'atravessou o chão');
  }
  assert.ok(v.body.translation().y > 300, `subiu só ${v.body.translation().y.toFixed(0)} m`);
  assert.ok(steepest > 50, `maior ladeira: ${steepest.toFixed(0)}°`);
  v.dispose();
});
