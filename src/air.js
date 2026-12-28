// O ar do mapa real: névoa que se junta no vale e azula as montanhas longe, clareando do lado do sol.
// Troca a névoa do Three em todos os materiais, mas só onde a cena usa FogExp2; a pista de testes não muda.
import * as THREE from 'three';

const THICK = 450; // a cada 450 m de altura, a névoa do vale cai para um terço
/** De onde vem o sol no mapa real: nordeste, 47° de altura, como no céu de public/texturas/ceu.avif. */
export const WILD_SUN = new THREE.Vector3(1, Math.SQRT2 * Math.tan(THREE.MathUtils.degToRad(47.2)), -1).normalize();

const vec3 = (v) => `vec3( ${v.map((n) => n.toFixed(4)).join(', ')} )`;
const chunk = THREE.ShaderChunk;
chunk.fog_pars_vertex += '\n#ifdef FOG_EXP2\n varying vec3 vAir;\n#endif';
chunk.fog_vertex += '\n#ifdef FOG_EXP2\n vAir = ( vec4( mvPosition.xyz, 0.0 ) * viewMatrix ).xyz;\n#endif';
chunk.fog_pars_fragment += '\n#ifdef FOG_EXP2\n varying vec3 vAir;\n#endif';
chunk.fog_fragment = `#ifdef FOG_EXP2
  {
    float air = length( vAir );
    float rise = vAir.y / ${THICK.toFixed(1)};
    // Quanto de névoa há no caminho até a câmera, sabendo que ela rareia com a altura.
    float valley = exp( - cameraPosition.y / ${THICK.toFixed(1)} ) * ( abs( rise ) > 0.001 ? ( 1.0 - exp( - rise ) ) / rise : 1.0 );
    float haze = 1.0 - exp( - air * ( 0.000032 + fogDensity * valley ) );
    float glow = pow( max( 0.0, dot( vAir / max( air, 0.001 ), ${vec3(WILD_SUN.toArray())} ) ), 5.0 );
    gl_FragColor.rgb = mix( gl_FragColor.rgb, mix( fogColor, vec3( 0.93, 0.9, 0.84 ), glow * 0.7 ), haze );
  }
#else
${chunk.fog_fragment}
#endif`;

/** level: altitude, em metros, da altura zero do jogo. */
export const createAir = (level) => new THREE.FogExp2(0xb8c5d7, 0.0001 * Math.exp(-(level - 250) / THICK));
