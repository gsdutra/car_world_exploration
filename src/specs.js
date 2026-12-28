// Especificações físicas de cada carro: nome, unidade, limites e valor padrão de cada campo.
// A física, o painel "Ajustar modelo" e os testes usam esta mesma lista.
import { DEFAULT_ENGINE } from './drivetrain.js';

const CV = 1.35962; // cv por kW

/**
 * min, max, step e value estão na unidade do JSON (tuning).
 * show: fator para exibir em outra unidade no painel.
 * auto: valor padrão que depende do tamanho do carro.
 */
export const SPEC_GROUPS = [
  { title: 'Motor e tração', fields: [
    { key: 'power', label: 'Potência', unit: 'cv', show: CV, min: 5 / CV, max: 2000 / CV, step: 1, value: 130 },
    { key: 'drive', label: 'Tração', options: { fwd: 'Dianteira', rwd: 'Traseira', awd: 'Nas quatro' }, value: 'rwd' },
    { key: 'assist', label: 'Controle de tração', options: { on: 'Ligado', off: 'Desligado' }, value: 'on' },
    { key: 'launch', label: 'Arrancada máxima', unit: 'g', min: 0.1, max: 2.5, step: 0.01, value: 0.71 },
    { key: 'engineBrake', label: 'Freio-motor', unit: 'g', min: 0, max: 0.4, step: 0.01, value: 0.05 },
    { key: 'reverse', label: 'Velocidade em ré', unit: 'km/h', min: 5, max: 120, step: 1, value: 40 },
  ] },
  { title: 'Peso', fields: [
    { key: 'mass', label: 'Peso', unit: 'kg', min: 300, max: 10000, step: 10, value: 1350 },
    { key: 'balance', label: 'Peso na frente', unit: '%', min: 30, max: 70, step: 1, value: 50 },
    { key: 'cgHeight', label: 'Centro de gravidade', unit: 'm', min: 0.15, max: 1.5, step: 0.01, auto: (dims) => Math.min(0.5, dims.height * 0.34) },
  ] },
  { title: 'Pneus', fields: [
    { key: 'grip', label: 'Aderência', min: 0.1, max: 2.5, step: 0.01, value: 1.1 },
    { key: 'rearGrip', label: 'Aderência traseira', unit: '%', min: 50, max: 150, step: 1, value: 108 },
    { key: 'rolling', label: 'Resistência ao rolar', unit: '%', min: 0, max: 10, step: 0.1, value: 1.2 },
  ] },
  { title: 'Freios', fields: [
    { key: 'brake', label: 'Força do freio', unit: 'g', min: 0.1, max: 2.5, step: 0.01, value: 0.97 },
    { key: 'brakeBias', label: 'Freio na frente', unit: '%', min: 20, max: 90, step: 1, value: 64 },
    { key: 'handbrake', label: 'Freio de mão', unit: 'g', min: 0, max: 1.5, step: 0.01, value: 0.68 },
  ] },
  { title: 'Suspensão', fields: [
    { key: 'stiffness', label: 'Rigidez', unit: 'Hz', min: 1.2, max: 4.5, step: 0.05, value: 1.95 },
    { key: 'damping', label: 'Amortecimento', unit: '%', min: 20, max: 200, step: 5, value: 100 },
    { key: 'travel', label: 'Curso', unit: 'cm', show: 100, min: 0.05, max: 0.4, step: 1, value: 0.2 },
  ] },
  { title: 'Direção', fields: [
    { key: 'steerAngle', label: 'Ângulo máximo', unit: '°', min: 10, max: 60, step: 1, value: 34 },
    { key: 'steerRate', label: 'Rapidez do volante', unit: '°/s', min: 30, max: 400, step: 5, value: 125 },
  ] },
  { title: 'Aerodinâmica', fields: [
    { key: 'dragArea', label: 'Arrasto (Cx × área)', unit: 'm²', min: 0.1, max: 6, step: 0.01, value: 0.69 },
  ] },
  { title: 'Som do motor', fields: [
    { key: 'engine.cylinders', label: 'Cilindros', min: 1, max: 16, step: 1, value: DEFAULT_ENGINE.cylinders },
    { key: 'engine.character', label: 'Tipo', options: { inline: 'Em linha', boxer: 'Boxer', v8: 'V8' }, value: DEFAULT_ENGINE.character },
    { key: 'engine.idle', label: 'Marcha lenta', unit: 'rpm', min: 400, max: 2000, step: 50, value: DEFAULT_ENGINE.idle },
    { key: 'engine.redline', label: 'Giro máximo', unit: 'rpm', min: 2500, max: 15000, step: 100, value: DEFAULT_ENGINE.redline },
    { key: 'engine.gears', label: 'Marchas', min: 1, max: 10, step: 1, value: DEFAULT_ENGINE.gears },
  ] },
];

export const SPEC_FIELDS = SPEC_GROUPS.flatMap((group) => group.fields);

const INTEGER = new Set(['engine.cylinders', 'engine.gears']);

/** Aceita o valor se ele servir para o campo; senão devolve undefined. Números fora do limite vão para a borda. */
export function cleanSpec(field, value) {
  if (field.options) return Object.hasOwn(field.options, value) ? value : undefined;
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  const clamped = Math.max(field.min, Math.min(field.max, value));
  return INTEGER.has(field.key) ? Math.round(clamped) : clamped;
}

export const readSpec = (tuning, key) => key.split('.').reduce((o, k) => o?.[k], tuning);

/**
 * Junta o tuning do carro com as mudanças do jogador ({ 'mass': 900, 'engine.gears': 6 })
 * e completa o que faltar com os valores padrão.
 */
export function resolveSpecs(tuning, dims, changes = {}) {
  const out = { engine: {} };
  for (const field of SPEC_FIELDS) {
    const value = cleanSpec(field, changes[field.key])
      ?? cleanSpec(field, readSpec(tuning, field.key))
      ?? (field.auto ? cleanSpec(field, field.auto(dims)) : field.value);
    const [key, sub] = field.key.split('.');
    if (sub) out[key][sub] = value;
    else out[key] = value;
  }
  return out;
}
