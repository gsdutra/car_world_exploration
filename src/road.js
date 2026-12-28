// Estradas do mapa real. A grade do mapa tem um ponto a cada 2 m, grosso demais para uma faixa pintada; então
// cada ponto guarda a que distância está do meio da estrada, e o desenho (ROAD, abaixo) sai nítido de perto.
import * as THREE from 'three';
import { finish } from './steps.js';

const REACH = 14; // metros para cada lado do meio da estrada
// O segundo número de cada ponto: meia largura em decímetros, tipo de pintura e a marca que separa uma rua da outra.
// Até 2048 a textura guarda inteiros exatos, e o sinal dobra a quantidade de marcas.
const encode = (half, paint, id) => (Math.round(half * 10) + 128 * paint + 512 * (id & 3)) * (id & 4 ? -1 : 1);
const halfOf = (code) => (Math.abs(code) % 128) / 10;
const STREET = 2.5; // rua com meia largura maior que esta cabe dois carros e também leva faixas

/** Sem estrada: um ponto só, longe dela. Assim todo pedaço usa o mesmo programa na placa de vídeo. */
export function blank() {
  const texture = new THREE.DataTexture(new Uint16Array([THREE.DataUtils.toHalfFloat(REACH), 0]), 1, 1, THREE.RGFormat, THREE.HalfFloatType);
  texture.needsUpdate = true;
  return texture;
}

/**
 * Para cada estrada: quantos metros de cada ponta ficam sem a faixa do meio por darem em outra (0 se não dão), e
 * uma marca de 0 a 7 diferente da das ruas em que ela toca.
 */
function junctions(list) {
  const paved = list.filter(({ paint, half }) => paint > 0 && paint < 3 || paint === 0 && half > STREET).map((road) => {
    const box = [Infinity, Infinity, -Infinity, -Infinity];
    for (let k = 0; k < road.line.length; k += 2) {
      const [x, z] = [road.line[k], road.line[k + 1]];
      box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], z);
      box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], z);
    }
    return { road, box };
  });
  const near = 10; // decímetros, como a lista
  const touching = new Map(list.map((road) => [road, new Set()]));
  const bare = (own, x, z) => {
    let metres = 0;
    for (const { road, box } of paved) {
      if (road === own || x < box[0] - near || z < box[1] - near || x > box[2] + near || z > box[3] + near) continue;
      const { line, half } = road;
      // Ponta com ponta é a mesma estrada continuando, não uma esquina.
      const tip = Math.hypot(line[0] - x, line[1] - z) < 30 || Math.hypot(line.at(-2) - x, line.at(-1) - z) < 30;
      for (let k = 0; k + 3 < line.length; k += 2) {
        const [dx, dz] = [line[k + 2] - line[k], line[k + 3] - line[k + 1]];
        const t = Math.max(0, Math.min(1, ((x - line[k]) * dx + (z - line[k + 1]) * dz) / (dx * dx + dz * dz || 1)));
        if (Math.hypot(x - line[k] - dx * t, z - line[k + 1] - dz * t) < near) {
          touching.get(own).add(road);
          touching.get(road).add(own);
          if (!tip) metres = Math.max(metres, half + 2.5);
          break;
        }
      }
    }
    return metres;
  };
  const ends = list.map((road) => (road.paint === 3 || road.half <= STREET || road.line.length < 4 ? [0, 0]
    : [bare(road, road.line[0], road.line[1]), bare(road, road.line.at(-2), road.line.at(-1))]));
  const ids = new Map();
  for (const [index, road] of list.entries()) {
    const taken = new Set([...touching.get(road)].map((other) => ids.get(other)));
    let id = index % 8;
    for (let k = 0; k < 8 && taken.has(id); k++) id = (id + 1) % 8;
    ids.set(road, id);
  }
  return list.map((road, index) => ({ ends: ends[index], id: ids.get(road) }));
}

export class Roads {
  /** list: public/mapas/<mapa>/estradas.json. */
  constructor(list, wild) {
    this.wild = wild;
    this.segments = [];
    const corners = junctions(list);
    for (const [index, { paint, half, line }] of list.entries()) {
      const rank = paint > 0 ? 0 : half > STREET ? 1 : 2;
      const painted = paint === 3 ? 3 : paint > 0 || half > STREET ? 1 : 0;
      const pieces = [];
      let total = 0;
      for (let k = 0; k + 3 < line.length; k += 2) {
        const [ax, az, bx, bz] = line.slice(k, k + 4).map((v) => v / 10);
        const long = Math.hypot(bx - ax, bz - az);
        if (long < 0.05) continue;
        pieces.push({ ax, az, dx: (bx - ax) / long, dz: (bz - az) / long, long, from: total });
        total += long;
      }
      // Quem chega numa esquina para a faixa do meio antes dela, e quem passa reto segue com as faixas inteiras.
      const { ends, id } = corners[index];
      const [first, last] = [ends[0], total - ends[1]];
      for (const { ax, az, dx, dz, long, from } of pieces) {
        // Perto da esquina ela cede a vez à rua que passa reto; vai 3 m além da faixa para as duas partes empatarem.
        const [yieldTo, yieldFrom] = [first && first + 3, ends[1] ? last - 3 : total];
        const cuts = [0, first - from, last - from, yieldTo - from, yieldFrom - from, long].filter((v) => v >= 0 && v <= long).sort((a, b) => a - b);
        for (let k = 1; k < cuts.length; k++) {
          const [a, b] = [cuts[k - 1], cuts[k]];
          if (b - a < 0.01) continue;
          const middle = from + (a + b) / 2;
          const corner = middle < first || middle > last;
          const yields = middle < yieldTo || middle > yieldFrom;
          this.segments.push({
            ax: ax + dx * a, az: az + dz * a, dx, dz, long: b - a, half,
            code: encode(half, corner ? 2 : painted, id), road: index + 1, dirt: paint === 3, rank: rank + (yields ? 0.5 : 0),
          });
        }
      }
    }
  }

  /**
   * Dois números por ponto do pedaço: distância até o meio (com sinal) e o código da rua (encode). Pintura:
   * 0 nenhuma, 1 faixas no meio e nos cantos, 2 só nos cantos, 3 estrada de terra.
   * null se não passa estrada.
   */
  field(tile) {
    if (tile.road !== undefined) return tile.road;
    const { side: n, info: { step, tile: size }, x0, z0 } = this.wild;
    const [ox, oz] = [tile.x - x0, tile.z - z0];
    let data = null;
    let best;
    let owner; // de que estrada é o valor de cada ponto
    for (const s of this.segments) {
      const [ex, ez] = [s.ax + s.dx * s.long, s.az + s.dz * s.long];
      const from = [Math.min(s.ax, ex) - REACH - ox, Math.min(s.az, ez) - REACH - oz];
      const to = [Math.max(s.ax, ex) + REACH - ox, Math.max(s.az, ez) + REACH - oz];
      if (to[0] < 0 || to[1] < 0 || from[0] > size || from[1] > size) continue;
      if (!data) {
        data = new Float32Array(n * n * 2);
        for (let k = 0; k < data.length; k += 2) data[k] = REACH;
        best = new Float32Array(n * n).fill(Infinity);
        owner = new Uint16Array(n * n);
      }
      const [i0, j0] = from.map((v) => Math.max(0, Math.floor(v / step)));
      const [i1, j1] = to.map((v) => Math.min(n - 1, Math.ceil(v / step)));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const [px, pz] = [ox + i * step - s.ax, oz + j * step - s.az];
        const along = Math.max(0, Math.min(s.long, px * s.dx + pz * s.dz));
        const far = Math.hypot(px - s.dx * along, pz - s.dz * along);
        if (far >= REACH) continue;
        // Num encontro vale a rua cuja beirada está mais longe, e assim os asfaltos se emendam. No miolo da pista
        // manda a principal, depois as ruas e as vielas; a de terra só começa onde acaba o asfalto.
        const edge = far - s.half;
        const key = s.dirt ? 0.1 + Math.max(edge, far * 0.01) : edge < -0.6 ? s.rank * 10 + far - 100 : edge;
        const k = j * n + i;
        // Dentro da mesma estrada vale sempre o trecho mais perto.
        if (owner[k] === s.road ? far >= Math.abs(data[k * 2]) : key >= best[k]) continue;
        best[k] = key;
        owner[k] = s.road;
        const way = px * s.dz - pz * s.dx < 0 ? -1 : 1;
        data.set([far * way, s.code], k * 2);
      }
    }
    tile.road = data;
    return data;
  }

  /** Metros até a beirada da estrada mais próxima; negativo em cima dela, Infinity se não há por perto. */
  edgeAt(x, z) {
    const { wild } = this;
    const tile = wild.tileAt(x, z);
    const data = tile && this.field(tile);
    if (!data) return Infinity;
    const { side: n, info: { step } } = wild;
    const k = (Math.min(n - 1, Math.round((z - tile.z) / step)) * n + Math.min(n - 1, Math.round((x - tile.x) / step))) * 2;
    const far = Math.abs(data[k]);
    return far >= REACH ? Infinity : far - halfOf(data[k + 1]);
  }

  texture(tile) {
    return finish(this.textureSteps(tile));
  }

  /** O mesmo, aos poucos (ver steps.js). */
  *textureSteps(tile) {
    const data = this.field(tile);
    if (!data) return blank();
    const n = this.wild.side;
    const half = new Uint16Array(data.length);
    yield;
    for (let k = 0; k < half.length; k++) {
      half[k] = THREE.DataUtils.toHalfFloat(data[k]);
      if (k % 8192 === 0) yield;
    }
    const texture = new THREE.DataTexture(half, n, n, THREE.RGFormat, THREE.HalfFloatType);
    Object.assign(texture, { magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter, needsUpdate: true });
    return texture;
  }
}

/**
 * GLSL: a média dos quatro pontos em volta, sem misturar estradas diferentes. Onde a mais próxima muda, ou o
 * lado se inverte (fim da linha, curva fechada), a média comum passaria por zero e desenharia uma estrada fantasma:
 * ali conta só a distância até a beirada, que é igual nas duas ruas onde elas se encontram.
 */
export const ROAD_READ = `
  uniform sampler2D roads;
  float roadHalf( float code ) { return mod( abs( code ), 128.0 ) * 0.1; }
  float roadPaint( float code ) { return floor( mod( abs( code ), 512.0 ) / 128.0 ); }
  bool sameRoad( float a, float b ) {
    return a * b > 0.0 && roadHalf( a ) == roadHalf( b ) && floor( abs( a ) / 512.0 ) == floor( abs( b ) / 512.0 );
  }
  vec2 nearestRoad( vec2 uv ) {
    ivec2 last = textureSize( roads, 0 ) - 1;
    vec2 at = uv * vec2( last + 1 ) - 0.5;
    ivec2 cell = ivec2( floor( at ) );
    vec2 f = fract( at );
    vec2 p[ 4 ];
    float edge[ 4 ];
    int best = 0;
    for ( int i = 0; i < 4; i ++ ) {
      p[ i ] = texelFetch( roads, clamp( cell + ivec2( i & 1, i >> 1 ), ivec2( 0 ), last ), 0 ).rg;
      edge[ i ] = abs( p[ i ].r ) - roadHalf( p[ i ].g );
      if ( roadPaint( p[ i ].g ) > 2.5 ) edge[ i ] = 0.1 + max( edge[ i ], abs( p[ i ].r ) * 0.01 ); // o asfalto fica por cima
      if ( edge[ i ] < edge[ best ] ) best = i;
    }
    vec2 main = p[ best ];
    bool mine[ 4 ];
    int known = 0;
    for ( int i = 0; i < 4; i ++ ) {
      mine[ i ] = sameRoad( p[ i ].g, main.g ) && abs( p[ i ].r - main.r ) <= 3.0;
      if ( mine[ i ] ) known ++;
    }
    float sum = 0.0;
    for ( int i = 0; i < 4; i ++ ) {
      float q = p[ i ].r;
      if ( ! mine[ i ] ) {
        // Quanto seria nesta mesma rua, pelos vizinhos: dá o lado certo e, no miolo dela ou fora do asfalto da outra, a distância.
        float guess = ( mine[ i ^ 1 ] ? p[ i ^ 1 ].r : 0.0 ) + ( mine[ i ^ 2 ] ? p[ i ^ 2 ].r : 0.0 );
        bool whole = mine[ i ^ 1 ] && mine[ i ^ 2 ] && mine[ i ^ 3 ];
        if ( whole ) guess -= p[ i ^ 3 ].r;
        else if ( ! mine[ i ^ 1 ] && ! mine[ i ^ 2 ] ) guess = main.r;
        // Ao lado da terra não se sabe até onde iria o asfalto: supõe que a beirada segue reta.
        float far = min( edge[ i ] - edge[ best ], 3.0 );
        if ( roadPaint( main.g ) < 2.5 && roadPaint( p[ i ].g ) > 2.5 ) {
          int side = mine[ i ^ 1 ] ? i ^ 1 : mine[ i ^ 2 ] ? i ^ 2 : best;
          far = max( far, edge[ side ] - edge[ best ] + 1.5 );
        }
        float reach = abs( main.r ) + far;
        if ( whole ) reach = edge[ i ] > 0.0 ? abs( guess ) : max( reach, min( abs( guess ), roadHalf( main.g ) - 0.6 ) );
        q = guess < 0.0 ? - reach : reach;
      }
      sum += q * ( ( i & 1 ) == 1 ? f.x : 1.0 - f.x ) * ( i > 1 ? f.y : 1.0 - f.y );
    }
    // Com menos de três pontos da mesma rua não dá para saber o meio dela: fica sem a faixa do meio.
    if ( known < 3 && roadPaint( main.g ) == 1.0 ) main.g += main.g < 0.0 ? - 128.0 : 128.0;
    return vec2( sum, main.g );
  }`;

/** GLSL, antes de misturar as camadas: refaz a divisa entre asfalto, beirada de cascalho e mato. */
export const ROAD_SHAPE = `
  vec2 way = texture2D( roads, vMapUv ).rg;
  if ( abs( way.r ) < 13.0 ) way = nearestRoad( vMapUv );
  float paint = roadPaint( way.g );
  float halfRoad = roadHalf( way.g );
  float off = abs( way.r );
  float rough = ( texture2D( grain, vGround.xz * 0.41 ).r - 0.5 ) * 0.7 + spots * 0.5;
  float tar = 0.0;
  if ( off < 13.0 && halfRoad > 1.0 ) {
    float inside = 1.0 - smoothstep( 11.0, 13.0, off );
    if ( paint < 2.5 ) {
      tar = 1.0 - smoothstep( halfRoad - 0.06, halfRoad + 0.1, off + rough * 0.3 );
      float verge = ( 1.0 - smoothstep( halfRoad + 0.5, halfRoad + 1.7, off + rough * 1.6 ) ) * ( 1.0 - tar );
      share[ 0 ] += share[ 7 ] * inside;
      share[ 7 ] *= 1.0 - inside;
      for ( int i = 0; i < 8; i ++ ) share[ i ] *= 1.0 - max( tar, verge );
      share[ 7 ] += tar;
      share[ 2 ] += verge * 0.75;
      share[ 3 ] += verge * 0.25;
    } else {
      // Estrada de terra: duas trilhas de pneu, com mato no meio e nas beiradas.
      float track = 1.0 - smoothstep( 0.32, 0.62, abs( off - 0.85 ) + rough * 0.4 );
      float middle = 1.0 - smoothstep( 0.25, 0.6, off + rough * 0.5 );
      share[ 0 ] += share[ 2 ] * middle * 0.75;
      share[ 2 ] *= 1.0 - middle * 0.75;
      for ( int i = 0; i < 8; i ++ ) share[ i ] *= 1.0 - track;
      share[ 2 ] += track;
    }
  }`;

/** A mesma divisa no inverno: neve suja na beirada e, na estrada de terra, neve batida com as trilhas dos pneus. */
export const ROAD_SHAPE_WINTER = `
  vec2 way = texture2D( roads, vMapUv ).rg;
  if ( abs( way.r ) < 13.0 ) way = nearestRoad( vMapUv );
  float paint = roadPaint( way.g );
  float halfRoad = roadHalf( way.g );
  float off = abs( way.r );
  float rough = ( texture2D( grain, vGround.xz * 0.41 ).r - 0.5 ) * 0.7 + spots * 0.5;
  float tar = 0.0;
  if ( off < 13.0 && halfRoad > 1.0 ) {
    float inside = 1.0 - smoothstep( 11.0, 13.0, off );
    if ( paint < 2.5 ) {
      tar = 1.0 - smoothstep( halfRoad - 0.12, halfRoad + 0.12, off + rough * 0.7 );
      float verge = ( 1.0 - smoothstep( halfRoad + 0.2, halfRoad + 1.1, off + rough * 1.4 ) ) * ( 1.0 - tar );
      share[ 5 ] += share[ 7 ] * inside;
      share[ 7 ] *= 1.0 - inside;
      for ( int i = 0; i < 8; i ++ ) share[ i ] *= 1.0 - max( tar, verge );
      share[ 7 ] += tar;
      share[ 5 ] += verge * 0.72;
      share[ 3 ] += verge * 0.28;
    } else {
      float track = ( 1.0 - smoothstep( 0.2, 0.62, abs( off - 0.85 ) + rough * 0.5 ) ) * 0.34;
      for ( int i = 0; i < 8; i ++ ) share[ i ] *= 1.0 - track;
      share[ 2 ] += track * 0.5;
      share[ 3 ] += track * 0.5;
    }
  }`;

/** GLSL, depois da cor do chão: trilha dos pneus e as faixas. */
export const ROAD_PAINT = `
  if ( tar > 0.01 ) {
    // Onde uma rua encontra outra a distância pula; o limite evita um risco nessa emenda.
    float soft = max( min( fwidth( way.r ), length( fwidth( vGround.xz ) ) ), 0.004 );
    float seenPaint = 1.0 - smoothstep( 90.0, 220.0, away );
    // Asfalto mais liso e escuro onde os pneus passam.
    float lane = abs( off - halfRoad * 0.5 );
    diffuseColor.rgb *= 1.0 - 0.13 * tar * ( 1.0 - smoothstep( 0.15, 0.5, abs( lane - 0.75 ) ) );
    if ( paint > 0.5 ) {
      // Dupla amarela contínua no meio e uma branca em cada canto.
      float middle = 1.0 - smoothstep( 0.065 - soft, 0.065 + soft, abs( off - 0.125 ) );
      if ( paint > 1.5 ) middle = 0.0;
      float side = 1.0 - smoothstep( 0.06 - soft, 0.06 + soft, abs( off - halfRoad + 0.28 ) );
      // Tinta um pouco gasta: falha primeiro nas pedrinhas mais altas do asfalto.
      float line = max( middle, side ) * seenPaint * tar * ( 0.96 - 0.35 * smoothstep( 0.05, 0.4, spots + broad * 0.6 + ( groundHigh - 0.5 ) * 0.35 * close ) );
      diffuseColor.rgb = mix( diffuseColor.rgb, off < halfRoad * 0.5 ? vec3( 0.62, 0.225, 0.004 ) : vec3( 0.7, 0.7, 0.68 ), line );
      shine = mix( shine, 0.6, line );
      groundBump *= 1.0 - 0.5 * line;
    }
  }`;
