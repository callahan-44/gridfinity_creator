import { h } from './dom';

// In-page replacements for alert/confirm.

export function toast(message: string, kind: 'info' | 'error' = 'info'): void {
  const host = document.getElementById('toasts');
  if (!host) return;
  const close = () => el.remove();
  const el = h('div', { class: `toast ${kind}`, role: kind === 'error' ? 'alert' : 'status' }, message, h('button', { class: 'link', onClick: close }, 'Dismiss'));
  host.append(el);
  if (kind === 'info') setTimeout(close, 4000);
}

export function banner(message: string): void {
  const host = document.getElementById('banner');
  if (!host) return;
  host.hidden = false;
  host.replaceChildren(h('span', {}, message), h('button', { class: 'link', onClick: () => (host.hidden = true) }, 'Dismiss'));
}

export function confirmDialog(message: string, confirmLabel = 'OK'): Promise<boolean> {
  return new Promise((resolve) => {
    const previous = document.activeElement as HTMLElement | null;
    const finish = (v: boolean) => {
      overlay.remove();
      document.removeEventListener('keydown', onKey, true);
      previous?.focus?.();
      resolve(v);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        finish(false);
      }
    };
    const ok = h('button', { class: 'primary', onClick: () => finish(true) }, confirmLabel);
    const overlay = h(
      'div',
      { class: 'overlay' },
      h('div', { class: 'dialog', role: 'alertdialog', 'aria-modal': 'true' }, h('p', {}, message), h('div', { class: 'row end' }, h('button', { onClick: () => finish(false) }, 'Cancel'), ok)),
    );
    document.addEventListener('keydown', onKey, true);
    document.body.append(overlay);
    ok.focus();
  });
}
