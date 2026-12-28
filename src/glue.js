// Hiperglue: troca a gravidade do carro por uma força que puxa para a superfície mais próxima, seja chão,
// parede ou teto, e gira o carro para acompanhar quando ela muda de lado.
import RAPIER from '@dimforge/rapier3d-compat';

const GRAVITY = 9.81;
const REACH = 6; // metros: mais longe que isto de tudo, o carro cai normalmente
const PULL = 1.3; // força com as quatro rodas apoiadas, em g
const EXTRA = 3; // quanto soma quando as rodas perdem contato
const HELP = 14; // empurrão na passagem, em m/s²
const TURN = 9; // velocidade máxima de giro para acompanhar a superfície, em rad/s
export const GLUE_GRIP = 1.4;

const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a, b) => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
const add = (a, b, k = 1) => ({ x: a.x + b.x * k, y: a.y + b.y * k, z: a.z + b.z * k });
const scale = (a, k) => ({ x: a.x * k, y: a.y * k, z: a.z * k });

export class Glue {
  constructor(vehicle) {
    this.vehicle = vehicle;
    this.on = false;
    this.way = 1; // para onde o motorista quer ir: 1 frente, -1 ré
    this.up = null; // para fora da superfície em que está grudado, ou null se está solto
  }

  /** Aceleração que o carro sofre neste passo, no lugar da gravidade. */
  get pull() {
    return this.up ? scale(this.up, -this.strength) : { x: 0, y: -GRAVITY, z: 0 };
  }

  release() {
    const { body } = this.vehicle;
    this.up = null;
    body.setGravityScale(1, true);
    body.resetForces(true);
  }

  /** Chame antes da suspensão. axes: { up, forward } do carro, no mundo. */
  update(axes, wheelsDown, input) {
    if (!this.on) {
      if (this.up) this.release();
      return;
    }
    const { body, tuning } = this.vehicle;
    const v = body.linvel();
    const speed = dot(v, axes.forward);
    if (input.throttle) this.way = 1;
    else if (input.brake && speed < 0.6) this.way = -1;
    const target = this.#surface(axes, speed);
    if (!target) {
      if (this.up) this.release();
      return;
    }
    // Suaviza os degraus entre um triângulo e outro.
    const last = this.up ?? axes.up;
    const mix = add(scale(last, 1 - STEP_MIX), target, STEP_MIX);
    const size = Math.hypot(mix.x, mix.y, mix.z);
    this.up = size > 0.05 ? scale(mix, 1 / size) : axes.up;
    this.strength = GRAVITY * (PULL + EXTRA * (1 - wheelsDown / 4));
    body.setGravityScale(0, true);
    body.resetForces(true);
    body.addForce(scale(this.up, -this.strength * tuning.mass), true);
    // Na passagem de uma superfície para outra sobram poucas rodas no chão: uma ajuda para completar a virada.
    const gas = this.way > 0 ? input.throttle : input.brake;
    if (gas && wheelsDown < 4 && Math.abs(speed) < 8) {
      const along = add(axes.forward, this.up, -dot(axes.forward, this.up));
      body.addForce(scale(along, this.way * gas * HELP * (1 - wheelsDown / 4) * tuning.mass), true);
    }
    this.#align(axes, v, wheelsDown);
  }

  #solid = (collider) => (this.vehicle.world.wild?.solid(collider) ?? true) && !this.vehicle.world.wild?.border(collider);

  /** Média das direções "para fora" vistas do bico, do meio e da traseira, mais a parede que vem à frente. */
  #surface({ up, forward }, speed) {
    const { world, body, dims } = this.vehicle;
    const flags = RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC;
    const middle = add(body.translation(), up, dims.height * 0.45);
    let sum = { x: 0, y: 0, z: 0 };
    let nearest = Infinity;
    // A ponta que vai na frente decide: numa quina, bico e traseira discordam e o carro entalaria.
    for (const [part, say] of [[0.5 * this.way, 4], [0, 1], [-0.5 * this.way, 0.3]]) {
      const from = add(middle, forward, part * dims.length);
      const hit = world.projectPoint(from, false, flags, undefined, undefined, undefined, this.#solid);
      if (!hit || hit.isInside) continue;
      const away = add(from, hit.point, -1);
      const far = Math.hypot(away.x, away.y, away.z);
      nearest = Math.min(nearest, far);
      // Muito perto, a direção perde precisão.
      if (far > 0.03 && far < REACH) sum = add(sum, away, say / (far * (far + 0.3) ** 2));
    }
    if (nearest > REACH) return null;

    // Uma parede à frente começa a contar antes do para-choque, e mais cedo em velocidade.
    const notice = 0.5 + Math.abs(speed) * 0.25;
    const direction = scale(forward, this.way);
    const ray = world.castRayAndGetNormal(new RAPIER.Ray(middle, direction), dims.length / 2 + notice, true, flags, undefined, undefined, undefined, this.#solid);
    if (ray) {
      const facing = dot(ray.normal, direction) > 0 ? -1 : 1;
      const close = Math.min(1, 1 - Math.max(0, ray.timeOfImpact - dims.length / 2) / notice);
      sum = add(sum, ray.normal, facing * close * 12);
    }
    const size = Math.hypot(sum.x, sum.y, sum.z);
    return size > 1e-3 ? scale(sum, 1 / size) : up;
  }

  /** Gira o carro até ele ficar de pé na superfície. A velocidade gira junto, para não bater de bico. */
  #align({ up, forward }, v, wheelsDown) {
    const { body } = this.vehicle;
    const cos = dot(up, this.up);
    // Com as rodas no chão e quase alinhado, a suspensão já faz esse trabalho.
    const need = Math.max(1 - wheelsDown / 4, Math.min(1, Math.max(0, (0.985 - cos) / 0.1)));
    if (need < 0.01) return;
    let axis = cross(up, this.up);
    const sin = Math.hypot(axis.x, axis.y, axis.z);
    const angle = Math.atan2(sin, cos);
    axis = sin > 1e-3 ? scale(axis, 1 / sin) : cross(up, forward); // de cabeça para baixo: rola pelo bico
    const wanted = scale(axis, Math.min(TURN, angle * 12));
    const w = body.angvel();
    const spin = dot(w, up); // girar no próprio eixo é com o volante
    const change = add(wanted, add(w, up, -spin), -1);
    body.setAngvel(add(w, change, 0.25 * need), true);
    if (wheelsDown) body.setLinvel(add(v, cross(wanted, v), need / 120), true);
  }
}
const STEP_MIX = 1 - Math.exp(-20 / 120);
