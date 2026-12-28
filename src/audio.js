// Som do carro, todo gerado na hora: motor (AudioWorklet), pneus, rolagem e vento.
import synthUrl from './engine-synth.js?url&no-inline';
import { Drivetrain } from './drivetrain.js';

const VOLUME = 0.7;

export class CarAudio {
  constructor() {
    this.muted = false;
    try { this.muted = localStorage.getItem('muted') === '1'; } catch { /* sem armazenamento */ }
    document.addEventListener('visibilitychange', () => {
      if (!this.context) return;
      if (document.hidden) this.context.suspend();
      else if (this.drivetrain) this.context.resume();
    });
  }

  /** Precisa ser chamado a partir de um clique ou tecla, senão o navegador bloqueia o som. */
  async start(engine, topSpeed) {
    const drivetrain = new Drivetrain(engine, topSpeed);
    this.drivetrain = drivetrain;
    try {
      this.#setup();
      this.context.resume();
      await this.ready;
    } catch (error) {
      console.warn('Som indisponível neste navegador:', error);
      this.context = null;
      return;
    }
    if (this.drivetrain !== drivetrain) return; // voltou para a garagem antes de carregar
    this.engine = new AudioWorkletNode(this.context, 'engine', {
      numberOfInputs: 0, outputChannelCount: [1], processorOptions: drivetrain.engine,
    });
    this.engine.connect(this.engineGain);
    this.#fade(this.muted ? 0 : VOLUME, 0.25);
  }

  stop() {
    this.drivetrain = null;
    if (!this.context) return;
    this.#fade(0, 0.08);
    const { engine } = this;
    this.engine = null;
    if (engine) setTimeout(() => { engine.port.postMessage('stop'); engine.disconnect(); }, 400);
  }

  toggleMute() {
    this.muted = !this.muted;
    try { localStorage.setItem('muted', this.muted ? '1' : '0'); } catch { /* sem armazenamento */ }
    if (this.context && this.drivetrain) this.#fade(this.muted ? 0 : VOLUME, 0.05);
    return this.muted;
  }

  update(dt, { speed, engineSpeed = speed, throttle, clutch, skid, churn = 0, grounded }) {
    if (!this.drivetrain) return;
    const { rpm, load, engine } = this.drivetrain.update(dt, engineSpeed, throttle, clutch);
    if (!this.engine) return;
    const now = this.context.currentTime;
    const set = (param, value, time = 0.03) => param.setTargetAtTime(value, now, time);
    const v = Math.abs(speed);
    set(this.engine.parameters.get('rpm'), rpm, 0.015);
    set(this.engine.parameters.get('load'), load, 0.015);
    set(this.engineGain.gain, 0.5 + 0.18 * load + 0.12 * (rpm / engine.redline));
    set(this.squeal.gain.gain, grounded ? skid * 0.3 : 0, 0.05);
    set(this.squeal.filter.frequency, 850 + skid * 350 + v * 4);
    set(this.roll.gain.gain, grounded ? Math.min(v / 45, 1) * 0.16 : 0, 0.1);
    set(this.churn.gain.gain, churn * 0.55, 0.06);
    set(this.churn.filter.frequency, 380 + churn * 500, 0.06);
    set(this.wind.gain.gain, Math.min((v / 65) ** 2, 1) * 0.3, 0.1);
    set(this.wind.filter.frequency, 350 + v * 14, 0.1);
  }

  #fade(value, time) {
    const { gain } = this.master;
    gain.cancelScheduledValues(this.context.currentTime);
    gain.setTargetAtTime(value, this.context.currentTime, time);
  }

  #setup() {
    if (this.context) return;
    const c = (this.context = new AudioContext());
    this.master = new GainNode(c, { gain: 0 });
    this.master.connect(new DynamicsCompressorNode(c, { threshold: -14, ratio: 5 })).connect(c.destination);
    this.engineGain = new GainNode(c, { gain: 0.3 });
    this.engineGain.connect(this.master);

    const buffer = new AudioBuffer({ length: c.sampleRate * 3, sampleRate: c.sampleRate });
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    const noise = (options) => {
      const source = new AudioBufferSourceNode(c, { buffer, loop: true });
      const filter = new BiquadFilterNode(c, options);
      const gain = new GainNode(c, { gain: 0 });
      source.connect(filter).connect(gain).connect(this.master);
      source.start(0, Math.random() * 3);
      return { filter, gain };
    };
    this.squeal = noise({ type: 'bandpass', frequency: 900, Q: 9 });
    this.roll = noise({ type: 'lowpass', frequency: 240 });
    this.churn = noise({ type: 'lowpass', frequency: 420, Q: 1.5 }); // rodas revirando areia, neve ou lama
    this.wind = noise({ type: 'bandpass', frequency: 500, Q: 0.6 });
    this.ready = c.audioWorklet.addModule(synthUrl);
  }
}
