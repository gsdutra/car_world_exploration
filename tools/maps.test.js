import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { initPhysics, createWorld, addMap, Vehicle, STEP } from '../src/physics.js';
import { MAPS } from '../src/maps/index.js';
import { loopExit } from '../src/maps/pieces.js';

// Medidas dos carros do jogo, para testar a pista com todos eles.
const cars = JSON.parse(readFileSync(new URL('./fixtures/cars.json', import.meta.url)));
const track = MAPS.find((m) => m.id === 'pista');
const idle = { throttle: 0, brake: 0, steer: 0, handbrake: false };
const upOf = (car) => { const q = car.body.rotation(); return 1 - 2 * (q.x * q.x + q.z * q.z); };
before(initPhysics);

function start(car, { x = 0, z = 0, yaw = 0, kmh = 0 } = {}, map = { pieces: track.pieces, props: [] }) {
  const world = createWorld();
  const props = addMap(world, map);
  const v = new Vehicle(world, car.dims, car.wheels, car.tuning);
  for (let i = 0; i < 40; i++) v.step(idle);
  const a = (yaw * Math.PI) / 180;
  v.body.setTranslation({ x, y: v.body.translation().y, z }, true);
  v.body.setRotation({ x: 0, y: Math.sin(a / 2), z: 0, w: Math.cos(a / 2) }, true);
  v.body.setLinvel({ x: (Math.sin(a) * kmh) / 3.6, y: 0, z: (Math.cos(a) * kmh) / 3.6 }, true);
  return Object.assign(v, { props });
}

test('todo mapa tem id único, malha válida e largada livre', () => {
  assert.equal(new Set(MAPS.map((m) => m.id)).size, MAPS.length);
  for (const { name, pieces, props } of MAPS) {
    for (const piece of pieces) {
      for (const mesh of Object.values(piece)) {
        assert.ok(mesh.positions.every(Number.isFinite), name);
        assert.ok(Math.max(...mesh.indices) < mesh.positions.length / 3, name);
      }
      if (!piece.top) continue;
      for (let i = 0; i < piece.top.positions.length; i += 3) {
        assert.ok(Math.hypot(piece.top.positions[i], piece.top.positions[i + 2]) > 10, `${name}: peça em cima da largada`);
      }
    }
    for (const { position: [x, , z] } of props) assert.ok(Math.hypot(x, z) > 10, name);
  }
});

const LOOPS = [
  ['grande', { x: 0, z: 95 }, { x: 9.5, z: 125 + loopExit({ length: 74, shift: 9.5 }).z }, 1],
  ['pequeno', { x: 76, z: 100, yaw: 180 }, { x: 85.5, z: 70 - loopExit({ length: 66, shift: 9.5 }).z }, -1],
];
for (const [name, from, exit, dir] of LOOPS) {
  test(`loop ${name}: todos os carros completam sem virar o volante`, () => {
    for (const car of cars) for (const kmh of [80, 100, 130]) {
      const v = start(car, { ...from, kmh });
      let top = 0;
      let out = null;
      for (let i = 0; i < 10 / STEP && !out; i++) {
        v.step({ ...idle, throttle: 1 });
        const p = v.body.translation();
        top = Math.max(top, p.y);
        if (top > 12 && p.y < 0.3 && (p.z - exit.z) * dir > 3) out = p;
      }
      assert.ok(out && upOf(v) > 0.9 && Math.abs(out.x - exit.x) < 4.5, `${car.name} a ${kmh}: ${JSON.stringify(out)} altura ${top.toFixed(1)}`);
      v.dispose();
    }
  });
}

test('os loops perdoam quem entra torto ou fora do centro', () => {
  for (const car of cars) for (const [x, yaw] of [[-2, 0], [2, 0], [0, -2], [0, 2]]) {
    const v = start(car, { x, z: 105, yaw, kmh: 100 });
    let top = 0;
    let ok = false;
    for (let i = 0; i < 9 / STEP && !ok; i++) {
      v.step({ ...idle, throttle: 1 });
      const p = v.body.translation();
      top = Math.max(top, p.y);
      ok = top > 12 && p.y < 0.3 && p.z > 185 && upOf(v) > 0.9;
    }
    assert.ok(ok, `${car.name} de x ${x}, ${yaw}°: ${JSON.stringify(v.body.translation())}`);
    v.dispose();
  }
});

test('saltos, mesa e lombadas: todos passam e terminam de pé', () => {
  const lines = [
    [{ x: 76, z: 200, yaw: 180 }, [70, 110], (p) => p.z < 120], [{ x: -22, z: 30 }, [30, 90], (p) => p.z > 85],
    [{ x: -34, z: 30 }, [30, 70], (p) => p.z > 85], [{ x: -46, z: 25 }, [30, 85], (p) => p.z > 85],
    [{ x: -34, z: 110 }, [30, 110], (p) => p.z > 185], [{ x: -62, z: 30 }, [20, 60], (p) => p.z > 122],
  ];
  for (const car of cars) for (const [from, speeds, done] of lines) for (const kmh of speeds) {
    const v = start(car, { ...from, kmh });
    let ok = false;
    for (let i = 0; i < 14 / STEP && !ok; i++) {
      v.step({ ...idle, throttle: 0.4 });
      const p = v.body.translation();
      ok = done(p) && p.y < 0.3 && upOf(v) > 0.9;
    }
    assert.ok(ok, `${car.name} a ${kmh} em ${JSON.stringify(from)}: ${JSON.stringify(v.body.translation())}`);
    v.dispose();
  }
});

test('dá para fechar a volta inteira', () => {
  // Piloto simples: mira num ponto à frente na linha da pista.
  const line = [];
  const go = (x, z0, z1) => { for (let i = 0; i <= 40; i++) line.push([x, z0 + ((z1 - z0) * i) / 40]); };
  const turn = (x0, x1, z, dir) => { const r = (x1 - x0) / 2; for (let i = 1; i < 40; i++) { const a = (i / 40) * Math.PI; line.push([x0 + r - r * Math.cos(a), z + dir * Math.abs(r) * Math.sin(a)]); } };
  go(0, 0, 150); go(9.5, 165, 245); turn(9.5, 76, 245, 1); go(76, 245, 60); go(85.5, 45, -35); turn(85.5, 0, -35, -1); go(0, -35, 20);
  for (const car of cars) {
    const v = start(car, {});
    let at = 0;
    let time = 0;
    while (at < line.length - 8 && time < 120) {
      const p = v.body.translation();
      // Ponto mais perto entre os próximos, e a mira fica 9 m depois dele.
      const far = (i) => Math.hypot(line[i][0] - p.x, line[i][1] - p.z);
      if (p.y < 8) for (let i = at; i < Math.min(at + 14, line.length); i++) if (far(i) < far(at)) at = i;
      let aim = at;
      while (aim < line.length - 1 && far(aim) < 9) aim++;
      const angle = Math.atan2(line[aim][0] - p.x, line[aim][1] - p.z) - v.yaw;
      const error = Math.atan2(Math.sin(angle), Math.cos(angle));
      const inLoop = (p.x < 20 && p.z > 118 && p.z < 180) || (p.x > 60 && p.z < 77 && p.z > 28); // ali é só acelerar
      const inTurn = (p.z > 180 && p.x < 60) || p.z > 235 || (p.z < 28 && p.x > 20) || p.z < -30;
      const limit = inTurn ? 15 : 26;
      v.step({ ...idle, throttle: v.speed < limit ? 1 : 0, brake: !inLoop && v.speed > limit + 2 ? 1 : 0, steer: inLoop ? 0 : Math.max(-1, Math.min(1, error * 3)) });
      time += STEP;
    }
    assert.ok(at >= line.length - 8, `${car.name} parou em ${at}/${line.length}: ${JSON.stringify(v.body.translation())}`);
    console.log(`  ${car.name}: volta em ${time.toFixed(0)} s`);
    v.dispose();
  }
});

test('objetos soltos ficam quietos até o carro bater', () => {
  const car = cars.find((c) => c.name === 'Hatch');
  const v = start(car, { x: -46, z: 75, kmh: 50 }, track);
  const initial = track.props.map((p) => p.position);
  const moved = () => v.props.filter((b, i) => { const p = b.translation(); return Math.hypot(p.x - initial[i][0], p.y - initial[i][1], p.z - initial[i][2]) > 0.1; }).length;
  for (let i = 0; i < 1 / STEP; i++) v.step(idle);
  assert.equal(moved(), 0);
  for (let i = 0; i < 4 / STEP; i++) v.step({ ...idle, throttle: 0.6 });
  assert.ok(moved() >= 4, `${moved()} caixas`);
  v.dispose();
});

test('R desvira no lugar no chão livre e volta ao último ponto plano perto das peças', () => {
  const v = start(cars[9], { x: 30, z: 30 });
  for (let i = 0; i < 30; i++) v.step(idle);
  v.body.setRotation({ x: 0, y: 0, z: 1, w: 0 }, true);
  v.recover();
  assert.ok(upOf(v) > 0.99 && Math.abs(v.body.translation().x - 30) < 0.5);
  v.body.setTranslation({ x: 0, y: 12, z: 140 }, true);
  v.recover();
  const p = v.body.translation();
  assert.ok(Math.abs(p.x - 30) < 0.5 && Math.abs(p.z - 30) < 0.5, JSON.stringify(p));
  v.dispose();
});
