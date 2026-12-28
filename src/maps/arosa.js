// Um pedaço real dos Alpes suíços no inverno, 15 × 12 km: Arosa e os vilarejos em volta. Dados e créditos em tools/mapa-real/LEIA-ME.md.
// places: lugares sugeridos na hora de escolher a largada; o primeiro já vem marcado. x e z em metros a partir do canto noroeste; yaw em graus, 0 é sul e 90 é leste.
const credits = [
  ['swisstopo', 'https://www.swisstopo.admin.ch/'],
  ['© OpenStreetMap', 'https://www.openstreetmap.org/copyright'],
  ['ESA WorldCover', 'https://esa-worldcover.org/', 'CC BY 4.0'],
  ['Terrain Tiles', 'https://registry.opendata.aws/terrain-tiles/'],
];
const places = [
  { name: 'Vila na neve', x: 10508, z: 6581, yaw: 55 },
  { name: 'Estrada da serra', x: 9349, z: 899, yaw: 139 },
  { name: 'Alto da montanha', x: 4055, z: 11105, yaw: 88 },
];

export default { id: 'arosa', name: 'Arosa', pieces: [], props: [], wild: { url: 'mapas/arosa/', places, credits } };
