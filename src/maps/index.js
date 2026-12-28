// Mapas disponíveis. Para criar outro: um arquivo como test-track.js e uma linha aqui.
// Todo mapa tem o chão infinito quadriculado; a largada é sempre na origem, de frente para +Z.
import testTrack from './test-track.js';
import offroad from './offroad.js';
import franzJosef from './franz-josef.js';

export const MAPS = [
  testTrack,
  offroad,
  ...franzJosef,
  { id: 'livre', name: 'Chão livre', pieces: [], props: [] },
];
