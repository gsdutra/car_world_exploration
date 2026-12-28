import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { initPhysics, createWorld, Vehicle, STEP } from '../src/physics.js';

const dims = { width: 1.8, height: 1.35, length: 4.4, clearance: 0.18 };
const wheels = [
  { x: 0.78, y: 0.33, z: 1.3, radius: 0.33 },
  { x: -0.78, y: 0.33, z: 1.3, radius: 0.33 },
  { x: 0.78, y: 0.33, z: -1.3, radius: 0.33 },
  { x: -0.78, y: 0.33, z: -1.3, radius: 0.33 },
];
const idle = { throttle: 0, brake: 0, steer: 0, handbrake: false };
const make = (tuning) => new Vehicle(createWorld(), dims, wheels, tuning);
const run = (car, seconds, input = {}) => {
  for (let i = 0; i < seconds / STEP; i++) car.step({ ...idle, ...input });
};
const up = (car) => {
  const q = car.body.rotation();
  return 1 - 2 * (q.x * q.x + q.z * q.z);
};
const heading = (car) => {
  const q = car.body.rotation();
  return Math.atan2(2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y));
};
before(initPhysics);

test('parado, fica na altura do modelo e não escorrega', () => {
  const car = make();
  run(car, 4);
  const p = car.body.translation();
  console.log('  repouso', p, 'rodas', [0, 1, 2, 3].map((i) => (car.wheelY(i) + p.y).toFixed(3)));
  assert.ok(Math.abs(p.y) < 0.03);
  assert.ok(Math.hypot(p.x, p.z) < 0.05);
  assert.ok(Math.abs(car.wheelY(0) + p.y - 0.33) < 0.03);
});

test('acelera para a frente (+Z) e atinge 100 km/h em tempo plausível', () => {
  const car = make();
  run(car, 1);
  let t = 0;
  while (car.speed < 27.8 && t < 30) { run(car, 0.1, { throttle: 1 }); t += 0.1; }
  console.log('  0-100 km/h', t.toFixed(1), 's');
  assert.ok(car.body.translation().z > 0);
  assert.ok(t > 3 && t < 12);
  run(car, 60, { throttle: 1 });
  console.log('  máxima', (car.speed * 3.6).toFixed(0), 'km/h, x', car.body.translation().x.toFixed(2));
  assert.ok(car.speed * 3.6 > 150 && car.speed * 3.6 < 300);
});

test('freia de 100 km/h e depois engata ré', () => {
  const car = make();
  run(car, 1);
  while (car.speed < 27.8) run(car, 0.1, { throttle: 1 });
  const z = car.body.translation().z;
  while (car.speed > 0.6) run(car, STEP, { brake: 1 });
  const d = car.body.translation().z - z;
  console.log('  frenagem 100-0', d.toFixed(1), 'm');
  assert.ok(d > 25 && d < 70);
  run(car, 2, { brake: 1 });
  assert.ok(car.speed < -2);
  run(car, 10, { brake: 1 });
  console.log('  ré máx', (car.speed * 3.6).toFixed(0));
});

test('steer positivo vira à esquerda (+X) e o carro não capota', () => {
  for (const kmh of [30, 80, 140]) for (const drive of ['rwd', 'fwd', 'awd']) {
    const car = make({ drive });
    run(car, 1);
    while (car.speed < kmh / 3.6) run(car, 0.1, { throttle: 1 });
    let minUp = 1, peak = 0, prev = heading(car), turned = 0;
    for (let i = 0; i < 60; i++) {
      run(car, 0.05, { steer: 1, throttle: 0.3 });
      const h = heading(car); let dh = h - prev; if (dh < -Math.PI) dh += 2 * Math.PI; if (dh > Math.PI) dh -= 2 * Math.PI;
      turned += dh; prev = h;
      minUp = Math.min(minUp, up(car)); peak = Math.max(peak, (Math.abs(dh) / 0.05) * Math.abs(car.speed));
    }
    const v = car.body.linvel();
    const slip = (Math.atan2(v.x, v.z) - heading(car)) * 57.3;
    console.log(`  ${kmh} ${drive}: virou ${(turned * 57.3).toFixed(0)}°, inclinação ${(Math.acos(Math.min(1, minUp)) * 57.3).toFixed(1)}°, ${(peak / 9.81).toFixed(2)} g, derrapagem ${slip.toFixed(0)}°, v ${(car.speed * 3.6).toFixed(0)}`);
    assert.ok(turned > 0.2);
    assert.ok(minUp > 0.9);
  }
});

test('freio de mão solta a traseira sem capotar', () => {
  const car = make();
  run(car, 1);
  while (car.speed < 17) run(car, 0.1, { throttle: 1 });
  let minUp = 1;
  const h = heading(car);
  for (let i = 0; i < 40; i++) { run(car, 0.05, { steer: 1, handbrake: true }); minUp = Math.min(minUp, up(car)); }
  console.log('  giro', ((heading(car) - h) * 57.3).toFixed(0), '° v', (car.speed * 3.6).toFixed(0));
  assert.ok(minUp > 0.9);
});

test('trocar de carro várias vezes: todos andam', () => {
  for (let i = 0; i < 4; i++) {
    const car = make();
    run(car, 3, { throttle: 1 });
    assert.ok(car.speed > 5 && car.body.translation().z > 5, `carro ${i + 1}`);
    car.dispose();
  }
});

test('trocar a tração com o carro andando muda na hora quais rodas empurram', () => {
  const gain = (from, to) => {
    const car = make({ drive: from, power: 400, launch: 2, grip: 0.8, balance: 50 });
    run(car, 1);
    run(car, 0.6, { throttle: 1 });
    const start = car.speed;
    car.tuning.drive = to;
    run(car, 0.8, { throttle: 1 });
    return { gain: car.speed - start, upright: up(car), forces: [0, 2].map((i) => car.pushing[i] > 200) };
  };
  const front = gain('rwd', 'fwd');
  const rear = gain('fwd', 'rwd');
  const all = gain('rwd', 'awd');
  assert.deepEqual([front.forces, rear.forces, all.forces], [[true, false], [false, true], [true, true]]);
  // Pouca aderência e muita força: com as quatro empurrando, acelera mais.
  assert.ok(all.gain > front.gain * 1.3 && all.gain > rear.gain * 1.1, JSON.stringify({ front, rear, all }));
  for (const r of [front, rear, all]) assert.ok(r.upright > 0.98);
});

test('frear virando não faz o carro rodar nem engatar a ré deslizando', () => {
  const suv = { mass: 1640, drive: 'awd', grip: 0.95, balance: 58, cgHeight: 0.6, brake: 0.95 };
  for (const kmh of [60, 100, 160]) for (const [name, steer] of [['toque', (t) => Number(t < 0.25)], ['volante todo', () => 1]]) {
    const car = make(suv);
    run(car, 1);
    car.body.setLinvel({ x: 0, y: 0, z: kmh / 3.6 }, true);
    car.omega.fill(kmh / 3.6 / 0.33);
    const pace = () => Math.hypot(car.body.linvel().x, car.body.linvel().z);
    let [time, crooked, path] = [0, 0, 0];
    while (pace() > 0.8 && time < 15) {
      run(car, STEP, { brake: 1, steer: steer(time) });
      time += STEP;
      path += pace() * STEP;
      assert.ok(Math.min(...car.omega) > -3, 'engatou a ré com o carro deslizando');
      const v = car.body.linvel();
      const off = Math.atan2(v.x, v.z) - heading(car);
      if (pace() > 4) crooked = Math.max(crooked, Math.abs(Math.atan2(Math.sin(off), Math.cos(off))) * 57.3);
    }
    console.log(`  ${kmh} ${name}: ${path.toFixed(0)} m, ${time.toFixed(1)} s, torto até ${crooked.toFixed(0)}°`);
    assert.ok(crooked < 25);
    assert.ok(path < (kmh / 3.6) ** 2 / (2 * 9.81 * 0.65) + 3);
    car.dispose();
  }
});
