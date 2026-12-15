// Tiny DOM helpers; the app has no framework.

type Child = Node | string | null | undefined | false;

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Record<string, unknown> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = String(v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
    else if (k in el && k !== 'list') (el as unknown as Record<string, unknown>)[k] = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children) if (c) el.append(c);
  return el;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
export function s<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number | undefined> = {},
  ...children: (Node | string | null | false)[]
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined) el.setAttribute(k, String(v));
  for (const c of children) if (c) el.append(c);
  return el;
}

/** Sets an input's value unless the user is typing in it, so a refresh never fights the cursor. */
export function setValue(input: HTMLInputElement | HTMLSelectElement, value: string): void {
  if (document.activeElement === input) return;
  if (input.value !== value) input.value = value;
}

export function setChecked(input: HTMLInputElement, v: boolean): void {
  if (input.checked !== v) input.checked = v;
}

export function clear(el: Element): void {
  el.replaceChildren();
}

export interface NumberField {
  el: HTMLLabelElement;
  input: HTMLInputElement;
  /** Shows the stored value. */
  set(v: number): void;
}

/**
 * A labelled number input. onValid fires only for in-range values; anything
 * else is flagged and ignored, and the stored value returns when focus leaves.
 */
export function numberField(
  label: string,
  opts: { min: number; max: number; step: number; unit?: string; integer?: boolean; check?: (v: number) => boolean },
  onValid: (v: number) => void,
): NumberField {
  const input = h('input', { type: 'number', min: opts.min, max: opts.max, step: opts.step });
  let stored = '';
  const valid = (): number | null => {
    if (input.value.trim() === '') return null;
    const v = Number(input.value);
    if (!Number.isFinite(v) || v < opts.min || v > opts.max) return null;
    if (opts.integer && !Number.isInteger(v)) return null;
    if (opts.check && !opts.check(v)) return null;
    return v;
  };
  input.addEventListener('input', () => {
    const v = valid();
    input.classList.toggle('invalid', v === null);
    if (v !== null) onValid(v);
  });
  input.addEventListener('change', () => {
    input.classList.remove('invalid');
    input.value = stored;
  });
  const el = h('label', { class: 'field' }, h('span', {}, label), input, opts.unit ? h('em', {}, opts.unit) : null);
  return {
    el,
    input,
    set(v: number) {
      stored = String(Math.round(v * 1000) / 1000);
      if (document.activeElement !== input) {
        input.value = stored;
        input.classList.remove('invalid');
      }
    },
  };
}

export interface SliderField {
  el: HTMLElement;
  input: HTMLInputElement;
  slider: HTMLInputElement;
  /** Shows the stored value in both the number box and the slider. */
  set(v: number): void;
}

/**
 * A number field with a slider under it, for values that are easier to judge
 * by dragging. Dragging reports every step, so the preview follows. `clamp`
 * pulls a dragged value into its allowed range (typed values use `check`,
 * which flags them instead).
 */
export function sliderField(
  label: string,
  opts: { min: number; max: number; step: number; unit?: string; check?: (v: number) => boolean; clamp?: (v: number) => number },
  onValid: (v: number) => void,
): SliderField {
  const number = numberField(label, opts, onValid);
  const slider = h('input', { type: 'range', class: 'slider', min: opts.min, max: opts.max, step: opts.step, 'aria-label': label });
  slider.addEventListener('input', () => {
    const v = opts.clamp ? opts.clamp(Number(slider.value)) : Number(slider.value);
    slider.value = String(v);
    onValid(v);
  });
  return {
    el: h('div', { class: 'slider-field' }, number.el, slider),
    input: number.input,
    slider,
    set(v) {
      number.set(v);
      slider.value = String(v);
    },
  };
}

export function sanitizeFilename(name: string): string {
  const cleaned = name.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^_+|_+$/g, '');
  return cleaned || 'bin';
}

export function downloadBlob(data: BlobPart, filename: string, type: string): void {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = h('a', { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
