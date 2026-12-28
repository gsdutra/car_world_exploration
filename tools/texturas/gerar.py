"""Prepara as texturas do chão e o céu do mapa real, a partir dos originais do Poly Haven (CC0).

Uso: python gerar.py <pasta com os originais> [ceu]   (com "ceu", refaz só o céu; precisa de numpy, scipy e Pillow com AVIF)
Originais, em 1k: <nome>_Diffuse.jpg, <nome>_nor_gl.*, <nome>_Displacement.*; e ceu.hdr, em 4k.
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
          ('pedra', 'rock_face_03'), ('neve', 'snow_02'), ('gelo', 'rock_boulder_dry'), ('asfalto', 'asphalt_04')]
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


def ground():
    for out, name in LAYERS:
        c = to_linear(read(name, 'Diffuse'))
        # Tira manchas largas, que denunciariam a repetição, e iguala o brilho médio de cada cor.
        wide = np.stack([gaussian_filter(c[..., k], SIZE / 9, mode='wrap') for k in range(3)], -1)
        c = c / wide * MEAN
        c *= MEAN / c.mean((0, 1))
        if out in ('grama', 'mata'):
            c = (c + c.mean(-1, keepdims=True)) / 2  # senão as folhas secas ficam roxas
        save(to_srgb(c), f'{out}-cor', 55)
        n = read(name, 'nor_gl')
        h = read(name, 'Displacement')[..., 0]
        low, high = np.percentile(h, [1, 99])
        # Vermelho e verde: inclinação; azul: altura.
        save(np.dstack([n[..., 0], n[..., 1], np.clip((h - low) / (high - low), 0, 1)]), f'{out}-relevo', 62, subsampling='4:4:4')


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


def sky():
    c = read_hdr(SRC / 'ceu.hdr')
    rows, cols, _ = c.shape
    light = c.sum(-1)
    j, i = np.unravel_index(np.argmax(gaussian_filter(np.minimum(light, np.percentile(light, 99.99)), 6)), light.shape)
    # Gira o céu para o sol ficar a nordeste, como na foto de satélite (x para leste, z para o sul).
    c = np.roll(c, round(cols * 0.375) - i, axis=1)
    print(f'sol a {90 - (j + 0.5) / rows * 180:.1f} graus de altura')
    half = rows // 2
    c *= 0.42 / np.median(c[:half].sum(-1) / 3)
    c = c * (1 + c / 9) / (1 + c)  # aperta o brilho do sol e das nuvens sem estourar
    # Perto do horizonte o céu se dissolve na névoa; a mesma cor está em src/air.js.
    horizon = np.array([0.48, 0.56, 0.68])
    above = (half - np.arange(half)) / rows * 180
    c[:half] += (horizon - c[:half]) * (0.95 * np.exp(-above / 4))[:, None, None]
    soil = np.array([0.13, 0.14, 0.11])
    t = np.clip((np.arange(rows - half) / rows * 180 - 20) / 20, 0, 1)[:, None, None]
    c[half:] = horizon * (1 - t) + soil * t
    save(to_srgb(c), 'ceu', 62)


OUT.mkdir(parents=True, exist_ok=True)
if 'ceu' not in sys.argv: ground()
sky()
