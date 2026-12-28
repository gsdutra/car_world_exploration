// Campos de especificação do painel "Ajustar modelo", montados a partir de specs.js.
import { SPEC_GROUPS, cleanSpec, readSpec } from './specs.js';

const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};

export class SpecPanel {
  /** onChange(key, value): value é undefined quando o campo volta ao original. */
  constructor(container, onChange) {
    this.rows = [];
    SPEC_GROUPS.forEach((group, i) => {
      const details = el('details', { className: 'group', open: i === 0 }, el('summary', { textContent: group.title }));
      for (const field of group.fields) details.append(this.#row(field, onChange));
      container.append(details);
    });
  }

  #row(field, onChange) {
    const { key, label, unit, options, show = 1 } = field;
    const id = `spec-${key.replace('.', '-')}`;
    const undo = el('button', { type: 'button', className: 'link undo', hidden: true });
    undo.addEventListener('click', () => onChange(key, undefined));
    const name = el('label', { htmlFor: id, textContent: label });
    const row = el('div', { className: 'spec' }, name);

    if (options) {
      const select = el('select', { id }, ...Object.entries(options).map(([value, text]) => el('option', { value, textContent: text })));
      select.addEventListener('change', () => onChange(key, select.value));
      row.append(select, undo);
      this.rows.push({ field, undo, text: (v) => options[v], write: (v) => { select.value = v; } });
      return row;
    }

    const digits = field.step >= 1 ? 0 : field.step >= 0.1 ? 1 : 2;
    const shown = (v) => (v * show).toFixed(digits);
    const limits = { min: shown(field.min), max: shown(field.max), step: field.step };
    const number = el('input', { type: 'number', id, ...limits });
    const slider = el('input', { type: 'range', ...limits });
    slider.setAttribute('aria-label', label);
    const change = (input) => {
      const value = cleanSpec(field, input.value === '' ? NaN : Number(input.value) / show);
      onChange(key, value ?? this.values[key]);
    };
    slider.addEventListener('input', () => change(slider));
    // Só no fim da digitação: "1" a caminho de "1500" não pode virar o mínimo.
    number.addEventListener('change', () => change(number));
    row.append(el('span', { className: 'value' }, number, el('span', { textContent: unit ?? '' })), slider, undo);
    this.rows.push({
      field, undo,
      text: (v) => `${(v * show).toLocaleString('pt-BR', { maximumFractionDigits: digits })}${unit ? ` ${unit}` : ''}`,
      write: (v) => { number.value = shown(v); slider.value = shown(v); },
    });
    return row;
  }

  /** specs: valores em uso. original: os do carro, sem as mudanças do jogador. */
  show(specs, original) {
    this.values = {};
    for (const { field, undo, text, write } of this.rows) {
      const value = readSpec(specs, field.key);
      const before = readSpec(original, field.key);
      this.values[field.key] = value;
      write(value);
      undo.hidden = text(value) === text(before);
      undo.textContent = `Voltar para ${text(before)}`;
    }
  }
}
