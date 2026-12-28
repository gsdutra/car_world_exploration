// O chão do mapa real: a foto de satélite dá a cor, e oito texturas (public/texturas/) dão o relevo miúdo,
// o brilho e o desenho de cada tipo de chão. As texturas são cinza-médio: só multiplicam a cor da foto.
import * as THREE from 'three';
import { finish } from './steps.js';
import { ROAD_PAINT, ROAD_READ, ROAD_SHAPE, ROAD_SHAPE_WINTER } from './road.js';
import { REFLECT, createRipples } from './water.js';

// Na ordem das camadas. repeat: vezes que se repete num pedaço de 512 m (inteiro, para emendar com o vizinho).
// own: cor própria do material; keep: quanto dela entra de perto; bump: força do relevo; rough: 0 espelho, 1 fosco.
const LAYERS = [
  { file: 'grama', repeat: 224, own: [0.1, 0.155, 0.045], keep: 0.6, bump: 1.1, rough: 0.95 },
  { file: 'mata', repeat: 208, own: [0.075, 0.095, 0.036], keep: 0.55, bump: 1.2, rough: 0.95 },
  { file: 'terra', repeat: 208, own: [0.17, 0.135, 0.1], keep: 0.6, bump: 1.2, rough: 0.92 },
  { file: 'cascalho', repeat: 192, own: [0.17, 0.168, 0.16], keep: 0.65, bump: 1.3, rough: 0.8 },
  { file: 'pedra', repeat: 80, own: [0.16, 0.155, 0.145], keep: 0.35, bump: 1.4, rough: 0.82 },
  { file: 'neve', repeat: 96, own: [0.6, 0.64, 0.7], keep: 0.6, bump: 1, rough: 0.72 },
  { file: 'gelo', repeat: 72, own: [0.5, 0.62, 0.7], keep: 0.3, bump: 1.2, rough: 0.42 },
  { file: 'asfalto', repeat: 128, own: [0.07, 0.071, 0.074], keep: 0.92, bump: 0.8, rough: 0.86 },
];
const FAR = 7; // de longe, as mesmas texturas FAR vezes maiores, para não virarem um padrão repetido
export const MEAN = 0.22; // brilho médio das texturas (gerar.py)
// Que camada desenha cada tipo de KINDS (wild.js).
const LAYER_OF = [0, 7, 2, 3, 4, 5, 6, 1, 3, 1, 2, 5, 5, 5];

/** Lê as texturas numa pilha só: o chão inteiro usa duas, em vez de dezesseis. */
export async function loadStack(files, what, size, anisotropy, colorSpace) {
  const canvas = new OffscreenCanvas(size, size);
  const c = canvas.getContext('2d', { willReadFrequently: true });
  const data = new Uint8Array(size * size * 4 * files.length);
  const images = await Promise.all(files.map(async (file) => {
    const response = await fetch(`/texturas/${file}-${what}.avif`);
    if (!response.ok) throw new Error(`Não consegui baixar a textura ${file}.`);
    return createImageBitmap(await response.blob(), { colorSpaceConversion: 'none', resizeWidth: size, resizeHeight: size, resizeQuality: 'high' });
  }));
  images.forEach((image, k) => {
    c.drawImage(image, 0, 0);
    image.close();
    data.set(c.getImageData(0, 0, size, size).data, k * size * size * 4);
  });
  const texture = new THREE.DataArrayTexture(data, size, size, files.length);
  Object.assign(texture, {
    colorSpace, anisotropy, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping,
    magFilter: THREE.LinearFilter, minFilter: THREE.LinearMipmapLinearFilter, generateMipmaps: true, needsUpdate: true,
  });
  texture.onUpdate = () => { texture.source.data.data = null; }; // já está na placa de vídeo
  return texture;
}

/** quality: ver quality.js. */
export async function loadGround(quality, anisotropy) {
  const files = LAYERS.map((l) => l.file);
  const [color, relief] = await Promise.all([
    loadStack(files, 'cor', quality.texture, anisotropy, THREE.SRGBColorSpace),
    loadStack(files, 'relevo', quality.texture, anisotropy, THREE.NoColorSpace),
  ]);
  const ripples = createRipples();
  return { color, relief, ripples, far: quality.farDetail, dispose: () => { color.dispose(); relief.dispose(); ripples.dispose(); } };
}

/**
 * Quanto de cada camada há em cada ponto, e quão fundo ele está em relação aos vizinhos (a sombra dos cantos).
 * n: pontos por lado do pedaço; skip: de quantos em quantos usar; puddles e road (ver Wild.puddles e Roads.texture)
 * só vêm perto do carro.
 */
export const createSplat = (...args) => finish(splatSteps(...args));
/** O mesmo, aos poucos (ver steps.js). */
export function* splatSteps({ kinds, heights }, n, skip, step, puddles, road) {
  const points = (n - 1) / skip + 1;
  const layers = new Uint8Array(points * points);
  for (let j = 0; j < points; j++) for (let i = 0; i < points; i++) layers[j * points + i] = LAYER_OF[kinds[j * skip * n + i * skip]];
  const a = new Uint8Array(points * points * 4);
  const b = new Uint8Array(points * points * 4);
  const share = new Float32Array(LAYERS.length);
  const high = (i, j) => heights[Math.max(0, Math.min(n - 1, j)) * n + Math.max(0, Math.min(n - 1, i))];
  for (let j = 0; j < points; j++) {
    yield;
    for (let i = 0; i < points; i++) {
      share.fill(0);
      for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) {
        const k = Math.max(0, Math.min(points - 1, j + y)) * points + Math.max(0, Math.min(points - 1, i + x));
        share[layers[k]] += (2 - Math.abs(x)) * (2 - Math.abs(y)) * 15.9;
      }
      const [u, v] = [i * skip, j * skip];
      const h = high(u, v);
      let hidden = 0;
      for (const r of [2, 7]) hidden += Math.max(0, (high(u - r, v) + high(u + r, v) + high(u, v - r) + high(u, v + r)) / 4 - h) / (r * step);
      const k = (j * points + i) * 4;
      a.set([share[1], share[2], share[3], share[4]], k);
      b.set([share[5], share[6], share[7], 255 * (1 - Math.min(0.6, hidden * 1.5))], k);
    }
  }
  const texture = (data) => {
    const t = new THREE.DataTexture(data, points, points);
    Object.assign(t, { magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter, needsUpdate: true });
    return t;
  };
  const [first, second] = [texture(a), texture(b)];
  let pools = null;
  if (puddles) {
    pools = new THREE.DataTexture(puddles, n, n, THREE.RedFormat);
    Object.assign(pools, { magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter, unpackAlignment: 1, needsUpdate: true });
  }
  // Leva a coordenada da foto (n pontos por lado) para a desta grade.
  const place = new THREE.Vector2(n / (skip * points), (0.5 - 0.5 / skip) / points);
  return { first, second, pools, road, place, dispose: () => { for (const t of [first, second, pools, road]) t?.dispose(); } };
}

const shadow = (i) => `getShadow( directionalShadowMap[ ${i} ], directionalLightShadows[ ${i} ].shadowMapSize, 1.0,
  directionalLightShadows[ ${i} ].shadowBias, directionalLightShadows[ ${i} ].shadowRadius, vDirectionalShadowCoord[ ${i} ] )`;
/** Sombra de perto (sol 0) e de longe (sol 1), ver stage.js. Só tira a luz do sol; a do céu continua. */
export const sunlight = (...suns) => `
  #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 1
    float lit = ${suns.map(shadow).join(' * ')};
    reflectedLight.directDiffuse *= lit;
    reflectedLight.directSpecular *= lit;
  #endif`;

const floats = (key) => `float[ 8 ]( ${LAYERS.map((l) => l[key].toFixed(3)).join(', ')} )`;
const DETAIL = `
  uniform highp sampler2DArray groundColor;
  uniform highp sampler2DArray groundRelief;
  uniform sampler2D splatFirst;
  uniform sampler2D splatSecond;
  uniform sampler2D grain;
  uniform vec2 splatPlace;
  varying vec3 vGround;
  const float REPEAT[ 8 ] = ${floats('repeat')};
  const float KEEP[ 8 ] = ${floats('keep')};
  const float BUMP[ 8 ] = ${floats('bump')};
  const float ROUGH[ 8 ] = ${floats('rough')};
  const vec3 OWN[ 8 ] = vec3[ 8 ]( ${LAYERS.map((l) => `vec3( ${l.own.join(', ')} )`).join(', ')} );
  float share[ 8 ];
  vec3 groundTint = vec3( 0.0 );
  vec3 groundBump = vec3( 0.0 );
  float groundHigh = 0.0;
  float groundSum = 0.0;

  // Soma as camadas vistas de um lado. right e up: para onde, no mundo, apontam os lados da textura.
  void look( vec2 at, vec3 right, vec3 up, float scale, float amount ) {
    vec2 dx = dFdx( at ), dy = dFdy( at );
    for ( int i = 0; i < 8; i ++ ) {
      if ( share[ i ] < 0.04 ) continue;
      float s = REPEAT[ i ] / 512.0 * scale;
      vec3 relief = textureGrad( groundRelief, vec3( at * s, float( i ) ), dx * s, dy * s ).rgb;
      // Na divisa entre dois chãos, o que está mais alto aparece primeiro: a grama brota entre as pedras.
      float w = share[ i ] * share[ i ] * ( 0.15 + relief.b ) * amount;
      groundTint += textureGrad( groundColor, vec3( at * s, float( i ) ), dx * s, dy * s ).rgb * w;
      vec2 slope = ( relief.rg * 2.0 - 1.0 ) * BUMP[ i ];
      groundBump += ( right * slope.x + up * slope.y ) * w;
      groundHigh += relief.b * w;
      groundSum += w;
    }
  }
  void lookAround( vec3 facing, float scale, float amount ) {
    if ( amount < 0.02 ) return;
    if ( facing.y > 0.06 ) look( vGround.xz, vec3( 1.0, 0.0, 0.0 ), vec3( 0.0, 0.0, -1.0 ), scale, facing.y * amount );
    if ( facing.x > 0.06 ) look( vec2( vGround.z, - vGround.y ), vec3( 0.0, 0.0, 1.0 ), vec3( 0.0, 1.0, 0.0 ), scale, facing.x * amount );
    if ( facing.z > 0.06 ) look( vec2( vGround.x, - vGround.y ), vec3( 1.0, 0.0, 0.0 ), vec3( 0.0, 1.0, 0.0 ), scale, facing.z * amount );
  }`;

/** Poças: enchem primeiro o que é mais baixo na textura do chão, e a terra em volta fica escura de molhada. */
const POOL = `
  float pool = texture2D( pools, vMapUv ).r * ( 1.0 - smoothstep( 90.0, 170.0, away ) );
  float brim = pool + ( 0.5 - groundHigh ) * 0.45 * close + ( broad + spots ) * 0.35 * step( 0.01, pool );
  float damp = smoothstep( 0.12, 0.45, brim );
  float wet = smoothstep( 0.5, 0.6, brim ) * step( 0.985, worldNormal.y );
  diffuseColor.rgb *= mix( 1.0, 0.5, damp );
  diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * 0.55 + vec3( 0.012, 0.011, 0.008 ), wet );
  shine = mix( mix( shine, 0.45, damp * 0.8 ), 0.08, wet );
  groundBump *= 1.0 - wet;`;
const PAINT = `
  float away = length( vViewPosition );
  vec3 worldNormal = normalize( ( vec4( vNormal, 0.0 ) * viewMatrix ).xyz );
  float broad = texture2D( grain, vGround.xz * 0.03 ).r - 0.5;
  float spots = texture2D( grain, vGround.zx * 0.11 ).r - 0.5;
  vec2 splatAt = ( vMapUv + vec2( broad, spots ) * 0.012 ) * splatPlace.x + splatPlace.y;
  vec4 first = texture2D( splatFirst, splatAt ), second = texture2D( splatSecond, splatAt );
  share = float[ 8 ]( max( 0.0, 1.0 - dot( first, vec4( 1.0 ) ) - second.r - second.g - second.b ), first.r, first.g, first.b, first.a, second.r, second.g, second.b );
  // Barranco é pedra, seja qual for o chão em volta.
  float cliff = smoothstep( 0.24, 0.44, 1.0 - worldNormal.y + spots * 0.35 ) * ( 1.0 - share[ 7 ] ) * ( 1.0 - 0.5 * share[ 1 ] );
  for ( int i = 0; i < 8; i ++ ) share[ i ] *= 1.0 - cliff;
  share[ 4 ] += cliff;
  \${road}
  float close = 1.0 - smoothstep( 25.0, 120.0, away );
  float distant = \${far} * smoothstep( 6.0, 60.0, away ) * ( 1.0 - smoothstep( 500.0, 2000.0, away ) );
  vec3 facing = pow( abs( worldNormal ), vec3( 5.0 ) );
  facing /= facing.x + facing.y + facing.z;
  lookAround( facing, 1.0, close );
  lookAround( facing, ${(1 / FAR).toFixed(5)}, distant );
  float seen = min( 1.0, close + distant );
  float shine = 0.0, keep = 0.0;
  vec3 own = vec3( 0.0 );
  for ( int i = 0; i < 8; i ++ ) {
    shine += share[ i ] * ROUGH[ i ];
    keep += share[ i ] * KEEP[ i ];
    own += share[ i ] * KEEP[ i ] * OWN[ i ];
  }
  if ( groundSum > 0.0 ) {
    groundTint /= groundSum * ${MEAN.toFixed(2)};
    groundBump *= seen / groundSum;
    groundHigh /= groundSum;
  }
  // A cor própria do material some com a distância, menos a do asfalto, que a foto de 10 m não enxerga.
  float mine = keep * mix( 1.0 - smoothstep( 40.0, 400.0, away ), 1.0 - smoothstep( 900.0, 2200.0, away ), share[ 7 ] );
  diffuseColor.rgb = mix( diffuseColor.rgb, own / max( keep, 0.01 ), mine );
  diffuseColor.rgb *= mix( vec3( 1.0 ), groundTint, seen ) * ( 1.0 + ( broad * 0.7 + spots * 0.35 ) * ( 1.0 - smoothstep( 120.0, 900.0, away ) ) * ( 1.0 - 0.7 * share[ 7 ] ) );
  float corner = second.a * mix( 1.0, 0.45 + 0.55 * smoothstep( 0.0, 0.55, groundHigh ), close );`;

/**
 * Material do relevo do mapa real. Sem splat (longe), só a foto.
 * origin: canto do pedaço, para as texturas emendarem com as do vizinho.
 */
export function wildMaterial({ map, splat = null, ground = null, grain = null, origin = null, vertexColors = false }) {
  const material = new THREE.MeshStandardMaterial({ map, vertexColors, roughness: 0.95 });
  const replace = (code, pairs) => pairs.reduce((text, [name, more]) => text.replace(`#include <${name}>`, `#include <${name}>\n${more}`), code);
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = replace(shader.fragmentShader, [
      // A foto já vem com a luz do sol: escurece tudo menos a neve e devolve a cor que a névoa do satélite tirou.
      ['map_fragment', `float light = dot( diffuseColor.rgb, vec3( 0.2126, 0.7152, 0.0722 ) );
        diffuseColor.rgb = max( vec3( 0.0 ), mix( vec3( light ), diffuseColor.rgb, 1.35 ) ) * mix( 0.62, 0.72, smoothstep( 0.6, 0.9, light ) );
        ${splat ? PAINT.replace('${far}', ground.far ? '1.0' : '0.0').replace('${road}', splat.road ? (ground.winter ? ROAD_SHAPE_WINTER : ROAD_SHAPE) : '') : ''}
        ${splat?.road ? ROAD_PAINT : ''}
        ${splat?.pools ? POOL : ''}`],
      ['aomap_fragment', `${sunlight(0, 1)}
        ${splat ? 'reflectedLight.indirectDiffuse *= corner; reflectedLight.indirectSpecular *= corner; reflectedLight.directDiffuse *= 0.6 + 0.4 * corner;' : ''}
        ${splat?.pools ? `if ( wet > 0.0 ) {
          vec2 stir = ( texture2D( ripples, vGround.xz * 0.35 + breeze * 0.03 ).rg - 0.5 ) * 0.035;
          vec4 sky = mirror( normalize( ( vec4( - vViewPosition, 0.0 ) * viewMatrix ).xyz ), normalize( vec3( stir.x, 1.0, stir.y ) ), 0.16, 2.2 );
          // Na sombra das árvores, a poça reflete a mata, não o céu.
          #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 1
            sky.rgb *= 0.3 + 0.7 * lit;
          #endif
          reflectedLight.indirectSpecular = mix( reflectedLight.indirectSpecular, sky.rgb * sky.a, wet );
        }` : ''}`],
      ...(splat ? [
        ['common', DETAIL + (splat.road ? ROAD_READ : '') + (splat.pools ? `\nuniform sampler2D pools;\nuniform sampler2D ripples;\nuniform float breeze;\n${REFLECT}` : '')],
        ['roughnessmap_fragment', 'roughnessFactor = mix( 1.0, shine, 0.4 + 0.6 * seen );'],
        ['normal_fragment_maps', `normal = normalize( ( viewMatrix * vec4( worldNormal + groundBump - worldNormal * dot( worldNormal, groundBump ), 0.0 ) ).xyz );`],
      ] : []),
    ]);
    if (!splat) return;
    Object.assign(shader.uniforms, {
      groundColor: { value: ground.color }, groundRelief: { value: ground.relief }, grain: { value: grain },
      splatFirst: { value: splat.first }, splatSecond: { value: splat.second }, splatPlace: { value: splat.place }, groundOrigin: { value: origin },
    });
    if (splat.road) shader.uniforms.roads = { value: splat.road };
    if (splat.pools) Object.assign(shader.uniforms, { pools: { value: splat.pools }, ripples: { value: ground.ripples }, skyMap: ground.sky, breeze: ground.time });
    shader.vertexShader = replace(shader.vertexShader, [
      ['common', 'varying vec3 vGround;\nuniform vec3 groundOrigin;'],
      ['begin_vertex', 'vGround = ( modelMatrix * vec4( position, 1.0 ) ).xyz - groundOrigin;'],
    ]);
  };
  material.customProgramCacheKey = () => `wild-${Boolean(splat)}-${Boolean(ground?.far)}-${Boolean(splat?.pools)}-${Boolean(splat?.road)}-${Boolean(ground?.winter)}`;
  return material;
}
