# Mapa de um lugar real

`gerar.py` transforma dados abertos num mapa do jogo. Hoje existem dois, e o que muda de um para o outro está em `lugares.py`:

- `franz-josef`: 10 × 12 km da Nova Zelândia, em volta da geleira Franz Josef (de -43,4035, 170,127 até -43,5115, 170,2516).
- `arosa`: 15 × 12 km dos Alpes suíços (de 46,8386, 9,5482 até 46,7288, 9,7493), no inverno e com as casas dos vilarejos.

## De onde vêm os dados

Franz Josef:

| O quê | Fonte | Licença |
| --- | --- | --- |
| Relevo a laser, 1 m | LINZ, [nz-elevation](https://registry.opendata.aws/nz-elevation/), `west-coast/west-coast_2020-2022/dem_1m/2193/` | CC BY 4.0 |
| Cor, satélite de 10 m | LINZ, com imagens Sentinel-2, [nz-imagery](https://registry.opendata.aws/nz-imagery/), `new-zealand/new-zealand_2024-2025_10m/rgb/2193/` | CC BY 4.0 |
| Estradas, trilhas, rios, lagos | [OpenStreetMap](https://www.openstreetmap.org/copyright), pela Overpass API | ODbL |
| Mata, neve, pasto | [ESA WorldCover 2021](https://esa-worldcover.org/), `ESA_WorldCover_10m_2021_v200_S45E168_Map.tif` | CC BY 4.0 |
| Relevo do horizonte | [Terrain Tiles](https://registry.opendata.aws/terrain-tiles/), formato terrarium, zoom 11 e 13 | ver a página |

Arosa:

| O quê | Fonte | Licença |
| --- | --- | --- |
| Relevo a laser, 2 m | swisstopo, [swissALTI3D](https://www.swisstopo.admin.ch/en/height-model-swissalti3d) | uso livre, citando a fonte |
| Foto aérea, 2 m | swisstopo, [SWISSIMAGE](https://www.swisstopo.admin.ch/en/orthoimage-swissimage-10) | uso livre, citando a fonte |
| Estradas, água e contorno das casas | OpenStreetMap, pela Overpass API | ODbL |
| Mata, neve, pasto | ESA WorldCover 2021, `ESA_WorldCover_10m_2021_v200_N45E009_Map.tif` | CC BY 4.0 |
| Relevo do horizonte | Terrain Tiles, zoom 11 | ver a página |

Os créditos precisam continuar aparecendo no jogo. O Google Earth não entra: os termos dele não permitem extrair o relevo.

## Criar um mapa novo a partir de coordenadas

O pedido costuma vir como dois cantos: latitude e longitude do noroeste e do sudeste. Os mapas que existem não mudam: cada lugar ganha uma pasta própria em `public/mapas/`, e os testes usam a de `franz-josef`.

### 1. Conferir o recorte antes de baixar tudo

- Tamanho de referência: 10 × 12 km dá 33 MB no jogo, uns 770 MB de dados baixados e 480 pedaços. Área maior cresce na mesma proporção; se o pedido passar muito disso, combine um recorte.
- Veja se o laser cobre a área (`capture-area.geojson`, na pasta do relevo). Onde falta, o gerador completa com o Terrain Tiles, que é bem mais liso.
- Veja no OpenStreetMap se há estrada. Sem ela não há onde largar nem o que pintar.
- Mostre o recorte num mapa para quem pediu, antes de gerar.

### 2. Baixar os dados

Baixe numa pasta temporária, fora do projeto. Ela precisa ficar assim:

| Arquivo | O que é |
| --- | --- |
| `dem/` | folhas do laser que cobrem a área |
| `sat/` ou `cor/` | folhas da foto. O nome da pasta e a folga dependem do lugar (`cor()`, em `lugares.py`) |
| `osm.json` | resposta da Overpass |
| `worldcover.tif` | o quadrado de 3° da área |
| `z13/x_y.png` | Terrain Tiles da área, só se faltar laser em algum canto |
| `z11/x_y.png` | Terrain Tiles da área com 15 km de folga |

Endereços (Nova Zelândia):

```
https://nz-elevation.s3-ap-southeast-2.amazonaws.com/<região>/<levantamento>/dem_1m/2193/<folha>_10000_<quadro>.tiff
https://nz-imagery.s3-ap-southeast-2.amazonaws.com/new-zealand/new-zealand_2024-2025_10m/rgb/2193/<folha>.tiff
https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_<quadrado>_Map.tif
https://s3.amazonaws.com/elevation-tiles-prod/terrarium/<zoom>/<x>/<y>.png
```

Para ver as regiões e os levantamentos, liste o balde: `https://nz-elevation.s3-ap-southeast-2.amazonaws.com/?list-type=2&delimiter=/&prefix=west-coast/`. O levantamento muda de região para região. `collection.json`, na mesma pasta, traz a licença.

Nome da folha, com `E` e `N` em metros na grade NZTM (função `nztm` do `gerar.py`):

- linha `r = floor((6234000 - N) / 36000)`, coluna `c = floor((E - 988000) / 24000)`;
- as letras seguem o alfabeto sem I e sem O, começando em `AS` na linha 0 (`AZ` é a 7, `BA` a 8, `BX` a 29); a folha é letras mais coluna com dois dígitos, como `BX15`;
- o canto noroeste da folha é `N = 6234000 - 36000 r`, `E = 988000 + 24000 c`;
- o quadro do laser são duas contas de dois dígitos a partir desse canto: `floor(metros para o sul / 7200) + 1` e `floor(metros para leste / 4800) + 1`, como `0205`.

Suíça: a lista de quadros de 1 km sai da API da swisstopo, paginada (siga o link `next`), com uma folga pequena no `bbox` (oeste, sul, leste, norte):

```
https://data.geo.admin.ch/api/stac/v0.9/collections/ch.swisstopo.swissalti3d/items?bbox=9.54,46.72,9.76,46.85&limit=100
https://data.geo.admin.ch/api/stac/v0.9/collections/ch.swisstopo.swissimage-dop10/items?bbox=9.54,46.72,9.76,46.85&limit=100
```

Cada quadro aparece uma vez por ano de medição: pegue o mais novo e o arquivo de 2 m (`_2_2056`). Salve como `dem/<leste>-<norte>.tif` e `cor/<leste>-<norte>.tif`, em km, como no nome do quadro: `2760-1186.tif`. Os dois juntos dão uns 530 MB.

O quadrado do WorldCover leva o canto **sudoeste**, em múltiplos de 3°: `S45E168` cobre de -45 a -42 e de 168 a 171.

Terrain Tiles, com `n = 2^zoom`: `x = floor((lon + 180) / 360 * n)` e `y = floor((1 - asinh(tan(lat)) / pi) / 2 * n)`, com `lat` em radianos.

OpenStreetMap (`bbox` é sul, oeste, norte, leste; use uma folga pequena):

```bash
cat > osm.txt <<'FIM'
[out:json][timeout:90][bbox:-43.52,170.11,-43.39,170.27];
(way[highway];way[waterway];way[natural~"^(water|wood|glacier|scrub|wetland|beach|shingle|scree|bare_rock|sand|grassland)$"];relation[natural~"^(water|wood|glacier|scrub|wetland|shingle|scree|bare_rock)$"];way[landuse];relation[landuse];way[aeroway=runway];node[place];node[natural=peak];node[tourism=alpine_hut];);
out body geom;
FIM
curl -A "map-import-script/1.0" -o osm.json --data-urlencode "data@osm.txt" https://overpass-api.de/api/interpreter
```

Se o mapa tiver casas, inclua `way[building];relation[building];` na lista.

As folhas do laser são grandes e o download pode cair no meio: compare o tamanho de cada arquivo com o `content-length` antes de gerar.

### 3. Descrever o lugar

Escreva uma classe em `lugares.py` e inclua em `LUGARES`. O começo do arquivo explica cada campo. O que dá mais trabalho:

- `metros()`: latitude e longitude para a grade oficial do país. O caminho de volta é ajustado sozinho, dentro de `FAIXA`. Confira um ponto conhecido: um erro aqui desalinha estrada e relevo.
- `relevo()` e `cor()`: como ler as folhas daquele país. Procure laser aberto; sem ele, o Terrain Tiles serve para o mundo todo, mas costuma ter uns 30 m de detalhe real, e barrancos e valetas somem. Na foto, confira se a licença deixa redistribuir.
- `WC`: canto **noroeste** do quadrado do WorldCover, embora o nome do arquivo use o sudoeste (`N45E009` começa em 48, 9).
- `INVERNO`: cobre tudo de neve. Funda no alto, firme perto de casas e ruas, batida nas estradas de terra, lagos congelados, e ruas principais limpas. Também gera as casas (`casas.json`).
- `FLORA`: as árvores. As opções estão em `FLORA`, em `src/wild.js`, e os modelos em `SPECIES`, em `src/trees.js`.

O relevo a laser não tem pontes nem túneis. Com `INVERNO`, o gerador nivela o caminho: ponte vira aterro e túnel vira corte aberto na montanha. O terminal mostra quanto mexeu em cada um.

As estradas são niveladas em qualquer mapa (`obra()`, no `gerar.py`): a linha do OpenStreetMap vira curva, a altura é alisada só ao longo do caminho, e a pista fica plana de um lado ao outro, com barranco depois do acostamento. O terminal mostra o maior corte.

### 4. Gerar

```bash
python3 -m venv venv && ./venv/bin/pip install numpy scipy pillow tifffile imagecodecs
./venv/bin/python gerar.py <pasta dos dados> <pasta temporária>/saida/nome-do-lugar --lugar nome-do-lugar
```

Leva um ou dois minutos. **Não gere direto em `public/mapas/`**: além do mapa, ele grava `chao.png`, `cor.png`, `satelite.png` e `grade.npz` na pasta de cima, e tudo que está em `public/` vai para o ar. Confira por eles:

- `chao.png`: cada cor é um tipo de chão. Rio, mata e estrada estão no lugar? Ficaram alinhados com `cor.png`?
- no terminal: `sem laser` perto de 0% e altura mínima e máxima que façam sentido.

Depois copie só a pasta `nome-do-lugar` para `public/mapas/`.

### 5. Pôr no jogo

1. Copie `src/maps/franz-josef.js` com outro nome e troque `url`, `id`, `name` e `places`, os lugares sugeridos na tela de escolher onde começar. O primeiro já vem marcado. `x` e `z` são metros a partir do canto noroeste; `yaw` em graus, 0 é sul e 90 é leste.
2. Para achar um bom lugar, pegue um ponto de `estradas.json` (está em decímetros: divida por 10) e a direção até o ponto seguinte.
3. Inclua o arquivo em `src/maps/index.js`.
4. Créditos: a lista `credits`, no mesmo arquivo, aparece na garagem quando o mapa está escolhido. Ponha todas as fontes do lugar.

### 6. Conferir

- `npm test`: todos os carros largam em todos os lugares sugeridos, então um ponto torto ou dentro de uma casa aparece aqui. Um dos testes também larga em pontos espalhados pelo mapa. Para testar mais do lugar novo, `files('nome-do-lugar')`, de `tools/wild-files.js`, abre o mapa no Node, como em `tools/wild.test.js`.
- No jogo: largada na estrada, faixas alinhadas com o asfalto, rio no fundo do vale, minimapa certo e horizonte sem degrau.

## Gerar o Franz Josef de novo

Folhas do laser: BW15 0505, BW16 0501 e 0502, BX15 0105 e 0205, BX16 0101, 0102, 0201 e 0202. Satélite: `BW15`, `BW16`, `BX15` e `BX16`. Sem `--lugar`, o `gerar.py` faz ele.

## Formato

- `mapa.json`: tamanho da grade. `winter`, `houses` e `flora` ligam a neve, as casas e o tipo de mata.
- `casas.json`: uma lista só, com nove números por casa: x, z, largura e comprimento (decímetros), direção da frente (graus), tipo (0 galpão, 1 casa, 2 prédio, 3 igreja), andares (0 se não se sabe) e o ponto mais baixo e o mais alto do chão embaixo dela (decímetros acima do mar). O resto da casa é sorteado em `src/house-plan.js` e desenhado em `src/houses.js`.
- `guia.json`: estradas, trilhas e água em linhas, para o minimapa. `--so-minimapa` no fim do comando gera só ele, em segundos.
- `estradas.json`: a linha do meio de cada estrada, em decímetros a partir do canto noroeste, com meia largura (`half`, em metros) e pintura (`paint`: 0 rua de vila, 1 e 2 estrada principal, 3 de terra; as faixas são desenhadas em `src/road.js`, também nas ruas de vila com mais de 5 m de largura). `--so-estradas` gera só ele.
- `{i}_{j}.bin`: pedaço de 512 m (i para leste, j para sul), com altura a cada 2 m, tipo de chão e profundidade da água. Comprimido com gzip; quem lê é `src/wild.js`.
- `{i}_{j}.webp`: a cor do mesmo pedaço.
- `longe.*`: o mapa inteiro a cada 32 m. `fora.*`: 15 km de horizonte em volta, a cada 125 m.
