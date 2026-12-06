import './styles.css';
import { appState } from './core/state';
import { h, clear } from './ui/dom';
import { renderHallPage } from './pages/hall-page';
import { renderBracketTypesPage } from './pages/bracket-types-page';
import { renderPartsPage } from './pages/parts-page';
import { renderAssemblyPage } from './pages/assembly-page';
import { renderForcePage } from './pages/force-page';
import { renderArchivePage } from './pages/archive-page';

const TABS = [
  { hash: '#/hall', label: '殿宇', render: renderHallPage },
  { hash: '#/bracket', label: '斗拱类型', render: renderBracketTypesPage },
  { hash: '#/parts', label: '构件', render: renderPartsPage },
  { hash: '#/assembly', label: '拆装演示', render: renderAssemblyPage },
  { hash: '#/force', label: '受力', render: renderForcePage },
  { hash: '#/archive', label: '档案', render: renderArchivePage },
] as const;

export interface RouterQuery {
  type?: string;
  code?: string;
  localId?: string;
}

function parseHash(): { tab: (typeof TABS)[number]; query: RouterQuery } {
  const raw = location.hash || '#/hall';
  const [path, qs] = raw.split('?');
  const tab = TABS.find((t) => t.hash === path) ?? TABS[0];
  const query: RouterQuery = {};
  if (qs) {
    for (const pair of qs.split('&')) {
      const [k, v] = pair.split('=');
      if (k) query[k as keyof RouterQuery] = decodeURIComponent(v ?? '');
    }
  }
  return { tab, query };
}

export function navigate(hash: string) {
  location.hash = hash;
}

async function render() {
  const app = document.getElementById('app')!;
  const { tab, query } = parseHash();
  app.replaceChildren(
    h(
      'header',
      { class: 'topbar' },
      h('div', {}, h('div', { class: 'brand', text: '斗拱拆装与受力演示系统' }), h('div', { class: 'sub', text: '落架大修 · 编号 · 装配 · 受力 · 档案' })),
      h(
        'nav',
        { class: 'tabs' },
        ...TABS.map((t) => h('a', { class: t.hash === tab.hash ? 'active' : '', href: t.hash, text: t.label })),
      ),
    ),
  );
  const main = h('main', { class: 'page' });
  app.append(main);
  await tab.render(main, query);
}

window.addEventListener('hashchange', render);

async function boot() {
  await appState.ensureSeed();
  await render();
}
void boot();
export { render, clear };
