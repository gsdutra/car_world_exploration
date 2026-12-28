// Olhar em volta do carro com o mouse. Guarda só o desvio em relação à câmera padrão.
//
// O ideal é travar o mouse (Pointer Lock). Alguns navegadores embutidos recusam; nesse caso
// o cursor só fica escondido e o movimento dentro da janela é que gira a câmera.
// Com o mouse solto, clicar e arrastar também gira.
const SENSITIVITY = 0.0028; // rad por pixel
const RETURN_AFTER = 5; // s sem mexer até voltar

export class MouseLook {
  /** canDrag: diz se arrastar vale agora (na garagem quem cuida disso é o OrbitControls). */
  constructor(element, onChange, canDrag) {
    this.element = element;
    this.pointer = null; // ponteiro que está arrastando
    this.onChange = onChange;
    this.wanted = false; // o jogador pediu para olhar em volta
    this.free = false; // plano B, sem trava
    this.reset();
    document.addEventListener('pointerlockchange', () => {
      if (this.locked && !this.wanted) document.exitPointerLock(); // saiu antes de a trava chegar
      if (!this.locked) {
        this.wanted = false;
        this.releasedAt = performance.now();
      }
      onChange(this.active);
    });
    document.addEventListener('pointerlockerror', () => {
      this.free = this.wanted;
      onChange(this.active);
    });
    document.addEventListener('mousemove', (e) => {
      if (this.locked) this.move(e.movementX, e.movementY);
      // Sem trava o cursor para na borda, então a largura da janela vale mais de uma volta.
      else if (this.free) this.move(e.movementX, e.movementY, (Math.PI * 2.6) / innerWidth);
    });
    element.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || this.active || this.pointer || !canDrag()) return;
      this.pointer = { id: e.pointerId, x: e.clientX, y: e.clientY };
      element.setPointerCapture(e.pointerId); // continua valendo se sair da janela
    });
    element.addEventListener('pointermove', (e) => {
      if (this.pointer?.id !== e.pointerId) return;
      this.move(e.clientX - this.pointer.x, e.clientY - this.pointer.y, (Math.PI * 2) / innerHeight);
      this.pointer.x = e.clientX;
      this.pointer.y = e.clientY;
    });
    const drop = (e) => {
      if (this.pointer?.id === e.pointerId) this.pointer = null;
    };
    element.addEventListener('pointerup', drop);
    element.addEventListener('pointercancel', drop);
    element.addEventListener('lostpointercapture', drop);
  }

  get locked() {
    return document.pointerLockElement === this.element;
  }

  get active() {
    return this.locked || this.free;
  }

  /** O Esc que solta o mouse não deve também sair para a garagem. */
  get justReleased() {
    return !this.active && performance.now() - (this.releasedAt ?? -Infinity) < 250;
  }

  toggle() {
    if (this.active) return this.release();
    this.pointer = null;
    this.wanted = true;
    this.element.requestPointerLock()?.catch?.(() => {}); // a recusa chega por pointerlockerror
  }

  release() {
    this.wanted = false;
    this.pointer = null;
    if (this.locked) document.exitPointerLock();
    if (this.free) {
      this.free = false;
      this.onChange(false);
    }
  }

  reset() {
    this.yaw = 0;
    this.pitch = 0;
    this.still = 0; // segundos sem mexer
  }

  move(dx, dy, sensitivity = SENSITIVITY) {
    if (!dx && !dy) return;
    const clamp = (v) => Math.max(-150, Math.min(150, v)); // alguns navegadores dão saltos ao travar
    this.yaw -= clamp(dx) * sensitivity;
    this.pitch += clamp(dy) * sensitivity;
    this.still = 0;
  }

  update(dt) {
    this.still = this.pointer ? 0 : this.still + dt; // segurando o botão, não volta
    if (this.still < RETURN_AFTER) return;
    this.yaw = Math.atan2(Math.sin(this.yaw), Math.cos(this.yaw)); // volta pelo lado mais curto
    const keep = Math.exp(-dt * 3);
    this.yaw *= keep;
    this.pitch *= keep;
  }
}
