import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { initPhysics, createWorld, Vehicle, measure, STEP } from '../src/physics.js';
import { SPEC_FIELDS, resolveSpecs, readSpec } from '../src/specs.js';

const dims = { width: 1.8, height: 1.45, length: 4.4, clearance: 0.18 };
const wheels = [[1, 1], [-1, 1], [1, -1], [-1, -1]].map(([x, z]) => ({ x: 0.78 * x, y: 0.33, z: 1.3 * z, radius: 0.33 }));
const idle = { throttle: 0, brake: 0, steer: 0, handbrake: false };
before(initPhysics);

test('padrões, mudanças do jogador e valores inválidos', () => {
  const t = resolveSpecs({ mass: 900, drive: 'lua', engine: { gears: 4 } }, dims, { mass: 99999, grip: NaN, 'engine.gears': 6 });
  assert.equal(t.mass, 10000);
  assert.equal(t.drive, 'rwd');
  assert.equal(t.grip, 1.1);
  assert.equal(t.engine.gears, 6);
  assert.deepEqual(resolveSpecs(t, dims), t);
});

test('cada campo aguenta o mínimo e o máximo', () => {
  for (const field of SPEC_FIELDS) {
    for (const value of field.options ? Object.keys(field.options) : [field.min, field.max]) {
      const car = new Vehicle(createWorld(), dims, wheels, resolveSpecs({}, dims, { [field.key]: value }));
      const run = (s, input) => { for (let i = 0; i < s / STEP; i++) car.step({ ...idle, ...input }); };
      const name = `${field.key} = ${value}`;
      run(4);
      const rest = car.body.translation();
      assert.ok(Math.abs(rest.y) < 0.04 && Math.hypot(rest.x, rest.z) < 0.1, `${name}: parado em ${JSON.stringify(rest)}`);
      assert.ok(Math.abs(car.wheelY(0) - 0.33) < 0.04 && Math.abs(car.wheelY(2) - 0.33) < 0.04, `${name}: rodas ${car.wheelY(0)} ${car.wheelY(2)}`);
      run(5, { throttle: 1 });
      assert.ok(car.speed > 1, `${name}: não andou`);
      run(2, { throttle: 0.5, steer: 1 });
      run(2, { brake: 1 });
      run(1, { handbrake: true, steer: -1 });
      const p = car.body.translation();
      assert.ok([p.x, p.y, p.z, car.speed].every(Number.isFinite) && p.y > -0.5 && p.y < 3, `${name}: ${JSON.stringify(p)}`);
      car.dispose();
    }
  }
});

test('mudar cada especificação muda o resultado no sentido certo', () => {
  const m = (changes) => measure(dims, wheels, resolveSpecs({}, dims, changes));
  const base = m({});
  console.log('  base', base);
  assert.ok(m({ power: 260 }).zeroTo100 < base.zeroTo100);
  assert.ok(m({ mass: 2700 }).zeroTo100 > base.zeroTo100 * 1.3);
  assert.ok(m({ launch: 0.3 }).zeroTo100 > base.zeroTo100);
  assert.ok(m({ grip: 0.4 }).zeroTo100 > base.zeroTo100);
  assert.ok(m({ grip: 0.4 }).braking > base.braking * 1.5);
  assert.ok(m({ brake: 0.5 }).braking > base.braking * 1.5);
  assert.ok(m({ drive: 'fwd', power: 260 }).zeroTo100 > m({ drive: 'awd', power: 260 }).zeroTo100);
  const heavyRear = { power: 220, mass: 2000, balance: 41, grip: 0.85 };
  assert.ok(m({ ...heavyRear, drive: 'awd' }).zeroTo100 <= m({ ...heavyRear, drive: 'rwd' }).zeroTo100 + 0.05);
  assert.ok(m({ dragArea: 2 }).topSpeed < base.topSpeed * 0.8);
  assert.equal(m({ power: 10 }).zeroTo100, null);
});

test('a velocidade máxima calculada bate com a dirigida', () => {
  for (const changes of [{}, { power: 40, dragArea: 1.2 }, { power: 400, drive: 'awd', grip: 1.4 }]) {
    const car = new Vehicle(createWorld(), dims, wheels, resolveSpecs({}, dims, changes));
    for (let i = 0; i < 150 / STEP; i++) car.step({ ...idle, throttle: 1 });
    assert.ok(Math.abs(car.speed / car.topSpeed - 1) < 0.04, `${car.speed} x ${car.topSpeed}`);
    car.dispose();
  }
});

test('todos os campos têm valor depois de resolver', () => {
  const t = resolveSpecs(undefined, dims);
  for (const { key } of SPEC_FIELDS) assert.notEqual(readSpec(t, key), undefined, key);
});
