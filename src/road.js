// Estradas do mapa real. A grade do mapa tem um ponto a cada 2 m, grosso demais para uma faixa pintada; então
// cada ponto guarda a que distância está do meio da estrada, e o desenho (ROAD, abaixo) sai nítido de perto.
import * as THREE from 'three';
import { finish } from './steps.js';

const REACH = 14; // metros para cada lado do meio da estrada
const LOOP = 40; // a cada 40 m andados a contagem recomeça (cabem 4 tracejados de 10 m)

/** Sem estrada: um ponto só, longe dela. Assim todo pedaço usa o mesmo programa na placa de vídeo. */
export function blank() {
  const texture = new THREE.DataTexture(new Uint16Array([THREE.DataUtils.toHalfFloat(REACH), 0, 0, 0]), 1, 1, THREE.RGBAFormat, THREE.HalfFloatType);
  texture.needsUpdate = true;
  return texture;
}

export class Roads {
  /** list: public/mapas/<mapa>/estradas.json. */
  constructor(list, wild) {
    this.wild = wild;
    this.segments = [];
    for (const { paint, half, line } of list) {
      let along = 0;
      for (let k = 0; k + 3 < line.length; k += 2) {
        const [ax, az, bx, bz] = line.slice(k, k + 4).map((v) => v / 10);
        const long = Math.hypot(bx - ax, bz - az);
        if (long < 0.05) continue;
        this.segments.push({ ax, az, dx: (bx - ax) / long, dz: (bz - az) / long, long, along, paint, half });
        along += long;
      }
    }
  }

  /**
   * Quatro números por ponto do pedaço: distância até o meio (com sinal), seno e cosseno do quanto já se
   * andou, e meia largura + 10 × tipo de pintura. null se não passa estrada.
   */
  field(tile) {
    if (tile.road !== undefined) return tile.road;
    const { side: n, info: { step, tile: size }, x0, z0 } = this.wild;
    const [ox, oz] = [tile.x - x0, tile.z - z0];
    let data = null;
    let best;
    for (const s of this.segments) {
      const [ex, ez] = [s.ax + s.dx * s.long, s.az + s.dz * s.long];
      const from = [Math.min(s.ax, ex) - REACH - ox, Math.min(s.az, ez) - REACH - oz];
      const to = [Math.max(s.ax, ex) + REACH - ox, Math.max(s.az, ez) + REACH - oz];
      if (to[0] < 0 || to[1] < 0 || from[0] > size || from[1] > size) continue;
      if (!data) {
        data = new Float32Array(n * n * 4);
        for (let k = 0; k < data.length; k += 4) data[k] = REACH;
        best = new Float32Array(n * n).fill(REACH);
      }
      const [i0, j0] = from.map((v) => Math.max(0, Math.floor(v / step)));
      const [i1, j1] = to.map((v) => Math.min(n - 1, Math.ceil(v / step)));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const [px, pz] = [ox + i * step - s.ax, oz + j * step - s.az];
        const along = Math.max(0, Math.min(s.long, px * s.dx + pz * s.dz));
        const far = Math.hypot(px - s.dx * along, pz - s.dz * along);
        // Num encontro, a estrada principal passa por cima; as de terra ficam por baixo.
        const rank = far + (s.paint === 3 ? 2.5 : s.paint === 0 ? 1 : 0);
        const k = j * n + i;
        if (rank >= best[k]) continue;
        best[k] = rank;
        const turn = ((s.along + along) / LOOP) * Math.PI * 2;
        const way = px * s.dz - pz * s.dx < 0 ? -1 : 1;
        data.set([far * way, Math.sin(turn), Math.cos(turn), s.half + 10 * s.paint], k * 4);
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
    const k = (Math.min(n - 1, Math.round((z - tile.z) / step)) * n + Math.min(n - 1, Math.round((x - tile.x) / step))) * 4;
    const far = Math.abs(data[k]);
    return far >= REACH ? Infinity : far - (data[k + 3] % 10);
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
    const texture = new THREE.DataTexture(half, n, n, THREE.RGBAFormat, THREE.HalfFloatType);
    Object.assign(texture, { magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter, needsUpdate: true });
    return texture;
  }
}

/**
 * GLSL: a média dos quatro pontos em volta, sem misturar estradas diferentes. Onde a mais próxima muda, ou o
 * lado se inverte (fim da linha, curva fechada), a média comum passaria por zero e desenharia uma estrada fantasma.
 */
export const ROAD_READ = `
  uniform sampler2D roads;
  vec4 nearestRoad( vec2 uv ) {
    ivec2 last = textureSize( roads, 0 ) - 1;
    vec2 at = uv * vec2( last + 1 ) - 0.5;
    ivec2 cell = ivec2( floor( at ) );
    vec2 f = fract( at );
    vec4 p[ 4 ];
    int best = 0;
    for ( int i = 0; i < 4; i ++ ) {
      p[ i ] = texelFetch( roads, clamp( cell + ivec2( i & 1, i >> 1 ), ivec2( 0 ), last ), 0 );
      if ( abs( p[ i ].r ) < abs( p[ best ].r ) ) best = i;
    }
    vec4 main = p[ best ];
    vec3 sum = vec3( 0.0 );
    for ( int i = 0; i < 4; i ++ ) {
      vec3 q = p[ i ].rgb;
      // Dois pontos vizinhos nunca diferem mais que a distância entre eles.
      if ( abs( q.r - main.r ) > 3.0 ) q.r = main.r + clamp( abs( q.r ) - abs( main.r ), 0.0, 3.0 ) * ( main.r < 0.0 ? - 1.0 : 1.0 );
      if ( dot( q.gb, main.gb ) < 0.5 ) q.gb = main.gb;
      sum += q * ( ( i & 1 ) == 1 ? f.x : 1.0 - f.x ) * ( i > 1 ? f.y : 1.0 - f.y );
    }
    return vec4( sum, main.a );
  }`;

/** GLSL, antes de misturar as camadas: refaz a divisa entre asfalto, beirada de cascalho e mato. */
export const ROAD_SHAPE = `
  vec4 way = texture2D( roads, vMapUv );
  if ( abs( way.r ) < 13.0 ) way = nearestRoad( vMapUv );
  float paint = floor( way.a * 0.1 + 0.02 );
  float halfRoad = way.a - paint * 10.0;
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

/** GLSL, depois da cor do chão: remendos, trilha dos pneus e as faixas. */
export const ROAD_PAINT = `
  if ( tar > 0.01 ) {
    float along = fract( atan( way.g, way.b ) * 0.15915494 ) * ${LOOP.toFixed(1)};
    float soft = max( fwidth( way.r ), 0.004 );
    float seenPaint = 1.0 - smoothstep( 90.0, 220.0, away );
    // Asfalto mais liso e escuro onde os pneus passam.
    float lane = abs( off - halfRoad * 0.5 );
    diffuseColor.rgb *= 1.0 - 0.13 * tar * ( 1.0 - smoothstep( 0.15, 0.5, abs( lane - 0.75 ) ) );
    // Remendos: retângulos mais escuros, com emenda de piche em volta.
    vec2 slab = vec2( along / 5.0, way.r / 1.6 );
    vec2 block = floor( slab );
    float luck = fract( sin( dot( block + floor( ( vGround.x + vGround.z * 1.7 ) / 90.0 ) * 7.0, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 );
    if ( luck > 0.87 ) {
      vec2 inset = ( 0.5 - abs( fract( slab ) - 0.5 ) ) * vec2( 5.0, 1.6 ) - vec2( 0.5 + luck, 0.12 );
      float patched = smoothstep( 0.0, 0.03, min( inset.x, inset.y ) );
      float seam = patched * ( 1.0 - smoothstep( 0.03, 0.08, min( inset.x, inset.y ) ) );
      diffuseColor.rgb *= 1.0 - tar * ( 0.26 * patched + 0.4 * seam );
      shine -= 0.12 * patched;
    }
    if ( paint > 0.5 ) {
      // Dupla amarela contínua no meio e uma branca em cada canto.
      float middle = 1.0 - smoothstep( 0.065 - soft, 0.065 + soft, abs( off - 0.125 ) );
      float side = 1.0 - smoothstep( 0.06 - soft, 0.06 + soft, abs( off - halfRoad + 0.28 ) );
      // Tinta um pouco gasta: falha primeiro nas pedrinhas mais altas do asfalto.
      float line = max( middle, side ) * seenPaint * tar * ( 0.96 - 0.35 * smoothstep( 0.05, 0.4, spots + broad * 0.6 + ( groundHigh - 0.5 ) * 0.35 * close ) );
      diffuseColor.rgb = mix( diffuseColor.rgb, off < halfRoad * 0.5 ? vec3( 0.62, 0.225, 0.004 ) : vec3( 0.7, 0.7, 0.68 ), line );
      shine = mix( shine, 0.6, line );
      groundBump *= 1.0 - 0.5 * line;
    }
  }`;
