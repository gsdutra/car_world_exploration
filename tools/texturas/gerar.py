"""Prepara as texturas do chão e das casas e os céus do mapa real, a partir dos originais do Poly Haven (CC0).

Uso: python gerar.py <pasta com os originais> [nomes]   (com nomes, refaz só eles: "asfalto tabua ceu-tarde")
Precisa de numpy, scipy e Pillow com AVIF.
Originais, em 1k: <nome>_Diffuse.jpg, <nome>_nor_gl.*, <nome>_Displacement.*; e, em 4k, os dois céus: ceu.hdr e
kloppenheim_06_puresky.hdr.
"""
import glob, sys
from pathlib import Path
import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter, zoom

SRC = Path(sys.argv[1])
OUT = Path(__file__).resolve().parents[2] / 'public' / 'texturas'
# A ordem é a das camadas em src/ground.js.
LAYERS = [('grama', 'leafy_grass'), ('mata', 'forrest_ground_01'), ('terra', 'rocky_trail'), ('cascalho', 'ganges_river_pebbles'),
          ('pedra', 'rock_face_03'), ('neve', 'snow_02'), ('gelo', 'rock_boulder_dry'), ('asfalto', 'asphalt_pit_lane')]
# Paredes das casas, na ordem de LAYERS em src/houses.js.
HOUSES = [('tabua', 'weathered_brown_planks'), ('reboco', 'white_stucco'), ('alvenaria', 'castle_wall_slates')]
SIZE = 1024
MEAN = 0.22  # brilho médio de toda textura: no jogo, textura / MEAN multiplica a cor da foto de satélite

to_linear = lambda c: np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)
to_srgb = lambda c: np.where(c <= 0.0031308, c * 12.92, 1.055 * np.clip(c, 0, None) ** (1 / 2.4) - 0.055)


def read(name, kind):
    im = Image.open(glob.glob(str(SRC / f'{name}_{kind}.*'))[0])
    a = np.asarray(im).astype(np.float32) / (65535 if im.mode.startswith('I') else 255)
    return a[..., None] if a.ndim == 2 else a[..., :3]


def save(a, name, quality, **more):
    Image.fromarray(np.round(np.clip(a, 0, 1) * 255).astype(np.uint8)).save(OUT / f'{name}.avif', quality=quality, **more)
    print(name, (OUT / f'{name}.avif').stat().st_size // 1024, 'KB')


def smaller(a, size):
    n = len(a) // size
    return a.reshape(size, n, size, n, -1).mean((1, 3))


def surfaces(layers, size=SIZE):
    for out, name in layers:
        if not wanted(out): continue
        c = to_linear(read(name, 'Diffuse'))
        # Tira manchas largas, que denunciariam a repetição, e iguala o brilho médio de cada cor.
        wide = np.stack([gaussian_filter(c[..., k], SIZE / 9, mode='wrap') for k in range(3)], -1)
        c = c / wide * MEAN
        c *= MEAN / c.mean((0, 1))
        grey = {'grama': 0.5, 'mata': 0.5, 'tabua': 0.75, 'alvenaria': 0.4}.get(out, 0)  # senão as folhas secas ficam roxas; a casa tem cor própria
        c = c * (1 - grey) + c.mean(-1, keepdims=True) * grey
        save(to_srgb(smaller(c, size)), f'{out}-cor', 55)
        n = read(name, 'nor_gl')
        h = read(name, 'Displacement')[..., 0]
        low, high = np.percentile(h, [1, 99])
        # Vermelho e verde: inclinação; azul: altura.
        save(smaller(np.dstack([n[..., 0], n[..., 1], np.clip((h - low) / (high - low), 0, 1)]), size), f'{out}-relevo', 62, subsampling='4:4:4')


def read_hdr(path):
    data = path.read_bytes()
    at = data.index(b'\n\n') + 2
    end = data.index(b'\n', at)
    rows, cols = (int(v) for v in data[at:end].split()[1::2])
    raw = np.frombuffer(data, np.uint8)
    at = end + 1
    out = np.empty((rows, 4, cols), np.uint8)
    for j in range(rows):
        at += 4
        for k in range(4):
            i = 0
            while i < cols:
                n = int(raw[at])
                if n > 128:
                    out[j, k, i:i + n - 128] = raw[at + 1]
                    i, at = i + n - 128, at + 2
                else:
                    out[j, k, i:i + n] = raw[at + 1:at + 1 + n]
                    i, at = i + n, at + 1 + n
    rgbe = out.transpose(0, 2, 1).astype(np.float32)
    return rgbe[..., :3] * np.exp2(rgbe[..., 3:] - 136)


# De onde vem o sol (graus a partir do leste, girando para o sul), a altura dele no jogo e a cor do ar no horizonte.
# As mesmas direções e cores estão em HOURS, em src/air.js.
SKIES = {
    'ceu': dict(file='ceu.hdr', turn=-45, horizon=(0.48, 0.56, 0.68), soil=(0.13, 0.14, 0.11)),
    'ceu-tarde': dict(file='kloppenheim_06_puresky.hdr', turn=155, raise_to=11, horizon=(0.6, 0.4, 0.3), soil=(0.12, 0.1, 0.1), dusk=True),
}


def sky(out, file, turn, horizon, soil, raise_to=None, dusk=False):
    c = read_hdr(SRC / file)
    rows, cols, _ = c.shape
    light = c.sum(-1)
    j, i = np.unravel_index(np.argmax(gaussian_filter(np.minimum(light, np.percentile(light, 99.99)), 6)), light.shape)
    c = np.roll(c, round(cols * (0.5 + turn / 360)) - i, axis=1)
    high = 90 - (j + 0.5) / rows * 180
    half = rows // 2
    if raise_to:
        # Entre montanhas o sol a 7 graus já sumiu: estica o céu perto do horizonte, e o sol e as nuvens sobem um pouco.
        up = 90 - (np.arange(half) + 0.5) / rows * 180
        k = np.log((high / raise_to - 0.55) / 0.45) / np.log(raise_to / 90)
        at = (90 - up * (0.55 + 0.45 * (up / 90) ** k)) / 180 * rows - 0.5
        low = np.clip(np.floor(at).astype(int), 0, half - 2)
        f = np.clip(at - low, 0, 1)[:, None, None]
        c[:half] = c[low] * (1 - f) + c[low + 1] * f
        high = raise_to
    print(f'{out}: sol a {high:.1f} graus de altura')
    horizon, soil = np.array(horizon), np.array(soil)
    c *= 0.42 / np.median(c[:half].sum(-1) / 3)
    if dusk:
        # Luz de fim de tarde: nuvens com mais contraste, dourado perto do sol e azul mais fundo do lado oposto.
        y = np.radians(90 - (np.arange(rows) + 0.5) / rows * 180)[:, None]
        x = (np.arange(cols) + 0.5) / cols * 2 * np.pi - np.pi - np.radians(turn)
        near = np.cos(y) * np.cos(np.radians(high)) * np.cos(x) + np.sin(y) * np.sin(np.radians(high))
        warm = np.clip(np.exp((near - 1) * 2.6) + 0.55 * np.exp(-np.abs(np.degrees(y)) / 9), 0, 1)[..., None]
        grey = c.mean(-1, keepdims=True)
        c = np.where(grey > 0, c * (grey / 0.42) ** 0.22, c) * 0.8
        c = c * (np.array([1.42, 0.86, 0.5]) * warm + np.array([0.8, 0.88, 1.08]) * (1 - warm))
    c = c * (1 + c / 9) / (1 + c)  # aperta o brilho do sol e das nuvens sem estourar
    # Perto do horizonte o céu se dissolve na névoa.
    above = (half - np.arange(half)) / rows * 180
    c[:half] += (horizon - c[:half]) * ((0.7 if dusk else 0.95) * np.exp(-above / (3 if dusk else 4)))[:, None, None]
    t = np.clip((np.arange(rows - half) / rows * 180 - 20) / 20, 0, 1)[:, None, None]
    edge = horizon
    if dusk:  # visto do alto, o céu continua um pouco abaixo do horizonte, com a mesma cor de cada lado
        edge = gaussian_filter(c[half - 12:half].mean(0), (cols / 60, 0), mode='wrap')[None]
        c[half - 12:half] += (edge - c[half - 12:half]) * np.linspace(0, 1, 12)[:, None, None]
        s = np.clip(np.arange(rows - half) / rows * 180 / 14, 0, 1)[:, None, None]
        edge = edge * (1 - s) + horizon * s
    c[half:] = edge * (1 - t) + soil * t
    save(to_srgb(c), out, 62)


def wanted(name):
    return len(sys.argv) < 3 or name in sys.argv[2:]


OUT.mkdir(parents=True, exist_ok=True)
surfaces(LAYERS)
surfaces(HOUSES, 512)
for name, how in SKIES.items():
    if wanted(name): sky(name, **how)
