// As casas de um mapa real: chalés montados na hora, com o lugar, o tamanho e a direção de casas.json. O resto
// (cores, andares, janelas, sacada) é sorteado, sempre igual para a mesma casa. Tudo usa um material só.
import * as THREE from 'three';
import { NEXT_FRAME, finish } from './steps.js';
import { MEAN, loadStack, sunlight } from './ground.js';
import { daylight } from './air.js';
import { towerOf } from './house-plan.js';

const NEAR = 330; // até aqui, em metros, com sacada, beiral e chaminé
const PREPARE = 520; // começa a montar os detalhes antes de precisar deles
const VISIBLE = 5200;
const BLOCK = 256; // casas que viram uma malha só, em metros; maior que isso, montar uma delas dá tranco

// O que cada superfície desenha (ver PAINT). O lugar na superfície vem em uv, em metros; nas janelas, de 0 a 1.
const [PLASTER, WOOD, SNOW, WINDOW, SHUTTERED, STONE, PLAIN, RAIL, DOOR, CLOCK] = Array.from({ length: 10 }, (_, k) => k);

// Texturas das paredes, cinza-médio como as do chão (tools/texturas/gerar.py): só multiplicam a cor da casa.
const LAYERS = ['tabua', 'reboco', 'alvenaria'];
const SNOW_LAYER = 5; // a neve do telhado é a do chão (LAYERS, em ground.js)

export async function loadWalls(anisotropy) {
  const [color, relief] = await Promise.all([
    loadStack(LAYERS, 'cor', 512, anisotropy, THREE.SRGBColorSpace),
    loadStack(LAYERS, 'relevo', 512, anisotropy, THREE.NoColorSpace),
  ]);
  return { color, relief, dispose: () => { color.dispose(); relief.dispose(); } };
}

// Cores em luz linear.
const WHITE = [0.8, 0.84, 0.9];
const GREY = [0.27, 0.26, 0.25];
const DARK = [0.07, 0.045, 0.03];

/** Junta superfícies planas numa malha só. */
class Walls {
  constructor() {
    Object.assign(this, { position: [], normal: [], color: [], uv: [], surface: [], index: [] });
  }

  /** Passa a escrever nos eixos de uma casa: +Z é a frente, y é a altura acima do mar. */
  place(h, ox, level, oz) {
    Object.assign(this, { s: Math.sin(h.yaw), c: Math.cos(h.yaw), ox: h.x - ox, oy: -level, oz: h.z - oz });
  }

  /** Polígono convexo de 3 ou 4 cantos, virado para `out`. uvs: um par por canto. */
  face(points, out, color, surface, uvs) {
    const { s, c } = this;
    const from = this.surface.length;
    const [a, b, d] = points;
    const [p, q] = [[b[0] - a[0], b[1] - a[1], b[2] - a[2]], [d[0] - a[0], d[1] - a[1], d[2] - a[2]]];
    let n = [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
    const size = Math.hypot(...n) || 1;
    const away = n[0] * out[0] + n[1] * out[1] + n[2] * out[2] < 0 ? -1 : 1;
    n = n.map((v) => (v / size) * away);
    points.forEach(([x, y, z], k) => {
      this.position.push(x * c + z * s + this.ox, y + this.oy, -x * s + z * c + this.oz);
      this.normal.push(n[0] * c + n[2] * s, n[1], -n[0] * s + n[2] * c);
      this.color.push(...color);
      this.uv.push(...uvs[k]);
      this.surface.push(surface);
    });
    for (let k = 1; k < points.length - 1; k++) this.index.push(from, ...(away > 0 ? [from + k, from + k + 1] : [from + k + 1, from + k]));
  }

  /** Caixa; skip: lados que ninguém vê, entre 'x', '-x', 'y', '-y', 'z' e '-z'. */
  box(x0, x1, y0, y1, z0, z1, color, surface, skip = '-y') {
    const no = skip.split(' ');
    const side = (name, points, out, uv) => { if (!no.includes(name)) this.face(points, out, color, surface, points.map(uv)); };
    side('x', [[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]], [1, 0, 0], ([, y, z]) => [z, y]);
    side('-x', [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], [-1, 0, 0], ([, y, z]) => [z, y]);
    side('z', [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], [0, 0, 1], ([x, y]) => [x, y]);
    side('-z', [[x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [x1, y0, z0]], [0, 0, -1], ([x, y]) => [x, y]);
    side('y', [[x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0]], [0, 1, 0], ([x, , z]) => [x, z]);
    side('-y', [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], [0, -1, 0], ([x, , z]) => [x, z]);
  }

  /** Um perfil convexo em (x, y), esticado de z0 a z1. */
  extrude(profile, z0, z1, color, surface) {
    const middle = profile.reduce(([x, y], p) => [x + p[0] / profile.length, y + p[1] / profile.length], [0, 0]);
    profile.forEach((p, k) => {
      const q = profile[(k + 1) % profile.length];
      const long = Math.hypot(q[0] - p[0], q[1] - p[1]);
      const out = [(p[0] + q[0]) / 2 - middle[0], (p[1] + q[1]) / 2 - middle[1], 0];
      this.face([[...p, z0], [...q, z0], [...q, z1], [...p, z1]], out, color, surface, [[z0, 0], [z0, long], [z1, long], [z1, 0]]);
    });
    if (profile.length > 4) return;
    for (const [z, way] of [[z0, -1], [z1, 1]]) this.face(profile.map((p) => [...p, z]), [0, 0, way], color, surface, profile);
  }

  build() {
    const g = new THREE.BufferGeometry();
    for (const [name, size] of [['position', 3], ['normal', 3], ['color', 3], ['uv', 2], ['surface', 1]]) g.setAttribute(name, new THREE.Float32BufferAttribute(this[name], size));
    g.setIndex(this.index);
    return g;
  }
}

/** Uma casa. close: com os detalhes que só se veem de perto. */
function house(b, h, close) {
  const { luck, w, l, floors, tall, floor, eave, rise, style } = h;
  const [x, z] = [w / 2, l / 2];
  const base = h.low - (close ? 1.5 : 6);
  const church = h.kind === 3;
  const shed = h.kind === 0;
  // No chalé o térreo é caiado e o resto é de madeira, um pouco saliente.
  const split = style === 'chalet' ? floor + tall : style === 'wood' ? floor : eave;
  const skins = [[base, floor, h.plaster.map((v) => v * 0.55), STONE, 0]];
  if (split > floor) skins.push([floor, Math.min(split, eave), h.plaster, PLASTER, 0]);
  if (split < eave) skins.push([split, eave, h.wood, WOOD, style === 'chalet' ? 0.12 : 0]);
  for (const [y0, y1, color, surface, out] of skins) b.box(-x - out, x + out, y0, y1, -z - out, z + out, color, surface, out && close ? 'y' : 'y -y');
  const top = skins.at(-1);
  const wide = x + top[4];
  if (rise) for (const way of [-1, 1]) b.face([[-wide, eave, way * (z + top[4])], [wide, eave, way * (z + top[4])], [0, eave + rise, way * (z + top[4])]], [0, 0, way], top[2], top[3], [[-wide, eave], [wide, eave], [0, eave + rise]]);

  // Telhado: madeira por baixo, um palmo e meio de neve por cima.
  const [side, front] = shed ? [0.4, 0.4] : church ? [0.4, 0.3] : [0.95, 1.35];
  if (h.flat) {
    b.box(-x - 0.25, x + 0.25, eave, eave + 0.45, -z - 0.25, z + 0.25, h.plaster.map((v) => v * 0.8), PLASTER, close ? '' : '-y');
    b.box(-x, x, eave + 0.45, eave + 0.72, -z, z, WHITE, SNOW);
  } else for (const way of [-1, 1]) {
    const slope = rise / x;
    const at = (d, up) => [way * d, eave + rise - slope * d + up];
    const deep = 0.3 + luck(20) * 0.22;
    const edge = x + side;
    if (close) b.extrude([at(0, 0.02), at(edge, 0.02), at(edge, 0.2), at(0, 0.2)], -z - front, z + front, DARK, WOOD);
    b.extrude([at(0, close ? 0.2 : 0), at(edge - 0.06, close ? 0.2 : 0), at(edge - 0.22, 0.2 + deep), at(0, 0.24 + deep)], -z - front + 0.08, z + front - 0.08, WHITE, SNOW);
  }

  // Janelas: em fileiras, uma por cômodo.
  const hole = (px, py, way, face, width, high, surface, color) => {
    const out = 0.03 + (py > split ? top[4] : 0);
    const [u, v] = [width / 2, high];
    const points = face === 'z' ? [[px - u, py, way * (z + out)], [px + u, py, way * (z + out)], [px + u, py + v, way * (z + out)], [px - u, py + v, way * (z + out)]]
      : [[way * (x + out), py, px - u], [way * (x + out), py, px + u], [way * (x + out), py + v, px + u], [way * (x + out), py + v, px - u]];
    // A parte quebrada do número é o sorteio de cada janela: luz acesa, cortina.
    const lot = Math.abs(Math.sin(px * 12.9898 + py * 78.233 + way * 37.7 + (face === 'z' ? 5 : 0) + h.x) * 43758.5453) % 1;
    b.face(points, face === 'z' ? [0, 0, way] : [way, 0, 0], color, surface + lot * 0.4, [[0, 0], [1, 0], [1, 1], [0, 1]]);
    if (close && surface !== DOOR && !church) {
      // Peitoril com um pouco de neve.
      const t = [px - 0.55, px + 0.55, py - 0.08, py + 0.03];
      if (face === 'z') b.box(t[0], t[1], t[2], t[3], Math.min(way * (z + out), way * (z + out + 0.16)), Math.max(way * (z + out), way * (z + out + 0.16)), WHITE, SNOW, way > 0 ? '-z' : 'z');
      else b.box(Math.min(way * (x + out), way * (x + out + 0.16)), Math.max(way * (x + out), way * (x + out + 0.16)), t[2], t[3], t[0], t[1], WHITE, SNOW, way > 0 ? '-x' : 'x');
    }
  };
  const shutters = h.shuttered && !shed && !h.flat;
  const pane = [shutters ? 1.9 : 1.15, 1.25, shutters ? SHUTTERED : WINDOW, shutters ? h.shutter : h.flat ? GREY : WHITE];
  const door = -w * 0.22; // atrás, no térreo
  const row = (long, py, way, face, free = false) => {
    const count = Math.max(1, Math.floor((long - 0.8) / (h.flat ? 2.7 : 3)));
    for (let k = 0; k < count; k++) {
      const at = ((k + 0.5) / count - 0.5) * (long - 0.6);
      if (!free || Math.abs(at - door) > pane[0] / 2 + 0.65) hole(at, py, way, face, ...pane);
    }
  };
  if (shed) {
    hole(0, floor, 1, 'z', Math.min(2.5, w * 0.7), 2.1, DOOR, h.wood.map((v) => v * 0.6));
  } else if (church) {
    for (const way of [-1, 1]) for (let k = 0; k < Math.floor(l / 3.4); k++) hole((k + 0.5) * (l / Math.floor(l / 3.4)) - z, floor + 1.6, way, 'x', 0.9, 3, WINDOW, GREY);
    tower(b, h, close);
  } else {
    for (let f = 0; f < floors; f++) {
      const y = floor + f * tall + 0.95;
      row(w, y, 1, 'z');
      row(w, y, -1, 'z', f === 0);
      row(l, y, 1, 'x');
      row(l, y, -1, 'x');
    }
    if (!h.flat && rise > 1.9 && w > 7) for (const way of [-1, 1]) hole(0, eave + 0.35, way, 'z', 1, 1, WINDOW, WHITE);
    // Porão à mostra no lado do vale.
    if (floor - h.low > 1.7) row(w, floor - 1.75, 1, 'z');
    hole(door, floor, -1, 'z', 1.05, 2.1, DOOR, h.shutter);
  }
  if (!close || shed || church) return;

  // Sacadas na frente, uma por andar de cima.
  const deep = h.flat ? 1.5 : 1.15;
  const from = z + (split < eave ? 0.12 : 0);
  const reach = h.flat || luck(21) < 0.6 ? x + 0.1 : x * 0.62;
  for (let f = 1; f < floors; f++) {
    if (!h.flat && f > 1 && luck(22) < 0.4) break;
    const y = floor + f * tall;
    b.box(-reach, reach, y - 0.16, y, from, from + deep, h.wood.map((v) => v * 0.7), PLAIN, '-z');
    b.box(-reach, reach, y + 0.12, y + 0.98, from + deep - 0.07, from + deep, h.wood, RAIL, '-y');
    for (const way of [-1, 1]) b.box(way * reach - 0.035, way * reach + 0.035, y + 0.12, y + 0.98, from, from + deep, h.wood, RAIL, '-y -z');
    b.box(-reach - 0.05, reach + 0.05, y + 0.98, y + 1.1, from + deep - 0.13, from + deep + 0.05, WHITE, SNOW, '');
    if (!h.flat) for (const way of [-1, 1]) b.box(way * reach * 0.93 - 0.07, way * reach * 0.93 + 0.07, y + 1.1, Math.min(y + tall, eave + rise * 0.1), from + deep - 0.14, from + deep, h.wood, PLAIN, '-y y');
  }
  if (h.flat) {
    b.box(-1.6, 1.6, eave + 0.6, eave + 2.6, -z * 0.3 - 1.5, -z * 0.3 + 1.5, h.plaster, PLASTER);
    b.box(-1.7, 1.7, eave + 2.6, eave + 2.9, -z * 0.3 - 1.6, -z * 0.3 + 1.6, WHITE, SNOW, '');
    return;
  }
  // Pontas das vigas embaixo do beiral, chaminé e telheiro da porta.
  for (const d of [-0.96, -0.5, 0, 0.5, 0.96]) for (const way of [-1, 1]) {
    const y = eave + rise * (1 - Math.abs(d)) - 0.22;
    b.box(d * x - 0.09, d * x + 0.09, y, y + 0.2, Math.min(way * z, way * (z + 1.2)), Math.max(way * z, way * (z + 1.2)), h.wood.map((v) => v * 0.8), PLAIN, way > 0 ? '-z y' : 'z y');
  }
  const [cx, cz] = [x * (luck(23) < 0.5 ? -0.35 : 0.35), z * (luck(24) - 0.5)];
  const roof = eave + rise * 0.65;
  b.box(cx - 0.36, cx + 0.36, roof - 0.3, roof + 1.65, cz - 0.36, cz + 0.36, GREY, STONE);
  b.box(cx - 0.44, cx + 0.44, roof + 1.65, roof + 1.95, cz - 0.44, cz + 0.44, WHITE, SNOW, '');
  b.box(door - 0.95, door + 0.95, floor + 2.35, floor + 2.45, -z - 1.25, -z, h.wood, PLAIN, 'z');
  b.box(door - 0.9, door + 0.9, floor + 2.45, floor + 2.68, -z - 1.2, -z, WHITE, SNOW, 'z');
}

/** Torre da igreja: relógio dos quatro lados e agulha. */
function tower(b, h, close) {
  const { half, z, top } = towerOf(h);
  b.box(-half, half, h.low - 6, top, z - half, z + half, h.plaster, PLASTER, 'y -y');
  const clock = (points, out) => b.face(points, out, WHITE, CLOCK, [[0, 0], [1, 0], [1, 1], [0, 1]]);
  const [r, y0, y1] = [half * 0.62, top - half * 1.6, top - half * 0.36];
  for (const way of [-1, 1]) {
    const [f, s] = [z + way * (half + 0.03), way * (half + 0.03)];
    clock([[-r, y0, f], [r, y0, f], [r, y1, f], [-r, y1, f]], [0, 0, way]);
    clock([[s, y0, z - r], [s, y0, z + r], [s, y1, z + r], [s, y1, z - r]], [way, 0, 0]);
  }
  const e = half + 0.35;
  const tip = [0, top + h.w * 0.9 + 3, z];
  const corners = [[-e, top, z - e], [e, top, z - e], [e, top, z + e], [-e, top, z + e]];
  corners.forEach((p, k) => {
    const q = corners[(k + 1) % 4];
    // Só um lado segura neve: agulha íngreme.
    b.face([p, q, tip], [(p[0] + q[0]) / 2, 0.3, (p[2] + q[2]) / 2 - z], k === 0 ? WHITE : [0.16, 0.09, 0.06], k === 0 ? SNOW : WOOD, [[0, 0], [2 * e, 0], [e, 8]]);
  });
  if (close) b.box(-e, e, top - 0.15, top, z - e, z + e, DARK, PLAIN, 'y');
}

const HEAD = `
  varying float vSurface;
  varying vec2 vWall;
  uniform highp sampler2DArray wallColor;
  uniform highp sampler2DArray wallRelief;
  uniform highp sampler2DArray groundColor;
  uniform highp sampler2DArray groundRelief;
  uniform float lamps;
  vec2 wallSlope = vec2( 0.0 );
  // Uma camada da pilha: a cor multiplica, e a inclinação vai para a luz.
  void coat( inout vec4 diffuseColor, float layer, vec2 at, float deep, float strong ) {
    vec3 tint = texture( wallColor, vec3( at, layer ) ).rgb / ${MEAN.toFixed(2)};
    diffuseColor.rgb *= mix( vec3( 1.0 ), tint, strong );
    wallSlope = ( texture( wallRelief, vec3( at, layer ) ).rg * 2.0 - 1.0 ) * deep;
  }`;

const PAINT = `
  int kind = int( vSurface + 0.5 );
  float far = length( vViewPosition );
  float fine = 1.0 - smoothstep( 40.0, 130.0, far );
  float shine = 0.88;
  vec3 glow = vec3( 0.0 );
  if ( kind == ${WOOD} ) {
    // Tábuas deitadas. O segundo desenho, bem maior, evita que todas as paredes tenham as mesmas manchas.
    coat( diffuseColor, 0.0, vWall / 1.9, 1.1, 1.0 );
    diffuseColor.rgb *= 0.92 * mix( 1.0, texture( wallColor, vec3( vWall.yx / 11.0, 0.0 ) ).g / ${MEAN.toFixed(2)}, 0.35 );
    shine = 0.8;
  } else if ( kind == ${PLASTER} ) {
    coat( diffuseColor, 1.0, vWall / 1.6, 1.0, 1.0 );
    // Reboco nunca é de uma cor só: manchas largas, bem de leve.
    diffuseColor.rgb *= 0.9 + 0.16 * texture( wallRelief, vec3( vWall / 9.0, 1.0 ) ).b;
    shine = 0.94;
  } else if ( kind == ${STONE} ) {
    coat( diffuseColor, 2.0, vWall / 2.5, 1.3, 1.0 );
    diffuseColor.rgb *= 0.92;
    shine = 0.86;
  } else if ( kind == ${SNOW} ) {
    vec3 at = vec3( vWall / 5.3, ${SNOW_LAYER}.0 );
    diffuseColor.rgb *= mix( vec3( 1.0 ), texture( groundColor, at ).rgb / ${MEAN.toFixed(2)}, 0.6 );
    wallSlope = texture( groundRelief, at ).rg * 2.0 - 1.0;
    shine = 0.7;
  } else if ( kind == ${PLAIN} ) {
    coat( diffuseColor, 0.0, vWall * vec2( 0.6, 0.45 ), 0.6, 0.8 );
  } else if ( kind == ${RAIL} ) {
    float slat = fract( vWall.x / 0.17 );
    coat( diffuseColor, 0.0, vWall.yx * vec2( 0.6, 0.45 ), 0.0, 0.8 );
    diffuseColor.rgb *= mix( 0.75, mix( 0.16, 1.0, smoothstep( 0.0, 0.08, slat ) * smoothstep( 0.0, 0.08, 0.74 - slat ) ), fine );
  } else if ( kind == ${DOOR} ) {
    vec2 edge = min( vWall, 1.0 - vWall );
    bool frame = edge.x < 0.06 || vWall.y > 0.96;
    if ( ! frame ) coat( diffuseColor, 0.0, vWall.yx * vec2( 1.1, 0.45 ), 0.8, 1.0 );
    diffuseColor.rgb *= frame ? 1.6 : 0.95;
  } else if ( kind == ${CLOCK} ) {
    vec2 at = vWall - 0.5;
    float r = length( at );
    float turn = atan( at.x, at.y ) * 1.9098593; // 12 horas numa volta
    float hour = abs( fract( turn + 0.5 ) - 0.5 ) * r;
    bool ink = r > 0.46 || ( r > 0.36 && r < 0.43 && hour < 0.028 ) || ( abs( at.x ) < 0.016 && at.y > 0.0 && at.y < 0.33 ) || ( abs( at.y - at.x * 0.58 ) < 0.026 && at.x > 0.0 && at.x < 0.2 );
    if ( r > 0.49 ) discard;
    diffuseColor.rgb = ink ? vec3( 0.03 ) : vec3( 0.75, 0.73, 0.66 );
  } else if ( kind == ${WINDOW} || kind == ${SHUTTERED} ) {
    vec2 at = vWall;
    bool leaf = false;
    if ( kind == ${SHUTTERED} ) {
      leaf = abs( at.x - 0.5 ) > 0.29;
      at.x = ( at.x - 0.21 ) / 0.58;
    }
    if ( leaf ) {
      coat( diffuseColor, 0.0, vWall * vec2( 0.6, 0.35 ), 0.0, 0.6 );
      float slats = fract( vWall.y * 17.0 );
      diffuseColor.rgb *= mix( 0.85, 0.7 + 0.4 * smoothstep( 0.0, 0.5, slats ), fine );
    } else {
      vec2 edge = min( at, 1.0 - at );
      bool frame = edge.x < 0.09 || edge.y < 0.07 || abs( at.x - 0.5 ) < 0.03 || abs( at.y - 0.68 ) < 0.02;
      // Algumas têm luz acesa e cortina.
      float home = ( vSurface - float( kind ) ) * 2.5;
      vec3 glass = vec3( 0.022, 0.03, 0.04 );
      float curtain = smoothstep( 0.12, 0.2, abs( at.x - 0.5 ) ) * step( 0.35, home );
      glass = mix( glass, vec3( 0.2, 0.19, 0.17 ), curtain * 0.7 );
      diffuseColor.rgb = frame ? ( kind == ${WINDOW} ? diffuseColor.rgb : vec3( 0.7 ) ) : glass;
      if ( ! frame ) {
        shine = 0.16;
        if ( home > 1.0 - lamps ) glow = vec3( 0.95, 0.52, 0.2 ) * ( 0.35 + 0.35 * at.y ) * ( 0.7 + 1.5 * lamps ) * ( 1.0 - 0.45 * curtain );
      }
    }
  }`;

/** Inclina a normal pela textura. Os lados dela na tela dizem para onde apontam no espaço. */
const BUMP = `
  if ( far < 160.0 ) {
    vec3 px = dFdx( - vViewPosition ), py = dFdy( - vViewPosition );
    vec2 ux = dFdx( vWall ), uy = dFdy( vWall );
    vec3 a = cross( py, normal ), b = cross( normal, px );
    vec3 right = a * ux.x + b * uy.x, up = a * ux.y + b * uy.y;
    float size = max( dot( right, right ), dot( up, up ) );
    if ( size > 0.0 ) normal = normalize( normal + ( right * wallSlope.x + up * wallSlope.y ) * inversesqrt( size ) * ( 1.0 - smoothstep( 60.0, 160.0, far ) ) );
  }`;

function houseMaterial(walls, ground) {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88 });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { wallColor: { value: walls.color }, wallRelief: { value: walls.relief }, groundColor: { value: ground.color }, groundRelief: { value: ground.relief }, lamps: daylight.lamps });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float surface;\nvarying float vSurface;\nvarying vec2 vWall;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSurface = surface;\nvWall = uv;');
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', `${HEAD}\nvoid main() {`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${PAINT}`)
      .replace('#include <normal_fragment_maps>', BUMP)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = shine;')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += glow;')
      .replace('#include <aomap_fragment>', sunlight(0, 1));
  };
  material.customProgramCacheKey = () => 'house';
  return material;
}

export class HouseView {
  /** walls: ver loadWalls (null se o mapa não tem casas); ground: ver loadGround. */
  constructor(wild, walls, ground) {
    Object.assign(this, { wild, walls, group: new THREE.Group(), blocks: new Map(), material: houseMaterial(walls, ground), arrived: 0 });
    this.group.name = 'casas';
    for (const h of wild.houses) {
      const [i, j] = [Math.floor(h.x / BLOCK), Math.floor(h.z / BLOCK)];
      const key = `${i},${j}`;
      if (!this.blocks.has(key)) this.blocks.set(key, { i, j, list: [], far: null, near: null });
      this.blocks.get(key).list.push(h);
    }
    for (const block of this.blocks.values()) {
      block.far = this.#mesh(block, finish(this.#steps(block, false)));
      this.group.add(block.far);
    }
  }

  *#steps({ i, j, list }, close) {
    const walls = new Walls();
    for (const h of list) {
      walls.place(h, i * BLOCK, this.wild.level, j * BLOCK);
      house(walls, h, close);
      yield;
    }
    const geometry = walls.build();
    geometry.computeBoundingSphere();
    return geometry;
  }

  #mesh({ i, j }, geometry) {
    const { x0, z0 } = this.wild;
    const mesh = new THREE.Mesh(geometry, this.material);
    mesh.position.set(x0 + i * BLOCK, 0, z0 + j * BLOCK);
    return mesh;
  }

  update({ x, z }, budget = 1) {
    const [u, v] = [x - this.wild.x0, z - this.wild.z0];
    if (!this.at || Math.hypot(this.at[0] - u, this.at[1] - v) > 8) {
      this.at = [u, v];
      for (const block of this.blocks.values()) {
        const d = Math.hypot(Math.max(0, block.i * BLOCK - u, u - (block.i + 1) * BLOCK), Math.max(0, block.j * BLOCK - v, v - (block.j + 1) * BLOCK));
        block.away = d;
        if (block.near && d > PREPARE + 80) this.#simplify(block);
        if (block.near) block.near.visible = d < NEAR;
        block.far.visible = d < VISIBLE && !block.near?.visible;
      }
    }
    // Monta os detalhes aos poucos (ver steps.js), um quarteirão por vez.
    const until = performance.now() + 1.2 * budget;
    while (performance.now() < until) {
      if (!this.working) {
        const next = [...this.blocks.values()].filter((b) => !b.near && b.away < PREPARE).sort((a, b) => a.away - b.away)[0];
        if (!next) return;
        this.working = { block: next, steps: this.#steps(next, true) };
      }
      const { block, steps } = this.working;
      const { done, value } = steps.next();
      if (value === NEXT_FRAME) return;
      if (!done) continue;
      this.working = null;
      block.near = this.#mesh(block, value);
      block.near.castShadow = true;
      block.near.visible = block.away < NEAR;
      block.far.visible = !block.near.visible;
      this.group.add(block.near);
      this.arrived++;
      return;
    }
  }

  /** As que fazem sombra ao longe. */
  get casters() {
    return [...this.blocks.values()].filter((b) => b.near?.visible).map((b) => b.near);
  }

  #simplify(block) {
    block.near.removeFromParent();
    block.near.geometry.dispose();
    block.near = null;
  }

  dispose() {
    for (const { far, near } of this.blocks.values()) for (const mesh of [far, near]) mesh?.geometry.dispose();
    this.material.dispose();
    this.walls?.dispose();
    this.group.removeFromParent();
  }
}
