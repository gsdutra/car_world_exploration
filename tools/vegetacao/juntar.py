"""Prepara public/texturas/plantas.webp a partir de atlas.png. Uso: python juntar.py <atlas.png>"""
import sys
from pathlib import Path
import numpy as np
from PIL import Image
from scipy.ndimage import distance_transform_edt

a = np.asarray(Image.open(sys.argv[1]).convert('RGBA'))
rgb, alpha = a[..., :3].copy(), a[..., 3]
out = np.zeros_like(rgb)
# Estica a cor das folhas para a parte transparente de cada foto; senão surge uma borda escura de longe.
for j in range(0, 2048, 512):
    for i in range(0, 2048, 512):
        s = np.s_[j:j + 512, i:i + 512]
        solid = alpha[s] > 200
        if not solid.any(): continue
        _, (y, x) = distance_transform_edt(~solid, return_indices=True)
        out[s] = rgb[s][y, x]
        # Longe das folhas, a cor média: comprime melhor e serve para as versões pequenas da textura.
        far = _ > 24
        out[s][far] = rgb[s][solid].mean(0)
to = Path(__file__).resolve().parents[2] / 'public' / 'texturas' / 'plantas.webp'
Image.fromarray(np.dstack([out, alpha])).save(to, quality=82, alpha_quality=85, method=6, exact=True)
print(to.stat().st_size // 1024, 'KB')
