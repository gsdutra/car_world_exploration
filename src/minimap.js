// Minimapa: onde o carro está. No mapa real o norte fica em cima; nos outros, a direção da largada.
import { MapSketch, drawArrow } from './map-sketch.js';

const NEAR_REAL = 1600; // metros de largura no modo aproximado
const NEAR_FLAT = 160;
const MARGIN = 14; // px entre a seta e a borda

export class Minimap {
  constructor(button, canvas, near = false) {
    Object.assign(this, { button, canvas, near, context: canvas.getContext('2d'), area: null });
    this.resize = new ResizeObserver(() => this.#fit());
    this.resize.observe(canvas);
    this.setNear(near);
  }

  /**
   * area: { x0, z0, width, length, image, guide, real }, em metros. guide: as linhas de guia.json.
   * null esconde o minimapa.
   */
  show(area) {
    this.area = area;
    this.last = null;
    this.button.hidden = !area;
    if (!area) return;
    this.canvas.style.aspectRatio = `${area.width} / ${area.length}`;
    this.sketch = new MapSketch(area);
    this.#fit();
  }

  setNear(near) {
    this.near = near;
    this.last = null;
    this.button.setAttribute('aria-pressed', String(near));
  }

  #fit() {
    const { clientWidth, clientHeight } = this.canvas;
    if (!clientWidth) return;
    const ratio = Math.min(devicePixelRatio, 2);
    Object.assign(this.canvas, { width: Math.round(clientWidth * ratio), height: Math.round(clientHeight * ratio) });
    this.last = null;
  }

  /** x, z: posição do carro. yaw: para onde aponta; 0 é +Z. */
  update(x, z, yaw) {
    const { area, canvas, context: c, last } = this;
    if (!area || !canvas.clientWidth) return;
    const { x0, z0, width, length, real } = area;
    const ratio = canvas.width / canvas.clientWidth;
    const shown = this.near ? Math.min(width, real ? NEAR_REAL : NEAR_FLAT) : width;
    const scale = canvas.width / shown; // px por metro
    // Só redesenha quando algo mudaria na tela.
    if (last && Math.hypot(x - last.x, z - last.z) * scale < 0.4 && Math.abs(yaw - last.yaw) < 0.02) return;
    this.last = { x, z, yaw };

    // Aproximado, acompanha o carro sem mostrar o que fica fora do mapa.
    const half = [shown / 2, canvas.height / scale / 2];
    const cx = Math.max(x0 + half[0], Math.min(x0 + width - half[0], x));
    const cz = Math.max(z0 + half[1], Math.min(z0 + length - half[1], z));
    const way = real ? 1 : -1; // nos mapas de pista, a largada aponta para cima
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, canvas.width, canvas.height);
    c.setTransform(scale * way, 0, 0, scale * way, canvas.width / 2 - cx * scale * way, canvas.height / 2 - cz * scale * way);
    this.sketch.draw(c, ratio / scale, this.near);

    const px = canvas.width / 2 + (x - cx) * scale * way;
    const pz = canvas.height / 2 + (z - cz) * scale * way;
    const edge = MARGIN * ratio;
    drawArrow(c, Math.max(edge, Math.min(canvas.width - edge, px)), Math.max(edge, Math.min(canvas.height - edge, pz)), (real ? Math.PI : 0) - yaw, ratio);
  }
}
