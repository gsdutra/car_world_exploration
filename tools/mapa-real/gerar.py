"""Transforma dados abertos de um pedaço do mundo num mapa do jogo. Veja LEIA-ME.md.

uso: python gerar.py <pasta com os dados baixados> <pasta de saída> [--lugar nome] [--so-minimapa | --so-estradas]

O nome do lugar está em lugares.py; sem ele, franz-josef.

Eixos do jogo: +X é leste, +Z é sul, Y é a altura em metros acima do mar. A grade tem um ponto a cada 2 m.
"""
import gzip, json, math, os, sys
import numpy as np, tifffile
from PIL import Image, ImageDraw
from scipy import ndimage as nd
from scipy.spatial import cKDTree
from concurrent.futures import ThreadPoolExecutor
from lugares import LUGARES

Image.MAX_IMAGE_PIXELS = None
DADOS, SAIDA = sys.argv[1:3]
LUGAR = LUGARES[sys.argv[sys.argv.index('--lugar') + 1] if '--lugar' in sys.argv else 'franz-josef']
E0, N0, NX, NZ, metros = LUGAR.E0, LUGAR.N0, LUGAR.NX, LUGAR.NZ, LUGAR.metros
TILE, STEP = 512, 2                # pedaços de 512 m
W, H = NX * TILE // STEP + 1, NZ * TILE // STEP + 1
FORA = 15000                       # metros de horizonte em volta

GRAMA, ASFALTO, TERRA, CASCALHO, PEDRA, NEVE, GELO, MATA, LEITO, ARBUSTO, BREJO, NEVE_FIRME, MATA_NEVE, NEVE_BATIDA = range(14)

# Caminho de volta (metros -> latitude e longitude): ajuste de um polinômio, com erro abaixo de 1 m nesta área.
_la, _lo = np.meshgrid(np.linspace(*LUGAR.FAIXA[0], 40), np.linspace(*LUGAR.FAIXA[1], 40)); _e, _n = metros(_la, _lo)
def _base(e, n): x, y = (e - LUGAR.CENTRO[0]) / 2e4, (n - LUGAR.CENTRO[1]) / 2e4; return np.stack([x*0+1, x, y, x*x, x*y, y*y, x**3, x*x*y, x*y*y, y**3], -1)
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
def xy(g): g = [p for p in g if p]; a, b = metros(np.array([p['lat'] for p in g]), np.array([p['lon'] for p in g])); return list(zip(((a - E0) / STEP).tolist(), ((N0 - b) / STEP).tolist()))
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
# --- a linha do OpenStreetMap é feita de retas: vira uma curva que passa pelos mesmos pontos, com um ponto a cada 2 m
def suave(q):
    q = q[np.r_[True, np.hypot(*np.diff(q, axis=0).T) > .5]]
    if len(q) < 3: q = np.vstack([q, q[-1:] + .5]) if len(q) < 2 else q
    d = np.diff(q, axis=0); t = np.hypot(*d.T); out = []
    quina = np.r_[True, np.sum(d[:-1] * d[1:], 1) / (t[:-1] * t[1:]) < .35, True]  # esquina de verdade continua esquina
    for k in range(len(d)):
        a, b = q[k], q[k+1]; u = np.linspace(0, 1, max(2, int(t[k] / 2) + 1), endpoint=False)[:, None]
        # Inclinação da curva em cada ponta: a dos vizinhos, pesada pela distância (Catmull-Rom não uniforme).
        ma = d[k] if quina[k] else (d[k-1] / t[k-1] * t[k] + d[k] / t[k] * t[k-1]) / (t[k-1] + t[k]) * t[k]
        mb = d[k] if quina[k+1] else (d[k] / t[k] * t[k+1] + d[k+1] / t[k+1] * t[k]) / (t[k] + t[k+1]) * t[k]
        out.append((2*u**3 - 3*u**2 + 1) * a + (u**3 - 2*u**2 + u) * ma + (3*u**2 - 2*u**3) * b + (u**3 - u**2) * mb)
    return np.vstack([*out, q[-1:]])
# --- estradas: a linha do meio, em decímetros a partir do canto noroeste, para desenhar o asfalto e a pintura
def estradas():
    w, h, tudo = NX * TILE, NZ * TILE, {}
    for el in els:
        t = el.get('tags', {}); hw = t.get('highway')
        if el['type'] != 'way' or t.get('area') == 'yes' or hw not in ('primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'service', 'track'): continue
        faixas = int(t.get('lanes') or 2) if hw == 'primary' else 1 if t.get('lanes') == '1' else 2
        if is_dirt(t): tipo = (3, 17 if hw == 'track' else 22)        # terra: só as duas trilhas de pneu
        elif hw == 'primary' and faixas > 1: tipo = (2, 37 * faixas // 2)  # rodovia: pintada
        elif hw in ('secondary', 'tertiary', 'unclassified') and faixas > 1: tipo = (1, 31)  # rua larga: também pintada
        else: tipo = (0, 21 if faixas == 1 or hw == 'service' else 30)     # sem pintura
        q = [(round(x * STEP * 10), round(z * STEP * 10)) for x, z in xy(el['geometry'])]
        if any(-300 < x < w * 10 + 300 and -300 < z < h * 10 + 300 for x, z in q): tudo.setdefault(tipo, []).append(q)
    out, json_ = [], []
    for (pintura, meia), partes in tudo.items():
        while partes:  # emenda os trechos pelo caminho mais reto, para a estrada seguir lisa de um para o outro
            a = partes.pop()
            for _ in range(2):  # uma ponta, depois a outra
                while True:
                    vem = np.subtract(a[-1], a[-2]); melhor = (.3, None, None)
                    for k, s in enumerate(partes):
                        for r in (s, s[::-1]):
                            if r[0] != a[-1]: continue
                            vai = np.subtract(r[1], r[0]); reto = vem @ vai / max(np.hypot(*vem) * np.hypot(*vai), 1e-6)
                            if reto > melhor[0]: melhor = (reto, k, r)
                    if melhor[1] is None: break
                    partes.pop(melhor[1]); a = a + melhor[2][1:]
                a = a[::-1]
            q = suave(np.array(a) / 10); out.append((pintura, meia / 10, q))
            json_.append({'paint': pintura, 'half': meia / 10, 'line': simplifica(q * 10, .6)})
    os.makedirs(SAIDA, exist_ok=True); json.dump(json_, open(SAIDA + '/estradas.json', 'w'), separators=(',', ':')); print('estradas:', len(out), 'pontos:', sum(len(v['line']) // 2 for v in json_))
    return out
vias = estradas()
if '--so-estradas' in sys.argv: sys.exit()
guia()
if '--so-minimapa' in sys.argv: sys.exit()

# --- relevo a laser
Z = LUGAR.relevo(DADOS, W, H); e = E0 + np.arange(W) * STEP; n = N0 - np.arange(H) * STEP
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
def pista(terra, width):
    m = Image.new('L', (W, H)); d = ImageDraw.Draw(m)
    for pintura, _, q in vias:
        if (pintura == 3) == terra: d.line([tuple(p) for p in q / STEP], fill=1, width=round(width / STEP), joint='curve')
    return np.asarray(m) > 0
asphalt = pista(False, 7); dirt = pista(True, 5); path = lines(lambda t: t.get('highway') in ('path', 'footway', 'cycleway'), 3)
road = asphalt | dirt | path

# --- que chão é cada ponto
gy, gx = np.gradient(nd.gaussian_filter(Z, 1.5), STEP); slope = np.degrees(np.arctan(np.hypot(gx, gy))); del gy, gx
rng = np.random.default_rng(7); wob = lambda: nd.gaussian_filter(rng.standard_normal((H, W)).astype(np.float32), 3) * 60  # tira o serrilhado dos quadrados de 10 m
full = tifffile.TiffFile(DADOS + '/worldcover.tif').pages[0].asarray(); k = full.shape[0]
wc = full[((LUGAR.WC[0] - LA) / 3 * k + wob() / 10).astype(int).clip(0, k-1), ((LO - LUGAR.WC[1]) / 3 * k + wob() / 10).astype(int).clip(0, k-1)]; del full
C = np.full((H, W), GRAMA, np.uint8)
C[wc == 10] = MATA; C[wc == 20] = ARBUSTO; C[(wc == 30) & (Z > LUGAR.LIMITE)] = ARBUSTO; C[wc == 90] = BREJO; C[wc == 60] = PEDRA; C[(wc == 60) & (slope < 14) & (Z < LUGAR.LIMITE)] = CASCALHO; C[wc == 80] = CASCALHO; C[wc == 70] = NEVE
C[(C != MATA) & (C != NEVE) & (slope > 42)] = PEDRA; C[area(lambda t: t.get('natural') in ('shingle', 'beach'))] = CASCALHO; C[area(lambda t: t.get('natural') == 'wetland') & (C != MATA)] = BREJO
geleira = area(lambda t: t.get('natural') == 'glacier'); C[geleira & (Z < LUGAR.GELEIRA) & (slope < 60)] = GELO; C[geleira & (Z >= LUGAR.GELEIRA) & (slope < 50)] = NEVE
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
if LUGAR.INVERNO: agua &= ~lago  # congelado: vira chão
dist = nd.distance_transform_edt(agua) * STEP; topo = nd.gaussian_filter(Z, 1.2)
fundo = np.where(lago, np.minimum(4, dist * .18), np.minimum(1.1, .12 + dist * .09)) * agua; D = np.round(fundo / .05).clip(0, 255).astype(np.uint8); agua = D > 0
Z = np.where(agua, topo - D * .05, Z).astype(np.float32); C[agua] = LEITO; del dist

# --- pontes e túneis: o jogo só tem chão, então a ponte vira aterro e o túnel, corte a céu aberto
def nivela():
    alt = Z.copy()
    for el in els:
        t = el.get('tags', {}); ponte = t.get('bridge', 'no') != 'no'; tunel = t.get('tunnel', 'no') not in ('no', 'building_passage')
        if el['type'] != 'way' or not (ponte or tunel) or t.get('highway') not in ('primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'service', 'track'): continue
        q = np.array(xy(el['geometry'])); seg = np.hypot(*np.diff(q, axis=0).T); ao = np.r_[0, np.cumsum(seg)]; long = ao[-1]
        if long < 2 or q[:, 0].min() < 4 or q[:, 1].min() < 4 or q[:, 0].max() > W - 5 or q[:, 1].max() > H - 5: continue
        ponta = [float((np.min if tunel else np.median)(alt[int(y)-1:int(y)+3, int(x)-1:int(x)+3])) for x, y in (q[0], q[-1])]
        x0, y0 = np.maximum(0, q.min(0).astype(int) - 45); x1, y1 = q.max(0).astype(int) + 46; s = np.s_[y0:min(H, y1), x0:min(W, x1)]
        gy, gx = np.mgrid[s]; perto = np.full(gx.shape, 1e9); onde = np.zeros(gx.shape)
        for k in range(len(q) - 1):
            d = (q[k+1] - q[k]) / max(seg[k], 1e-6); u = np.clip((gx - q[k, 0]) * d[0] + (gy - q[k, 1]) * d[1], 0, seg[k])
            far = np.hypot(gx - q[k, 0] - d[0] * u, gy - q[k, 1] - d[1] * u); m = far < perto; perto[m] = far[m]; onde[m] = (ao[k] + u)[m]
        linha = ponta[0] + (ponta[1] - ponta[0]) * onde / long; fora = np.maximum(0, perto * STEP - 5)
        antes = Z[s].copy(); Z[s] = np.maximum(antes, linha - fora * 1.5) if ponte else np.minimum(antes, linha + fora * 2.2)
        meio = perto * STEP <= 5; Z[s][meio] = linha[meio]
        if long * STEP > 50: print(f"{'ponte' if ponte else 'túnel'} {t.get('name') or t.get('ref') or t['highway']}: {long*STEP:.0f} m, mexeu até {np.abs(Z[s] - antes).max():.0f} m")
if LUGAR.INVERNO: nivela()  # o Franz Josef foi feito sem isto

# --- estradas: uma obra de verdade. A altura segue o terreno só ao longo do caminho, bem alisada; de lado a lado a pista
# é plana, e o barranco começa depois do acostamento, cortando o morro de um lado e aterrando do outro.
def obra():
    global Z, D
    w = nd.gaussian_filter(path.astype(np.float32), 3); s = nd.gaussian_filter(Z * path, 3) / np.maximum(w, 1e-3)  # trilha a pé: só alisa
    mix = np.clip(nd.gaussian_filter(nd.binary_dilation(path).astype(np.float32), 1), 0, 1); Z = np.where(w > .02, Z + (s - Z) * mix, Z).astype(np.float32); del w, s, mix
    feito = np.full((H, W), np.nan, np.float32); liso = nd.gaussian_filter(Z, .8); pts, alt, meia, peso, rumo = [], [], [], [], []
    for pintura, m, q in sorted(vias, key=lambda v: (v[0] == 3, -v[0], -v[1])):  # as principais primeiro
        a = np.r_[0, np.cumsum(np.hypot(*np.diff(q, axis=0).T))]; ao = np.linspace(0, a[-1], max(2, round(a[-1] / 2) + 1)); p = np.stack([np.interp(ao, a, q[:, c]) for c in (0, 1)], -1) / STEP
        dentro = (p[:, 0] > -.5) & (p[:, 1] > -.5) & (p[:, 0] < W - .5) & (p[:, 1] < H - .5)
        if not dentro.any(): continue
        h = nd.map_coordinates(liso, p.T[::-1], order=1, mode='nearest'); f = 24
        h = nd.gaussian_filter1d(np.pad(h, f, mode='reflect', reflect_type='odd'), 6)[f:-f]
        # Num encontro, a estrada menor chega na altura da principal.
        cel = np.round(p).astype(int); i, j = cel[:, 0].clip(0, W-1), cel[:, 1].clip(0, H-1); ja = feito[j, i]; pino = np.flatnonzero(dentro & ~np.isnan(ja))
        if len(pino):
            k = np.searchsorted(pino, np.arange(len(p))); perto = np.minimum(abs(ao - ao[pino[(k-1).clip(0)]]), abs(ao - ao[pino[k.clip(max=len(pino)-1)]]))
            h = h + np.interp(ao, ao[pino], ja[pino] - h[pino]) * np.exp(-(perto / 28) ** 2)
        for y in (-1, 0, 1):
            for x in (-1, 0, 1):
                jj, ii = (j + y).clip(0, H-1), (i + x).clip(0, W-1); novo = dentro & np.isnan(feito[jj, ii]); feito[jj[novo], ii[novo]] = h[novo]
        t = np.gradient(p, axis=0) * STEP; passo = np.maximum(np.hypot(*t.T), 1e-3); rumo.append(np.column_stack([t / passo[:, None], np.gradient(h) / passo])[dentro])  # direção e subida em cada ponto
        pts.append(p[dentro]); alt.append(h[dentro]); n = int(dentro.sum()); meia.append(np.full(n, m)); peso.append(np.full(n, 2.5 if pintura == 3 else 1. if pintura == 0 else 0.))
    pts, alt, meia, peso, rumo = np.concatenate(pts) * STEP, *(np.concatenate(v).astype(np.float32) for v in (alt, meia, peso, rumo)); arv = cKDTree(pts)
    marca = np.ones((H, W), bool); marca[tuple(np.round(pts / STEP).astype(int).T[::-1])] = False
    jj, ii = np.nonzero(nd.distance_transform_edt(marca) * STEP < 26); plano = np.zeros((H, W), bool); mexeu = 0
    for c in range(0, len(jj), 400000):
        y, x = jj[c:c+400000], ii[c:c+400000]; aqui = np.stack([x, y], -1) * STEP; d, k = arv.query(aqui, k=20, workers=-1); r = d + peso[k]; b = r.argmin(1)[:, None]
        # Média pesada das alturas em volta: no miolo de um cotovelo as duas pernas se encontram sem degrau.
        g = np.exp(-(r - np.take_along_axis(r, b, 1)) / .9); u = rumo[k]; ao = ((aqui[:, None] - pts[k]) * u[..., :2]).sum(-1).clip(-6, 6); h = (g * (alt[k] + ao * u[..., 2])).sum(1) / g.sum(1); m = meia[np.take_along_axis(k, b, 1)[:, 0]]
        fora = np.maximum(0, np.take_along_axis(d, b, 1)[:, 0] - m - np.where(m > 2.3, 2, 1.2)); vao = fora * .75 + fora * fora * .07; antes = Z[y, x]; nova = np.clip(antes, h - vao, h + vao)
        seco = (D[y, x] == 0) | (fora == 0); nova = np.where(seco, nova, antes); D[y[fora == 0], x[fora == 0]] = 0; Z[y, x] = nova; plano[y, x] = fora < 2; mexeu = max(mexeu, float(np.abs(nova - antes).max()))
    print(f'obra: {len(pts)*2/1000:.0f} km de estrada, mexeu até {mexeu:.0f} m'); return plano
plano = obra(); C[(C == LEITO) & (D == 0)] = CASCALHO

# --- construções: retângulos com a posição, o tamanho e a direção reais
def casas():
    out, chao = [], Image.new('L', (W, H)); d = ImageDraw.Draw(chao); rua = asphalt | dirt
    for el in els:
        t = el.get('tags', {}); tipo = t.get('building')
        if el['type'] == 'node' or not tipo or tipo in ('roof', 'no', 'ruins', 'construction'): continue
        for r in rings(el)[0]:
            q = np.array(r) * STEP
            if len(q) < 4 or q.min() < 10 or q[:, 0].max() > NX * TILE - 10 or q[:, 1].max() > NZ * TILE - 10: continue
            area_ = abs(np.sum(q[:-1, 0] * q[1:, 1] - q[1:, 0] * q[:-1, 1])) / 2
            if area_ < 12: continue
            best = None
            for a in np.unique(np.round(np.arctan2(*np.diff(q, axis=0).T) % (math.pi / 2), 2)):  # o menor retângulo em volta
                u = np.array([math.sin(a), math.cos(a)]); v = np.array([u[1], -u[0]]); pu, pv = q @ u, q @ v
                lu, lv = np.ptp(pu), np.ptp(pv)
                if best is None or lu * lv < best[0]: best = (lu * lv, lu, lv, u * (pu.max() + pu.min()) / 2 + v * (pv.max() + pv.min()) / 2, a)
            cheio, lu, lv, c, a = best; k = max(.72, math.sqrt(area_ / cheio)); lu, lv = lu * k, lv * k  # casa em L: mesma área
            if lv > lu: lu, lv, a = lv, lu, a + math.pi / 2
            if lv < 2.5: continue
            u = np.array([math.sin(a), math.cos(a)]); v = np.array([u[1], -u[0]])
            na_rua = lambda f: any(rua[min(H-1, int(round(p[1] / STEP))), min(W-1, int(round(p[0] / STEP)))] for p in (c + u * lu * f * i / 2 + v * lv * f * j / 2 for i in np.linspace(-1, 1, int(lu / 1.5) + 3) for j in np.linspace(-1, 1, int(lv / 1.5) + 3)))
            f = next((f for f in (1, .88, .76) if not na_rua(f)), None)
            if f is None: continue
            lu, lv = lu * f, lv * f
            nivel = t.get('building:levels', ''); nivel = int(float(nivel)) if nivel.replace('.', '').isdigit() else 0
            kind = 3 if tipo in ('church', 'chapel') else 0 if tipo in ('garage', 'garages', 'shed', 'hut', 'carport', 'farm_auxiliary') or area_ < 42 else 2 if tipo in ('apartments', 'hotel') or area_ > 330 else 1
            alt = lambda i, j: float(Z[tuple(int(round(k / STEP)) for k in (c + u * lu * i / 2 + v * lv * j / 2)[::-1])])
            if alt(1, 0) > alt(-1, 0): a += math.pi  # a frente olha para o vale
            chao_ = [alt(i, j) for i in (-1, 0, 1) for j in (-1, 0, 1)]
            out.append([round(c[0] * 10), round(c[1] * 10), round(lv * 10), round(lu * 10), round(math.degrees(a)) % 360, kind, min(nivel, 9), math.floor(min(chao_) * 10), math.ceil(max(chao_) * 10)])
            w2 = [c + u * (lu / 2 + 4) * i + v * (lv / 2 + 4) * j for i, j in ((-1, -1), (-1, 1), (1, 1), (1, -1))]; d.polygon([tuple(p / STEP) for p in w2], fill=1)
    json.dump([v for h in out for v in h], open(SAIDA + '/casas.json', 'w'), separators=(',', ':')); print('casas:', len(out), [sum(h[5] == k for h in out) for k in range(4)])
    return np.asarray(chao) > 0
os.makedirs(SAIDA, exist_ok=True); casa = casas() if LUGAR.INVERNO else None

for mask, cls in ((path, TERRA), (dirt, TERRA), (asphalt, ASFALTO)): C[mask] = cls
# Debaixo da mata o laser acerta poucos pontos e o chão sai facetado: suaviza de leve.
m = nd.gaussian_filter((C == MATA).astype(np.float32), 2) * ~plano; Z += (nd.gaussian_filter(Z, 1.2) - Z) * m

# --- inverno: o que era pasto, arbusto e cascalho some debaixo da neve
if LUGAR.INVERNO:
    mata = (C == MATA) & ~casa; pedra = (slope > 47) & ~mata & ~road & (C != LEITO); C[C == PEDRA] = GRAMA
    # Perto das casas e das estradas a neve é pisada e firme; no alto, funda.
    longe = nd.distance_transform_edt(~(asphalt | casa)) * STEP; fundo_ = (longe > 90 + wob() * 12) & (Z > 1500 + wob() * 40)
    C[np.isin(C, (GRAMA, ARBUSTO, CASCALHO, BREJO, NEVE, MATA))] = NEVE_FIRME; C[(C == NEVE_FIRME) & fundo_] = NEVE
    C[mata] = MATA_NEVE; C[pedra] = PEDRA; C[lago & ~road] = GELO; C[C == TERRA] = NEVE_BATIDA; C[asphalt] = ASFALTO

# --- cor: a foto, com o detalhe do laser por cima
rgb = LUGAR.cor(DADOS, e, n)
Image.fromarray(rgb[::4, ::4].clip(0, 255).astype(np.uint8)).save(SAIDA + '/../satelite.png')
alto = np.clip((Z - nd.gaussian_filter(Z, 6)) * .10, -.22, .22)[..., None]
tint = {ASFALTO: ((122, 122, 124), .95), TERRA: ((150, 128, 100), .85), CASCALHO: ((160, 156, 148), .55), LEITO: ((104, 116, 112), .7), NEVE: ((236, 242, 250), .6), GELO: ((205, 224, 236), .5), PEDRA: ((128, 122, 114), .4), MATA: ((66, 78, 40), .6), GRAMA: ((128, 142, 78), .4), ARBUSTO: ((126, 128, 82), .35), BREJO: ((104, 104, 66), .5)}
if LUGAR.INVERNO:
    # A foto é de verão: vira branco, e só pedra e mata guardam o desenho dela.
    lum = np.nan_to_num(rgb @ np.array((.3, .59, .11), np.float32), nan=90); grao = np.clip(wob() / 10, -1, 1)
    neve = np.stack([232 + grao * 5, 238 + grao * 4, 246 + grao * 3], -1).astype(np.float32); cinza = np.stack([lum * .95, lum * .97, lum], -1)
    rgb = neve.copy(); falha = np.clip((slope - 40) / 14 + grao * .5, 0, 1)[..., None]
    m = C == PEDRA; rgb[m] = (neve * (1 - falha * .8) + (cinza * .75 + 12) * falha * .8)[m]
    m = C == MATA_NEVE; rgb[m] = np.stack([lum * .42 + 42, lum * .46 + 50, lum * .4 + 48], -1)[m] * (1 + grao[m][:, None] * .25)
    tint = {ASFALTO: ((96, 98, 102), .95), NEVE_BATIDA: ((206, 210, 216), .8), LEITO: ((70, 86, 92), .85), GELO: ((214, 228, 238), .8)}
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
def pedaco(i, j):
    s = np.s_[j*K:j*K+K+1, i*K:i*K+K+1]; z = Z[s]; base = math.floor(float(z.min()))
    grava(f'{i}_{j}.bin', np.float32(base).tobytes() + cod(np.round((z - base) / .02)) + C[s].tobytes() + D[s].tobytes()); imagem(f'{i}_{j}.webp', rgb[s], 72)
with ThreadPoolExecutor(6) as fila: list(fila.map(lambda k: pedaco(k % NX, k // NX), range(NX * NZ)))
F = 16; grava('longe.bin', np.float32(0).tobytes() + cod(np.round((Z + D * .05)[::F, ::F] / .05))); imagem('longe.webp', np.asarray(Image.fromarray(rgb).resize((W // 5, H // 5), Image.LANCZOS)), 78)
R = 125; ew, nh = (NX*TILE + 2*FORA) // R + 1, (NZ*TILE + 2*FORA) // R + 1; ee = E0 - FORA + np.arange(ew) * R; nn = N0 + FORA - np.arange(nh) * R
la, lo = latlon(*np.meshgrid(ee, nn)); zo = np.maximum(0, terrarium(DADOS + '/z11', 11, la, lo)); grava('fora.bin', np.float32(0).tobytes() + cod(np.round(zo / .1)))
ho, vo = E0 - FORA + np.arange(1024) * (ew-1) * R / 1023, N0 + FORA - np.arange(1024) * (nh-1) * R / 1023
if LUGAR.INVERNO:
    # O horizonte sai do tipo de chão: mata escura, paredão de pedra, o resto neve.
    la, lo = latlon(*np.meshgrid(ho, vo)); alt = terrarium(DADOS + '/z11', 11, la, lo); qy, qx = np.gradient(nd.gaussian_filter(alt, 1), (nh-1) * R / 1023, (ew-1) * R / 1023); ing = np.degrees(np.arctan(np.hypot(qx, qy)))
    full = tifffile.TiffFile(DADOS + '/worldcover.tif').pages[0].asarray(); k = full.shape[0]; w10 = full[((LUGAR.WC[0] - la) / 3 * k).astype(int).clip(0, k-1), ((lo - LUGAR.WC[1]) / 3 * k).astype(int).clip(0, k-1)]
    mt = nd.gaussian_filter((w10 == 10).astype(np.float32), .8)[..., None]; pd = np.clip((ing - 33) / 14, 0, .8)[..., None] * (1 - mt)
    o = np.array((234, 240, 247)) * (1 - mt - pd) + np.array((74, 86, 80)) * mt + np.array((96, 98, 104)) * pd
else: o = LUGAR.cor(DADOS, ho, vo, 1.5)
imagem('fora.webp', o.clip(0, 255).astype(np.uint8), 75)
json.dump({**({'winter': True, 'houses': True, 'flora': LUGAR.FLORA} if LUGAR.INVERNO else {}), 'nx': NX, 'nz': NZ, 'tile': TILE, 'step': STEP, 'far': {'step': F*STEP, 'cols': Z[::F, ::F].shape[1], 'rows': Z[::F, ::F].shape[0]}, 'outer': {'margin': FORA, 'step': R, 'cols': ew, 'rows': nh}}, open(SAIDA + '/mapa.json', 'w'))
names = ['grama', 'asfalto', 'terra', 'cascalho', 'pedra', 'neve', 'gelo', 'mata', 'leito', 'arbusto', 'brejo', 'neve firme', 'mata com neve', 'neve batida']
print('chão:', ', '.join(f'{x} {100*(C==i).mean():.2f}%' for i, x in enumerate(names))); print(f'altura {Z.min():.0f} a {Z.max():.0f} m; {total/1e6:.1f} MB em {NX*NZ} pedaços')
np.savez(SAIDA + '/../grade.npz', C=C[::2, ::2], Z=Z[::2, ::2], D=D[::2, ::2], road=(asphalt*2+dirt+path)[::2, ::2]); Image.fromarray(rgb[::4, ::4]).save(SAIDA + '/../cor.png')
pal = np.array([(150,180,90),(40,40,44),(170,130,80),(190,186,176),(120,110,100),(245,248,255),(160,205,235),(50,100,50),(50,110,190),(160,160,90),(100,90,40),(225,230,245),(70,120,80),(200,180,150)], np.uint8); Image.fromarray(pal[C[::4, ::4]]).save(SAIDA + '/../chao.png')
