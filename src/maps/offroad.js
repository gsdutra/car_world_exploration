// Fora de estrada: uma pista firme no meio, areia à direita de quem larga, neve à esquerda e lama no fundo.
import * as p from './pieces.js';
import { terrain } from '../soil.js';

/** Morro redondo. */
const hill = (cx, cz, radius, height) => (x, z) => {
  const d = Math.hypot(x - cx, z - cz) / radius;
  return d < 1 ? (height * (1 + Math.cos(Math.PI * d))) / 2 : 0;
};
const sum = (...parts) => (x, z) => parts.reduce((total, part) => total + part(x, z), 0);

const dunes = (x, z) => 0.9 + 0.55 * Math.sin(z / 4.2 + Math.sin(x / 11) * 1.4) + 0.35 * Math.sin(x / 6 + z / 17);
const drifts = (x, z) => 0.3 + 0.2 * Math.sin(x / 5.5) * Math.sin(z / 7);
const lumps = (x, z) => 0.35 + 0.12 * Math.sin(x / 2.6 + z / 5) * Math.sin(z / 3.1);

// Atoleiros: poças onde a lama é mais funda.
const BOGS = [[20, 32, 9], [42, 48, 10], [22, 70, 11]];
const bog = (x, z) => Math.max(0, ...BOGS.map(([cx, cz, r]) => 1 - (Math.hypot(x - cx, z - cz) / r) ** 2));

export default {
  id: 'terra',
  name: 'Fora de estrada',
  pieces: [
    p.lane({ at: [0, 12], length: 148, width: 12 }),
    p.arrows({ at: [0, 20], count: 2 }),
    p.arrows({ at: [-10, 62], yaw: -90, count: 1 }),
    p.arrows({ at: [10, 62], yaw: 90, count: 1 }),
    p.arrows({ at: [0, 140], count: 3 }),
  ],
  terrains: [
    // Dunas, com uma grande no fundo que pede embalo ou 4x4.
    terrain({ soil: 'sand', at: [-80, 30], size: [60, 110], height: sum(dunes, hill(28, 78, 24, 3.6)), soft: (x, z) => 0.78 + 0.22 * Math.sin(x / 9) * Math.sin(z / 13) }),
    // Neve com um morro no meio.
    terrain({ soil: 'snow', at: [20, 30], size: [60, 110], height: sum(drifts, hill(32, 62, 26, 3.8)), soft: (x, z) => 0.85 + 0.25 * Math.sin(x / 8 + 1) * Math.sin(z / 11) }),
    // Lama: dá para contornar os atoleiros ou encarar.
    terrain({ soil: 'mud', at: [-30, 165], size: [60, 100], height: (x, z) => lumps(x, z) * (1 - 0.8 * bog(x, z)), soft: (x, z) => 0.62 + 0.45 * Math.sqrt(bog(x, z)) }),
  ],
  props: [
    ...[45, 75, 105].flatMap((z) => [p.cone(-8, z), p.cone(8, z)]),
  ],
};
