// Minimapa: onde o carro está. No mapa real o norte fica em cima; nos outros, a direção da largada.
const NEAR_REAL = 1600; // metros de largura no modo aproximado
const NEAR_FLAT = 160;
const MARGIN = 14; // px entre a seta e a borda
const ROAD = '#ffffff';
const TRAIL = '#ffd9a0';
const WATER = '#5fc3ea';

/** Junta as linhas num desenho só. Cada linha é [x, z, x, z…]. */
function path(lines, { x0, z0 }, close = false) {
  const p = new Path2D();
  for (const line of lines) {
    for (let k = 0; k < line.length; k += 2) p[k ? 'lineTo' : 'moveTo'](x0 + line[k], z0 + line[k + 1]);
    if (close) p.closePath();
  }
  return p;
}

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
    const { guide } = area;
    this.lines = guide && {
      water: path(guide.water, area, true), rivers: path(guide.rivers, area), streams: path(guide.streams, area),
      trails: path(guide.trails, area), roads: path(guide.roads, area),
    };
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
    c.drawImage(area.image, x0, z0, width, length);
    if (this.lines) this.#drawLines(ratio / scale);

    const px = canvas.width / 2 + (x - cx) * scale * way;
    const pz = canvas.height / 2 + (z - cz) * scale * way;
    const edge = MARGIN * ratio;
    c.setTransform(1, 0, 0, 1, Math.max(edge, Math.min(canvas.width - edge, px)), Math.max(edge, Math.min(canvas.height - edge, pz)));
    c.rotate((real ? Math.PI : 0) - yaw);
    c.scale(ratio, ratio);
    c.beginPath();
    c.moveTo(0, -11);
    c.lineTo(8, 9);
    c.lineTo(0, 5);
    c.lineTo(-8, 9);
    c.closePath();
    c.lineJoin = 'round';
    c.lineWidth = 4;
    c.strokeStyle = '#fff';
    c.stroke();
    c.fillStyle = '#f2561d';
    c.fill();
  }

  /** px: quantos metros tem um pixel da tela. */
  #drawLines(px) {
    const { context: c, lines, near } = this;
    const draw = (line, color, size) => {
      c.strokeStyle = color;
      c.lineWidth = size * px;
      c.stroke(line);
    };
    c.lineJoin = c.lineCap = 'round';
    c.fillStyle = WATER;
    c.fill(lines.water, 'evenodd');
    if (near) draw(lines.streams, WATER, 1);
    draw(lines.rivers, WATER, near ? 2.5 : 1.5);
    if (near) {
      c.setLineDash([5 * px, 4 * px]);
      draw(lines.trails, TRAIL, 1.5);
      c.setLineDash([]);
    }
    draw(lines.roads, '#15191e', near ? 5 : 3.5);
    draw(lines.roads, ROAD, near ? 3 : 2);
  }
}
