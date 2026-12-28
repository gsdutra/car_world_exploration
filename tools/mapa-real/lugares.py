"""O que muda de um lugar para o outro: onde fica, como converter as coordenadas e como ler o relevo e a cor.

Para criar um lugar, escreva uma classe como as daqui e inclua em LUGARES, no fim. gerar.py usa:

E0, N0        canto noroeste, em metros na grade oficial do país
NX, NZ        pedaços de 512 m para leste e para sul
metros        (latitude, longitude) -> (leste, norte)
FAIXA         latitudes e longitudes do ajuste do caminho de volta: a área com 15 km de folga
CENTRO        meio da área, em metros, para esse ajuste
WC            canto noroeste do quadrado do WorldCover, em graus
LIMITE        altitude em que o pasto vira arbusto
GELEIRA       altitude em que a geleira vira neve
INVERNO       tudo coberto de neve; a cor vem do tipo de chão, e a foto só dá o desenho das pedras
FLORA         quais árvores o jogo planta (FLORA, em src/wild.js)
relevo(dados, largura, altura)     alturas de 2 em 2 m, com NaN onde falta
cor(dados, leste, norte, borrão)   cor em cada ponto, de 0 a 255
"""
import os
import numpy as np, tifffile
from scipy import ndimage as nd


class FranzJosef:
    E0, N0 = 1367300, 5190400
    NX, NZ = 20, 24
    FAIXA = (-43.75, -43.1), (169.8, 170.6)
    CENTRO = 1372000, 5184000
    WC = -42, 168
    LIMITE, GELEIRA = 700, 1650
    INVERNO, FLORA = False, 'nova-zelandia'

    @staticmethod
    def metros(la, lo):  # NZTM
        a, f = 6378137, 1 / 298.257222101; e2 = 2 * f - f * f; ep = e2 / (1 - e2); k0 = .9996
        p, l = np.radians(la), np.radians(np.asarray(lo) - 173); n = a / np.sqrt(1 - e2 * np.sin(p) ** 2); t = np.tan(p) ** 2; c = ep * np.cos(p) ** 2; A = l * np.cos(p)
        m = a * ((1 - e2/4 - 3*e2**2/64 - 5*e2**3/256) * p - (3*e2/8 + 3*e2**2/32 + 45*e2**3/1024) * np.sin(2*p) + (15*e2**2/256 + 45*e2**3/1024) * np.sin(4*p) - 35*e2**3/3072 * np.sin(6*p))
        return 1600000 + k0 * n * (A + (1 - t + c) * A**3 / 6 + (5 - 18*t + t*t + 72*c - 58*ep) * A**5 / 120), 1e7 + k0 * (m + n * np.tan(p) * (A*A/2 + (5 - t + 9*c + 4*c*c) * A**4 / 24))

    @classmethod
    def relevo(cls, dados, w, h):
        """Laser de 1 m: média dos quatro pontos em volta de cada ponto da grade."""
        big = np.full((h * 2, w * 2), np.nan, np.float32); e0, n0 = cls.E0 - 1, cls.N0 + 1
        for f in sorted(os.listdir(dados + '/dem')):
            if not f.endswith('.tiff'): continue
            with tifffile.TiffFile(f'{dados}/dem/{f}') as t: pg = t.pages[0]; tie = pg.tags['ModelTiepointTag'].value; a = pg.asarray()
            x, y = int(round(tie[3] - e0)), int(round(n0 - tie[4])); i0, i1 = max(0, y), min(big.shape[0], y + a.shape[0]); j0, j1 = max(0, x), min(big.shape[1], x + a.shape[1])
            if i0 >= i1 or j0 >= j1: continue
            part = a[i0-y:i1-y, j0-x:j1-x].astype(np.float32); ok = part > -100; big[i0:i1, j0:j1][ok] = part[ok]
        q = np.stack([big[a::2, b::2][:h, :w] for a in (0, 1) for b in (0, 1)]); return np.nanmean(q, 0) if np.isnan(q).any() else q.mean(0)

    @staticmethod
    def cor(dados, ee, nn, blur=0):  # satélite de 10 m
        big = np.zeros((7200, 4800, 3), np.uint8); e0, n0 = 1348000, 5226000
        for name, i, j in (('BW15', 0, 0), ('BW16', 0, 2400), ('BX15', 3600, 0), ('BX16', 3600, 2400)):
            a = tifffile.TiffFile(f'{dados}/sat/{name}.tiff').pages[0].asarray(); big[i:i+3600, j:j+2400] = a[:3600, :2400, :3]
        y, x = (n0 - nn) / 10 - .5, (ee - e0) / 10 - .5; yy, xx = np.meshgrid(y, x, indexing='ij')
        return np.stack([nd.map_coordinates(nd.gaussian_filter(big[..., c].astype(np.float32), blur) if blur else big[..., c].astype(np.float32), [yy, xx], order=1, mode='nearest') for c in range(3)], -1)


class Arosa:
    E0, N0 = 2761000, 1190100
    NX, NZ = 30, 24
    FAIXA = (46.55, 47.02), (9.28, 10.02)
    CENTRO = 2768700, 1184000
    WC = 48, 9
    LIMITE, GELEIRA = 9999, 9999
    INVERNO, FLORA = True, 'alpes'

    @staticmethod
    def metros(la, lo):  # LV95, pela fórmula aproximada da swisstopo (erro de até 1 m)
        p = (np.asarray(la) * 3600 - 169028.66) / 1e4; l = (np.asarray(lo) * 3600 - 26782.5) / 1e4
        return 2600072.37 + 211455.93*l - 10938.51*l*p - .36*l*p*p - 44.54*l**3, 1200147.07 + 308807.95*p + 3745.25*l*l + 76.63*p*p - 194.56*l*l*p + 119.79*p**3

    @classmethod
    def _mosaico(cls, pasta, w, h, canais=()):
        """Quadros de 1 km com pontos de 2 m; cada valor fica no meio do ponto, 1 m para dentro."""
        big = np.full((h + 2, w + 2, *canais), np.nan, np.float32)
        for f in os.listdir(pasta):
            if not f.endswith('.tif'): continue
            km = [int(v) * 1000 for v in f[:-4].split('-')]; y, x = (cls.N0 + 2 - km[1] - 1000) // 2, (km[0] - cls.E0 + 2) // 2
            i0, i1, j0, j1 = max(0, y), min(big.shape[0], y + 500), max(0, x), min(big.shape[1], x + 500)
            if i0 >= i1 or j0 >= j1: continue
            a = tifffile.imread(f'{pasta}/{f}')[i0-y:i1-y, j0-x:j1-x].astype(np.float32); a[a < -100] = np.nan; big[i0:i1, j0:j1] = a
        # Cada ponto da grade cai na quina de quatro quadradinhos.
        return (big[:-1, :-1] + big[1:, :-1] + big[:-1, 1:] + big[1:, 1:])[:h, :w] / 4

    @classmethod
    def relevo(cls, dados, w, h): return cls._mosaico(dados + '/dem', w, h)

    @classmethod
    def cor(cls, dados, ee, nn, blur=0): return cls._mosaico(dados + '/cor', len(ee), len(nn), (3,))


LUGARES = {'franz-josef': FranzJosef, 'arosa': Arosa}
