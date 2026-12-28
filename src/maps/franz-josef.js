// Um pedaço real da Nova Zelândia, 10 × 12 km: o vale e a geleira Franz Josef. Dados e créditos em tools/mapa-real/LEIA-ME.md.
// start: metros a partir do canto noroeste; yaw em graus, 0 é sul e 90 é leste.
const place = (id, name, start) => ({ id, name, pieces: [], props: [], wild: { url: 'mapas/franz-josef/', start } });

export default [
  place('franz-josef', 'Franz Josef: vale do rio', { x: 4237, z: 560, yaw: 0 }),
  place('franz-josef-neve', 'Franz Josef: campo de neve', { x: 8796, z: 8724, yaw: -98 }),
];
