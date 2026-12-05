/** 极简 DOM 构建与通用 UI 工具(无框架) */

export type Child = Node | string | number | false | null | undefined;

type Attrs = Record<string, unknown>;

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs?: Attrs | null,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [key, raw] of Object.entries(attrs)) {
      if (raw === null || raw === undefined || raw === false) continue;
      if (key === 'class' || key === 'className') el.className = String(raw);
      else if (key === 'style' && typeof raw === 'object') Object.assign(el.style, raw as CSSStyleDeclaration);
      else if (key === 'html') el.innerHTML = String(raw);
      else if (key.startsWith('on') && typeof raw === 'function') {
        el.addEventListener(key.slice(2).toLowerCase(), raw as EventListener);
      } else if (key === 'dataset' && typeof raw === 'object') {
        Object.assign(el.dataset, raw as Record<string, string>);
      } else if (key === 'value') {
        (el as HTMLInputElement).value = String(raw);
      } else if (key === 'checked') {
        (el as HTMLInputElement).checked = Boolean(raw);
      } else if (key === 'disabled') {
        (el as HTMLButtonElement).disabled = Boolean(raw);
      } else if (key === 'selected') {
        (el as HTMLOptionElement).selected = Boolean(raw);
      } else if (key === 'href' || key === 'src' || key === 'type' || key === 'placeholder' || key === 'title' || key === 'accept' || key === 'min' || key === 'max' || key === 'step' || key === 'rows' || key === 'cols' || key === 'for' || key === 'name' || key === 'id') {
        el.setAttribute(key, String(raw));
      } else {
        el.setAttribute(key, String(raw));
      }
    }
  }
  for (const child of children.flat(Infinity) as Child[]) {
    if (child === false || child === null || child === undefined) continue;
    el.appendChild(typeof child === 'string' || typeof child === 'number' ? document.createTextNode(String(child)) : child);
  }
  return el;
}

export function clearEl(el: HTMLElement): void {
  el.innerHTML = '';
}

export function mountChildren(el: HTMLElement, children: Child[]): void {
  clearEl(el);
  for (const c of children) {
    if (c === false || c === null || c === undefined) continue;
    el.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
  }
}

/* ---------------- Toast ---------------- */

let toastHost: HTMLDivElement | null = null;
export function toast(message: string, kind: 'info' | 'ok' | 'err' = 'info', ms = 2600): void {
  if (!toastHost) {
    toastHost = h('div', { class: 'toast-host' });
    document.body.appendChild(toastHost);
  }
  const t = h('div', { class: `toast toast-${kind}` }, message);
  toastHost.appendChild(t);
  requestAnimationFrame(() => t.classList.add('show'));
  setTimeout(() => {
    t.classList.remove('show');
    setTimeout(() => t.remove(), 300);
  }, ms);
}

/* ---------------- Modal ---------------- */

export interface ModalHandle {
  overlay: HTMLDivElement;
  body: HTMLDivElement;
  close: () => void;
}

export function openModal(title: string, content: Node | HTMLElement, opts: { width?: string; onClose?: () => void } = {}): ModalHandle {
  const body = h('div', { class: 'modal-body' }, content);
  const closeBtn = h('button', { class: 'modal-close', title: '关闭', onClick: () => handle.close() }, '✕');
  const modal = h('div', { class: 'modal', style: { maxWidth: opts.width ?? '720px' } },
    h('div', { class: 'modal-head' }, h('h3', null, title), closeBtn),
    body,
  );
  const overlay = h('div', { class: 'modal-overlay' }, modal);
  const handle: ModalHandle = {
    overlay,
    body,
    close: () => {
      overlay.classList.remove('show');
      setTimeout(() => overlay.remove(), 180);
      document.removeEventListener('keydown', onKey);
      opts.onClose?.();
    },
  };
  const onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') handle.close();
  };
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) handle.close();
  });
  document.addEventListener('keydown', onKey);
  document.body.appendChild(overlay);
  requestAnimationFrame(() => overlay.classList.add('show'));
  return handle;
}

/** 确认对话框(Promise) */
export function confirmDialog(message: string, confirmText = '确认', danger = false): Promise<boolean> {
  return new Promise((resolve) => {
    const content = h('div', { class: 'confirm-body' },
      h('p', null, message),
      h('div', { class: 'btn-row' },
        h('button', {
          class: 'btn btn-ghost',
          onClick: () => { m.close(); resolve(false); },
        }, '取消'),
        h('button', {
          class: danger ? 'btn btn-danger' : 'btn btn-primary',
          onClick: () => { m.close(); resolve(true); },
        }, confirmText),
      ),
    );
    const m = openModal('请确认', content, { width: '420px' });
  });
}

/** 下载数据 URL(照片缩略图等) */
export function objectUrl(blob: Blob): string {
  return URL.createObjectURL(blob);
}
