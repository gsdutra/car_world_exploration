// A tela que abre antes de dirigir num mapa real: o mapa visto de cima, para escolher onde o carro começa.
import { MapSketch, drawArrow, drawSpot } from './map-sketch.js';
import { readHouses } from './house-plan.js';

const CLOSEST = 1.5; // px por metro no máximo de aproximação
const DETAIL = 0.22; // a partir daqui, a foto nítida de cada pedaço
const EDGE = 60; // metros da borda do mapa onde não dá para começar
const DRAG = 5; // px que o ponteiro anda antes de virar arrasto

const clamp = (v, low, high) => Math.max(low, Math.min(high, v));

/** O ponto de estrada mais perto de (x, z), até `reach` metros: { x, z, yaw em graus } ou null. */
export function nearestRoad(roads, x, z, reach) {
  let best = null;
  let least = reach;
  for (const { line } of roads) {
    for (let k = 0; k + 3 < line.length; k += 2) {
      const [ax, az] = [line[k] / 10, line[k + 1] / 10];
      const [dx, dz] = [line[k + 2] / 10 - ax, line[k + 3] / 10 - az];
      const t = clamp(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1), 0, 1);
      const d = Math.hypot(ax + dx * t - x, az + dz * t - z);
      if (d >= least || !(dx || dz)) continue;
      least = d;
      best = { x: ax + dx * t, z: az + dz * t, yaw: (Math.atan2(dx, dz) * 180) / Math.PI };
    }
  }
  return best;
}

export class StartPicker {
  /** dialog: o <dialog> do index.html. */
  constructor(dialog) {
    const $ = (name) => dialog.querySelector(`[data-pick='${name}']`);
    Object.assign(this, { dialog, canvas: $('map'), pins: $('pins'), loading: $('loading'), go: $('go'), known: new Map(), fingers: new Map() });
    this.context = this.canvas.getContext('2d');
    this.go.addEventListener('click', () => this.#finish(this.start));
    $('back').addEventListener('click', () => this.#finish(null));
    $('closer').addEventListener('click', () => this.#zoom(1.8));
    $('farther').addEventListener('click', () => this.#zoom(1 / 1.8));
    dialog.addEventListener('close', () => this.#finish(null));
    new ResizeObserver(() => this.#fit()).observe(this.canvas);

    const { canvas } = this;
    const at = (e) => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    canvas.addEventListener('mousedown', (e) => e.preventDefault()); // o foco fica no botão, e Enter continua valendo
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.#zoom(Math.exp(-clamp(e.deltaY * (e.deltaMode ? 30 : 1), -120, 120) * (e.ctrlKey ? 0.012 : 0.004)), ...at(e));
    }, { passive: false });
    canvas.addEventListener('dblclick', (e) => this.#zoom(2, ...at(e)));
    canvas.addEventListener('pointerdown', (e) => {
      if (!this.area || e.button) return;
      canvas.setPointerCapture(e.pointerId);
      if (!this.fingers.size) this.moved = 0;
      this.fingers.set(e.pointerId, at(e));
    });
    canvas.addEventListener('pointermove', (e) => {
      const from = this.fingers.get(e.pointerId);
      if (!from) return;
      const to = at(e);
      const other = [...this.fingers].find(([id]) => id !== e.pointerId)?.[1];
      this.moved += Math.hypot(to[0] - from[0], to[1] - from[1]);
      if (other) {
        // Dois dedos: a distância entre eles aproxima, e o meio arrasta.
        const spread = (p) => Math.hypot(p[0] - other[0], p[1] - other[1]) || 1;
        this.#zoom(spread(to) / spread(from), (to[0] + other[0]) / 2, (to[1] + other[1]) / 2);
      }
      if (this.moved > DRAG) this.#pan((to[0] - from[0]) / (other ? 2 : 1), (to[1] - from[1]) / (other ? 2 : 1));
      this.fingers.set(e.pointerId, to);
    });
    const lift = (e) => {
      if (!this.fingers.delete(e.pointerId) || e.type !== 'pointerup' || this.moved > DRAG) return;
      this.#pick(...at(e));
    };
    canvas.addEventListener('pointerup', lift);
    canvas.addEventListener('pointercancel', lift);
  }

  /**
   * Abre o mapa. read(nome): bytes de um arquivo dele. url: a pasta. places: lugares sugeridos. last: a última escolha.
   * Devolve { x, z, yaw, free }, em metros a partir do canto noroeste, ou null se a pessoa voltou.
   */
  async open({ url, read, places, last }) {
    this.area = null;
    this.fingers.clear();
    this.go.disabled = true;
    this.loading.hidden = false;
    this.pins.replaceChildren();
    this.context.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.dialog.showModal();
    const answer = new Promise((resolve) => { this.answer = resolve; });
    try {
      if (!this.known.has(url)) this.known.set(url, await this.#load(url, read));
    } catch (error) {
      this.#finish(null);
      throw error;
    }
    if (!this.answer) return answer; // voltou antes de carregar
    Object.assign(this, this.known.get(url), { places, start: last ?? { ...places[0] }, view: null });
    this.pins.replaceChildren(...places.map((place) => {
      const button = document.createElement('button');
      Object.assign(button, { type: 'button', textContent: place.name });
      button.addEventListener('click', () => {
        this.start = { x: place.x, z: place.z, yaw: place.yaw };
        this.#draw();
      });
      return button;
    }));
    this.loading.hidden = true;
    this.go.disabled = false;
    this.go.focus();
    this.#fit();
    return answer;
  }

  async #load(url, read) {
    const json = async (name) => JSON.parse(new TextDecoder().decode(await read(name)));
    const picture = new Image();
    picture.src = `${url}longe.webp`;
    const [info, guide, roads] = await Promise.all([json('mapa.json'), json('guia.json'), json('estradas.json'), picture.decode()]);
    const houses = info.houses ? readHouses(await json('casas.json')) : [];
    const area = { x0: 0, z0: 0, width: info.nx * info.tile, length: info.nz * info.tile, image: picture, guide, houses };
    return { url, info, roads, area, sketch: new MapSketch(area), photos: new Map() };
  }

  #finish(start) {
    const { answer } = this;
    this.answer = null;
    if (this.dialog.open) this.dialog.close();
    answer?.(start);
  }

  #fit() {
    const { clientWidth: w, clientHeight: h } = this.canvas;
    if (!w || !h) return;
    this.ratio = Math.min(devicePixelRatio, 2);
    Object.assign(this.canvas, { width: Math.round(w * this.ratio), height: Math.round(h * this.ratio) });
    if (!this.area) return;
    const { width, length } = this.area;
    this.widest = Math.min(w / width, h / length);
    this.view ??= { x: width / 2, z: length / 2, scale: this.widest };
    this.#move(this.view.x, this.view.z, this.view.scale);
  }

  /** Centro em metros e px por metro, sem deixar o mapa sair da tela. */
  #move(x, z, scale) {
    const { area: { width, length }, canvas } = this;
    const zoom = clamp(scale, this.widest, CLOSEST);
    const keep = (v, size, shown) => (shown >= size ? size / 2 : clamp(v, shown / 2, size - shown / 2));
    this.view = { scale: zoom, x: keep(x, width, canvas.clientWidth / zoom), z: keep(z, length, canvas.clientHeight / zoom) };
    this.#draw();
  }

  #pan(dx, dy) {
    const { x, z, scale } = this.view;
    this.#move(x - dx / scale, z - dy / scale, scale);
  }

  /** Aproxima sem tirar do lugar o ponto (px, py) da tela. */
  #zoom(times, px = this.canvas.clientWidth / 2, py = this.canvas.clientHeight / 2) {
    if (!this.area) return;
    const { x, z, scale } = this.view;
    const next = clamp(scale * times, this.widest, CLOSEST);
    const [dx, dy] = [px - this.canvas.clientWidth / 2, py - this.canvas.clientHeight / 2];
    this.#move(x + dx / scale - dx / next, z + dy / scale - dy / next, next);
  }

  #pick(px, py) {
    const { area: { width, length }, view, canvas } = this;
    const x = view.x + (px - canvas.clientWidth / 2) / view.scale;
    const z = view.z + (py - canvas.clientHeight / 2) / view.scale;
    if (x < 0 || z < 0 || x > width || z > length) return;
    const spot = { x: clamp(x, EDGE, width - EDGE), z: clamp(z, EDGE, length - EDGE) };
    // Perto de uma estrada, começa em cima dela e na direção dela, virado para o lado do meio do mapa.
    const road = nearestRoad(this.roads, spot.x, spot.z, clamp(12 / view.scale, 12, 150));
    const inside = road && road.x > EDGE && road.z > EDGE && road.x < width - EDGE && road.z < length - EDGE;
    if (inside) {
      const a = (road.yaw * Math.PI) / 180;
      const away = Math.sin(a) * (width / 2 - road.x) + Math.cos(a) * (length / 2 - road.z) < 0;
      this.start = { x: road.x, z: road.z, yaw: road.yaw + (away ? 180 : 0), road: true, free: true };
    } else this.start = { ...spot, yaw: 0, free: true };
    this.#draw();
  }

  #draw() {
    if (this.pending) return;
    this.pending = true;
    requestAnimationFrame(() => {
      this.pending = false;
      if (this.area && this.view && this.dialog.open) this.#paint();
    });
  }

  #paint() {
    const { context: c, canvas, view, ratio, sketch, area, start } = this;
    const scale = view.scale * ratio;
    const px = (x) => canvas.width / 2 + (x - view.x) * scale;
    const py = (z) => canvas.height / 2 + (z - view.z) * scale;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, canvas.width, canvas.height);
    c.save();
    c.setTransform(scale, 0, 0, scale, px(0), py(0));
    c.beginPath();
    c.rect(0, 0, area.width, area.length);
    c.clip();
    c.drawImage(area.image, 0, 0, area.width, area.length);
    if (view.scale > DETAIL) this.#drawPhotos(c, 0.5 / scale);
    sketch.drawLines(c, 1 / view.scale, view.scale > 0.12);
    c.restore();
    // Fora da estrada a direção depende da ladeira (wild.js), então só marca o ponto.
    if (start.free && !start.road) drawSpot(c, px(start.x), py(start.z), ratio * 1.4);
    else drawArrow(c, px(start.x), py(start.z), Math.PI - (start.yaw * Math.PI) / 180, ratio * 1.4);
    this.places.forEach((place, k) => {
      const pin = this.pins.children[k];
      pin.style.translate = `${px(place.x) / ratio}px ${py(place.z) / ratio}px`;
      pin.setAttribute('aria-pressed', String(place.x === start.x && place.z === start.z));
    });
  }

  /** A foto nítida dos pedaços à vista. Cada uma chega quando dá, e aí redesenha. */
  #drawPhotos(c, seam) {
    const { info: { tile, nx, nz }, view, canvas, photos, url } = this;
    const [w, h] = [canvas.clientWidth / view.scale / 2, canvas.clientHeight / view.scale / 2];
    for (let j = Math.max(0, Math.floor((view.z - h) / tile)); j <= Math.min(nz - 1, (view.z + h) / tile); j++) {
      for (let i = Math.max(0, Math.floor((view.x - w) / tile)); i <= Math.min(nx - 1, (view.x + w) / tile); i++) {
        const key = `${i}_${j}`;
        let photo = photos.get(key);
        if (!photo) {
          photos.set(key, (photo = new Image()));
          photo.onload = () => this.#draw();
          photo.src = `${url}${key}.webp`;
        }
        if (photo.complete && photo.naturalWidth) c.drawImage(photo, i * tile, j * tile, tile + seam, tile + seam);
      }
    }
  }
}
