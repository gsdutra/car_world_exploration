// O que árvores e vegetação rasteira têm em comum: a folha de fotos (public/texturas/plantas.webp, 4 × 4)
// e o material de folha: recorte, vento, luz que atravessa e sombra dos dois sóis.
import * as THREE from 'three';
import { WILD_SUN } from './air.js';
import { sunlight } from './ground.js';

/** Onde está cada foto na folha: [coluna, linha], de cima para baixo. */
export const PHOTO = {
  bushA: [0, 0], bushB: [1, 0], bushC: [2, 0], firSmall: [3, 0],
  broadA: [0, 1], broadB: [1, 1], broadTop: [2, 1], fir: [3, 1],
  frond: [0, 2], fernTop: [1, 2], fernSide: [2, 2], bark: [3, 2],
  grassTall: [0, 3], grass: [1, 3], weed: [2, 3], nettle: [3, 3],
};
const EDGE = 0.012; // folga dentro de cada foto, para uma não vazar na outra
/** Leva u, v de 0 a 1 (v para cima) para o lugar da foto na folha. */
export const photoAt = ([col, row], u, v) => [(col + EDGE + u * (1 - 2 * EDGE)) / 4, (row + EDGE + (1 - v) * (1 - 2 * EDGE)) / 4];

export async function loadPlants(anisotropy) {
  const map = await new THREE.TextureLoader().loadAsync('/texturas/plantas.webp');
  Object.assign(map, { colorSpace: THREE.SRGBColorSpace, flipY: false, anisotropy });
  return map;
}

/** Relógio do vento e lugar do carro, iguais para todas as plantas. */
export const breeze = { time: { value: 0 }, car: { value: new THREE.Vector3(0, -1e4, 0) } };

const SUN = `vec3( ${WILD_SUN.toArray().map((n) => n.toFixed(4)).join(', ')} )`;

/**
 * vertex: troca o cálculo da posição; sway: quanto o vento balança, em metros na ponta;
 * flat: sempre virada para a câmera; suns: de quais sóis recebe sombra (ver sunlight). name: um por variação de código.
 */
export function leafMaterial({ name, map, uniforms = {}, head = '', normal = '', vertex = '', sway = 0, suns = [0, 1], cut = 0.42, flat = false, size = 2048, vertexColors = true }) {
  // Vista de quina, a foto de um ramo viraria um risco: some antes disso. O tronco é redondo e fica.
  const edges = flat ? '' : `vec3 plane = normalize( cross( dFdx( vViewPosition ), dFdy( vViewPosition ) ) );
        if ( ! ( vMapUv.x > 0.75 && vMapUv.y > 0.5 && vMapUv.y < 0.75 ) ) diffuseColor.a *= smoothstep( 0.05, 0.3, abs( dot( plane, normalize( vViewPosition ) ) ) );`;
  const material = new THREE.MeshStandardMaterial({ map, vertexColors, alphaTest: cut, side: THREE.DoubleSide, roughness: 0.78, metalness: 0, alphaToCoverage: true });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { breeze: breeze.time, car: breeze.car }, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nuniform float breeze;\nuniform vec3 car;\n${head}`)
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>\n${normal}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${vertex}
        ${sway ? `{
          vec3 root = ( modelMatrix * instanceMatrix * vec4( 0.0, 0.0, 0.0, 1.0 ) ).xyz;
          float phase = root.x * 0.13 + root.z * 0.17;
          float gust = 0.6 + 0.4 * sin( breeze * 0.45 + phase * 0.3 );
          vec2 wind = vec2( sin( breeze * 1.7 + phase + position.y * 3.0 ), cos( breeze * 1.3 + phase * 1.7 + position.x * 5.0 ) );
          transformed.xz += wind * gust * give * ${sway.toFixed(4)};
        }` : ''}`);
    // Longe, a foto fica de frente para a câmera e a sombra dela, para o sol: uma cortaria a outra ao meio.
    if (flat) shader.vertexShader = shader.vertexShader.replace('#include <shadowmap_vertex>', `#include <shadowmap_vertex>
      #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 1
        vDirectionalShadowCoord[ 1 ] = directionalShadowMatrix[ 1 ] * ( worldPosition + vec4( ${SUN} * 0.4 * length( instanceMatrix[ 0 ].xyz ), 0.0 ) );
      #endif`);
    shader.fragmentShader = shader.fragmentShader
      // Ao longe a textura encolhe e as folhas finas sumiriam: compensa engrossando o recorte.
      .replace('#include <map_fragment>', `#include <map_fragment>
        vec2 texel = vMapUv * ${size.toFixed(1)};
        diffuseColor.a *= 1.0 + 0.28 * max( 0.0, 0.5 * log2( max( dot( dFdx( texel ), dFdx( texel ) ), dot( dFdy( texel ), dFdy( texel ) ) ) ) );
        ${edges}`)
      // As normais já apontam para fora da copa, então os dois lados da folha usam a mesma.
      .replace('#include <normal_fragment_begin>', 'vec3 normal = normalize( vNormal );\nvec3 nonPerturbedNormal = normal;')
      // Do céu, só a luz: o reflexo dele mal aparece numa folha e é das contas mais caras.
      .replace('#include <lights_fragment_maps>', 'irradiance += getIBLIrradiance( geometryNormal );')
      .replace('#include <aomap_fragment>', `
        // Contra o sol, a folha acende por dentro.
        vec3 toward = normalize( ( viewMatrix * vec4( ${SUN}, 0.0 ) ).xyz );
        reflectedLight.directDiffuse += diffuseColor.rgb * vec3( 0.75, 0.9, 0.3 ) * ( 0.18 + 0.75 * pow( max( 0.0, dot( normalize( - vViewPosition ), toward ) ), 4.0 ) );
        ${sunlight(...suns)}
        reflectedLight.directSpecular *= 0.3;
        reflectedLight.indirectSpecular *= 0.12;`);
  };
  material.customProgramCacheKey = () => `leaf-${name}`;
  return material;
}
