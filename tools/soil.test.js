import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { initPhysics, createWorld, addMap, Vehicle, STEP } from '../src/physics.js';
import { terrain, terrainHeight, Soil } from '../src/soil.js';
import { MAPS } from '../src/maps/index.js';

const cars = JSON.parse(readFileSync(new URL('./fixtures/cars.json', import.meta.url)));
const pick = (name) => cars.find((c) => c.name === name);
const idle = { throttle: 0, brake: 0, steer: 0, handbrake: false };
before(initPhysics);

/** Carro parado no meio de um campo plano. mode: { drive, low, locked } */
function field(car, soil, soft = 1, options = {}) {
  const world = createWorld();
  addMap(world, { pieces: [], props: [], terrains: [terrain({ soil, at: [-20, -40], size: [40, 300], soft: () => soft, ...options })] });
  const v = new Vehicle(world, car.dims, car.wheels, car.tuning);
  const step = (seconds, input = {}) => { for (let i = 0; i < seconds / STEP; i++) v.step({ ...idle, ...input }); };
  step(1);
  return { v, step, mode: ({ drive, low = false, locked = false }) => { v.tuning.drive = drive; v.low = low; v.locked = locked; }, z: () => v.body.translation().z };
}
const TWO = { drive: 'rwd' };
const FOUR = { drive: 'awd' };
const LOW = { drive: 'awd', low: true, locked: true };
/** Quantos metros anda em 6 s com o acelerador no fundo, no modo dado, depois de `before` segundos em 4x2. */
function progress(car, soil, soft, mode, before = 0) {
  const f = field(car, soil, soft);
  if (before) { f.mode(TWO); f.step(before, { throttle: 1 }); }
  const from = f.z();
  f.mode(mode);
  f.step(6, { throttle: 1 });
  const moved = f.z() - from;
  f.v.dispose();
  return moved;
}

test('parado, o carro afunda um pouco e fica quieto', () => {
  for (const car of cars) for (const soil of ['sand', 'snow', 'mud']) {
    const f = field(car, soil);
    f.step(1);
    const deep = Math.max(...f.v.sink);
    const from = f.v.body.translation();
    assert.ok(deep > 0.02 && deep < 0.22, `${car.name} ${soil}: ${deep}`);
    f.step(3);
    const to = f.v.body.translation();
    assert.ok(Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z) < 0.03, `${car.name} ${soil} andou sozinho`);
    f.v.dispose();
  }
});

test('mais peso afunda mais', () => {
  const heavy = new Soil(terrain({ soil: 'sand', at: [0, 0], size: [10, 10] }));
  assert.ok(heavy.sinkage(6000, 0.33, 0.2, 1) > heavy.sinkage(2000, 0.33, 0.2, 1) * 1.5);
});

test('areia: 4x2 atola saindo parado, 4x4 passa em todos os carros', () => {
  let stuck = 0;
  for (const car of cars) {
    if (progress(car, 'sand', 1, TWO) < 3) stuck++;
    const four = progress(car, 'sand', 1, FOUR);
    assert.ok(four > 25, `${car.name} no 4x4: ${four.toFixed(1)} m`);
  }
  assert.ok(stuck >= 8, `só ${stuck} atolaram`);
});

test('lama: ligar o 4x4 depois de atolar tira o carro', () => {
  const stuck = cars.filter((car) => progress(car, 'mud', 0.75, TWO) < 3);
  assert.ok(stuck.length >= 4, `só ${stuck.length} atolaram`);
  for (const car of stuck) {
    const moved = progress(car, 'mud', 0.75, FOUR, 2.5);
    assert.ok(moved > 10, `${car.name}: ${moved.toFixed(1)} m`);
  }
});

/** No meio de um atoleiro do mapa: cava 2,5 s em 4x2 e depois tenta sair. Devolve se andou 6 m em até 9 s. */
function escape(car, mode, rock = false) {
  const map = MAPS.find((m) => m.id === 'terra');
  const world = createWorld();
  addMap(world, map);
  const v = new Vehicle(world, car.dims, car.wheels, { ...car.tuning, drive: car.tuning.drive === 'awd' ? 'rwd' : car.tuning.drive });
  const [x, z] = [-10, 197];
  v.body.setTranslation({ x, y: terrainHeight(map.terrains[2], x, z) + 0.05, z }, true);
  for (let i = 0; i < 1 / STEP; i++) v.step(idle);
  for (let i = 0; i < 2.5 / STEP; i++) v.step({ ...idle, throttle: 1 });
  const from = v.body.translation();
  if (mode) Object.assign(v, { low: mode.low ?? false, locked: mode.locked ?? false }).tuning.drive = mode.drive;
  let out = false;
  for (let t = 0; t < 9 && !out; t += STEP) {
    v.step({ ...idle, ...(rock && t < 4.8 && t % 2.4 < 1.2 ? { brake: 1 } : { throttle: 1 }) });
    const p = v.body.translation();
    out = Math.hypot(p.x - from.x, p.z - from.z) > 6;
  }
  v.dispose();
  return out;
}

test('atoleiro: 4x2 fica, 4x4 raramente sai, balançar ajuda, reduzida com bloqueio tira todos', () => {
  const count = (...how) => cars.filter((car) => escape(car, ...how)).length;
  const [two, four, rocking, low] = [count(null), count(FOUR), count(FOUR, true), count(LOW)];
  const seen = JSON.stringify({ two, four, rocking, low });
  assert.equal(two, 0, seen);
  assert.ok(four <= 3 && rocking > four, seen);
  assert.equal(low, cars.length, seen);
});

test('entrar embalado passa por onde parado atola', () => {
  const car = pick('Porsche 911 Turbo');
  const f = field(car, 'sand');
  f.v.body.setLinvel({ x: 0, y: 0, z: 14 }, true);
  f.step(6, { throttle: 1 });
  assert.ok(f.z() > 40, `${f.z()}`);
  f.v.dispose();
});

test('bloqueio: com um lado na lama e o outro no firme, o carro sai bem mais rápido', () => {
  const run = (locked) => {
    const world = createWorld();
    addMap(world, { pieces: [], props: [], terrains: [terrain({ soil: 'mud', at: [-20, -40], size: [20, 300], soft: () => 1.2 })] });
    const v = new Vehicle(world, pick('Hatch').dims, pick('Hatch').wheels, { ...pick('Hatch').tuning, drive: 'rwd' });
    v.body.setTranslation({ x: -1.2, y: 0.02, z: 0 }, true); // a lama começa em x = 0 e amolece ao longo de 4 m
    for (let i = 0; i < 1 / STEP; i++) v.step(idle);
    v.locked = locked;
    for (let i = 0; i < 3 / STEP; i++) v.step({ ...idle, throttle: 1 });
    const moved = v.body.translation().z;
    v.dispose();
    return moved;
  };
  const [open, locked] = [run(false), run(true)];
  assert.ok(locked > open * 1.4, JSON.stringify({ open, locked }));
});

test('a reduzida não passa de 40 km/h', () => {
  const v = new Vehicle(createWorld(), pick('Jeep Compass').dims, pick('Jeep Compass').wheels, pick('Jeep Compass').tuning);
  v.low = true;
  for (let i = 0; i < 12 / STEP; i++) v.step({ ...idle, throttle: 1 });
  assert.ok(v.speed * 3.6 > 33 && v.speed * 3.6 < 43, `${v.speed * 3.6}`);
  v.dispose();
});

test('mapa fora de estrada: os três terrenos são atravessados em 4x4', () => {
  const map = MAPS.find((m) => m.id === 'terra');
  const lines = [[-22, 62, -90, (p) => p.x < -78], [22, 45, 90, (p) => p.x > 78], [-14, 168, 0, (p) => p.z > 262]];
  const failed = [];
  for (const car of cars) for (const [x, z, yaw, done] of lines) {
    const world = createWorld();
    addMap(world, map);
    const v = new Vehicle(world, car.dims, car.wheels, { ...car.tuning, drive: 'awd' });
    const a = (yaw * Math.PI) / 180;
    const area = map.terrains.find((t) => x > t.x0 && x < t.x0 + t.width && z > t.z0 && z < t.z0 + t.length);
    v.body.setTranslation({ x, y: terrainHeight(area, x, z) + 0.05, z }, true);
    v.body.setRotation({ x: 0, y: Math.sin(a / 2), z: 0, w: Math.cos(a / 2) }, true);
    v.body.setLinvel({ x: Math.sin(a) * 7, y: 0, z: Math.cos(a) * 7 }, true);
    let ok = false;
    for (let i = 0; i < 25 / STEP && !ok; i++) {
      const error = Math.atan2(Math.sin(a - v.yaw), Math.cos(a - v.yaw));
      v.step({ ...idle, throttle: v.speed < 12 ? 1 : 0.2, steer: Math.max(-1, Math.min(1, error * 3)) });
      ok = done(v.body.translation());
    }
    if (!ok) failed.push(`${car.name} de ${x},${z}: ${JSON.stringify(v.body.translation())}`);
    v.dispose();
  }
  assert.equal(failed.length, 0, failed.join('\n'));
});

test('R tira o carro do terreno e põe no último ponto firme', () => {
  const world = createWorld();
  addMap(world, MAPS.find((m) => m.id === 'terra'));
  const car = pick('Hatch');
  const v = new Vehicle(world, car.dims, car.wheels, car.tuning);
  for (let i = 0; i < 1 / STEP; i++) v.step(idle);
  v.body.setTranslation({ x: 0, y: 1, z: 200 }, true);
  for (let i = 0; i < 1 / STEP; i++) v.step(idle);
  v.recover();
  const p = v.body.translation();
  assert.ok(Math.hypot(p.x, p.z) < 1, JSON.stringify(p));
  v.dispose();
});

test('a física cabe folgada no quadro mesmo com as quatro rodas cavando', () => {
  const f = field(pick('Picape'), 'mud');
  f.mode(LOW);
  const start = performance.now();
  f.step(5, { throttle: 1, steer: 0.5 });
  const each = (performance.now() - start) / (5 / STEP);
  console.log('  custo por passo:', each.toFixed(3), 'ms');
  assert.ok(each < 1.5);
  f.v.dispose();
});
