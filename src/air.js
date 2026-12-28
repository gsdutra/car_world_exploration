// O ar do mapa real: névoa que se junta no vale e azula as montanhas longe, clareando do lado do sol.
// Troca a névoa do Three em todos os materiais, mas só onde a cena usa FogExp2; a pista de testes não muda.
import * as THREE from 'three';

const THICK = 450; // a cada 450 m de altura, a névoa do vale cai para um terço
/** turn: graus a partir do leste, girando para o sul; high: graus acima do horizonte. */
const sunAt = (turn, high) => {
  const [t, h] = [turn, high].map(THREE.MathUtils.degToRad);
  return new THREE.Vector3(Math.cos(t) * Math.cos(h), Math.sin(h), Math.sin(t) * Math.cos(h));
};

/**
 * Horários. sky: arquivo em public/texturas/; from: de onde vem o sol, o mesmo lugar em que ele está nesse céu
 * (SKIES, em tools/texturas/gerar.py); sun e strength: cor e força da luz; ambient: força da luz do céu;
 * air: cor da névoa, e glow, do lado do sol; leaf: luz que atravessa as folhas; lamps: quanto das casas está aceso.
 */
export const HOURS = {
  dia: { name: 'Dia', sky: 'ceu', from: sunAt(-45, 47.2), sun: 0xfff0dc, strength: 4.6, ambient: 2.1, exposure: 1.12, air: 0xb8c5d7, haze: 1, glow: [0.93, 0.9, 0.84], leaf: [1, 1, 1], lamps: 0.2 },
  tarde: { name: 'Fim de tarde', sky: 'ceu-tarde', from: sunAt(155, 11), sun: 0xffa95c, strength: 5.6, ambient: 2.3, exposure: 1.12, air: 0xb39c94, haze: 1.25, glow: [1.25, 0.62, 0.24], leaf: [1.1, 0.62, 0.28], lamps: 0.72 },
};

// O Three copia os uniforms de cada material, menos os objetos comuns: estes são os mesmos em toda a cena.
const shared = () => ({ value: { x: 0, y: 0, z: 0 } });
/** Para onde fica o sol e as cores que mudam com o horário. */
export const daylight = { sunWay: shared(), sunGlow: shared(), sunLeaf: shared(), lamps: { value: 0 } };
export function setHour(hour) {
  const put = ({ value }, [x, y, z]) => Object.assign(value, { x, y, z });
  put(daylight.sunWay, hour.from.toArray());
  put(daylight.sunGlow, hour.glow);
  put(daylight.sunLeaf, hour.leaf);
  daylight.lamps.value = hour.lamps;
}
setHour(HOURS.dia);
for (const { uniforms } of Object.values(THREE.ShaderLib)) if (uniforms.fogColor) Object.assign(uniforms, { sunWay: daylight.sunWay, sunGlow: daylight.sunGlow });

const chunk = THREE.ShaderChunk;
chunk.fog_pars_vertex += '\n#ifdef FOG_EXP2\n varying vec3 vAir;\n#endif';
chunk.fog_vertex += '\n#ifdef FOG_EXP2\n vAir = ( vec4( mvPosition.xyz, 0.0 ) * viewMatrix ).xyz;\n#endif';
chunk.fog_pars_fragment += '\n#ifdef FOG_EXP2\n varying vec3 vAir;\n uniform vec3 sunWay;\n uniform vec3 sunGlow;\n#endif';
chunk.fog_fragment = `#ifdef FOG_EXP2
  {
    float air = length( vAir );
    float rise = vAir.y / ${THICK.toFixed(1)};
    // Quanto de névoa há no caminho até a câmera, sabendo que ela rareia com a altura.
    float valley = exp( - cameraPosition.y / ${THICK.toFixed(1)} ) * ( abs( rise ) > 0.001 ? ( 1.0 - exp( - rise ) ) / rise : 1.0 );
    float haze = 1.0 - exp( - air * ( 0.000032 + fogDensity * valley ) );
    float glow = pow( max( 0.0, dot( vAir / max( air, 0.001 ), sunWay ) ), 5.0 );
    gl_FragColor.rgb = mix( gl_FragColor.rgb, mix( fogColor, sunGlow, glow * 0.7 ), haze );
  }
#else
${chunk.fog_fragment}
#endif`;

/** level: altitude, em metros, da altura zero do jogo. */
export const createAir = (level, hour) => new THREE.FogExp2(hour.air, 0.0001 * hour.haze * Math.exp(-(level - 250) / THICK));
