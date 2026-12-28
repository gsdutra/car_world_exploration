// Um pedaço real da Nova Zelândia, 10 × 12 km: o vale e a geleira Franz Josef. Dados e créditos em tools/mapa-real/LEIA-ME.md.
// places: lugares sugeridos na hora de escolher a largada; o primeiro já vem marcado. x e z em metros a partir do canto noroeste; yaw em graus, 0 é sul e 90 é leste.
const credits = [
  ['LINZ', 'https://www.linz.govt.nz/', 'CC BY 4.0'],
  ['© OpenStreetMap', 'https://www.openstreetmap.org/copyright'],
  ['ESA WorldCover', 'https://esa-worldcover.org/', 'CC BY 4.0'],
  ['Terrain Tiles', 'https://registry.opendata.aws/terrain-tiles/'],
];
const places = [
  { name: 'Vale do rio', x: 4237, z: 560, yaw: 0 },
  { name: 'Campo de neve', x: 8796, z: 8724, yaw: -98 },
];

export default { id: 'franz-josef', name: 'Franz Josef', pieces: [], props: [], wild: { url: 'mapas/franz-josef/', places, credits } };
