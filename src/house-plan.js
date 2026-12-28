// O que se sabe de cada casa de um mapa real antes de desenhar: casas.json mais o que é sorteado.
// Só dados: a física usa daqui, e o desenho está em houses.js.
import { chance } from './chance.js';

// Cores em luz linear.
const WOODS = [[0.17, 0.075, 0.034], [0.24, 0.115, 0.05], [0.1, 0.05, 0.03], [0.3, 0.165, 0.08], [0.2, 0.13, 0.085]];
const PLASTERS = [[0.7, 0.66, 0.58], [0.74, 0.64, 0.46], [0.66, 0.5, 0.37], [0.76, 0.75, 0.72], [0.6, 0.56, 0.5]];
const SHUTTERS = [[0.035, 0.12, 0.06], [0.24, 0.035, 0.03], [0.12, 0.06, 0.03], [0.07, 0.11, 0.15]];
/** Lista de casas a partir do arquivo: metros a partir do canto noroeste, yaw em radianos, alturas acima do mar. */
export function readHouses(flat) {
  const list = [];
  for (let k = 0; k < flat.length; k += 9) {
    const [x, z, w, l, yaw, kind, levels, low, high] = flat.slice(k, k + 9);
    list.push(plan({ x: x / 10, z: z / 10, w: w / 10, l: l / 10, yaw: (yaw * Math.PI) / 180, kind, levels, low: low / 10, high: high / 10 }));
  }
  return list;
}

/** Decide o que a planta não diz: andares, telhado e estilo. kind: 0 galpão, 1 casa, 2 prédio, 3 igreja. */
function plan(h) {
  const luck = (n) => chance(Math.round(h.x), Math.round(h.z), n);
  const pick = (list, n) => list[Math.floor(luck(n) * list.length)];
  const area = h.w * h.l;
  const auto = h.kind === 0 ? 1 : h.kind === 2 ? (area > 700 ? 4 : 3) : area < 75 ? 1 : area < 210 ? 2 : 3;
  const floors = h.kind === 3 ? 2 : Math.min(8, h.levels || auto);
  const tall = h.kind === 0 ? 2.5 : h.kind === 3 ? 3.2 : 2.65;
  // Encosta: o piso fica perto do lado alto, e o lado baixo ganha um porão à mostra.
  const floor = h.low + (h.high - h.low) * 0.8;
  const flat = h.kind === 2 && h.w > 15;
  const rise = flat ? 0 : h.kind === 3 ? h.w * 0.55 : Math.min(4.2, h.w * (0.19 + luck(11) * 0.07));
  const style = h.kind === 0 ? 'wood' : h.kind === 3 ? 'plaster' : luck(12) < (h.kind === 2 ? 0.3 : 0.56) ? 'chalet' : luck(12) < 0.86 ? 'plaster' : 'wood';
  return Object.assign(h, {
    luck, floors, tall, floor, flat, rise, style, eave: floor + floors * tall + 0.3,
    wood: pick(WOODS, 13), plaster: pick(h.kind === 3 ? [PLASTERS[3]] : PLASTERS, 14), shutter: pick(SHUTTERS, 15), shuttered: luck(16) < 0.7,
  });
}

/** A torre de uma igreja, encostada na frente: meia largura, distância do centro até o meio dela e altura do topo. */
export function towerOf(h) {
  const half = Math.min(2.6, h.w * 0.26);
  return { half, z: h.l / 2 + half * 0.7, top: h.eave + h.rise + 5 };
}

/** Os oito cantos e a cumeeira, em metros do mapa, para a física (wild-ground.js). */
export function hullOf(h, level) {
  const [s, c] = [Math.sin(h.yaw), Math.cos(h.yaw)];
  const out = [];
  const put = (x, y, z) => out.push(x * c + z * s, y - level, -x * s + z * c);
  for (const z of [-h.l / 2, h.l / 2]) {
    for (const x of [-h.w / 2, h.w / 2]) for (const y of [h.low - 2, h.eave]) put(x, y, z);
    put(0, h.eave + h.rise, z);
  }
  return new Float32Array(out);
}
