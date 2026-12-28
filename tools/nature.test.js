// Estradas, poças e árvores do mapa real: os dados que o desenho e os respingos usam.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { KINDS, PATCH, Wild } from '../src/wild.js';
import { Roads } from '../src/road.js';
import { files } from './wild-files.js';

const open = async (start) => {
  const wild = await Wild.open(files('franz-josef'), start);
  wild.roads = new Roads(JSON.parse(readFileSync(new URL('../public/mapas/franz-josef/estradas.json', import.meta.url))), wild);
  return wild;
};
const START = { x: 4110, z: 915, yaw: 0 };

test('a estrada desenhada passa onde o mapa tem asfalto ou terra', async () => {
  const wild = await open(START);
  await wild.prepare(0, 0, 1500);
  let [on, all] = [0, 0];
  for (const { ax, az, dx, dz, long } of wild.roads.segments) {
    const [x, z] = [ax + (dx * long) / 2 + wild.x0, az + (dz * long) / 2 + wild.z0];
    if (Math.hypot(x, z) > 1400 || !wild.contains(x, z, 5) || !wild.tileAt(x, z)) continue;
    all++;
    if (['Asfalto', 'Terra'].includes(KINDS[wild.kindAt(x, z)].name)) on++;
    assert.ok(wild.roads.edgeAt(x, z) < 0, 'o meio da estrada fica dentro dela');
  }
  assert.ok(all > 10, `${all} trechos perto`);
  assert.ok(on / all > 0.9, `${on} de ${all} no lugar`);
});

test('nenhuma árvore em cima da estrada', async () => {
  const wild = await open(START);
  await wild.prepare(0, 0, 500);
  const [ci, cj] = [Math.floor(-wild.x0 / PATCH), Math.floor(-wild.z0 / PATCH)];
  const kinds = new Set();
  for (let b = -5; b <= 5; b++) for (let a = -5; a <= 5; a++) for (const tree of wild.trees(ci + a, cj + b) ?? []) {
    assert.ok(wild.roads.edgeAt(tree.x, tree.z) > 0.5, `árvore a ${wild.roads.edgeAt(tree.x, tree.z).toFixed(1)} m da beirada`);
    kinds.add(tree.kind);
  }
  assert.equal(kinds.size, 5, 'as cinco espécies aparecem');
});

test('poça só em chão plano e seco, sempre no mesmo lugar', async () => {
  const [one, two] = [await open(START), await open(START)];
  const start = [3800 - START.x, 3300 - START.z];
  let found = 0;
  for (const wild of [one, two]) await wild.prepare(...start, 300);
  for (let z = -250; z <= 250; z += 5) for (let x = -250; x <= 250; x += 5) {
    const at = [start[0] + x, start[1] + z];
    const pool = one.puddleAt(...at);
    assert.equal(pool, two.puddleAt(...at));
    if (pool < 0.6) continue;
    found++;
    assert.ok(one.normalAt(...at).y > 0.98, 'poça na ladeira');
    assert.notEqual(KINDS[one.kindAt(...at)].name, 'Neve');
  }
  assert.ok(found > 20 && found < 2500, `${found} de 10201 pontos com poça`);
});

test('as ruas de vila têm faixas, e na esquina a do meio só segue em quem passa reto', async () => {
  // O segundo número de cada ponto do campo: meia largura em decímetros + 128 × pintura (ver encode em road.js).
  const paint = (roads, x, z) => {
    const data = roads.field({ x: 0, z: 0 });
    return Math.floor((Math.abs(data[((z / 2) * 257 + x / 2) * 2 + 1]) % 512) / 128);
  };
  const grid = { side: 257, info: { step: 2, tile: 512 }, x0: 0, z0: 0 };
  const street = (half, ...line) => ({ paint: 0, half, line: line.map((v) => v * 10) });
  const roads = new Roads([street(3, 50, 100, 250, 100), street(3, 150, 100, 150, 200), street(2.1, 50, 300, 250, 300)], grid);
  assert.equal(paint(roads, 100, 100), 1, 'rua larga');
  assert.equal(paint(roads, 150, 100), 1, 'a rua que passa reto, no meio da esquina');
  assert.equal(paint(roads, 150, 104), 2, 'a rua que chega na esquina, perto dela');
  assert.equal(paint(roads, 150, 160), 1, 'a mesma rua, longe da esquina');
  assert.equal(paint(roads, 100, 300), 0, 'viela');
});
