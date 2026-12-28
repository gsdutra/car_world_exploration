// Qualidade da imagem. Bonito é o padrão; Leve é para computador mais fraco.
// pixels: pontos da tela por ponto desenhado (telas Retina têm 2); shadow: lado do mapa de sombra;
// texture: lado das texturas do chão; farDetail: relevo miúdo também ao longe;
// trees: até quantos metros as árvores têm galhos e folhas de verdade; plants: quanto mato (1 é tudo).
export const QUALITY = {
  bonito: { name: 'Bonito', pixels: 1.5, shadow: 4096, texture: 1024, farDetail: true, trees: 50, plants: 1 },
  leve: { name: 'Leve', pixels: 1, shadow: 2048, texture: 512, farDetail: false, trees: 25, plants: 0.4 },
};
