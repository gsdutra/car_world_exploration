// A água do mapa real: rio que corre morro abaixo e o reflexo do céu, usado também nas poças (ground.js).
import * as THREE from 'three';
import { sunlight } from './ground.js';
import { breeze } from './plants.js';

/** Ondinhas que se repetem sem emenda: vermelho e verde, a inclinação; azul, a altura. */
export function createRipples(size = 256) {
  const waves = Array.from({ length: 46 }, (_, k) => {
    const a = k * 2.399;
    const f = 2 + ((k * 7) % 23);
    return [Math.round(Math.cos(a) * f), Math.round(Math.sin(a) * f), k * 1.7, 1 / (f + 3)];
  });
  const height = new Float32Array(size * size);
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    let h = 0;
    for (const [a, b, phase, strong] of waves) h += (1 - Math.abs(Math.sin(((a * i + b * j) / size) * Math.PI + phase * (a % 2 || b % 2 ? 0 : 1)))) * strong;
    height[j * size + i] = h;
  }
  const at = (i, j) => height[((j + size) % size) * size + ((i + size) % size)];
  const [low, high] = height.reduce(([a, b], h) => [Math.min(a, h), Math.max(b, h)], [Infinity, -Infinity]);
  const data = new Uint8Array(size * size * 4);
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    const slope = (d) => 128 + Math.max(-127, Math.min(127, d * 420));
    data.set([slope(at(i - 1, j) - at(i + 1, j)), slope(at(i, j - 1) - at(i, j + 1)), ((at(i, j) - low) / (high - low)) * 255, 255], (j * size + i) * 4);
  }
  const texture = new THREE.DataTexture(data, size, size);
  Object.assign(texture, { wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, magFilter: THREE.LinearFilter, minFilter: THREE.LinearMipmapLinearFilter, generateMipmaps: true, anisotropy: 4, needsUpdate: true });
  return texture;
}

/** GLSL: o céu refletido numa água com esta normal, vista por esta câmera. Tudo no espaço do mundo. */
export const REFLECT = `
  uniform sampler2D skyMap;
  // still: quanto reflete visto de cima; sharp: quão rápido isso aumenta de lado.
  vec4 mirror( vec3 view, vec3 up, float still, float sharp ) {
    vec3 ray = reflect( view, up );
    ray.y = abs( ray.y );
    vec2 at = vec2( atan( ray.z, ray.x ) * 0.15915494 + 0.5, asin( clamp( ray.y, -1.0, 1.0 ) ) * 0.31830989 + 0.5 );
    float glance = 1.0 - max( 0.0, dot( - view, up ) );
    return vec4( textureLod( skyMap, at, 0.0 ).rgb * 1.7, still + ( 1.0 - still ) * pow( glance, sharp ) );
  }`;

/** sky: uniform com o céu, que troca com o horário. */
export function riverMaterial(sky, ripples) {
  const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.25, metalness: 0, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { skyMap: sky, ripples: { value: ripples }, breeze: breeze.time });
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 flow;\nvarying vec3 vFlow;\nvarying vec3 vWater;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFlow = flow;\nvWater = ( modelMatrix * vec4( position, 1.0 ) ).xyz;');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vFlow;\nvarying vec3 vWater;\nuniform sampler2D ripples;\nuniform float breeze;\n${REFLECT}
      // Duas cópias da textura são levadas pela correnteza e se revezam, para ela nunca esticar demais.
      vec3 carried( float scale, float speed ) {
        float beat = breeze * speed + texture2D( ripples, vWater.xz * 0.013 ).b;
        float a = fract( beat ), b = fract( beat + 0.5 );
        vec2 at = vWater.xz * scale, pull = vFlow.xy * scale * 2.4 / speed;
        return mix( texture2D( ripples, at - pull * ( a - 0.5 ) ).rgb, texture2D( ripples, at + 0.37 - pull * ( b - 0.5 ) ).rgb, abs( a * 2.0 - 1.0 ) );
      }`)
      .replace('#include <map_fragment>', `
        float away = length( vViewPosition );
        float deep = vFlow.z;
        float fast = length( vFlow.xy );
        vec3 wide = carried( 0.11, 0.35 ), fine = carried( 0.43, 0.8 );
        // Água de degelo é leitosa, entre o cinza e o turquesa.
        diffuseColor.rgb = mix( vec3( 0.2, 0.24, 0.22 ), vec3( 0.15, 0.31, 0.33 ), deep );
        float foam = smoothstep( 0.74, 1.08, wide.b * 0.55 + fine.b * 0.45 + smoothstep( 0.5, 1.6, fast ) * 0.42 ) * smoothstep( 0.02, 0.2, deep ) * ( 1.0 - smoothstep( 150.0, 500.0, away ) * 0.6 );
        diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.78, 0.82, 0.82 ), foam );`)
      .replace('#include <normal_fragment_maps>', `
        vec2 tilt = ( ( wide.rg - 0.5 ) * 0.5 + ( fine.rg - 0.5 ) * 0.4 ) * ( 0.35 + min( 1.0, fast ) ) * ( 1.0 - 0.8 * smoothstep( 40.0, 400.0, away ) );
        vec3 surface = normalize( ( vec4( normal, 0.0 ) * viewMatrix ).xyz + vec3( tilt.x, 0.0, tilt.y ) );
        normal = normalize( ( viewMatrix * vec4( surface, 0.0 ) ).xyz );`)
      .replace('#include <aomap_fragment>', `${sunlight(0, 1)}
        vec4 sky = mirror( normalize( vWater - cameraPosition ), surface, 0.03, 5.0 );
        float clear = 1.0 - foam;
        diffuseColor.a = mix( smoothstep( 0.0, 0.55, deep ) * 0.94, 1.0, max( foam * 0.8, sky.a * smoothstep( 0.0, 0.1, deep ) * 0.8 ) ) * smoothstep( 0.0, 0.05, deep );
        reflectedLight.indirectSpecular = sky.rgb * sky.a * clear * 0.6;`);
  };
  return material;
}
