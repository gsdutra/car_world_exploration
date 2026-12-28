// O desenho de um mapa visto de cima: a foto, água, trilhas, casas e estradas. Usado no minimapa e na escolha da largada.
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

/** As casas vistas de cima. */
function homes({ x0, z0, houses }) {
  const p = new Path2D();
  for (const { x, z, w, l, yaw } of houses) {
    const [s, c] = [Math.sin(yaw), Math.cos(yaw)];
    [[-w, -l], [w, -l], [w, l], [-w, l]].forEach(([a, b], k) => p[k ? 'lineTo' : 'moveTo'](x0 + x + (a * c + b * s) / 2, z0 + z + (b * c - a * s) / 2));
    p.closePath();
  }
  return p;
}

export class MapSketch {
  /** area: { x0, z0, width, length, image, guide, houses }, em metros. guide: as linhas de guia.json. */
  constructor(area) {
    this.area = area;
    const { guide } = area;
    this.lines = guide && {
      water: path(guide.water, area, true), rivers: path(guide.rivers, area), streams: path(guide.streams, area),
      trails: path(guide.trails, area), roads: path(guide.roads, area),
    };
    this.homes = area.houses?.length ? homes(area) : null;
  }

  /** c: contexto 2D já em metros. px: quantos metros tem um pixel da tela. near: mostra também o que é miúdo. */
  draw(c, px, near) {
    const { x0, z0, width, length, image } = this.area;
    c.drawImage(image, x0, z0, width, length);
    if (this.lines) this.drawLines(c, px, near);
  }

  drawLines(c, px, near) {
    const { lines } = this;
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
    if (this.homes) {
      c.fillStyle = '#8a4a2f';
      c.fill(this.homes);
    }
    draw(lines.roads, '#15191e', near ? 5 : 3.5);
    draw(lines.roads, ROAD, near ? 3 : 2);
  }
}

/** A seta do carro em (x, y), em pixels do canvas. turn: giro em radianos; 0 aponta para cima. */
export function drawArrow(c, x, y, turn, size) {
  c.setTransform(1, 0, 0, 1, x, y);
  c.rotate(turn);
  c.scale(size, size);
  c.beginPath();
  c.moveTo(0, -11);
  c.lineTo(8, 9);
  c.lineTo(0, 5);
  c.lineTo(-8, 9);
  c.closePath();
  c.lineJoin = 'round';
  paint(c);
}

/** Um ponto sem direção. */
export function drawSpot(c, x, y, size) {
  c.setTransform(size, 0, 0, size, x, y);
  c.beginPath();
  c.arc(0, 0, 7, 0, 7);
  paint(c);
}

function paint(c) {
  c.lineWidth = 4;
  c.strokeStyle = '#fff';
  c.stroke();
  c.fillStyle = '#f2561d';
  c.fill();
}
