// Rotação e marchas, por enquanto só para o som: a força do carro ainda não depende delas.
export const DEFAULT_ENGINE = { cylinders: 4, character: 'inline', idle: 850, redline: 6500, gears: 5 };

const SHIFT_TIME = 0.22; // s sem acelerar durante a troca
const SHIFT_COOLDOWN = 0.5;

export class Drivetrain {
  /** @param topSpeed velocidade máxima aproximada, em m/s */
  constructor(engine, topSpeed) {
    this.engine = { ...DEFAULT_ENGINE, ...engine };
    const { gears } = this.engine;
    // Velocidade em que cada marcha chega ao limite de giro.
    this.gearTop = Array.from({ length: gears }, (_, i) => topSpeed * 1.04 * (gears === 1 ? 1 : 0.24 + (0.76 * i) / (gears - 1)));
    this.gear = 1;
    this.rpm = this.engine.idle;
    this.load = 0;
    this.shifting = 0;
    this.cooldown = 0;
  }

  /** throttle: 0 a 1. clutch: true quando o motor gira solto (parado no freio de mão). */
  update(dt, speed, throttle, clutch = false) {
    const { idle, redline, gears } = this.engine;
    const v = Math.abs(speed);
    const rpmIn = (gear) => (v / this.gearTop[gear - 1]) * redline;
    this.shifting = Math.max(0, this.shifting - dt);
    this.cooldown = Math.max(0, this.cooldown - dt);

    if (speed < -0.5) this.gear = 1;
    else if (!this.cooldown) {
      const up = redline * (0.55 + 0.4 * throttle);
      const down = redline * (0.28 + 0.17 * throttle);
      let next = this.gear;
      if (this.gear < gears && rpmIn(this.gear) > up) next++;
      else if (this.gear > 1 && rpmIn(this.gear) < down && rpmIn(this.gear - 1) < up * 0.88) next--;
      if (next !== this.gear) {
        this.gear = next;
        this.shifting = SHIFT_TIME;
        this.cooldown = SHIFT_COOLDOWN;
      }
    }

    const drive = this.shifting ? 0 : throttle;
    let target = Math.max(idle, rpmIn(this.gear));
    if (clutch) target = idle + throttle * (redline * 0.92 - idle);
    else if (this.gear === 1) target = Math.max(target, idle + drive * (redline - idle) * 0.3); // embreagem patinando
    this.rpm += (Math.min(target, redline) - this.rpm) * (1 - Math.exp(-dt * (clutch ? 5 : 14)));
    this.load += (drive - this.load) * (1 - Math.exp(-dt * 16));
    return this;
  }
}
