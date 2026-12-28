// Peças de pista. Só contas, sem Three.js nem Rapier: a física e o cenário leem a mesma malha.
//
// Cada peça nasce apontando para +Z (a frente do carro na largada), com o começo na origem;
// `at: [x, z]` e `yaw` (graus, positivo vira à esquerda) dizem onde ela fica no mapa.

const RAD = Math.PI / 180;
const STRIPE = 0.3; // largura da faixa pintada nas bordas, em metros
const EDGE = 0.9; // quanto a borda do loop sobe, em metros

function placer({ at: [x0, z0] = [0, 0], yaw = 0 }) {
  const s = Math.sin(yaw * RAD);
  const c = Math.cos(yaw * RAD);
  return ([x, y, z]) => [x0 + x * c + z * s, y, z0 - x * s + z * c];
}

const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/**
 * Superfície de rodar, com laterais e fundo.
 * point(u, v): ponto do topo, com u de 0 a 1 ao longo da pista e v de 0 a 1 da direita para a esquerda.
 * under(u, v): ponto do fundo; sem ele, as laterais descem até um pouco abaixo do chão.
 */
function surface({ rows, cols, width, point, under, place }) {
  const top = { positions: [], uvs: [], indices: [] };
  const sides = { positions: [], indices: [] };
  const stripes = { positions: [], indices: [] };
  const at = (u, v) => place(point(u, v));
  const below = (u, v) => {
    if (under) return place(under(u, v));
    const [x, , z] = at(u, v);
    return [x, -0.25, z];
  };

  let along = 0;
  for (let i = 0; i <= rows; i++) {
    const u = i / rows;
    if (i) along += distance(at((i - 1) / rows, 0.5), at(u, 0.5));
    for (let j = 0; j <= cols; j++) {
      top.positions.push(...at(u, j / cols));
      top.uvs.push(((j / cols - 0.5) * width) / 10, along / 10);
    }
  }
  const grid = (mesh, across) => {
    for (let i = 0; i < rows; i++) {
      for (let j = 0; j < across; j++) {
        const a = i * (across + 1) + j;
        const b = a + across + 1;
        mesh.indices.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
  };
  grid(top, cols);

  const quad = (a, b, c, d) => {
    const n = sides.positions.length / 3;
    sides.positions.push(...a, ...b, ...c, ...d);
    sides.indices.push(n, n + 1, n + 2, n, n + 2, n + 3);
  };
  for (let i = 0; i < rows; i++) {
    const [u, w] = [i / rows, (i + 1) / rows];
    quad(at(u, 0), below(u, 0), below(w, 0), at(w, 0));
    quad(at(w, 1), below(w, 1), below(u, 1), at(u, 1));
    for (let j = 0; under && j < cols; j++) {
      const [v, x] = [j / cols, (j + 1) / cols];
      quad(below(u, v), below(u, x), below(w, x), below(w, v));
    }
  }
  for (let j = 0; j < cols; j++) {
    const [v, w] = [j / cols, (j + 1) / cols];
    quad(at(0, w), below(0, w), below(0, v), at(0, v));
    quad(at(1, v), below(1, v), below(1, w), at(1, w));
  }

  // A faixa segue os triângulos do topo, e não a curva exata, para não afundar neles.
  const inset = (STRIPE / width) * cols;
  const near = (u, edge, next) => {
    const [a, b] = [at(u, edge), at(u, next)];
    return a.map((value, k) => value + (b[k] - value) * inset);
  };
  for (const right of [true, false]) {
    const start = stripes.positions.length / 3;
    for (let i = 0; i <= rows; i++) {
      const u = i / rows;
      stripes.positions.push(...(right ? [...at(u, 0), ...near(u, 0, 1 / cols)] : [...near(u, 1, 1 - 1 / cols), ...at(u, 1)]));
    }
    for (let i = 0; i < rows; i++) {
      const a = start + i * 2;
      stripes.indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  }
  return { top, sides, stripes };
}

/** Pista reta com o perfil dado: height(z) para z de 0 a length. */
function strip({ width, length, height, step = 0.4, ...where }) {
  return surface({
    rows: Math.ceil(length / step), cols: 2, width, place: placer(where),
    point: (u, v) => [(v - 0.5) * width, height(u * length), u * length],
  });
}

/** Sobe em curva e termina reto, para o carro não sair girando. s e resultado de 0 a 1. */
const rise = (s) => (s < 0.6 ? s * s : 0.36 + 1.2 * (s - 0.6)) / 0.84;
const smooth = (s) => { const t = Math.max(0, Math.min(1, s)); return t * t * (3 - 2 * t); };

/** Rampa de salto, com a ponta solta. */
export const kicker = ({ length, height, ...rest }) =>
  strip({ length, height: (z) => height * rise(z / length), ...rest });

/** Descida para pousar depois de um salto. */
export const landing = ({ length, height, ...rest }) =>
  strip({ length, height: (z) => height * rise(1 - z / length), ...rest });

/** Sobe, anda no plano e desce. */
export const tabletop = ({ ramp, flat, height, ...rest }) =>
  strip({ length: ramp * 2 + flat, height: (z) => height * smooth(Math.min(z, ramp * 2 + flat - z) / ramp), ...rest });

/** Lombada. */
export const bump = ({ length = 2, height = 0.12, ...rest }) =>
  strip({ length, step: 0.1, height: (z) => height * Math.sin((Math.PI * z) / length) ** 2, ...rest });

/** Parede curva, como as de skate, com um patamar no alto. Sobe na direção da peça. */
export function quarterPipe({ radius, angle = 60, deck = 3, ...rest }) {
  const run = radius * Math.sin(angle * RAD);
  const top = radius * (1 - Math.cos(angle * RAD));
  return strip({ length: run + deck, step: 0.3, height: (z) => (z < run ? radius - Math.sqrt(radius ** 2 - z ** 2) : top), ...rest });
}

/**
 * Curva inclinada. Começa e termina plana, no nível do chão.
 * radius: até o meio da pista. side: 1 vira à esquerda, -1 à direita.
 */
export function bankedTurn({ radius, width, height, angle = 180, side = 1, ...where }) {
  const ease = 40 / angle; // parte da curva usada para inclinar
  return surface({
    rows: Math.ceil((radius * angle * RAD) / 1.2), cols: 10, width, place: placer(where),
    point: (u, v) => {
      const out = side > 0 ? 1 - v : v; // 0 na borda de dentro
      const r = radius + (out - 0.5) * width;
      const a = u * angle * RAD;
      const bank = smooth(u / ease) * smooth((1 - u) / ease);
      return [side * (radius - r * Math.cos(a)), height * bank * out ** 2, r * Math.sin(a)];
    },
  });
}

/**
 * Loop em gota: mais aberto embaixo, para não esmagar a suspensão, e mais fechado no alto.
 *
 * A saída precisa ficar ao lado da entrada. Em vez de obrigar o jogador a virar, o loop inteiro
 * fica um pouco torto em relação à pista: seguindo reto, o carro sai reto na faixa do lado.
 *
 * A pista é uma calha: as bordas levantadas encurtam o caminho por fora e trazem de volta ao meio
 * quem entrou torto.
 *
 * length: metros de pista. shift: distância entre a faixa de entrada e a de saída.
 * side: 1 sai à esquerda, -1 à direita.
 */
export function loop({ length, width, shift, side = 1, ease = 0.3, thickness = 0.35, ...where }) {
  const { points, exit } = loopProfile(length, ease);
  const skew = Math.asin(shift / (length - exit));
  const [s, c] = [Math.sin(skew), Math.cos(skew)];
  const sample = (u, v, depth) => {
    const { x, y, turn } = points(u);
    const across = u * length * Math.tan(skew) + ((v - 0.5) * width * side) / c;
    const forward = x + depth * Math.sin(turn);
    return [side * (across * c - forward * s), y - depth * Math.cos(turn), forward * c + across * s];
  };
  const gutter = (u, v) => EDGE * (2 * v - 1) ** 2 * smooth((Math.min(u, 1 - u) * length) / 8);
  return surface({
    rows: Math.ceil(length / 0.35), cols: 10, width, place: placer(where),
    point: (u, v) => sample(u, v, -gutter(u, v)),
    under: (u, v) => sample(u, v, thickness - gutter(u, v)),
  });
}

/** Onde a pista sai do loop, em relação à entrada: { x: lado, z: frente }. */
export function loopExit({ length, shift, side = 1, ease = 0.3 }) {
  const { exit } = loopProfile(length, ease);
  const skew = Math.asin(shift / (length - exit));
  return { x: side * shift, z: exit * Math.cos(skew) + length * Math.tan(skew) * Math.sin(skew) };
}

/** Altura do ponto mais alto. */
export const loopHeight = ({ length, ease = 0.3 }) => loopProfile(length, ease).points(0.5).y;

function loopProfile(length, ease) {
  const N = 2000;
  const turn = (u) => 2 * Math.PI * u - ease * Math.sin(2 * Math.PI * u);
  const xs = [0];
  const ys = [0];
  for (let i = 0; i < N; i++) {
    const a = turn((i + 0.5) / N);
    xs.push(xs[i] + (Math.cos(a) * length) / N);
    ys.push(ys[i] + (Math.sin(a) * length) / N);
  }
  const points = (u) => {
    const k = Math.min(N - 1, Math.floor(u * N));
    const f = u * N - k;
    return { x: xs[k] + (xs[k + 1] - xs[k]) * f, y: ys[k] + (ys[k + 1] - ys[k]) * f, turn: turn(u) };
  };
  return { points, exit: xs[N] };
}

/** Faixas pintadas no chão. Só desenho. */
export function lane({ length, width, ...where }) {
  const place = placer(where);
  const mesh = { positions: [], indices: [] };
  for (const side of [-1, 1]) rect(mesh, place, (side * width) / 2, 0, 0.15, length);
  return { paint: mesh };
}

/** Setas no chão, apontando para a frente da peça. */
export function arrows({ count = 3, gap = 5, size = 2.4, ...where }) {
  const place = placer(where);
  const mesh = { positions: [], indices: [] };
  for (let i = 0; i < count; i++) {
    const z = i * gap;
    for (const side of [-1, 1]) {
      const n = mesh.positions.length / 3;
      for (const [x, dz] of [[0, size], [0, size - 0.9], [side * size * 0.6, 0.35], [side * size * 0.6, -0.55]]) mesh.positions.push(...place([x, 0.012, z + dz]));
      mesh.indices.push(...(side > 0 ? [n, n + 1, n + 2, n + 1, n + 3, n + 2] : [n, n + 2, n + 1, n + 1, n + 2, n + 3]));
    }
  }
  return { paint: mesh };
}

function rect(mesh, place, x, z, w, l) {
  const n = mesh.positions.length / 3;
  for (const [dx, dz] of [[-w / 2, 0], [w / 2, 0], [-w / 2, l], [w / 2, l]]) mesh.positions.push(...place([x + dx, 0.012, z + dz]));
  mesh.indices.push(n, n + 2, n + 1, n + 1, n + 2, n + 3);
}

// --- Objetos soltos, que o carro derruba ---------------------------------------

export const cone = (x, z) => ({ kind: 'cone', position: [x, 0.35, z], radius: 0.2, height: 0.7, mass: 3 });
export const crate = (x, y, z, yaw = 0) => ({ kind: 'crate', position: [x, y, z], yaw: yaw * RAD, size: 1, mass: 25 });

/** Pirâmide de caixas de frente para quem vem de +Z ou -Z. */
export function crateStack({ at: [x, z], base }) {
  const list = [];
  for (let row = 0; row < base; row++) {
    for (let i = 0; i < base - row; i++) list.push(crate(x + (i - (base - row - 1) / 2) * 1.04, 0.5 + row * 1.002, z));
  }
  return list;
}
