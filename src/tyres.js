// Forças dos pneus. Cada roda tem rotação própria: a força nasce da diferença entre a velocidade em que
// o pneu gira e a velocidade em que o carro anda.
//
// Tudo é resolvido junto, nos eixos do carro, como impulsos de um passo. Motor, freio, diferenciais e solo
// são limites de força; repetir algumas vezes acha o equilíbrio. Assim não treme nem parado nem em ladeira.

const PEAK = 0.09; // patinada em que o pneu mais empurra no asfalto (9%)
const PEAK_SIDE = 0.11; // o mesmo para os lados, em radianos (6°)
const SLIDE = 0.4; // quanto da aderência some com a roda travada ou girando em falso
const ROLL = 0.1; // força lateral quase na altura do centro de gravidade, para não capotar à toa
const ROUNDS = 12;

const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a, b) => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
const clamp = (v, low, high) => Math.max(low, Math.min(high, v));

/** Fração da tração máxima do solo para um certo deslocamento do pneu (Janosi e Hanamoto). */
const shear = (x) => (x < 1e-3 ? x / 2 : 1 - (1 - Math.exp(-x)) / x);

/**
 * body: { v, w, invMass, invInertia } nos eixos do carro. v e w são alterados.
 * wheels: { contact, at, normal, steer, load, grip, omega, inertia, radius,
 *           brake: N·m, brakeTo: rad/s,
 *           limit: rad/s ou null (controle de tração), soil: { soft, grip, length, K, ahead, behind, left, right } ou null }
 * axles: [{ torque: N·m com sinal, target: rad/s, locked }] dianteiro e traseiro
 * center: N·m que o acoplamento entre os eixos aguenta; Infinity trava.
 * @returns impulso e giro para aplicar no corpo
 */
export function solveTyres(body, wheels, axles, center, dt) {
  const { v, w, invMass, invInertia: inv } = body;
  const push = { x: 0, y: 0, z: 0 };
  const twist = { x: 0, y: 0, z: 0 };
  const lines = [];

  /** Direção em que uma roda empurra o carro: at é onde a velocidade é medida, arm onde a força entra. */
  const line = (dir, at, arm) => {
    const turn = cross(at, dir);
    const lever = cross(arm, dir);
    const spin = { x: lever.x * inv.x, y: lever.y * inv.y, z: lever.z * inv.z };
    return { dir, turn, lever, spin, k: Math.max(invMass * 0.2, invMass + dot(spin, turn)) };
  };
  const speed = (l) => dot(v, l.dir) + dot(w, l.turn);
  const apply = (l, j) => {
    for (const k of ['x', 'y', 'z']) {
      v[k] += l.dir[k] * j * invMass;
      w[k] += l.spin[k] * j;
      push[k] += l.dir[k] * j;
      twist[k] += l.lever[k] * j;
    }
  };

  for (const wheel of wheels) {
    const s = { wheel, jx: 0, jy: 0, jb: 0, jr: 0, js: 0, jl: 0, sx: 0, sy: 0 };
    lines.push(s);
    if (!wheel.contact) continue;
    const { normal: n, at, steer } = wheel;
    const f = { x: Math.sin(steer), y: 0, z: Math.cos(steer) };
    const lean = dot(f, n);
    for (const k of ['x', 'y', 'z']) f[k] -= n[k] * lean;
    const size = Math.hypot(f.x, f.y, f.z) || 1;
    for (const k of ['x', 'y', 'z']) f[k] /= size;
    s.long = line(f, at, at);
    s.side = line(cross(n, f), at, { x: at.x, y: at.y * ROLL, z: at.z });
  }
  const engine = [0, 0];

  for (let round = 0; round < ROUNDS; round++) {
    // Motor: empurra o eixo até a rotação pedida, no máximo com o torque que tem. As duas rodas recebem igual.
    axles.forEach(({ torque, target }, a) => {
      if (!torque) return;
      const [l, r] = [wheels[a * 2], wheels[a * 2 + 1]];
      const goal = engine[a] + (target - (l.omega + r.omega) / 2) * (l.inertia + r.inertia);
      const next = torque > 0 ? clamp(goal, 0, torque * dt) : clamp(goal, torque * dt, 0);
      l.omega += (next - engine[a]) / 2 / l.inertia;
      r.omega += (next - engine[a]) / 2 / r.inertia;
      engine[a] = next;
    });

    for (const s of lines) {
      const { wheel } = s;
      const { radius, inertia } = wheel;
      if (wheel.contact) {
        const { load, grip, soil } = wheel;
        // Pneu: a força cresce com a patinada até o limite. Resolvida "para trás", nunca passa do ponto.
        const kx = s.long.k + radius ** 2 / inertia;
        const ky = s.side.k;
        const vx = speed(s.long);
        s.sx = vx - wheel.omega * radius;
        s.sy = speed(s.side);
        const d = Math.max(Math.abs(vx), Math.abs(wheel.omega * radius), 0.3);
        const slide = Math.max(1e-4, Math.hypot(s.sx / PEAK, s.sy / PEAK_SIDE) / d);
        const total = Math.max(1e-5, Math.hypot(s.sx, s.sy) / d);
        const long = Math.abs(s.sx) / d;
        let force = grip * (slide < 1 ? slide * (1.5 - 0.5 * slide * slide) : 1) * (1 - SLIDE * clamp((long - 0.15) / 0.6, 0, 1));
        if (soil) {
          const soft = Math.min(1, soil.soft);
          force += (soil.grip * shear((total * soil.length) / soil.K) - force) * soft;
        }
        const g = (force * load * dt) / slide / d;
        const cx = g / PEAK;
        const cy = g / PEAK_SIDE;
        const jx = (-cx * (s.sx - kx * s.jx)) / (1 + cx * kx);
        const jy = (-cy * (s.sy - ky * s.jy)) / (1 + cy * ky);
        apply(s.long, jx - s.jx);
        apply(s.side, jy - s.jy);
        wheel.omega -= ((jx - s.jx) * radius) / inertia;
        s.jx = jx;
        s.jy = jy;

        if (soil) {
          // O solo na frente da roda segura o carro; as paredes do sulco seguram de lado.
          const jr = clamp(s.jr - speed(s.long) / s.long.k, -soil.ahead * dt, soil.behind * dt);
          apply(s.long, jr - s.jr);
          s.jr = jr;
          const js = clamp(s.js - speed(s.side) / s.side.k, -soil.left * dt, soil.right * dt);
          apply(s.side, js - s.js);
          s.js = js;
        }
      }
      if (wheel.brake) {
        const jb = clamp(s.jb + (wheel.brakeTo - wheel.omega) * inertia, -wheel.brake * dt, wheel.brake * dt);
        // Freio só segura: nunca faz a roda girar mais rápido do que já estava.
        const held = wheel.brakeTo && Math.sign(jb) === Math.sign(wheel.brakeTo) ? 0 : jb;
        wheel.omega += (held - s.jb) / inertia;
        s.jb = held;
      }
      if (wheel.limit !== null) {
        const over = Math.sign(wheel.limit) || 1;
        const goal = s.jl + (wheel.limit - wheel.omega) * inertia;
        const jl = over > 0 ? Math.min(0, goal) : Math.max(0, goal);
        wheel.omega += (jl - s.jl) / inertia;
        s.jl = jl;
      }
    }

    axles.forEach(({ locked }, a) => {
      if (locked) couple([wheels[a * 2]], [wheels[a * 2 + 1]], Infinity);
    });
    if (center) center.used = couple(wheels.slice(0, 2), wheels.slice(2), center.torque * dt, center.used);
  }

  lines.forEach((s) => {
    s.wheel.slip = s.wheel.contact ? { x: s.sx, y: s.sy } : { x: 0, y: 0 };
    s.wheel.force = s.jx / dt;
  });
  return { push, twist };
}

/** Aproxima a rotação de dois lados, trocando no máximo `limit` de impulso entre eles. */
function couple(a, b, limit, used = 0) {
  const mean = (side) => side.reduce((sum, w) => sum + w.omega, 0) / side.length;
  const ease = (side) => 1 / side.reduce((sum, w) => sum + w.inertia, 0);
  const next = clamp(used + (mean(b) - mean(a)) / (ease(a) + ease(b)), -limit, limit);
  const step = next - used;
  for (const w of a) w.omega += (step * ease(a));
  for (const w of b) w.omega -= (step * ease(b));
  return next;
}
