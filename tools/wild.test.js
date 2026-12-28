// Mapa real: os pedaços se encaixam, os carros largam, dirigem, batem em árvore e voltam com R.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { initPhysics, createWorld, Vehicle, STEP } from '../src/physics.js';
import { KINDS, PATCH, Wild } from '../src/wild.js';
import { MAPS } from '../src/maps/index.js';
import { files } from './wild-files.js';
import { nearestRoad } from '../src/start-picker.js';

await initPhysics();
const cars = JSON.parse(readFileSync(new URL('./fixtures/cars.json', import.meta.url)));
const route = JSON.parse(readFileSync(new URL('./fixtures/franz-josef-rota.json', import.meta.url)));
const idle = { throttle: 0, brake: 0, steer: 0, handbrake: false };
const maps = MAPS.filter((m) => m.wild);
const read = files('franz-josef');
const open = (start) => Wild.open(read, start);
const car = (name) => cars.find((c) => c.name === name);
const enter = (wild, c, extra = {}) => {
  const v = new Vehicle(createWorld(wild), c.dims, c.wheels, { ...c.tuning, ...extra });
  for (let i = 0; i < 240; i++) v.step(idle);
  return v;
};
const upright = ({ x, z }) => 1 - 2 * (x * x + z * z);

test('pedaços vizinhos têm a mesma altura na divisa', async () => {
  const wild = await open({ x: 0, z: 0, yaw: 0 });
  const n = wild.side;
  for (const [i, j] of [[8, 1], [7, 6], [10, 11], [17, 17], [14, 20]]) {
    const [a, east, south] = await Promise.all([wild.load(i, j), wild.load(i + 1, j), wild.load(i, j + 1)]);
    for (let k = 0; k < n; k++) {
      assert.ok(Math.abs(a.heights[k * n + n - 1] - east.heights[k * n]) < 0.021, `leste de ${i},${j}`);
      assert.ok(Math.abs(a.heights[(n - 1) * n + k] - south.heights[k]) < 0.021, `sul de ${i},${j}`);
    }
  }
});

test('todo carro larga parado, em pé e apoiado nas quatro rodas', async () => {
  for (const map of maps) for (const place of map.wild.places) {
    const wild = await Wild.open(files(map.wild.url.split('/')[1]), place);
    for (const c of cars) {
      const v = enter(wild, c);
      const p = v.body.translation();
      assert.ok(v.contacts.every(Boolean), `${c.name} em ${map.id}, ${place.name}`);
      assert.ok(upright(v.body.rotation()) > 0.98 && Math.hypot(p.x, p.z) < 0.3 && Math.abs(v.speed) < 0.1, `${c.name} em ${map.id}, ${place.name}`);
      v.dispose();
    }
  }
});

test('a física encosta no mesmo chão que o mapa informa', async () => {
  const wild = await open(maps[0].wild.places[0]);
  const v = enter(wild, car('Hatch'));
  for (let k = 0; k < 60; k++) {
    const [x, z] = [Math.sin(k * 2.4) * k * 0.5, Math.cos(k * 2.4) * k * 0.5];
    const y = wild.heightAt(x, z);
    const hit = v.world.castRay({ origin: { x, y: y + 1, z }, dir: { x: 0, y: -1, z: 0 } }, 5, true, undefined, undefined, undefined, v.body, v.world.wild.solid);
    assert.ok(hit && Math.abs(hit.timeOfImpact - 1) < 0.01, `em ${x.toFixed(1)}, ${z.toFixed(1)}: ${hit?.timeOfImpact}`);
  }
  v.dispose();
});

test('dá para dirigir do asfalto até o pé da geleira, com o mapa chegando aos poucos', async () => {
  const [start] = maps[0].wild.places;
  const wild = await open(start);
  const v = enter(wild, car('Jeep Compass'), { drive: 'awd' });
  // A rota tem um ponto a cada 12 m; o piloto usa um a cada 3 m.
  const far = route.map(([x, z]) => [x - start.x, z - start.z]);
  const local = far.slice(1).flatMap((q, i) => [0, 1, 2, 3].map((k) => [0, 1].map((c) => far[i][c] + ((q[c] - far[i][c]) * k) / 4)));
  const goal = Math.floor(4200 / 3);
  let at = local.reduce((best, p, i) => (i < 80 && Math.hypot(...p) < Math.hypot(...local[best]) ? i : best), 0);
  let resets = 0;
  let still = 0;
  for (let i = 0; i < 600 / STEP && at < goal; i++) {
    const p = v.body.translation();
    if (i % 60 === 0) {
      await wild.prepare(p.x, p.z, 200);
      wild.forget(p.x, p.z, 900);
    }
    const before = at;
    for (let k = at; k < at + 12; k++) if (Math.hypot(local[k][0] - p.x, local[k][1] - p.z) < Math.hypot(local[at][0] - p.x, local[at][1] - p.z)) at = k;
    still = at > before ? 0 : still + STEP;
    if (still > 12) {
      v.recover();
      resets++;
      still = 0;
    }
    const aim = local[at + 2 + Math.round(Math.abs(v.speed) / 5)];
    const turn = Math.atan2(aim[0] - p.x, aim[1] - p.z) - v.yaw;
    const error = Math.atan2(Math.sin(turn), Math.cos(turn));
    // Freia antes da curva: olha quanto a rota vira nos próximos 50 m.
    const heading = (k) => Math.atan2(local[k + 3][0] - local[k][0], local[k + 3][1] - local[k][1]);
    const bend = Math.max(...[3, 6, 9, 12, 15].map((k) => Math.abs(Math.sin((heading(at + k) - heading(at)) / 2))), Math.abs(error) / 2);
    const pace = 14 * Math.max(0.3, 1 - bend * 1.6);
    v.step({ ...idle, throttle: v.speed < pace ? 1 : 0, brake: v.speed > pace + 3 ? 0.5 : 0, steer: Math.max(-1, Math.min(1, error * 2.5)) });
  }
  const end = v.body.translation();
  assert.ok(at >= goal, `parou no metro ${at * 3}, em ${KINDS[wild.kindAt(end.x, end.z)].name}`);
  assert.ok(resets <= 1, `precisou de ${resets} resgates`);
  assert.ok(wild.tiles.size < 30, `${wild.tiles.size} pedaços na memória`);
  v.dispose();
});

test('árvore segura o carro, mas não atrapalha a câmera', async () => {
  const wild = await open(maps[0].wild.places[0]);
  // A árvore mais fácil de acertar: chão plano e nada em volta.
  const [ci, cj] = [Math.floor(-wild.x0 / PATCH), Math.floor(-wild.z0 / PATCH)];
  const all = [];
  for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) all.push(...(wild.trees(ci + a, cj + b) ?? []));
  assert.ok(all.length > 200, `${all.length} árvores perto da largada`);
  const flat = all.map((t) => ({ t, n: wild.normalAt(t.x, t.z).y })).sort((p, q) => q.n - p.n)[0].t;
  const v = enter(wild, car('Hatch'));
  let yaw = 0;
  for (let k = 0; k < 24; k++) {
    const a = (k * Math.PI) / 12;
    const clear = all.every((t) => {
      const [dx, dz] = [t.x - flat.x, t.z - flat.z];
      const along = -(dx * Math.sin(a) + dz * Math.cos(a));
      return t === flat || along < -1 || along > 12 || Math.abs(dx * Math.cos(a) - dz * Math.sin(a)) > 1.8;
    });
    if (clear) yaw = a;
  }
  v.trail = [{ x: flat.x - Math.sin(yaw) * 5, z: flat.z - Math.cos(yaw) * 5, yaw }];
  v.recover();
  for (let i = 0; i < 480; i++) v.step({ ...idle, throttle: 1 });
  const p = v.body.translation();
  const past = (p.x - flat.x) * Math.sin(yaw) + (p.z - flat.z) * Math.cos(yaw);
  assert.ok(past < 0, `passou ${past.toFixed(1)} m da árvore`);
  assert.ok(past > -5, `nem chegou nela: ${past.toFixed(1)} m`);
  v.dispose();
});

test('R devolve o carro para o caminho por onde ele passou', async () => {
  const wild = await open(maps[0].wild.places[0]);
  const v = enter(wild, car('Picape'));
  for (let i = 0; i < 500; i++) v.step({ ...idle, throttle: 0.6 });
  const p = v.body.translation();
  v.body.setTranslation({ x: p.x, y: p.y + 1.5, z: p.z }, true);
  v.body.setRotation({ x: 0, y: 0, z: 1, w: 0 }, true);
  for (let i = 0; i < 240; i++) v.step(idle);
  v.recover();
  for (let i = 0; i < 240; i++) v.step(idle);
  const q = v.body.translation();
  assert.ok(upright(v.body.rotation()) > 0.95 && v.contacts.every(Boolean));
  assert.ok(Math.hypot(p.x - q.x, p.z - q.z) < 40);
  v.dispose();
});

test('rio fundo freia o carro', async () => {
  const wild = await open({ x: 3640, z: 3128, yaw: 0 });
  await wild.prepare(0, 0, 500);
  let deep = null;
  for (let z = -400; z < 400; z += 4) for (let x = -400; x < 400; x += 4) {
    const level = wild.waterAt(x, z);
    const d = level === null ? 0 : level - wild.heightAt(x, z);
    if (d > (deep?.d ?? 0.3) && wild.normalAt(x, z).y > 0.97) deep = { x, z, d };
  }
  assert.ok(deep, 'achou água');
  const v = enter(wild, car('Hatch'));
  const run = (spot) => {
    v.trail = [{ ...spot, yaw: 0 }];
    v.recover();
    for (let i = 0; i < 60; i++) v.step(idle);
    const f = v.body.linvel();
    v.body.setLinvel({ x: 0, y: f.y, z: 12 }, true);
    for (let i = 0; i < 40; i++) v.step(idle);
    return { speed: v.body.linvel().z, wet: v.wet };
  };
  const wet = run(deep);
  assert.ok(wet.wet > 0.2 && wet.speed < 11, JSON.stringify({ ...wet, deep }));
  v.dispose();
});

test('os tipos de chão existem e a física do mapa real continua leve', async () => {
  assert.equal(KINDS.length, 14);
  const wild = await open(maps[0].wild.places[1]);
  const v = enter(wild, car('Jeep Compass'), { drive: 'awd' });
  const t = performance.now();
  for (let i = 0; i < 1200; i++) v.step({ ...idle, throttle: 0.7, steer: 0.15 });
  const cost = (performance.now() - t) / 1200;
  console.log(`  custo por passo na neve: ${cost.toFixed(3)} ms`);
  assert.ok(cost < 1.5);
  v.dispose();
});

test('no chão verde o 4x4 sobe morro de uns 25 graus', async () => {
  const wild = await open({ x: 3700, z: 2600, yaw: 0 });
  await wild.prepare(0, 0, 1500);
  wild.trees = () => []; // só a subida, sem desviar de árvore
  const green = ['Pasto', 'Mata', 'Arbustos'];
  const steep = (x, z) => Math.acos(wild.normalAt(x, z).y) * 57.3;
  // Um trecho reto de 30 m com a inclinação constante.
  let spot = null;
  for (let z = -1000; z < 1000 && !spot; z += 14) for (let x = -1000; x < 1000 && !spot; x += 14) {
    const n = wild.normalAt(x, z);
    const yaw = Math.atan2(-n.x, -n.z);
    const good = [-4, 0, 4, 8, 12, 16, 20, 24, 28, 32].every((k) => {
      const [a, b] = [x + Math.sin(yaw) * k, z + Math.cos(yaw) * k];
      return Math.abs(steep(a, b) - 25) < 4 && green.includes(KINDS[wild.kindAt(a, b)].name);
    });
    if (good) spot = { x, z, yaw };
  }
  assert.ok(spot, 'achou um morro');
  const v = enter(wild, car('Jeep Compass'), { drive: 'awd' });
  v.trail = [spot];
  v.recover();
  for (let i = 0; i < 60; i++) v.step({ ...idle, handbrake: true });
  for (let i = 0; i < 840; i++) v.step({ ...idle, throttle: v.speed < 8 ? 1 : 0 });
  const p = v.body.translation();
  const up = (p.x - spot.x) * Math.sin(spot.yaw) + (p.z - spot.z) * Math.cos(spot.yaw);
  assert.ok(up > 25, `subiu ${up.toFixed(1)} m`);
  v.dispose();
});

test('as casas de Arosa ficam fora da rua, apoiadas no chão, e seguram o carro', async () => {
  const arosa = files('arosa');
  const probe = await Wild.open(arosa, { x: 10508, z: 6581, yaw: 55 });
  assert.ok(probe.houses.length > 5000);
  const near = probe.houses.filter((h) => h.kind === 1 && Math.hypot(h.x - 10508, h.z - 6581) < 250);
  for (const h of near) {
    const ground = probe.heightAt(probe.x0 + h.x, probe.z0 + h.z) + probe.level;
    assert.ok(ground > h.low - 1.5 && ground < h.high + 1.5, `casa em ${h.x}, ${h.z}`);
    assert.ok(![1, 2].includes(probe.kindAt(probe.x0 + h.x, probe.z0 + h.z)), `na rua: ${h.x}, ${h.z}`);
  }
  // Um carro a uns metros de uma casa, em lugar plano, acelera contra ela e não atravessa.
  const spot = (o, far) => [o.x + Math.sin(o.yaw) * (o.l / 2 + far), o.z + Math.cos(o.yaw) * (o.l / 2 + far)];
  const flat = (o) => [0, 4, 8, 12].every((far) => {
    const [x, z] = spot(o, far);
    return Math.abs(probe.heightAt(probe.x0 + x, probe.z0 + z) + probe.level - o.floor) < 0.7;
  });
  const h = near.find((o) => o.w > 7 && flat(o));
  const [x, z] = spot(h, 8);
  const wild = await Wild.open(arosa, { x, z, yaw: (h.yaw * 180) / Math.PI + 180 });
  const v = enter(wild, car('Jeep Compass'), { drive: 'awd' });
  let closest = Infinity;
  for (let i = 0; i < 600; i++) {
    v.step({ ...idle, throttle: 1 });
    const { x, z } = v.body.translation();
    const [dx, dz] = [x - wild.x0 - h.x, z - wild.z0 - h.z];
    const [across, along] = [Math.abs(dx * Math.cos(h.yaw) - dz * Math.sin(h.yaw)) - h.w / 2, Math.abs(dx * Math.sin(h.yaw) + dz * Math.cos(h.yaw)) - h.l / 2];
    closest = Math.min(closest, Math.max(across, along));
  }
  console.log(`  chegou a ${closest.toFixed(2)} m da parede`);
  assert.ok(closest > 0.4 && closest < 4, `${closest}`);
  v.dispose();
});

test('dá para largar em qualquer ponto do mapa, até em cima de uma casa ou de um rio', async () => {
  for (const map of maps) {
    const get = files(map.id);
    const roads = JSON.parse(readFileSync(new URL(`../public/mapas/${map.id}/estradas.json`, import.meta.url)));
    const probe = await Wild.open(get, map.wild.places[0]);
    const points = [];
    for (let k = 0; k < 24; k++) points.push({ x: 80 + ((k * 0.618) % 1) * (probe.width - 160), z: 80 + ((k * 0.382 + 0.5) % 1) * (probe.length - 160) });
    for (let k = 0; k < probe.houses.length; k += 700) points.push({ x: probe.houses[k].x, z: probe.houses[k].z });
    const guide = JSON.parse(readFileSync(new URL(`../public/mapas/${map.id}/guia.json`, import.meta.url)));
    for (const line of guide.rivers.slice(0, 6)) points.push({ x: line[2], z: line[3] });
    let far = 0;
    let steep = 0;
    const inside = points.filter((p) => p.x > 60 && p.z > 60 && p.x < probe.width - 60 && p.z < probe.length - 60);
    for (const point of inside) {
      const road = nearestRoad(roads, point.x, point.z, 100);
      for (const start of [{ ...point, yaw: 0, free: true }, road && { ...road, road: true, free: true }].filter(Boolean)) {
        const wild = await Wild.open(get, start);
        const v = enter(wild, car('Hatch'));
        const p = v.body.translation();
        const where = `${map.id} ${Math.round(start.x)}, ${Math.round(start.z)}`;
        const moved = Math.hypot(-wild.x0 - start.x, -wild.z0 - start.z);
        far = Math.max(far, moved);
        assert.ok(moved < 165, where);
        assert.equal(wild.waterAt(0, 0), null, where);
        const n = wild.normalAt(0, 0);
        if (n.y < 0.9) steep++; // penhasco para todo lado: ali o carro desce mesmo
        else assert.ok(upright(v.body.rotation()) > 0.8 && Math.hypot(p.x, p.z) < 2 && v.contacts.filter(Boolean).length > 2, `${where}: ${upright(v.body.rotation())} ${Math.hypot(p.x, p.z)}`);
        v.dispose();
      }
    }
    console.log(`  ${map.id}: ${inside.length} pontos, no máximo ${far.toFixed(0)} m para o lado, ${steep} em penhasco`);
    assert.ok(steep < inside.length / 3);
  }
});

test('em Arosa a pista é plana de um lado ao outro, mesmo na encosta', async () => {
  const roads = JSON.parse(readFileSync(new URL('../public/mapas/arosa/estradas.json', import.meta.url)));
  const wild = await Wild.open(files('arosa'), { x: 1307, z: 1837, yaw: 92 }); // aqui a pista já caiu 55% para o lado
  await wild.prepare(0, 0, 900);
  const tilts = [];
  for (const { line, half, paint } of roads) for (let k = 0; paint === 1 && k + 3 < line.length; k += 2) {
    const [ax, az, bx, bz] = line.slice(k, k + 4).map((v) => v / 10);
    const [x, z, long] = [(ax + bx) / 2 + wild.x0, (az + bz) / 2 + wild.z0, Math.hypot(bx - ax, bz - az)];
    if (Math.hypot(x, z) > 800 || long < 0.5) continue;
    const [sx, sz] = [(-(bz - az) / long) * half, ((bx - ax) / long) * half];
    const [left, right] = [wild.heightAt(x + sx, z + sz), wild.heightAt(x - sx, z - sz)];
    if (Number.isFinite(left) && Number.isFinite(right)) tilts.push(Math.abs(left - right) / (2 * half));
  }
  tilts.sort((a, b) => a - b);
  console.log(`  ${tilts.length} pontos; 95% com menos de ${(tilts[Math.floor(tilts.length * 0.95)] * 100).toFixed(1)}% de inclinação`);
  assert.ok(tilts.length > 100 && tilts[Math.floor(tilts.length * 0.95)] < 0.06);
});
