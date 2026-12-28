"""Transforma dados abertos de um pedaço da Nova Zelândia num mapa do jogo. Veja LEIA-ME.md.

uso: python gerar.py <pasta com os dados baixados> <pasta de saída> [--so-minimapa | --so-estradas]

Eixos do jogo: +X é leste, +Z é sul, Y é a altura em metros acima do mar. A grade tem um ponto a cada 2 m.
"""
import gzip, json, math, os, sys
import numpy as np, tifffile
from PIL import Image, ImageDraw
from scipy import ndimage as nd

Image.MAX_IMAGE_PIXELS = None
DADOS, SAIDA = sys.argv[1:3]
E0, N0 = 1367300, 5190400          # canto noroeste, na grade oficial da Nova Zelândia (NZTM)
NX, NZ, TILE, STEP = 20, 24, 512, 2  # pedaços de 512 m
W, H = NX * TILE // STEP + 1, NZ * TILE // STEP + 1
FORA = 15000                       # metros de horizonte em volta

GRAMA, ASFALTO, TERRA, CASCALHO, PEDRA, NEVE, GELO, MATA, LEITO, ARBUSTO, BREJO = range(11)

def nztm(la, lo):
    a, f = 6378137, 1 / 298.257222101; e2 = 2 * f - f * f; ep = e2 / (1 - e2); k0 = .9996
    p, l = np.radians(la), np.radians(np.asarray(lo) - 173); n = a / np.sqrt(1 - e2 * np.sin(p) ** 2); t = np.tan(p) ** 2; c = ep * np.cos(p) ** 2; A = l * np.cos(p)
    m = a * ((1 - e2/4 - 3*e2**2/64 - 5*e2**3/256) * p - (3*e2/8 + 3*e2**2/32 + 45*e2**3/1024) * np.sin(2*p) + (15*e2**2/256 + 45*e2**3/1024) * np.sin(4*p) - 35*e2**3/3072 * np.sin(6*p))
    return 1600000 + k0 * n * (A + (1 - t + c) * A**3 / 6 + (5 - 18*t + t*t + 72*c - 58*ep) * A**5 / 120), 1e7 + k0 * (m + n * np.tan(p) * (A*A/2 + (5 - t + 9*c + 4*c*c) * A**4 / 24))

# Caminho de volta (metros -> latitude e longitude): ajuste de um polinômio, com erro abaixo de 1 m nesta área.
_la, _lo = np.meshgrid(np.linspace(-43.75, -43.1, 40), np.linspace(169.8, 170.6, 40)); _e, _n = nztm(_la, _lo)
def _base(e, n): x, y = (e - 1372000) / 2e4, (n - 5184000) / 2e4; return np.stack([x*0+1, x, y, x*x, x*y, y*y, x**3, x*x*y, x*y*y, y**3], -1)
_fit = np.linalg.lstsq(_base(_e.ravel(), _n.ravel()), np.stack([_la.ravel(), _lo.ravel()], -1), rcond=None)[0]
def latlon(e, n): r = _base(e, n) @ _fit; return r[..., 0], r[..., 1]

def terrarium(folder, z, la, lo):
    fs = [f[:-4].split('_') for f in os.listdir(folder)]; xs = sorted({int(a) for a, _ in fs}); ys = sorted({int(b) for _, b in fs}); m = np.zeros((len(ys)*256, len(xs)*256), np.float32)
    for a, b in fs:
        p = np.asarray(Image.open(f'{folder}/{a}_{b}.png').convert('RGB')).astype(np.float32); i, j = ys.index(int(b))*256, xs.index(int(a))*256
        m[i:i+256, j:j+256] = p[..., 0]*256 + p[..., 1] + p[..., 2]/256 - 32768
    n = 2**z * 256; x = (lo + 180)/360*n - xs[0]*256 - .5; r = np.radians(la); y = (1 - np.arcsinh(np.tan(r))/math.pi)/2*n - ys[0]*256 - .5
    return nd.map_coordinates(m, [y, x], order=1, mode='nearest')

# --- estradas, rios, lagos e geleiras do OpenStreetMap
els = json.load(open(DADOS + '/osm.json'))['elements']
def xy(g): g = [p for p in g if p]; a, b = nztm(np.array([p['lat'] for p in g]), np.array([p['lon'] for p in g])); return list(zip(((a - E0) / STEP).tolist(), ((N0 - b) / STEP).tolist()))
def rings(el):
    if el['type'] == 'way': return [xy(el['geometry'])], []
    out = {'outer': [], 'inner': []}
    for role in out:
        segs = [[(p['lat'], p['lon']) for p in m['geometry'] if p] for m in el['members'] if m['type'] == 'way' and (m.get('role') or 'outer') == role and m.get('geometry')]
        while segs:
            a, grew = segs.pop(), True
            while a[0] != a[-1] and grew:
                grew = False
                for k, s in enumerate(segs):
                    if s[0] == a[-1]: a = a + s[1:]
                    elif s[-1] == a[-1]: a = a + s[::-1][1:]
                    else: continue
                    segs.pop(k); grew = True; break
            out[role].append(xy([{'lat': q, 'lon': r} for q, r in a]))
    return out['outer'], out['inner']
solo = ('unpaved', 'gravel', 'fine_gravel', 'compacted', 'ground')
is_dirt = lambda t: t.get('highway') == 'track' or t.get('highway') in ('service', 'unclassified', 'residential', 'tertiary') and t.get('surface') in solo

# --- minimapa: estradas, trilhas e água como linhas, em metros a partir do canto noroeste
def simplifica(q, tol=4):
    q = np.asarray(q, float); keep = np.zeros(len(q), bool); keep[[0, -1]] = True; todo = [(0, len(q) - 1)]
    while todo:
        a, b = todo.pop()
        if b - a < 2: continue
        d = q[b] - q[a]; v = q[a+1:b] - q[a]; n = np.hypot(*d)
        far = np.abs(d[0] * v[:, 1] - d[1] * v[:, 0]) / n if n > 1e-6 else np.hypot(*v.T); k = int(far.argmax())
        if far[k] > tol: k += a + 1; keep[k] = True; todo += [(a, k), (k, b)]
    return np.round(q[keep]).astype(int).ravel().tolist()
def guia():
    out = {'roads': [], 'trails': [], 'rivers': [], 'streams': [], 'water': []}; w, h = NX * TILE, NZ * TILE
    def dentro(q): x, y = np.asarray(q).T; return x.max() > 0 and y.max() > 0 and x.min() < w and y.min() < h
    def linha(kind, q):
        part = []  # só o que está no mapa, com 300 m de folga
        for p in q + [(-1e9, 0)]:
            if -300 < p[0] < w + 300 and -300 < p[1] < h + 300: part.append(p); continue
            if len(part) > 1 and dentro(part): out[kind].append(simplifica(part))
            part = []
    for el in els:
        t = el.get('tags', {}); m = lambda q: [(x * STEP, z * STEP) for x, z in q]
        if el['type'] == 'node': continue
        if t.get('natural') == 'water':
            for q in rings(el)[0]:
                if len(q) > 2 and dentro(m(q)): out['water'].append(simplifica(m(q)))
        if el['type'] != 'way': continue
        hw, ww = t.get('highway'), t.get('waterway')
        if hw in ('path', 'footway', 'cycleway', 'track'): linha('trails', m(xy(el['geometry'])))
        elif hw in ('primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'service'): linha('roads', m(xy(el['geometry'])))
        elif ww in ('river', 'stream'): linha(ww + 's', m(xy(el['geometry'])))
    os.makedirs(SAIDA, exist_ok=True); json.dump(out, open(SAIDA + '/guia.json', 'w'), separators=(',', ':')); print('minimapa:', {k: len(v) for k, v in out.items()})
# --- estradas: a linha do meio, em decímetros a partir do canto noroeste, para desenhar o asfalto e a pintura
def estradas():
    w, h, tudo = NX * TILE, NZ * TILE, {}
    for el in els:
        t = el.get('tags', {}); hw = t.get('highway')
        if el['type'] != 'way' or t.get('area') == 'yes' or hw not in ('primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'service', 'track'): continue
        faixas = int(t.get('lanes') or 2) if hw == 'primary' else 1 if t.get('lanes') == '1' else 2
        if is_dirt(t): tipo = (3, 17 if hw == 'track' else 22)        # terra: só as duas trilhas de pneu
        elif hw == 'primary' and faixas > 1: tipo = (2, 37 * faixas // 2)  # rodovia: pintada
        elif hw in ('tertiary', 'unclassified') and faixas > 1: tipo = (1, 31)  # rua larga: também pintada
        else: tipo = (0, 21 if faixas == 1 or hw == 'service' else 30)     # sem pintura
        q = [(round(x * STEP * 10), round(z * STEP * 10)) for x, z in xy(el['geometry'])]
        if any(-300 < x < w * 10 + 300 and -300 < z < h * 10 + 300 for x, z in q): tudo.setdefault(tipo, []).append(q)
    out = []
    for (pintura, meia), partes in tudo.items():
        while partes:  # emenda os trechos, para a faixa tracejada não recomeçar em cada um
            a, grew = partes.pop(), True
            while grew:
                grew = False
                for k, s in enumerate(partes):
                    if s[0] == a[-1]: a = a + s[1:]
                    elif s[-1] == a[-1]: a = a + s[::-1][1:]
                    elif s[-1] == a[0]: a = s + a[1:]
                    elif s[0] == a[0]: a = s[::-1] + a[1:]
                    else: continue
                    partes.pop(k); grew = True; break
            out.append({'paint': pintura, 'half': meia / 10, 'line': [v for p in a for v in p]})
    os.makedirs(SAIDA, exist_ok=True); json.dump(out, open(SAIDA + '/estradas.json', 'w'), separators=(',', ':')); print('estradas:', len(out))
estradas()
if '--so-estradas' in sys.argv: sys.exit()
guia()
if '--so-minimapa' in sys.argv: sys.exit()

# --- relevo a laser: média dos quatro pontos de 1 m em volta de cada ponto da grade
def relevo():
    big = np.full((NZ*TILE + 2, NX*TILE + 2), np.nan, np.float32); e0, n0 = E0 - 1, N0 + 1
    for f in sorted(os.listdir(DADOS + '/dem')):
        if not f.endswith('.tiff'): continue
        with tifffile.TiffFile(f'{DADOS}/dem/{f}') as t: pg = t.pages[0]; tie = pg.tags['ModelTiepointTag'].value; a = pg.asarray()
        x, y = int(round(tie[3] - e0)), int(round(n0 - tie[4])); i0, i1 = max(0, y), min(big.shape[0], y + a.shape[0]); j0, j1 = max(0, x), min(big.shape[1], x + a.shape[1])
        if i0 >= i1 or j0 >= j1: continue
        part = a[i0-y:i1-y, j0-x:j1-x].astype(np.float32); ok = part > -100; big[i0:i1, j0:j1][ok] = part[ok]
    q = np.stack([big[a::2, b::2][:H, :W] for a in (0, 1) for b in (0, 1)]); return np.nanmean(q, 0) if np.isnan(q).any() else q.mean(0)
Z = relevo(); e = E0 + np.arange(W) * STEP; n = N0 - np.arange(H) * STEP
LA, LO = (np.empty((H, W), np.float64) for _ in range(2))
for k in range(0, H, 512): LA[k:k+512], LO[k:k+512] = latlon(*np.meshgrid(e, n[k:k+512]))
hole = np.isnan(Z); print(f'grade {W}x{H}, sem laser: {100*hole.mean():.2f}%')
if hole.any():
    o = terrarium(DADOS + '/z13', 13, LA, LO); d = np.where(hole, 0, Z - o); w = nd.gaussian_filter((~hole).astype(np.float32), 30); Z = np.where(hole, o + nd.gaussian_filter(d, 30) / np.maximum(w, .02), Z).astype(np.float32)

# --- pinta as linhas e áreas do OpenStreetMap na grade
def area(test):
    m = Image.new('L', (W, H)); d = ImageDraw.Draw(m)
    for el in els:
        if el['type'] == 'node' or not test(el.get('tags', {})): continue
        o, i = rings(el)
        for r, v in ((o, 1), (i, 0)):
            for q in r:
                if len(q) > 2: d.polygon(q, fill=v)
    return np.asarray(m) > 0
def lines(test, width):
    m = Image.new('L', (W, H)); d = ImageDraw.Draw(m)
    for el in els:
        if el['type'] == 'way' and test(el.get('tags', {})):
            q = xy(el['geometry']); r = width / STEP; d.line(q, fill=1, width=max(1, round(r)), joint='curve')
    return np.asarray(m) > 0
asphalt = lines(lambda t: t.get('highway') in ('primary', 'tertiary', 'unclassified', 'residential', 'service') and not is_dirt(t), 7)
dirt = lines(is_dirt, 5); path = lines(lambda t: t.get('highway') in ('path', 'footway', 'cycleway'), 3)
road = asphalt | dirt | path

# --- que chão é cada ponto
gy, gx = np.gradient(nd.gaussian_filter(Z, 1.5), STEP); slope = np.degrees(np.arctan(np.hypot(gx, gy))); del gy, gx
rng = np.random.default_rng(7); wob = lambda: nd.gaussian_filter(rng.standard_normal((H, W)).astype(np.float32), 3) * 60  # tira o serrilhado dos quadrados de 10 m
full = tifffile.TiffFile(DADOS + '/worldcover.tif').pages[0].asarray(); k = full.shape[0]
wc = full[((-42 - LA) / 3 * k + wob() / 10).astype(int).clip(0, k-1), ((LO - 168) / 3 * k + wob() / 10).astype(int).clip(0, k-1)]; del full
C = np.full((H, W), GRAMA, np.uint8)
C[wc == 10] = MATA; C[wc == 20] = ARBUSTO; C[(wc == 30) & (Z > 700)] = ARBUSTO; C[wc == 90] = BREJO; C[wc == 60] = PEDRA; C[(wc == 60) & (slope < 14) & (Z < 700)] = CASCALHO; C[wc == 80] = CASCALHO; C[wc == 70] = NEVE
C[(C != MATA) & (C != NEVE) & (slope > 42)] = PEDRA; C[area(lambda t: t.get('natural') in ('shingle', 'beach'))] = CASCALHO; C[area(lambda t: t.get('natural') == 'wetland') & (C != MATA)] = BREJO
geleira = area(lambda t: t.get('natural') == 'glacier'); C[geleira & (Z < 1650) & (slope < 60)] = GELO; C[geleira & (Z >= 1650) & (slope < 50)] = NEVE
C[(C == NEVE) & (slope > 55)] = PEDRA

# --- água: dentro do leito largo o rio só ocupa os canais mais baixos; o resto é cascalho
leito = area(lambda t: t.get('natural') == 'water') | ((wc == 80) & (slope < 6) & ~geleira)
flat = nd.minimum_filter(nd.gaussian_filter(Z, 1.5), 41); wide = nd.binary_opening(leito, iterations=8)
lago = np.zeros_like(leito); lab, q = nd.label(leito)
for i, s in enumerate(nd.find_objects(lab), 1):
    m = lab[s] == i; v = Z[s][m]
    if m.sum() > 60 and np.percentile(v, 90) - np.percentile(v, 10) < .6: lago[s] |= m
canal = nd.binary_opening(leito & ~lago & (Z - flat < .55), iterations=1)
rio = lines(lambda t: t.get('waterway') == 'river', 12) & (slope < 35); riacho = lines(lambda t: t.get('waterway') == 'stream', 4) & (slope < 30)
baixo = Z - nd.minimum_filter(Z, 9) < .8                      # a linha do mapa nem sempre cai em cima do canal
agua = lago | canal | (rio & ~nd.binary_dilation(canal, iterations=8) & baixo) | (riacho & baixo)
C[leito & ~agua & (C != GELO)] = CASCALHO
agua &= ~road & ~geleira
dist = nd.distance_transform_edt(agua) * STEP; topo = nd.gaussian_filter(Z, 1.2)
fundo = np.where(lago, np.minimum(4, dist * .18), np.minimum(1.1, .12 + dist * .09)) * agua; D = np.round(fundo / .05).clip(0, 255).astype(np.uint8); agua = D > 0
Z = np.where(agua, topo - D * .05, Z).astype(np.float32); C[agua] = LEITO; del dist

# --- estradas: leito liso, com transição para o terreno
for mask, cls in ((path, TERRA), (dirt, TERRA), (asphalt, ASFALTO)): C[mask] = cls
w = nd.gaussian_filter(road.astype(np.float32), 3); s = nd.gaussian_filter(Z * road, 3) / np.maximum(w, 1e-3); mix = np.clip(nd.gaussian_filter(nd.binary_dilation(road, iterations=1).astype(np.float32), 1), 0, 1)
Z = np.where(w > .02, Z + (s - Z) * mix, Z).astype(np.float32)
# Debaixo da mata o laser acerta poucos pontos e o chão sai facetado: suaviza de leve.
m = nd.gaussian_filter((C == MATA).astype(np.float32), 2); Z += (nd.gaussian_filter(Z, 1.2) - Z) * m

# --- cor: satélite de 10 m, com o detalhe do laser por cima
def satelite(ee, nn, blur=0):
    big = np.zeros((7200, 4800, 3), np.uint8); e0, n0 = 1348000, 5226000
    for name, i, j in (('BW15', 0, 0), ('BW16', 0, 2400), ('BX15', 3600, 0), ('BX16', 3600, 2400)):
        a = tifffile.TiffFile(f'{DADOS}/sat/{name}.tiff').pages[0].asarray(); big[i:i+3600, j:j+2400] = a[:3600, :2400, :3]
    y, x = (n0 - nn) / 10 - .5, (ee - e0) / 10 - .5; yy, xx = np.meshgrid(y, x, indexing='ij')
    return np.stack([nd.map_coordinates(nd.gaussian_filter(big[..., c].astype(np.float32), blur) if blur else big[..., c].astype(np.float32), [yy, xx], order=1, mode='nearest') for c in range(3)], -1)
rgb = satelite(e, n)
Image.fromarray(rgb[::4, ::4].clip(0, 255).astype(np.uint8)).save(SAIDA + '/../satelite.png')
alto = np.clip((Z - nd.gaussian_filter(Z, 6)) * .10, -.22, .22)[..., None]
tint = {ASFALTO: ((122, 122, 124), .95), TERRA: ((150, 128, 100), .85), CASCALHO: ((160, 156, 148), .55), LEITO: ((104, 116, 112), .7), NEVE: ((236, 242, 250), .6), GELO: ((205, 224, 236), .5), PEDRA: ((128, 122, 114), .4), MATA: ((66, 78, 40), .6), GRAMA: ((128, 142, 78), .4), ARBUSTO: ((126, 128, 82), .35), BREJO: ((104, 104, 66), .5)}
for c, (col, k) in tint.items(): m = C == c; rgb[m] = rgb[m] * (1 - k) + np.array(col, np.float32) * k
soft = nd.gaussian_filter(rgb, (1, 1, 0)); keep = nd.binary_dilation(asphalt | dirt)[..., None]; rgb = (np.where(keep, rgb, soft) * (1 + alto)).clip(0, 255).astype(np.uint8)

# --- grava
os.makedirs(SAIDA, exist_ok=True); total = 0
def cod(a): a = a.astype(np.int32); a[:, 1:] -= a[:, :-1].copy(); a[1:] -= a[:-1].copy(); a = (a & 0xffff).astype(np.uint16); return (a & 255).astype(np.uint8).tobytes() + (a >> 8).astype(np.uint8).tobytes()
def grava(name, data):
    global total
    b = gzip.compress(data, 9, mtime=0); total += len(b); open(f'{SAIDA}/{name}', 'wb').write(b)
def imagem(name, a, q):
    global total
    Image.fromarray(a).save(f'{SAIDA}/{name}', quality=q, method=5); total += os.path.getsize(f'{SAIDA}/{name}')
K = TILE // STEP
for j in range(NZ):
    for i in range(NX):
        s = np.s_[j*K:j*K+K+1, i*K:i*K+K+1]; z = Z[s]; base = math.floor(float(z.min()))
        grava(f'{i}_{j}.bin', np.float32(base).tobytes() + cod(np.round((z - base) / .02)) + C[s].tobytes() + D[s].tobytes()); imagem(f'{i}_{j}.webp', rgb[s], 72)
F = 16; grava('longe.bin', np.float32(0).tobytes() + cod(np.round((Z + D * .05)[::F, ::F] / .05))); imagem('longe.webp', np.asarray(Image.fromarray(rgb).resize((W // 5, H // 5), Image.LANCZOS)), 78)
R = 125; ew, nh = (NX*TILE + 2*FORA) // R + 1, (NZ*TILE + 2*FORA) // R + 1; ee = E0 - FORA + np.arange(ew) * R; nn = N0 + FORA - np.arange(nh) * R
la, lo = latlon(*np.meshgrid(ee, nn)); zo = np.maximum(0, terrarium(DADOS + '/z11', 11, la, lo)); grava('fora.bin', np.float32(0).tobytes() + cod(np.round(zo / .1)))
o = satelite(E0 - FORA + np.arange(1024) * (ew-1) * R / 1023, N0 + FORA - np.arange(1024) * (nh-1) * R / 1023, 1.5); imagem('fora.webp', o.clip(0, 255).astype(np.uint8), 75)
json.dump({'nx': NX, 'nz': NZ, 'tile': TILE, 'step': STEP, 'far': {'step': F*STEP, 'cols': Z[::F, ::F].shape[1], 'rows': Z[::F, ::F].shape[0]}, 'outer': {'margin': FORA, 'step': R, 'cols': ew, 'rows': nh}}, open(SAIDA + '/mapa.json', 'w'))
names = ['grama', 'asfalto', 'terra', 'cascalho', 'pedra', 'neve', 'gelo', 'mata', 'leito', 'arbusto', 'brejo']
print('chão:', ', '.join(f'{x} {100*(C==i).mean():.2f}%' for i, x in enumerate(names))); print(f'altura {Z.min():.0f} a {Z.max():.0f} m; {total/1e6:.1f} MB em {NX*NZ} pedaços')
np.savez(SAIDA + '/../grade.npz', C=C[::2, ::2], Z=Z[::2, ::2], D=D[::2, ::2], road=(asphalt*2+dirt+path)[::2, ::2]); Image.fromarray(rgb[::4, ::4]).save(SAIDA + '/../cor.png')
pal = np.array([(150,180,90),(40,40,44),(170,130,80),(190,186,176),(120,110,100),(245,248,255),(160,205,235),(50,100,50),(50,110,190),(160,160,90),(100,90,40)], np.uint8); Image.fromarray(pal[C[::4, ::4]]).save(SAIDA + '/../chao.png')
