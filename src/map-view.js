// Desenha um mapa (src/maps/): pista quadriculada, laterais, faixas pintadas e objetos soltos.
import * as THREE from 'three';
import { TerrainView } from './terrain-view.js';

const ACCENT = 0xf2561d;

const SHADOW = { color: 0x1c2733, opacity: 0.38 };

/**
 * Material do chão, da tinta e das pistas. A sombra é calculada dentro dele, com a mesma cor e força
 * em tudo, então atravessa de uma superfície para outra sem degrau. Não use uma camada de sombra
 * por cima: duas superfícies quase coladas piscam. Usa os dois sóis de stage.js: [0] em volta do
 * carro, [1] o mapa inteiro. As malhas ficam com receiveShadow = false, porque a sombra é aplicada aqui.
 *
 * flat: cor pura, sem iluminação, para o branco do chão continuar branco.
 * holes: uniform com retângulos (x0, z0, x1, z1) que não são desenhados, para o terreno aparecer.
 */
export function shadedMaterial({ flat = false, holes = null, ...options }) {
  const material = new THREE.MeshStandardMaterial({ roughness: 0.9, side: THREE.DoubleSide, toneMapped: !flat, ...options });
  const [r, g, b] = [16, 8, 0].map((shift) => (((SHADOW.color >> shift) & 255) / 255).toFixed(4));
  const light = (i) => `getShadow( directionalShadowMap[ ${i} ], directionalLightShadows[ ${i} ].shadowMapSize, 1.0,
    directionalLightShadows[ ${i} ].shadowBias, directionalLightShadows[ ${i} ].shadowRadius, vDirectionalShadowCoord[ ${i} ] )`;
  material.onBeforeCompile = (shader) => {
    if (holes) {
      shader.uniforms.holes = holes;
      shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vGround;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGround = ( modelMatrix * vec4( position, 1.0 ) ).xz;');
      shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec2 vGround;\nuniform vec4 holes[ ${holes.value.length} ];`)
        .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
          for ( int i = 0; i < ${holes.value.length}; i ++ ) if ( all( greaterThan( vGround, holes[ i ].xy ) ) && all( lessThan( vGround, holes[ i ].zw ) ) ) discard;`);
    }
    shader.fragmentShader = shader.fragmentShader.replace('#include <fog_fragment>', `
      ${flat ? 'gl_FragColor.rgb = linearToOutputTexel( vec4( diffuseColor.rgb, 1.0 ) ).rgb;' : ''}
      #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 1
        // De costas ou quase de lado para o sol, a superfície já é escura por si só.
        float facing = smoothstep( 0.0, 0.3, dot( normal, directionalLights[ 0 ].direction ) );
        float shade = ( 1.0 - ${light(0)} * ${light(1)} ) * facing;
        gl_FragColor.rgb = mix( gl_FragColor.rgb, vec3( ${r}, ${g}, ${b} ), shade * ${SHADOW.opacity.toFixed(2)} );
      #endif
      #include <fog_fragment>`);
  };
  material.customProgramCacheKey = () => `shaded-${flat}-${Boolean(holes)}`;
  return material;
}

const ON_TOP = { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 };

export class MapView {
  constructor(map, gridTexture) {
    this.map = map;
    this.group = new THREE.Group();
    const grid = gridTexture.clone();
    grid.repeat.set(1, 1);
    this.textures = [grid];
    const parts = {
      top: shadedMaterial({ map: grid, color: 0xd3dbe5 }),
      sides: shadedMaterial({ color: 0x8593a3, flatShading: true }),
      // Tinta e faixas ficam coladas na superfície: o deslocamento evita que as duas briguem na tela.
      stripes: shadedMaterial({ color: ACCENT, ...ON_TOP }),
      paint: shadedMaterial({ color: ACCENT, flat: true, ...ON_TOP }),
    };
    this.solids = [];
    for (const [name, material] of Object.entries(parts)) {
      const pieces = map.pieces.map((piece) => piece[name]).filter(Boolean);
      if (!pieces.length) continue;
      const mesh = new THREE.Mesh(merge(pieces), material);
      if (name === 'top' || name === 'sides') {
        mesh.castShadow = true;
        this.solids.push(mesh);
      }
      this.group.add(mesh);
    }
    this.terrains = (map.terrains ?? []).map((area) => new TerrainView(area, shadedMaterial({ map: grid, vertexColors: true })));
    for (const terrain of this.terrains) this.group.add(terrain.group);
    this.#createProps();
  }

  /** soils: os terrenos da física, na mesma ordem de map.terrains. */
  updateSoils(soils) {
    this.terrains.forEach((terrain, i) => terrain.update(soils[i]));
  }

  resetSoils() {
    for (const terrain of this.terrains) terrain.reset();
  }

  #createProps() {
    const body = new THREE.MeshStandardMaterial({ color: ACCENT, roughness: 0.6 });
    const band = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6 });
    const box = new THREE.MeshStandardMaterial({ color: 0xc9a77a, roughness: 0.85 });
    const tape = new THREE.MeshStandardMaterial({ color: 0xa9855a, roughness: 0.85 });
    this.props = this.map.props.map((prop) => {
      const object = new THREE.Group();
      if (prop.kind === 'cone') {
        const { radius: r, height: h } = prop;
        const add = (geometry, material, y) => {
          const mesh = new THREE.Mesh(geometry, material);
          mesh.position.y = y;
          object.add(mesh);
        };
        add(new THREE.CylinderGeometry(0.03, r * 0.8, h, 20), body, 0);
        add(new THREE.CylinderGeometry(r * 0.37 + 0.012, r * 0.55 + 0.012, h * 0.26, 20, 1, true), band, h * 0.08);
        add(new THREE.BoxGeometry(r * 2, 0.04, r * 2), body, -h / 2 + 0.02);
      } else {
        const s = prop.size;
        object.add(new THREE.Mesh(new THREE.BoxGeometry(s, s, s), box));
        object.add(new THREE.Mesh(new THREE.BoxGeometry(s * 0.14, s * 1.004, s * 1.004), tape));
      }
      object.traverse((o) => { o.castShadow = o.receiveShadow = true; });
      this.group.add(object);
      return object;
    });
    this.resetProps();
  }

  resetProps() {
    this.props.forEach((object, i) => {
      const { position, yaw = 0 } = this.map.props[i];
      object.position.set(...position);
      object.rotation.set(0, yaw, 0);
    });
  }

  dispose() {
    this.group.traverse((o) => {
      o.geometry?.dispose();
      o.material?.dispose();
    });
    for (const texture of this.textures) texture.dispose();
  }
}

function merge(pieces) {
  const positions = [];
  const uvs = [];
  const indices = [];
  for (const piece of pieces) {
    const offset = positions.length / 3;
    for (const p of piece.positions) positions.push(p);
    for (const t of piece.uvs ?? []) uvs.push(t);
    for (const i of piece.indices) indices.push(i + offset);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  if (uvs.length) geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}
