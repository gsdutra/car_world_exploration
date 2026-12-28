// Lê KHR_materials_pbrSpecularGlossiness, formato antigo que o Three.js não suporta mais
// mas que ainda aparece em muitos modelos do Sketchfab. Sem isto eles ficam brancos.
import * as THREE from 'three';

const NAME = 'KHR_materials_pbrSpecularGlossiness';

export function specularGlossinessPlugin(parser) {
  const extension = (index) => parser.json.materials[index].extensions?.[NAME];
  return {
    name: NAME,
    getMaterialType: (index) => (extension(index) ? THREE.MeshPhysicalMaterial : null),
    async extendMaterialParams(index, params) {
      const e = extension(index);
      if (!e) return;
      const [r, g, b, a] = e.diffuseFactor ?? [1, 1, 1, 1];
      params.color = new THREE.Color().setRGB(r, g, b, THREE.LinearSRGBColorSpace);
      params.opacity = a;
      params.metalness = 0;
      params.roughness = 1 - (e.glossinessFactor ?? 1);
      params.specularColor = new THREE.Color().setRGB(...(e.specularFactor ?? [1, 1, 1]), THREE.LinearSRGBColorSpace);
      params.ior = 1000; // faz a refletância ser a própria cor especular, como no formato original
      const pending = [];
      if (e.diffuseTexture) pending.push(parser.assignTexture(params, 'map', e.diffuseTexture, THREE.SRGBColorSpace));
      if (e.specularGlossinessTexture) {
        pending.push(parser.assignTexture(params, 'specularColorMap', e.specularGlossinessTexture, THREE.SRGBColorSpace));
        params.onBeforeCompile = glossinessFromAlpha;
        params.customProgramCacheKey = () => NAME;
      }
      await Promise.all(pending);
    },
  };
}

/** O brilho vem no canal alfa da textura especular, e não numa textura própria. */
function glossinessFromAlpha(shader) {
  shader.fragmentShader = shader.fragmentShader.replace(
    '#include <roughnessmap_fragment>',
    'float roughnessFactor = 1.0 - (1.0 - roughness) * texture2D( specularColorMap, vSpecularColorMapUv ).a;',
  );
}
