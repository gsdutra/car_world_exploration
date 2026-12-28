// Mapas disponíveis. Para criar outro: um arquivo como test-track.js e uma linha aqui.
// Todo mapa tem o chão infinito quadriculado; a largada é sempre na origem, de frente para +Z.
// Nos mapas de um lugar real (wild), a pessoa escolhe onde começa (start-picker.js).
import testTrack from './test-track.js';
import offroad from './offroad.js';
import franzJosef from './franz-josef.js';
import arosa from './arosa.js';

export const MAPS = [
  testTrack,
  offroad,
  franzJosef,
  arosa,
  { id: 'livre', name: 'Chão livre', pieces: [], props: [] },
];
