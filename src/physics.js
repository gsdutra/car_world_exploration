// Mundo físico e veículo. Não depende de Three.js, então roda também no Node (ver tools/).
//
// Convenções: metros, quilos, segundos. Y para cima, frente do carro em +Z.
// A origem do carro fica no chão, no centro da carroceria.
import RAPIER from '@dimforge/rapier3d-compat';
import { resolveSpecs } from './specs.js';
import { Soil } from './soil.js';
import { WildGround } from './wild-ground.js';
import { Glue, GLUE_GRIP } from './glue.js';
import { solveTyres } from './tyres.js';

export const STEP = 1 / 120;
const GRAVITY = 9.81;
const RAD = Math.PI / 180;

const AIR = 0.6125; // metade da densidade do ar, em kg/m³

const DRIVEN = { rwd: [0, 1], fwd: [1, 0], awd: [1, 1] }; // eixo dianteiro, eixo traseiro

const LOW_FORCE = 2.2; // quanto a reduzida multiplica a força
export const LOW_SPEED = 40 / 3.6; // máxima na reduzida, em m/s
const TC_SLIP = 0.1; // patinada que o controle de tração e o ABS deixam
const SIDE_SLIP = 0.11; // ângulo em que o pneu mais segura de lado, em radianos (o mesmo de tyres.js)
const REAR_CALM = 0.7; // o ABS freia menos atrás: traseira que perde o chão faz o carro rodar
// Estabilidade na freada, em radianos: quanto o volante ainda vira, e com o carro quão torto ele para de virar.
const STEADY = { turn: 0.04, slide: 0.25 };
const STOPPED = 1.5; // abaixo disto, em m/s para qualquer lado, o freio pode virar ré
const SOFT = 0.25; // a partir daqui o chão conta como fofo: controle de tração e ABS saem do caminho

let ready;
export function initPhysics() {
  ready ??= RAPIER.init();
  return ready;
}

/** wild: mapa real (ver wild.js). Nele o relevo vem do mapa e não existe o chão plano. */
export function createWorld(wild = null) {
  const world = new RAPIER.World({ x: 0, y: -GRAVITY, z: 0 });
  world.timestep = STEP;
  world.soils = []; // terrenos que cedem, preenchido por addMap
  world.wild = wild && new WildGround(world, wild);
  if (!wild) world.createCollider(new RAPIER.ColliderDesc(new RAPIER.HalfSpace({ x: 0, y: 1, z: 0 })).setFriction(0.6));
  return world;
}

/** Põe as peças e os objetos soltos de um mapa no mundo. Devolve os corpos soltos, na ordem de map.props. */
export function addMap(world, map) {
  for (const { top, sides } of map.pieces) {
    if (!top) continue; // só pintura
    const positions = [];
    const indices = [];
    for (const mesh of [top, sides]) {
      const offset = positions.length / 3;
      for (const p of mesh.positions) positions.push(p);
      for (const i of mesh.indices) indices.push(i + offset);
    }
    // Pouco atrito com a lataria: raspar o para-choque num loop não pode frear nem torcer o carro.
    world.createCollider(RAPIER.ColliderDesc.trimesh(new Float32Array(positions), new Uint32Array(indices), RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES)
      .setFriction(0.05).setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min));
  }
  for (const area of map.terrains ?? []) {
    world.createCollider(RAPIER.ColliderDesc.trimesh(new Float32Array(area.positions), new Uint32Array(area.indices), RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES).setFriction(0.1));
    world.soils.push(new Soil(area));
  }
  return map.props.map(({ kind, position: [x, y, z], yaw = 0, mass, size, radius, height }) => {
    const body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic().setTranslation(x, y, z).setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }).setSleeping(true),
    );
    const shape = kind === 'cone' ? RAPIER.ColliderDesc.cone(height / 2, radius) : RAPIER.ColliderDesc.cuboid(size / 2, size / 2, size / 2);
    world.createCollider(shape.setMass(mass).setFriction(0.6), body);
    return body;
  });
}

/**
 * @param dims   { width, height, length, clearance }
 * @param wheels [{ x, y, z, radius, width }] na ordem DE, DD, TE, TD (dianteiras primeiro)
 * @param tuning ver specs.js; o que faltar usa o padrão
 */
export class Vehicle {
  constructor(world, dims, wheels, tuning = {}) {
    this.world = world;
    this.dims = { ...dims, clearance: Math.min(dims.clearance, dims.height * 0.35) };
    this.wet = 0; // quanto o carro está dentro d'água, em metros
    this.trail = []; // por onde passou, num mapa real
    this.tuning = resolveSpecs(tuning, dims);
    this.wheels = wheels;
    this.steer = 0;
    this.throttle = 0; // quanto o motor está empurrando, 0 a 1
    this.spin = wheels.map(() => 0); // ângulo de cada roda, para desenhar
    this.omega = wheels.map(() => 0); // rotação de cada roda, em rad/s
    this.sink = wheels.map(() => 0); // quanto cada roda está enterrada, em metros
    this.pushing = wheels.map(() => 0); // força de cada pneu para a frente, em N
    this.contacts = wheels.map(() => null); // onde cada pneu toca, para os efeitos
    this.widths = wheels.map((wheel) => wheel.width ?? wheel.radius * 0.62);
    this.low = false; // reduzida
    this.backing = false; // ré engatada
    this.locked = false; // bloqueio dos diferenciais
    this.glue = new Glue(this); // hiperglue: glue.on liga e desliga

    const { mass, cgHeight, stiffness, damping, travel } = this.tuning;
    const balance = this.tuning.balance / 100;
    const { width: w, height: h, length: l } = dims;
    const clearance = Math.min(dims.clearance, h * 0.35);
    this.wheelbase = Math.abs(wheels[0].z - wheels[2].z);
    const centerZ = wheels[2].z + (wheels[0].z - wheels[2].z) * balance;

    this.center = { x: 0, y: cgHeight, z: centerZ };
    this.inertia = { x: (mass * (h * h + l * l)) / 12, y: (mass * (w * w + l * l)) / 12, z: (mass * (w * w + h * h)) / 12 };
    this.body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(0, 0.02, 0)
        .setCanSleep(false)
        .setAdditionalMassProperties(
          mass,
          this.center,
          this.inertia,
          { x: 0, y: 0, z: 0, w: 1 },
        ),
    );
    // Caixa com as pontas de baixo cortadas, como para-choques de verdade: senão o bico bate no pé das rampas.
    const lip = Math.min(clearance + h * 0.22, h * 0.6);
    const hull = [];
    for (const x of [-w * 0.47, w * 0.47]) {
      for (const [y, z] of [[h, 0.49], [h, -0.49], [lip, 0.49], [lip, -0.49]]) hull.push(x, y, z * l);
      hull.push(x, clearance, wheels[0].z, x, clearance, wheels[2].z);
    }
    world.createCollider(RAPIER.ColliderDesc.convexHull(new Float32Array(hull)).setDensity(0).setFriction(0.4), this.body);

    // A rigidez vem em Hz (quanto o carro balança por segundo). O Rapier multiplica a mola pela massa.
    const spring = (2 * Math.PI * stiffness) ** 2 / 4;
    // Com o carro parado cada mola cede "sag"; compensar isso deixa o modelo na altura original.
    const sag = wheels.map((_, i) => (GRAVITY * (i < 2 ? balance : 1 - balance)) / 2 / spring);
    // Mola muito mole precisa de curso para não ficar no batente já parada.
    this.travel = Math.max(travel, Math.max(...sag) + 0.03);
    this.rest = this.travel + 0.12;
    this.connectionY = wheels.map((wheel, i) => wheel.y + this.rest - sag[i]);
    this.controller = world.createVehicleController(this.body);
    this.controller.indexUpAxis = 1;
    this.controller.setIndexForwardAxis = 2;
    this.spring = spring;
    this.damper = 2 * Math.sqrt(spring) * (damping / 100);
    wheels.forEach((wheel, i) => {
      const connection = { x: wheel.x, y: this.connectionY[i], z: wheel.z };
      this.controller.addWheel(connection, { x: 0, y: -1, z: 0 }, { x: -1, y: 0, z: 0 }, this.rest, wheel.radius);
      this.controller.setWheelSuspensionStiffness(i, spring);
      this.controller.setWheelMaxSuspensionTravel(i, this.travel);
      this.controller.setWheelMaxSuspensionForce(i, mass * GRAVITY * 6);
      // O Rapier só cuida da suspensão. A força dos pneus é nossa (tyres.js).
      this.controller.setWheelFrictionSlip(i, 0);
      this.controller.setWheelSideFrictionStiffness(i, 0);
    });
    this.reset();
  }

  /** Velocidade para a frente em m/s (negativa em ré). */
  get speed() {
    const v = this.body.linvel();
    const q = this.body.rotation();
    const fx = 2 * (q.x * q.z + q.w * q.y);
    const fy = 2 * (q.y * q.z - q.w * q.x);
    const fz = 1 - 2 * (q.x * q.x + q.y * q.y);
    return v.x * fx + v.y * fy + v.z * fz;
  }

  /** input: { throttle, brake, steer, handbrake }, com steer > 0 virando à esquerda. */
  step(input) {
    const { mass, power, drive, grip, launch, reverse, engineBrake, brake, handbrake, steerAngle, steerRate, dragArea, rolling } = this.tuning;
    const weight = mass * GRAVITY;
    const speed = this.speed;
    const abs = Math.abs(speed);

    // Freio vira ré quando o carro está quase parado, e acelerador freia quando está de ré.
    let force = 0;
    let braking = 0;
    const driven = DRIVEN[drive];
    const turning = this.#drivenSpeed(driven);
    // A potência se divide pela velocidade das rodas: patinando, elas gastam o motor sem empurrar o carro.
    const limit = (p) => Math.min(weight * launch * (this.low ? LOW_FORCE : 1), (p * 1000) / Math.max(abs, turning, 1));
    if (input.throttle) {
      if (speed < -0.6) braking = input.throttle;
      else {
        force = limit(power) * input.throttle;
        this.backing = false;
      }
    } else if (input.brake) {
      // Só engata a ré com o carro quase parado de verdade: de lado ou de costas numa rodada, continua freando.
      const { x, y, z } = this.body.linvel();
      if (speed > 0.6) this.backing = false;
      else if (Math.hypot(x, y, z) < STOPPED) this.backing = true;
      if (!this.backing) braking = input.brake;
      else if (speed > -reverse / 3.6) force = -limit(power * 0.4) * input.brake;
    }
    this.throttle = force > 0 ? input.throttle : force < 0 ? input.brake : 0;
    const coasting = !input.throttle && !input.brake;

    // Quanto mais rápido, menos ângulo: limita a aceleração lateral pedida aos pneus.
    // Numa derrapagem, virar para o lado do escorregamento ganha esse ângulo a mais, para dar para corrigir.
    const slide = speed > 3 ? this.#slide() : 0;
    const counter = Math.sign(slide) === Math.sign(input.steer) ? Math.abs(slide) : 0;
    const maxSteer = Math.min(steerAngle * RAD, counter + Math.atan((this.wheelbase * GRAVITY * grip * 1.15) / Math.max(speed * speed, 1)));
    let target = input.steer * maxSteer;
    // Freando, o peso vai para a frente e a traseira fica solta. O carro segura a rodada sozinho, como o
    // controle de estabilidade de verdade: vira menos e aponta as rodas para onde está indo.
    if (braking && speed > 3 && !input.handbrake && this.tuning.assist === 'on') {
      const most = steerAngle * RAD;
      const turn = input.steer * Math.min(maxSteer, STEADY.turn) * Math.max(0, 1 - Math.abs(slide) / STEADY.slide);
      target = Math.max(-most, Math.min(most, turn + slide));
    }
    const rate = steerRate * RAD * (Math.abs(target) < Math.abs(this.steer) ? 1.8 : 1) * STEP;
    this.steer += Math.max(-rate, Math.min(rate, target - this.steer));

    const v = this.body.linvel();
    const vLen = Math.hypot(v.x, v.y, v.z);
    if (vLen > 0.5) {
      const drag = AIR * dragArea * vLen + (this.grounded ? ((rolling / 100) * weight) / vLen : 0);
      const k = -drag * STEP;
      this.body.applyImpulse({ x: v.x * k, y: v.y * k, z: v.z * k }, true);
    }

    // No ar, o giro perde força aos poucos, para os saltos caírem mais de pé.
    this.body.setAngularDamping(this.grounded ? 0 : 1);

    // Batente: no fim do curso a mola endurece, para pousos e loops não jogarem a carroceria no chão.
    for (let i = 0; i < 4; i++) {
      const used = (this.rest - (this.controller.wheelSuspensionLength(i) ?? this.rest)) / this.travel;
      const stop = Math.max(0, Math.min(1, (used - 0.6) / 0.4));
      const harder = 1 + 8 * stop * stop;
      this.controller.setWheelSuspensionStiffness(i, this.spring * harder);
      this.controller.setWheelSuspensionCompression(i, this.damper * 0.35 * Math.sqrt(harder));
      this.controller.setWheelSuspensionRelaxation(i, this.damper * 0.5 * harder); // absorve em vez de quicar
    }

    // As rodas não sobem em cones e caixas: quem empurra esses é a carroceria.
    this.world.wild?.update(this.body.translation(), v);
    if (this.world.wild) this.#wade();
    const q = this.body.rotation();
    this.glue.update({ up: rotate(q, { x: 0, y: 1, z: 0 }), forward: rotate(q, { x: 0, y: 0, z: 1 }) }, this.contacts.filter(Boolean).length, input);
    this.controller.updateVehicle(STEP, RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC);
    this.#roll(input, { force, braking, coasting, driven, abs, weight, grip, brake, handbrake, engineBrake });
    this.world.step();

    const p = this.body.translation();
    if (this.world.wild) this.#remember(p);
    else if (Math.abs(p.y) < 0.08 && this.contacts.every((c) => c && !c.soft)) {
      const up = unrotate(this.body.rotation(), { x: 0, y: 1, z: 0 }).y;
      if (up > 0.99) this.safe = { x: p.x, y: 0.05, z: p.z, yaw: this.yaw };
    }
    for (let i = 0; i < 4; i++) this.spin[i] = (this.spin[i] + this.omega[i] * STEP) % (Math.PI * 2);
  }

  /** Grudado em alguma superfície pelo hiperglue. */
  get glued() {
    return Boolean(this.glue.up);
  }

  /** Rio: a água segura o carro e, se for funda, começa a fazer ele boiar. */
  #wade() {
    const p = this.body.translation();
    const level = this.world.wild.map.waterAt(p.x, p.z);
    this.wet = level === null ? 0 : Math.max(0, level - p.y);
    const { width, length, height, clearance } = this.dims;
    const under = Math.min(height, this.wet - clearance * 0.6);
    if (under <= 0) return;
    const { mass } = this.tuning;
    const v = this.body.linvel();
    const pace = Math.hypot(v.x, v.z);
    const drag = Math.min(0.2, (0.5 * 1000 * 0.9 * width * under * pace * STEP) / mass);
    const float = this.glue.up ? 0 : Math.min(1.05 * mass * GRAVITY, 1000 * GRAVITY * width * length * under * 0.3) - v.y * mass * 1.5;
    this.body.applyImpulse({ x: -v.x * drag * mass, y: float * STEP, z: -v.z * drag * mass }, true);
  }

  /** Guarda por onde o carro passou bem, para a tecla R voltar para lá. */
  #remember(p) {
    const up = unrotate(this.body.rotation(), { x: 0, y: 1, z: 0 }).y;
    const last = this.trail.at(-1);
    if (up < 0.9 || this.wet > 0.4 || Math.max(...this.sink) > 0.12 || !this.contacts.every(Boolean)) return;
    if (last && Math.hypot(p.x - last.x, p.z - last.z) < 12) return;
    this.trail.push({ x: p.x, z: p.z, yaw: this.yaw });
    if (this.trail.length > 200) this.trail.shift();
  }

  /** Velocidade da superfície das rodas motrizes, em m/s, sem sinal. */
  #drivenSpeed(driven) {
    let sum = 0;
    for (let i = 0; i < 4; i++) if (driven[i >> 1]) sum += this.omega[i] * this.wheels[i].radius;
    return Math.abs(sum) / (driven[0] + driven[1]) / 2;
  }

  /** Motor, freios e pneus: acha a força de cada roda e aplica no carro. */
  #roll(input, { force, braking, coasting, driven, abs, weight, grip, brake, handbrake, engineBrake }) {
    const { mass } = this.tuning;
    const bias = this.tuning.brakeBias / 100;
    const rearGrip = grip * (this.tuning.rearGrip / 100);
    const q = this.body.rotation();
    const t = this.body.translation();
    // A gravidade deste passo já entra na conta; senão o carro escorregaria devagar numa ladeira.
    const lv = this.body.linvel();
    const { pull } = this.glue;
    const v = unrotate(q, { x: lv.x + pull.x * STEP, y: lv.y + pull.y * STEP, z: lv.z + pull.z * STEP });
    const w = unrotate(q, this.body.angvel());
    const sign = Math.sign(force);
    const { center } = this;
    // Em curva sobra menos pneu para acelerar: o controle de tração corta mais cedo.
    const calm = 1 - 0.85 * Math.min(1, Math.abs(input.steer));

    const wheels = this.wheels.map(({ x, z, radius }, i) => {
      const front = i < 2;
      const steer = front ? this.steer : 0;
      const contact = this.controller.wheelIsInContact(i);
      const load = contact ? Math.max(0, this.controller.wheelSuspensionForce(i) ?? 0) : 0;
      const wheel = {
        contact: contact && load > 0, steer, load, radius, grip: front ? grip : rearGrip,
        omega: this.omega[i], inertia: radius ** 2 * 9 + (driven[i >> 1] ? 1.2 : 0),
        brake: 0, brakeTo: 0, limit: null, soil: null,
      };
      this.contacts[i] = null;
      if (wheel.contact) {
        const point = this.controller.wheelContactPoint(i);
        const p = unrotate(q, { x: point.x - t.x, y: point.y - t.y, z: point.z - t.z });
        wheel.at = { x: p.x - center.x, y: p.y - center.y, z: p.z - center.z };
        wheel.normal = unrotate(q, this.controller.wheelContactNormal(i));
        if (wheel.normal.y < 0) for (const k of ['x', 'y', 'z']) wheel.normal[k] *= -1;
        this.contacts[i] = { x: point.x, y: point.y, z: point.z, load, soft: 0, slip: 0, soil: null, grip: 1 };
        this.#sinkInto(i, wheel, q);
      }
      const ahead = (v.z - w.y * (x - center.x)) * Math.cos(steer) + (v.x + w.y * (z - center.z)) * Math.sin(steer);
      const firm = !(this.contacts[i]?.soft > SOFT);

      if (sign && firm && this.tuning.assist === 'on') wheel.limit = (sign * (Math.max(0, ahead * sign) * (1 + TC_SLIP * calm) + 0.5 * calm)) / radius;
      const share = (front ? bias : 1 - bias) / 2;
      const idle = coasting ? weight * (abs < 0.5 ? Math.max(0.6, engineBrake) : engineBrake * (this.low ? 3 : 1)) : 0;
      wheel.brake = (braking * weight * brake * share + idle / 4) * radius;
      if (braking && firm && Math.abs(ahead) > 1.5) {
        // ABS: quanto mais o pneu já trabalha de lado, menos ele freia; senão qualquer toque no volante faz rodar.
        const across = (v.x + w.y * (z - center.z)) * Math.cos(steer) - (v.z - w.y * (x - center.x)) * Math.sin(steer);
        const busy = Math.min(1, Math.abs(across / ahead) / SIDE_SLIP);
        wheel.brakeTo = (ahead * (1 - TC_SLIP * (front ? 1 : REAR_CALM) * Math.sqrt(1 - 0.95 * busy * busy))) / radius;
      }
      if (!front && input.handbrake) Object.assign(wheel, { brake: Math.max(wheel.brake, weight * Math.max(handbrake, 0.01) * radius), brakeTo: 0, limit: null });
      return wheel;
    });

    // Entre os eixos a força segue o peso, no 4x4.
    const loads = [wheels[0].load + wheels[1].load, wheels[2].load + wheels[3].load];
    const total = driven[0] * loads[0] + driven[1] * loads[1];
    const free = this.low ? Math.min(abs * 1.15 + 3, LOW_SPEED) : abs * 1.35 + 14; // giro máximo em falso
    const axles = [0, 1].map((a) => {
      const pair = wheels.slice(a * 2, a * 2 + 2);
      const { radius } = pair[0];
      const cut = a === 1 && input.handbrake;
      const part = total ? (driven[a] * loads[a]) / total : driven[a] / (driven[0] + driven[1]);
      const goal = (o) => (o.limit === null ? free / radius : Math.min(free / radius, Math.abs(o.limit)));
      return { torque: cut ? 0 : force * part * radius, target: (sign * (goal(pair[0]) + goal(pair[1]))) / 2, locked: this.locked && Boolean(driven[a]) && !cut };
    });
    // No 4x4 os eixos andam ligados: pouco no asfalto, para não travar nas curvas, e bem mais no chão fofo.
    let link = null;
    if (driven[0] && driven[1] && !input.handbrake) {
      const soft = this.contacts.some((c) => c?.soft > SOFT);
      link = { torque: this.low ? Infinity : weight * (soft ? 0.5 : 0.06) * wheels[0].radius };
    }

    const inv = { x: 1 / this.inertia.x, y: 1 / this.inertia.y, z: 1 / this.inertia.z };
    const { push, twist } = solveTyres({ v, w, invMass: 1 / mass, invInertia: inv }, wheels, axles, link, STEP);
    this.body.applyImpulse(rotate(q, push), true);
    this.body.applyTorqueImpulse(rotate(q, twist), true);

    // Preso no buraco: se as rodas empurram quase o bastante, a borda vai cedendo. Com duas rodas
    // raramente chega lá; com quatro chega, e ir e voltar alarga o buraco até dar embalo.
    const thrust = wheels.reduce((sum, wheel) => sum + (wheel.force ?? 0), 0);
    const way = Math.sign(thrust);
    const hold = wheels.reduce((sum, { soil, load }, i) => sum + (soil ? load * this.contacts[i].type.wall : 0), 0);
    const yielding = Math.abs(v.z) < 1.5 && hold > 0 ? Math.max(0, Math.min(1, (Math.abs(thrust) / hold - 0.55) / 0.35)) : 0;

    wheels.forEach((wheel, i) => {
      this.omega[i] = wheel.omega;
      this.pushing[i] = wheel.force ?? 0;
      const contact = this.contacts[i];
      if (!contact) return;
      contact.slip = Math.hypot(wheel.slip.x, wheel.slip.y);
      contact.spin = -wheel.slip.x;
      if (!wheel.soil) return;
      contact.soil.press(wheel.soil.patch, wheel.load, wheel.radius, wheel.soil.soft, contact.slip, STEP);
      if (yielding) contact.soil.crumble(wheel.soil.patch, way, this.sink[i], contact.type.crumble * yielding * STEP);
    });
  }

  /** Vê se a roda está num terreno que cede e o quanto ela está enterrada nele. */
  #sinkInto(i, wheel, q) {
    const contact = this.contacts[i];
    const { x, z } = contact;
    const { radius, load } = wheel;
    const field = this.world.soils.find((s) => s.contains(x, z));
    // Grudado, nada afunda nem escorrega.
    const stuck = Boolean(this.glue.up);
    if (stuck) wheel.grip *= GLUE_GRIP;
    else if (field) wheel.grip *= contact.grip = field.gripAt(x, z);
    const soft = field && !stuck ? field.softness(x, z) : 0;
    let deep = 0;
    if (soft > 0.02) {
      const width = this.widths[i];
      const f = rotate(q, { x: Math.sin(wheel.steer), y: 0, z: Math.cos(wheel.steer) });
      const flat = Math.hypot(f.x, f.z) || 1;
      const [dx, dz] = [f.x / flat, f.z / flat];
      const length = Math.max(0.2, Math.min(0.6, 1.3 * Math.sqrt(2 * radius * Math.max(0, this.sink[i]))));
      deep = field.mean(x, z, dx, dz, length, width);
      const type = field.typeAt(x, z);
      const near = (along, across, l, w) => field.mean(x + dx * along + dz * across, z + dz * along - dx * across, dx, dz, l, w);
      const wall = (from, size) => Math.min(load * type.wall, field.resistance(from, deep, size, soft, type));
      const out = length / 2 + 0.2;
      const side = width / 2 + 0.15;
      const front = near(out, 0, 0.15, width);
      const back = near(-out, 0, 0.15, width);
      const v = this.body.linvel();
      const pace = v.x * dx + v.z * dz;
      const splash = (from) => 0.35 * type.density * width * Math.max(0, deep - from) * pace * pace; // abrir caminho em velocidade
      wheel.soil = {
        soft, length, K: type.K, patch: { x, z, dx, dz, length, width },
        grip: Math.min(1, (type.c * width * length) / Math.max(load, 300)) + Math.tan(type.phi * RAD),
        ahead: wall(front, width) + splash(front), behind: wall(back, width) + splash(back),
        left: wall(near(0, side, length, 0.1), length) * type.side, right: wall(near(0, -side, length, 0.1), length) * type.side,
      };
      Object.assign(contact, { soft, soil: field, type, ground: field.nameAt(x, z) });
    }
    // A roda desce diminuindo o raio que a suspensão enxerga.
    const most = 1.5 * STEP;
    this.sink[i] += Math.max(-most, Math.min(most, Math.max(-0.08, Math.min(radius * 0.95, deep)) - this.sink[i]));
    contact.sink = this.sink[i];
    this.controller.setWheelRadius(i, radius - this.sink[i]);
  }

  /** Altura atual do centro da roda no espaço do carro. */
  wheelY(i) {
    const { rest, travel } = this;
    const length = this.controller.wheelSuspensionLength(i) ?? rest;
    return this.connectionY[i] - Math.max(rest - travel, Math.min(rest + travel, length));
  }

  /** Velocidade máxima em m/s: onde a força do motor empata com o ar e o atrito. */
  get topSpeed() {
    const { mass, power, launch, dragArea, rolling, drive, grip } = this.tuning;
    const weight = mass * GRAVITY;
    const balance = this.tuning.balance / 100;
    const traction = grip * weight * { fwd: balance, rwd: (1 - balance) * (this.tuning.rearGrip / 100), awd: 1 }[drive];
    const spare = (v) => Math.min(weight * launch, traction, (power * 1000) / v) - AIR * dragArea * v * v - (rolling / 100) * weight;
    let low = 1;
    let high = 400;
    for (let i = 0; i < 40; i++) {
      const middle = (low + high) / 2;
      if (spare(middle) > 0) low = middle;
      else high = middle;
    }
    return low;
  }

  /** Ângulo entre para onde o eixo dianteiro vai e para onde o carro aponta. Positivo: escorrega à esquerda. */
  #slide() {
    const q = this.body.rotation();
    const v = unrotate(q, this.body.linvel());
    return Math.atan2(v.x + unrotate(q, this.body.angvel()).y * this.wheels[0].z, Math.abs(v.z));
  }

  /** Quanto os pneus estão deslizando no chão firme, de 0 (nada) a 1 (derrapagem forte). */
  get skid() {
    const free = Math.abs(this.speed) * 0.08; // todo pneu desliza um pouco
    const worst = Math.max(0, ...this.contacts.map((c) => (c && c.soft < SOFT && c.grip > 0.97 ? c.slip - free : 0)));
    return Math.max(0, Math.min(1, (worst - 0.8) / 5));
  }

  /** Quanto as rodas estão revirando o chão fofo, de 0 a 1. */
  get churn() {
    return Math.min(1, Math.max(0, ...this.contacts.map((c) => (c ? c.soft * (c.slip * 0.12 + Math.abs(this.speed) * 0.02) : 0))));
  }

  /** Velocidade que o motor "sente", em m/s: a das rodas motrizes, não a do carro. */
  get engineSpeed() {
    return this.#drivenSpeed(DRIVEN[this.tuning.drive]) * Math.sign(this.speed || 1) * (this.low ? 2.6 : 1);
  }

  /** Barriga apoiada no chão: as rodas já não carregam boa parte do peso, então nenhuma tração resolve. */
  get bellied() {
    const load = this.contacts.reduce((sum, c) => sum + (c?.load ?? 0), 0);
    return this.sink.some((s) => s > 0.1) && load < this.tuning.mass * GRAVITY * 0.7;
  }

  get grounded() {
    return [0, 1, 2, 3].some((i) => this.controller.wheelIsInContact(i));
  }

  /**
   * Direção "para fora" da pista em que o carro está apoiado, ou null se ele está no ar, tombado ou
   * só raspando as rodas. É o que separa um loop (a pista inclina) de uma capotagem (só o carro inclina).
   */
  get surface() {
    if (this.glue.up) return this.glue.up;
    const sum = { x: 0, y: 0, z: 0 };
    let wheels = 0;
    for (let i = 0; i < 4; i++) {
      const n = this.controller.wheelIsInContact(i) && this.controller.wheelContactNormal(i);
      if (!n) continue;
      // Virado para o carro, de qualquer lado que a malha esteja.
      const side = unrotate(this.body.rotation(), n).y;
      if (Math.abs(side) < 0.8) continue;
      wheels++;
      for (const k of ['x', 'y', 'z']) sum[k] += n[k] * Math.sign(side);
    }
    if (wheels < 3) return null;
    const length = Math.hypot(sum.x, sum.y, sum.z);
    return { x: sum.x / length, y: sum.y / length, z: sum.z / length };
  }

  /** Volta para a largada. */
  reset() {
    const { wild } = this.world;
    this.trail = [];
    if (wild) return this.#placeWild({ x: 0, z: 0, yaw: wild.map.yaw });
    this.#place({ x: 0, y: 0.02, z: 0, yaw: 0 });
  }

  /** Desvira no lugar. Se houver uma peça do mapa ali, volta para o último ponto plano por onde passou. */
  recover() {
    const { x, z } = this.body.translation();
    if (this.world.wild) {
      // Cada R seguido volta mais um pouco pelo caminho percorrido.
      while (this.trail.length > 1 && Math.hypot(this.trail.at(-1).x - x, this.trail.at(-1).z - z) < 6) this.trail.pop();
      return this.#placeWild(this.trail.at(-1) ?? { x: 0, z: 0, yaw: this.world.wild.map.yaw });
    }
    const free = !this.world.soils.some((s) => s.contains(x, z)) && [[0, 0], [2.5, 2.5], [2.5, -2.5], [-2.5, 2.5], [-2.5, -2.5]].every(([dx, dz]) => {
      const hit = this.#ray({ x: x + dx, y: 60, z: z + dz }, { x: 0, y: -1, z: 0 }, 100);
      return hit === null || hit > 59.9;
    });
    this.#place(free ? { x, y: 0.05, z, yaw: this.yaw } : this.safe);
  }

  get yaw() {
    const q = this.body.rotation();
    return Math.atan2(2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y));
  }

  #place({ x, y, z, yaw }) {
    this.body.setTranslation({ x, y, z }, true);
    this.body.setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.steer = 0;
    this.backing = false;
    this.omega.fill(0);
    this.sink.fill(0);
    this.glue.release();
    this.safe = { x, y: 0.05, z, yaw };
  }

  /** Põe o carro no relevo do mapa real, inclinado como o chão. */
  #placeWild({ x, z, yaw }) {
    const { map } = this.world.wild;
    this.world.wild.update({ x, z }, { x: 0, z: 0 });
    const n = map.normalAt(x, z);
    const q = tilt(n, yaw);
    this.#place({ x, y: 0, z, yaw });
    // Sobe até nenhuma roda nem a barriga ficar dentro do chão.
    let y = -Infinity;
    for (const [dx, dz] of [[0, 0], ...this.wheels.map((w) => [w.x, w.z])]) {
      const p = rotate(q, { x: dx, y: 0, z: dz });
      y = Math.max(y, map.heightAt(x + p.x, z + p.z) - p.y);
    }
    this.body.setTranslation({ x, y: y + 0.04, z }, true);
    this.body.setRotation(q, true);
  }

  /** Distância até a primeira parte fixa do mapa, ou null. Objetos soltos e o próprio carro não contam. */
  #ray(origin, direction, max) {
    const hit = this.world.castRay(new RAPIER.Ray(origin, direction), max, true, RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC, undefined, undefined, undefined, this.world.wild?.solid);
    return hit && hit.timeOfImpact;
  }

  /** Quanto dá para afastar a câmera do ponto `from` na direção `direction` (unitária) sem atravessar a pista. */
  clearance = (from, direction, max) => this.#ray(from, direction, max) ?? max;

  /**
   * Libera o mundo inteiro. Trocar de carro no mesmo mundo congela a posição do segundo
   * (Rapier 0.21), então cada saída da garagem usa um mundo novo.
   */
  dispose() {
    this.world.free();
  }
}

/** Leva um vetor dos eixos do carro para o mundo. */
const rotate = ({ x, y, z, w }, v) => unrotate({ x: -x, y: -y, z: -z, w }, v);

/** Leva um vetor do mundo para os eixos do carro. */
function unrotate({ x, y, z, w }, v) {
  const tx = 2 * (z * v.y - y * v.z);
  const ty = 2 * (x * v.z - z * v.x);
  const tz = 2 * (y * v.x - x * v.y);
  return { x: v.x + w * tx + z * ty - y * tz, y: v.y + w * ty + x * tz - z * tx, z: v.z + w * tz + y * tx - x * ty };
}

/** Rotação que aponta para yaw com o teto na direção n. */
function tilt(n, yaw) {
  const half = Math.hypot(n.x, n.y + 1, n.z);
  const lean = { x: n.z / half, y: 0, z: -n.x / half, w: (n.y + 1) / half }; // de "para cima" até n
  const [s, c] = [Math.sin(yaw / 2), Math.cos(yaw / 2)];
  return { x: lean.x * c - lean.z * s, y: lean.w * s, z: lean.z * c + lean.x * s, w: lean.w * c };
}

const HUNDRED = 100 / 3.6;

/**
 * Faz o carro arrancar e frear em linha reta num mundo à parte.
 * @returns { zeroTo100: s | null, topSpeed: km/h, braking: metros de 100 a 0 }
 */
export function measure(dims, wheels, tuning) {
  const car = new Vehicle(createWorld(), dims, wheels, tuning);
  const input = { throttle: 0, brake: 0, steer: 0, handbrake: false };
  const run = (seconds, until) => {
    let time = 0;
    while (time < seconds && !until?.()) {
      car.step(input);
      time += STEP;
    }
    return time;
  };
  run(1);
  const topSpeed = car.topSpeed * 3.6;
  let zeroTo100 = null;
  if (topSpeed > 100) {
    input.throttle = 1;
    const time = run(60, () => car.speed >= HUNDRED);
    if (car.speed >= HUNDRED) zeroTo100 = time;
  }
  // A frenagem parte sempre de 100, mesmo que o motor não chegue lá.
  input.throttle = 0;
  car.reset();
  run(1);
  car.body.setLinvel({ x: 0, y: 0, z: HUNDRED }, true);
  const from = car.body.translation().z;
  input.brake = 1;
  run(60, () => car.speed <= 0.6);
  const braking = car.body.translation().z - from;
  car.dispose();
  return { zeroTo100, topSpeed, braking };
}
