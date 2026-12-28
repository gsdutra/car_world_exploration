# Mapa de um lugar real

`gerar.py` transforma dados abertos num mapa do jogo. O que existe hoje em `public/mapas/franz-josef/` é um pedaço de 10 × 12 km da Nova Zelândia, em volta da geleira Franz Josef (de -43,4035, 170,127 até -43,5115, 170,2516).

## De onde vêm os dados

| O quê | Fonte | Licença |
| --- | --- | --- |
| Relevo a laser, 1 m | LINZ, [nz-elevation](https://registry.opendata.aws/nz-elevation/), `west-coast/west-coast_2020-2022/dem_1m/2193/` | CC BY 4.0 |
| Cor, satélite de 10 m | LINZ, com imagens Sentinel-2, [nz-imagery](https://registry.opendata.aws/nz-imagery/), `new-zealand/new-zealand_2024-2025_10m/rgb/2193/` | CC BY 4.0 |
| Estradas, trilhas, rios, lagos | [OpenStreetMap](https://www.openstreetmap.org/copyright), pela Overpass API | ODbL |
| Mata, neve, pasto | [ESA WorldCover 2021](https://esa-worldcover.org/), `ESA_WorldCover_10m_2021_v200_S45E168_Map.tif` | CC BY 4.0 |
| Relevo do horizonte | [Terrain Tiles](https://registry.opendata.aws/terrain-tiles/), formato terrarium, zoom 11 e 13 | ver a página |

Os créditos precisam continuar aparecendo no jogo. O Google Earth não entra: os termos dele não permitem extrair o relevo.

## Gerar de novo

A pasta de dados precisa ter:

- `dem/*.tiff`: as folhas do laser que cobrem a área (hoje: BW15 0505, BW16 0501 e 0502, BX15 0105 e 0205, BX16 0101, 0102, 0201 e 0202);
- `sat/BW15.tiff`, `BW16.tiff`, `BX15.tiff`, `BX16.tiff`;
- `osm.json`: resposta da Overpass com `out body geom`;
- `worldcover.tif`;
- `z11/x_y.png` e `z13/x_y.png`: os quadrados do Terrain Tiles.

```bash
python gerar.py <pasta com os dados> ../../public/mapas/franz-josef
```

Precisa de `numpy`, `scipy`, `pillow`, `tifffile` e `imagecodecs`, e leva uns dois minutos.

Para outro lugar da Nova Zelândia, troque `E0`, `N0`, `NX` e `NZ` no começo do arquivo e as folhas de satélite em `satelite()`. Para outro país, troque também as fontes do relevo e da cor, e a conversão de coordenadas (`nztm`).

## Formato

- `mapa.json`: tamanho da grade.
- `guia.json`: estradas, trilhas e água em linhas, para o minimapa. `--so-minimapa` no fim do comando gera só ele, em segundos.
- `estradas.json`: a linha do meio de cada estrada, em decímetros a partir do canto noroeste, com meia largura (`half`, em metros) e pintura (`paint`: 0 nenhuma, 1 e 2 com faixas, 3 de terra; as faixas em si são desenhadas em `src/road.js`). `--so-estradas` gera só ele.
- `{i}_{j}.bin`: pedaço de 512 m (i para leste, j para sul), com altura a cada 2 m, tipo de chão e profundidade da água. Comprimido com gzip; quem lê é `src/wild.js`.
- `{i}_{j}.webp`: a cor do mesmo pedaço.
- `longe.*`: o mapa inteiro a cada 32 m. `fora.*`: 15 km de horizonte em volta, a cada 125 m.
