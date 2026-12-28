# Jogo de carros

V0: escolha um carro e dirija num chão branco quadriculado. Vite, Three.js e física Rapier.

```bash
npm install
npm run dev
npm test
npm run build
```

## Adicionar carros

O formato é GLB (glTF binário), com ou sem compressão Draco, Meshopt ou KTX2.

- Para todo mundo: coloque o arquivo em `cars/` (ver `cars/LEIA-ME.md`).
- Só no seu navegador: arraste o arquivo para a garagem.

FBX, OBJ e .blend precisam ser convertidos: abra no Blender e exporte como glTF Binary (.glb).

## Mapas

Cada mapa é um arquivo em `src/maps/` com uma lista de peças (`loop`, `kicker`, `bankedTurn`…) e de objetos soltos. Para criar outro, copie `test-track.js`, mude as peças e inclua em `src/maps/index.js`. As peças disponíveis estão em `src/maps/pieces.js`; `npm test` dirige todos os carros pela pista de testes.

### Terrenos que cedem

Um mapa também pode ter `terrains`: áreas de areia, neve ou lama criadas com `terrain({ soil, at, size, height, soft })` (veja `src/maps/offroad.js`, no máximo 4 por mapa). `soft` diz o quanto é mole: 0 é firme, 1 é normal, acima disso é atoleiro. Cada roda afunda pelo peso e pela largura do pneu, cava quando patina e deixa um sulco que fica no chão até voltar para a garagem. O comportamento de cada solo está em `SOILS`, em `src/soil.js`.

Tração: `T` passa por traseira, dianteira, 4x4 e 4x4 reduzida (só abaixo de 40 km/h); `B` liga o bloqueio dos diferenciais. `G` liga o hiperglue: o carro gruda em qualquer parede ou teto.

### Mapa de um lugar real

"Franz Josef" é um pedaço de 10 × 12 km da Nova Zelândia, com relevo a laser e estradas, trilhas, rios, mata, neve e gelo nos lugares certos. As árvores são sorteadas dentro da mata que existe lá. O mapa chega em pedaços de 512 m conforme o carro anda (33 MB no total, mas só baixa o que está perto).

As texturas do chão e das casas, os dois céus e as fotos das plantas (`public/texturas/`) são do [Poly Haven](https://polyhaven.com), de uso livre (CC0). `tools/texturas/gerar.py` prepara o chão, as casas e os céus e diz quais são os originais; as plantas estão em `tools/vegetacao/LEIA-ME.md`.

Matinho, samambaias, pedras e poças não estão no mapa: são sorteados na hora pelo tipo de chão, sempre nos mesmos lugares. O traçado das estradas é o real (`estradas.json`); a pintura é inventada.

"Arosa" é um pedaço de 15 × 12 km dos Alpes suíços no inverno (45 MB, também em pedaços). As cerca de 5 mil casas estão no lugar, no tamanho e na direção das de verdade; o estilo de cada uma é sorteado. Pontes viraram aterros e túneis viraram cortes abertos, porque o relevo é uma superfície só.

Antes de dirigir, a pessoa escolhe no mapa onde começar. Perto de uma estrada, o carro larga em cima dela; se o ponto cair num rio, numa casa ou num penhasco, larga no lugar bom mais próximo. Os lugares sugeridos ficam em `places`, em `src/maps/franz-josef.js` e `src/maps/arosa.js`. Aderência e maciez de cada tipo de chão estão em `KINDS`, em `src/wild.js`. Para criar um mapa a partir de coordenadas, siga o passo a passo de `tools/mapa-real/LEIA-ME.md`, que também diz de onde vêm os dados e os créditos.

## Código

- `src/car-model.js`: ajusta orientação, escala e posição do modelo e separa as rodas.
- `src/physics.js`: mundo e veículo. Não depende do Three.js.
- `src/glue.js`: hiperglue (tecla G): o carro gruda em paredes e tetos.
- `src/tyres.js`: força dos pneus, com motor, freio e diferenciais resolvidos juntos.
- `src/soil.js`: areia, neve e lama: quanto a roda afunda, cava e fica presa.
- `src/terrain-view.js`, `src/spray.js`: desenham os sulcos e o que as rodas jogam para trás.
- `src/wild.js`: dados do mapa real: pedaços, altura, tipo de chão, água e árvores. `src/wild-ground.js` põe isso na física e `src/wild-view.js` desenha.
- `src/specs.js`, `src/spec-panel.js`: especificações de cada carro (unidades, limites, padrões) e os campos no painel.
- `src/audio.js`, `src/engine-synth.js`, `src/drivetrain.js`: som do motor gerado na hora, pneus, vento e rotação.
- `src/library.js`: de onde vêm os carros e como são carregados.
- `src/ground.js`: o chão do mapa real: texturas, pedra nos barrancos e sombra nos cantos. `src/air.js`: os horários (dia e fim de tarde, tecla H): céu, sol, cor da luz e névoa.
- `src/house-plan.js`, `src/houses.js`: as casas de um mapa real: o que é sorteado e o desenho, com versão simples para longe.
- `src/trees.js`: as árvores de cada lugar, com versão simples para longe. `src/undergrowth.js`: matinho e pedras em volta do carro. `src/plants.js`: o que os dois dividem (fotos, vento, material).
- `src/water.js`: rio e reflexo do céu. As poças são calculadas em `src/wild.js` e pintadas em `src/ground.js`.
- `src/road.js`: asfalto, beirada e faixas.
- `src/steps.js`: contas longas divididas entre vários quadros, para o jogo não engasgar quando chega um pedaço novo do mapa.
- `src/quality.js`: o que muda entre os gráficos Leve e Bonito. No mapa real, `src/stage.js` ainda baixa a nitidez sozinho se o computador não der conta.
- `src/map-view.js`: desenha o mapa escolhido.
- `src/start-picker.js`: a tela de escolher onde começar num mapa real.
- `src/minimap.js`: o minimapa (tecla N aproxima). `src/map-sketch.js`: o desenho do mapa visto de cima, usado nos dois.
- `src/stage.js`: cenário, luz e câmeras.
- `src/mouse-look.js`: olhar em volta do carro com o mouse (tecla C).
- `src/placeholders.js`: os três carros provisórios.

## Vercel

A Vercel reconhece o Vite sozinha: build `npm run build`, saída `dist`.
