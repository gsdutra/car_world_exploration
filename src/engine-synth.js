// Sintetizador de motor. Roda dentro de um AudioWorklet (thread de áudio), por isso não
// importa nada. A classe EngineSynth também é usada nos testes, fora do navegador.

// Força relativa de cada explosão. A irregularidade é o que diferencia os motores:
// V8 "borbulha" porque as duas bancadas do escapamento recebem explosões em ordem desigual.
const PATTERNS = {
  inline: [1, 0.93, 0.97, 0.9],
  boxer: [1, 0.62, 0.95, 0.58],
  v8: [1, 0.55, 0.95, 1, 0.5, 0.95, 0.55, 0.6],
};

/** Filtro passa-banda: as ressonâncias do cofre e da lataria. */
function resonator(sampleRate, frequency, q) {
  const w = (2 * Math.PI * frequency) / sampleRate;
  const alpha = Math.sin(w) / (2 * q);
  return { gain: alpha / (1 + alpha), b1: (2 * Math.cos(w)) / (1 + alpha), b2: -(1 - alpha) / (1 + alpha), x1: 0, x2: 0, y1: 0, y2: 0 };
}
function run(f, x) {
  const y = f.gain * (x - f.x2) + f.b1 * f.y1 + f.b2 * f.y2;
  f.x2 = f.x1;
  f.x1 = x;
  f.y2 = f.y1;
  f.y1 = y;
  return y;
}

export class EngineSynth {
  constructor(sampleRate, { cylinders = 4, character = 'inline' } = {}) {
    this.sr = sampleRate;
    this.cylinders = cylinders;
    const pattern = PATTERNS[character] ?? PATTERNS.inline;
    this.pattern = Array.from({ length: cylinders }, (_, i) => pattern[i % pattern.length]);
    this.rpm = 0;
    this.load = 0;
    this.phase = 0; // 0 a 1 = um ciclo completo, duas voltas do virabrequim
    this.cylinder = -1;
    this.strength = 1;
    this.low = this.low2 = this.dcIn = this.dcOut = this.damp = this.hiss = 0;
    this.pipe = new Float32Array(Math.round(sampleRate * 0.0068)); // escapamento de uns 2,3 m
    this.pipeAt = 0;
    this.body = [resonator(sampleRate, 190, 2.2), resonator(sampleRate, 430, 2.8), resonator(sampleRate, 1050, 2)];
  }

  /** Preenche o bloco. rpm e load (0 a 1) são os alvos no fim do bloco. */
  process(out, rpm, load) {
    const { sr, cylinders, pipe } = this;
    const smooth = 1 - Math.exp(-1 / (sr * 0.015));
    for (let i = 0; i < out.length; i++) {
      this.rpm += (rpm - this.rpm) * smooth;
      this.load += (load - this.load) * smooth;
      const l = this.load;

      this.phase = (this.phase + this.rpm / 120 / sr) % 1;
      const position = this.phase * cylinders;
      const cylinder = Math.floor(position);
      if (cylinder !== this.cylinder) {
        this.cylinder = cylinder;
        this.strength = this.pattern[cylinder % cylinders] * (0.94 + Math.random() * 0.12);
      }
      const x = position - cylinder;

      // Explosão: subida rápida e queda, com duração quase fixa. Em marcha lenta sobra silêncio
      // entre uma e outra (tuc-tuc); em giro alto elas se emendam (ronco).
      const interval = 120 / (Math.max(this.rpm, 200) * cylinders);
      const t = x * interval;
      const attack = Math.min(1, t / Math.min(0.0012, interval * 0.12));
      const pulse = attack * Math.exp(-t / Math.min(0.0055, interval * (0.32 - l * 0.12))) * this.strength;
      this.hiss += (Math.random() * 2 - 1 - this.hiss) * 0.35;
      let s = pulse * (0.55 + l * 0.65) + this.hiss * pulse * (0.35 + l * 0.4);

      // Escapamento: eco curto e amortecido que dá o corpo do som.
      const echo = pipe[this.pipeAt];
      this.damp += (echo - this.damp) * 0.32;
      s -= this.damp * 0.52;
      pipe[this.pipeAt] = s;
      this.pipeAt = (this.pipeAt + 1) % pipe.length;

      // Abafador: abre com carga e rotação.
      const cutoff = Math.min(0.9, (2 * Math.PI * (800 + l * 1300 + this.rpm * (0.05 + l * 0.14))) / sr);
      this.low += (s - this.low) * cutoff;
      this.low2 += (this.low - this.low2) * cutoff;

      this.dcOut = this.low2 - this.dcIn + 0.9975 * this.dcOut;
      this.dcIn = this.low2;
      const [a, b, c] = this.body;
      const colored = this.dcOut * 0.5 + run(a, this.dcOut) * 1.1 + run(b, this.dcOut) * 1.3 + run(c, this.dcOut) * (0.7 + l * 0.6);
      out[i] = Math.tanh(colored * (1.5 + l * 0.7)) * 0.8;
    }
  }
}

if (typeof registerProcessor === 'function') {
  registerProcessor(
    'engine',
    class extends AudioWorkletProcessor {
      static get parameterDescriptors() {
        return [
          { name: 'rpm', defaultValue: 0, minValue: 0, maxValue: 20000, automationRate: 'k-rate' },
          { name: 'load', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
        ];
      }
      constructor({ processorOptions }) {
        super();
        this.synth = new EngineSynth(sampleRate, processorOptions);
        this.alive = true;
        this.port.onmessage = () => (this.alive = false);
      }
      process(_, [[channel]], { rpm, load }) {
        if (channel) this.synth.process(channel, rpm[0], load[0]);
        return this.alive;
      }
    },
  );
}
