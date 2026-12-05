import './styles.css';
import { h } from './ui/dom';
import { initAppData } from './core/appData';
import { toast } from './ui/dom';
import { mountHallPage } from './pages/hallPage';
import { mountTypesPage } from './pages/typesPage';
import { mountComponentsPage } from './pages/componentsPage';
import { mountDemoPage } from './pages/demoPage';
import { mountForcePage } from './pages/forcePage';
import { mountArchivePage } from './pages/archivePage';

type PageMount = (root: HTMLElement, params: URLSearchParams) => () => void;

const ROUTES: Record<string, PageMount> = {
  hall: mountHallPage,
  types: mountTypesPage,
  components: mountComponentsPage,
  demo: mountDemoPage,
  force: mountForcePage,
  archive: mountArchivePage,
};

const NAV_ITEMS: Array<{ key: string; label: string; icon: string }> = [
  { key: 'hall', label: '殿宇', icon: '🏛' },
  { key: 'types', label: '斗拱类型', icon: '⛩' },
  { key: 'components', label: '构件', icon: '🧩' },
  { key: 'demo', label: '拆装演示', icon: '🎬' },
  { key: 'force', label: '受力分析', icon: '📊' },
  { key: 'archive', label: '构件档案', icon: '📚' },
];

function bootShell(): { main: HTMLElement; navLinks: Map<string, HTMLAnchorElement> } {
  const app = document.getElementById('app')!;
  const navLinks = new Map<string, HTMLAnchorElement>();

  const links = NAV_ITEMS.map((item) => {
    const a = h('a', {
      class: 'nav-link',
      href: `#/${item.key}`,
      dataset: { route: item.key },
    }, h('span', { class: 'n-icon' }, item.icon), item.label);
    navLinks.set(item.key, a);
    return a;
  });

  const nav = h('header', { class: 'topnav' },
    h('div', { class: 'brand' },
      h('div', { class: 'brand-seal' }, '拱'),
      h('div', { class: 'brand-text' },
        h('b', null, '斗拱营造'),
        h('small', null, '清代大殿 · 拆装与受力演示系统'),
      ),
    ),
    h('nav', { class: 'nav-links', 'aria-label': '主导航' }, ...links),
    h('div', { class: 'nav-meta' },
      h('span', { class: 'fps-pill', id: 'fps-pill' }, 'FPS --'),
      h('span', null, 'TypeScript · three.js · IndexedDB'),
    ),
  );

  const main = h('main', { id: 'page' });
  app.appendChild(nav);
  app.appendChild(main);
  return { main, navLinks };
}

let cleanupCurrent: (() => void) | null = null;

function renderRoute(main: HTMLElement, navLinks: Map<string, HTMLAnchorElement>): void {
  const raw = location.hash.replace(/^#\/?/, '');
  const [name, query] = raw.split('?');
  const routeKey = ROUTES[name] ? name : 'hall';
  const params = new URLSearchParams(query ?? '');

  if (cleanupCurrent) {
    try { cleanupCurrent(); } catch (e) { console.error('page cleanup error', e); }
    cleanupCurrent = null;
  }
  main.innerHTML = '';
  navLinks.forEach((a, key) => a.classList.toggle('active', key === routeKey));

  const mount = ROUTES[routeKey];
  try {
    cleanupCurrent = mount(main, params) ?? (() => {});
  } catch (e) {
    console.error(e);
    main.appendChild(h('div', { class: 'card' },
      h('h2', null, '页面加载出错'),
      h('p', { class: 'muted' }, String(e)),
      h('button', { class: 'btn btn-primary', onClick: () => location.reload() }, '重新加载'),
    ));
  }
  window.scrollTo({ top: 0 });
}

async function main(): Promise<void> {
  const boot = h('div', { class: 'boot', id: 'boot-screen' },
    h('div', { class: 'boot-inner' },
      h('div', { class: 'boot-seal' }, '拱'),
      h('p', null, '正在营建七开间殿宇斗拱数据 …'),
    ),
  );
  document.body.appendChild(boot);

  try {
    await initAppData();
  } catch (e) {
    console.error(e);
    boot.querySelector('p')!.textContent = 'IndexedDB 初始化失败: ' + String(e);
    return;
  }

  boot.remove();
  const { main: mainEl, navLinks } = bootShell();
  renderRoute(mainEl, navLinks);
  window.addEventListener('hashchange', () => renderRoute(mainEl, navLinks));

  // 全局 FPS 指示(取当前查看器暴露的 fps)
  setInterval(() => {
    const pill = document.getElementById('fps-pill');
    const w = (window as unknown as { __currentViewerFps?: number }).__currentViewerFps;
    if (!pill) return;
    if (typeof w === 'number' && w > 0) {
      pill.textContent = `FPS ${w}`;
      pill.className = `fps-pill ${w >= 50 ? 'good' : w >= 30 ? 'mid' : 'bad'}`;
    } else {
      pill.textContent = 'FPS --';
      pill.className = 'fps-pill';
    }
  }, 800);

  // 首访提示
  if (!sessionStorage.getItem('dg-welcomed')) {
    sessionStorage.setItem('dg-welcomed', '1');
    setTimeout(() => toast('已内置一座七开间清代大殿: 60 攒斗拱、1420 件构件, 可在「拆装演示」中验证无穿模顺序', 'ok', 5200), 500);
  }
}

void main();
