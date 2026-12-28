// Pista de testes: um circuito com loop, curvas inclinadas e salto, e um parque de obstáculos à direita.
import * as p from './pieces.js';

const IN = 0; // faixa de ida, em linha com a largada
const OUT = 9.5; // onde o loop grande devolve o carro
const BACK = 76; // faixa de volta
const BIG = { length: 74, width: 8.3, shift: OUT - IN };
const SMALL = { length: 66, width: 8.3, shift: OUT - IN };

export default {
  id: 'pista',
  name: 'Pista de testes',
  pieces: [
    // Ida: reta e loop grande.
    p.lane({ at: [IN, 12], length: 113, width: 8.3 }),
    p.arrows({ at: [IN, 100], count: 4 }),
    p.loop({ at: [IN, 125], ...BIG }),
    // Curva inclinada para a faixa de volta.
    p.arrows({ at: [OUT, 205] }),
    p.bankedTurn({ at: [OUT, 245], radius: (BACK - OUT) / 2, width: 16, height: 7 }),
    // Volta: salto com vão e loop pequeno.
    p.arrows({ at: [BACK, 205], yaw: 180 }),
    p.kicker({ at: [BACK, 180], yaw: 180, width: 8, length: 13, height: 2.2 }),
    p.landing({ at: [BACK, 157], yaw: 180, width: 10, length: 18, height: 2.2 }),
    p.arrows({ at: [BACK, 95], yaw: 180 }),
    p.loop({ at: [BACK, 70], yaw: 180, side: -1, ...SMALL }),
    p.bankedTurn({ at: [BACK + SMALL.shift, -35], yaw: 180, radius: (BACK + SMALL.shift - IN) / 2, width: 16, height: 7 }),

    // Parque: três rampas de salto, da menor para a maior.
    p.arrows({ at: [-22, 30], count: 2 }),
    p.kicker({ at: [-22, 45], width: 6, length: 7, height: 0.8 }),
    p.arrows({ at: [-34, 30], count: 2 }),
    p.kicker({ at: [-34, 45], width: 6, length: 9, height: 1.5 }),
    p.arrows({ at: [-46, 30], count: 2 }),
    p.kicker({ at: [-46, 45], width: 6, length: 12, height: 2.6 }),
    // Mesa: sobe, anda em cima e desce.
    p.tabletop({ at: [-34, 125], width: 12, ramp: 14, flat: 14, height: 2.4 }),
    // Lombadas inteiras e depois alternadas, uma roda de cada vez.
    ...[0, 1, 2, 3].map((i) => p.bump({ at: [-62, 45 + i * 8], width: 7 })),
    ...[0, 1, 2, 3, 4, 5, 6, 7].map((i) => p.bump({ at: [-62 + (i % 2 ? 1.75 : -1.75), 82 + i * 3], width: 3.4, length: 2.6, height: 0.12 })),
    // Half-pipe.
    p.quarterPipe({ at: [-84, 80], yaw: 90, width: 70, radius: 6 }),
    p.quarterPipe({ at: [-94, 80], yaw: -90, width: 70, radius: 6 }),
  ],
  props: [
    ...[0, 1, 2, 3, 4, 5, 6, 7].map((i) => p.cone(-22 + (i % 2 ? 1 : -1), 90 + i * 11)),
    ...p.crateStack({ at: [-46, 100], base: 5 }),
    ...p.crateStack({ at: [-62, 130], base: 3 }),
  ],
};
