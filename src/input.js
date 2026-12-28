const KEYS = {
  KeyW: 'throttle', ArrowUp: 'throttle',
  KeyS: 'brake', ArrowDown: 'brake',
  KeyA: 'left', ArrowLeft: 'left',
  KeyD: 'right', ArrowRight: 'right',
  Space: 'handbrake',
};

export function createInput() {
  const held = new Set();
  const driving = () => document.body.dataset.mode === 'drive';
  addEventListener('keydown', (e) => {
    if (!KEYS[e.code] || !driving() || e.metaKey || e.ctrlKey) return;
    e.preventDefault();
    held.add(e.code);
  });
  addEventListener('keyup', (e) => held.delete(e.code));
  addEventListener('blur', () => held.clear());
  const on = (action) => [...held].some((code) => KEYS[code] === action);
  return {
    clear: () => held.clear(),
    read: () => ({
      throttle: Number(on('throttle')),
      brake: Number(on('brake')),
      steer: Number(on('left')) - Number(on('right')),
      handbrake: on('handbrake'),
    }),
  };
}
