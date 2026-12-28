# Carros do jogo

Coloque aqui os arquivos `.glb`. Cada um vira um carro na garagem, para todos os jogadores, no próximo deploy.

O nome do arquivo vira o nome do carro: `fusca-1968.glb` aparece como "Fusca 1968".

## Ajustes (opcional)

Crie um `.json` com o mesmo nome do `.glb`. Todos os campos são opcionais:

```json
{
  "name": "Fusca 1968",
  "credit": "\"VW Beetle\", por Fulano, CC-BY-4.0",
  "link": "https://…",
  "yaw": 0,
  "pitch": 0,
  "length": 4.08,
  "lift": 0,
  "tuning": { "mass": 820, "power": 38, "drive": "rwd", "grip": 0.9,
    "engine": { "cylinders": 4, "character": "boxer", "idle": 800, "redline": 4600, "gears": 4 } }
}
```

- `credit` e `link`: autoria exibida na garagem. Modelos do Sketchfab já trazem isso dentro do arquivo.
- `yaw` e `pitch`: giros de 90° (0 a 3). Use `"yaw": 2` se o carro andar de costas.
- `length`: comprimento real em metros. A escala inteira segue esse valor.
- `lift`: sobe ou desce o modelo, em metros.
- `tuning`: especificações físicas (tabela abaixo). O que faltar usa o padrão.

No jogo, "Ajustar modelo" e depois "Copiar ajuste" gera esse JSON completo, com as especificações que você mudou.

| Campo | O que é | Unidade | Padrão |
|---|---|---|---|
| `power` | potência | kW (1 cv = 0,7355 kW) | 130 |
| `drive` | tração | `fwd`, `rwd` ou `awd` | `rwd` |
| `launch` | aceleração máxima em baixa velocidade | g | 0.71 |
| `engineBrake` | desaceleração sem pisar em nada | g | 0.05 |
| `reverse` | velocidade máxima em ré | km/h | 40 |
| `mass` | peso | kg | 1350 |
| `balance` | peso sobre o eixo dianteiro | % | 50 |
| `cgHeight` | altura do centro de gravidade | m | pela altura do carro |
| `grip` | aderência dos pneus | coeficiente | 1.1 |
| `rearGrip` | aderência traseira em relação à dianteira | % | 108 |
| `rolling` | resistência ao rolar | % do peso | 1.2 |
| `brake` | desaceleração máxima do freio | g | 0.97 |
| `brakeBias` | parte do freio na frente | % | 64 |
| `handbrake` | força do freio de mão | g | 0.68 |
| `stiffness` | rigidez da suspensão | Hz | 1.95 |
| `damping` | amortecimento | % | 100 |
| `travel` | curso da suspensão | m | 0.2 |
| `steerAngle` | ângulo máximo das rodas | graus | 34 |
| `steerRate` | rapidez do volante | graus/s | 125 |
| `dragArea` | arrasto: Cx × área frontal | m² | 0.69 |
| `engine` | som: `cylinders`, `character` (`inline`, `boxer`, `v8`), `idle`, `redline`, `gears` | | |

Por enquanto as marchas só mudam o som. Os limites de cada campo estão em `src/specs.js`.

## Pasta `local/`: carros que não podem ser publicados

Os carros em `cars/local/` aparecem só com `npm run dev`. Ficam fora do deploy e do git.

Use para modelos com a licença "Standard" do Sketchfab (inclusive "Free Standard"): ela permite usar o modelo, mas não deixar o arquivo acessível para outros baixarem, o que acontece num jogo web. Modelos CC podem ir direto em `cars/`.

## Reduzir arquivos pesados

Acima de uns 10 MB, vale diminuir as texturas:

```bash
npx @gltf-transform/cli resize original.glb menor.glb --width 2048 --height 2048
npx @gltf-transform/cli webp menor.glb cars/nome.glb --quality 88
```

## Modelos incluídos no deploy

Todos em CC-BY-4.0, que permite uso comercial com crédito ao autor.

| Arquivo | Modelo original | Autor | Alterações |
|---|---|---|---|
| `car-concept.glb` | [Car Concept](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/CarConcept) | Eric Chadwick / Darmstadt Graphics Group | texturas reduzidas |
| `cesium-milk-truck.glb` | [Cesium Milk Truck](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/CesiumMilkTruck) | Cesium | nenhuma |
| `chevrolet-c10.glb` | [Chevrolet C10 Pickup 1963](https://sketchfab.com/models/679354c151984747bb74310ec5af8995) | ROH3D (tedpermana) | texturas reduzidas |
| `fiat-punto-gt.glb` | [1995 Fiat Punto GT](https://sketchfab.com/models/48db6facb4b64e99b60f36b8c01185e1) | Lionsharp Studios (Karol Miklas) | texturas reduzidas |
| `mercedes-300-sl.glb` | [Mercedes-Benz 300 SL Gullwing](https://sketchfab.com/models/505241c829c540a4921533000736904e) | Lexyc16 | nenhuma |
| `porsche-911-turbo.glb` | [Porsche 911 (930) Turbo 1975](https://sketchfab.com/models/de1ffd344c41481892511f7fd332c136) | Lexyc16 | nenhuma |
| `vw-fusca.glb` | [VW Fusca / Beetle](https://sketchfab.com/models/2c7d8fc79824428b97ce5f56629d0ed1) | cacatua | texturas reduzidas |

O Porsche e o Mercedes têm o selo NoAI: não podem ser usados para treinar nem alimentar IA generativa.
