// 斗拱类型页：柱头科 / 平身科 / 角科 参数与预览
import { h, clear } from '../ui/dom';
import { BracketScene } from '../three/bracket-scene';
import { appState } from '../core/state';
import { buildBracketSpec, TYPE_NAMES } from '../core/bracket';
import type { BracketType } from '../types';
import { navigate, type RouterQuery } from '../main';

const ORDER: BracketType[] = ['zhutou', 'pingshen', 'jiao'];
const DESC: Record<BracketType, string> = {
  zhutou: '位于柱头之上，直接承接梁头，翘昂加宽，荷载最大。',
  pingshen: '位于两柱之间补间，翘昂交替出跳，仅承檐部均布荷载。',
  jiao: '位于殿角，45° 斜翘斜昂双向出跳，构件最复杂。',
};

export async function renderBracketTypesPage(root: HTMLElement, _query: RouterQuery) {
  clear(root);
  const wrap = h('div', { class: 'full-scroll scroll' });
  root.append(wrap);
  wrap.append(
    h('div', { class: 'card', style: 'max-width:1100px' },
      h('h3', { text: '三类斗拱（清式五踩）' }),
      h('p', { class: 'muted', text: '每类给出标准层构成、构件数量与拆卸穿模校验结果。点击预览下方按钮进入单攒拆装。' })),
  );

  for (const type of ORDER) {
    const spec = buildBracketSpec(type);
    const cache = appState.cache(type);
    const collided = cache.collisions.filter((c) => c.collided).length;
    const minClear = Math.min(...cache.collisions.map((c) => c.clearance));

    const card = h('div', { class: 'card', style: 'max-width:1100px; display:grid; grid-template-columns: 340px 1fr; gap:18px' });
    const view = h('div', { style: 'height:300px; border-radius:10px; overflow:hidden; border:1px solid var(--line)' });
    const right = h('div', {});
    card.append(view, right);

    right.append(
      h('div', { class: 'flex-between' },
        h('h3', { text: `${TYPE_NAMES[type]}（${cache.parts.length} 个构件）` }),
        h('span', { class: `tag ${collided ? 'fail' : 'ok'}`, text: collided ? `穿模 ${collided} 处` : `穿模校验通过（最小净距 ${minClear.toFixed(2)} 斗口）` })),
      h('p', { class: 'muted', text: DESC[type] }),
    );

    const rows = spec.layers.map((l) =>
      h('tr', {},
        h('td', { text: String(l.level) }),
        h('td', { text: l.label }),
        h('td', { text: l.axis === 'z' ? '中立' : l.axis === 'x' ? '面阔向' : '进深向' }),
        h('td', { text: `${l.length} × ${l.width} × ${l.height}` }),
        h('td', { text: String(l.blockCount ?? 0) }),
        h('td', { text: l.cantilever ? '挑件' : '—' })),
    );
    right.append(
      h('table', {},
        h('thead', {}, h('tr', {}, ...['层', '构件', '朝向', '长×宽×高(斗口)', '随层升', '备注'].map((t) => h('th', { text: t })))),
        h('tbody', {}, ...rows)),
      h('div', { class: 'row', style: 'margin-top:12px' },
        h('button', { text: '拆装演示 →', onclick: () => navigate(`#/assembly?type=${type}`) }),
        h('button', { class: 'ghost', text: '构件明细 →', onclick: () => navigate(`#/parts?type=${type}`) }),
        h('button', { class: 'ghost', text: '榫卯放大 →', onclick: () => navigate(`#/parts?type=${type}&localId=L1-M`) })),
    );
    wrap.append(card);

    const scene = new BracketScene(view);
    scene.load(cache.parts, cache.steps, type);
    const onLeave = () => {
      scene.dispose();
      window.removeEventListener('hashchange', onLeave);
    };
    window.addEventListener('hashchange', onLeave);
  }
}
