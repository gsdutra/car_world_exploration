# Fotos das plantas

`public/texturas/plantas.webp` tem 16 fotos (4 × 4) de galhos, samambaias e matos, tiradas de modelos 3D do [Poly Haven](https://polyhaven.com) (CC0). O jogo monta as árvores e o matinho com elas; os lugares de cada foto estão em `PHOTO`, em `src/plants.js`.

Só é preciso refazer para trocar alguma planta:

1. Baixe para `orig/<modelo>/`, nesta pasta, o glTF de 1K e o mapa de transparência (`Alpha.png`; no `fir_sapling`, `twigs_alpha.png`) de: `searsia_lucida`, `searsia_burchellii`, `fir_sapling`, `shrub_04`, `fern_02`, `grass_medium_01`, `weed_plant_02` e `nettle_plant`. A casca é a cor de `bark_brown_02`, em `orig/casca.jpg`.
2. Rode `python servidor.py` e abra `http://127.0.0.1:5191/fotografar.html`.
3. No console do navegador:

```js
const S = shoot;
await Promise.all([
  S([0, 0], 'searsia_lucida', 'lucida_d_', { count: 2 }), S([1, 0], 'searsia_lucida', 'lucida_e_', { count: 2 }),
  S([2, 0], 'searsia_lucida', 'lucida_b_', { count: 2 }), S([3, 0], 'fir_sapling', 'sapling_c', { bright: 1.2 }),
  S([0, 1], 'searsia_burchellii', '_small', { bright: 1.2 }), S([1, 1], 'searsia_burchellii', '_medium', { bright: 1.2 }),
  S([2, 1], 'searsia_burchellii', '_medium', { bright: 1.2, from: 'top' }), S([3, 1], 'shrub_04', 'shrub_04', { count: 3, spread: 0.12 }),
  S([1, 2], 'fern_02', 'fern_02_b', { from: 'top' }), S([2, 2], 'fern_02', 'fern_02_b'),
  S([0, 3], 'grass_medium_01', 'tall_', { count: 4, spread: 0.12 }), S([1, 3], 'grass_medium_01', '_a_', { count: 2, spread: 0.08 }),
  S([2, 3], 'weed_plant_02', '_a_', { pose: [0.6, 0, 0] }), S([3, 3], 'nettle_plant', 'tall_', { count: 3, spread: 0.06 }),
]);
await flat([0, 2], '/orig/fern_02/textures/fern_02_diff_1k.jpg', '/orig/fern_02/Alpha.png', [0.31, 0.02, 0.14, 0.75], 1.1);
await flat([3, 2], '/orig/casca.jpg', null, [0, 0, 1, 1]);
await save('atlas.png');
```

4. `python juntar.py saida/atlas.png` (precisa de `numpy`, `scipy` e `pillow`).
