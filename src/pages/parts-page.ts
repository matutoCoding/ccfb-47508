// 构件页：参数化构件清单、3D 拾取、榫卯节点放大
import { h, clear } from '../ui/dom';
import { BracketScene } from '../three/bracket-scene';
import { appState } from '../core/state';
import { KIND_NAMES, TYPE_NAMES } from '../core/bracket';
import type { BracketType, ComponentPart } from '../types';
import { navigate, type RouterQuery } from '../main';

const TYPES: BracketType[] = ['zhutou', 'pingshen', 'jiao'];

export async function renderPartsPage(root: HTMLElement, query: RouterQuery) {
  clear(root);
  const type = (TYPES.includes(query.type as BracketType) ? query.type : 'pingshen') as BracketType;
  const cache = appState.cache(type);

  const sidebar = h('div', { class: 'sidebar' });
  const viewport = h('div', { class: 'viewport' });
  root.append(sidebar, viewport);

  /* 类型切换 */
  sidebar.append(
    h('div', { class: 'card' }, h('h3', { text: '斗拱类型' }),
      h('div', { class: 'row' },
        h('select', { onchange: (e) => navigate(`#/parts?type=${(e.target as HTMLSelectElement).value}`) },
          ...TYPES.map((t) => h('option', { value: t, ...(t === type ? { selected: true } : {}), text: TYPE_NAMES[t] }))))),
  );

  /* 构件表 */
  const tableCard = h('div', { class: 'card' }, h('h3', { text: `构件清单（${cache.parts.length} 件，斗口单位）` }));
  const rows = [...cache.parts]
    .sort((a, b) => a.disassemblyOrder - b.disassemblyOrder)
    .map((p) =>
      h('tr', {
        class: 'clickable',
        onclick: () => {
          scene.select(p.localId);
          scene.focusPart(p.localId);
          showDetail(p);
        },
      },
        h('td', { text: p.localId }),
        h('td', { text: KIND_NAMES[p.kind] }),
        h('td', { text: p.label }),
        h('td', { text: `L${p.level}` }),
        h('td', { text: p.size.map((n) => n.toFixed(1)).join('×') })),
    );
  tableCard.append(
    h('table', {},
      h('thead', {}, h('tr', {}, ...['编号', '类别', '名称', '层', '尺寸'].map((t) => h('th', { text: t })))),
      h('tbody', {}, ...rows)),
  );
  sidebar.append(tableCard);

  /* 详情卡（含榫卯说明） */
  const detail = h('div', { class: 'card' });
  sidebar.append(detail);
  function showDetail(p: ComponentPart) {
    clear(detail);
    const hall = appState.hall!;
    detail.append(
      h('h3', { text: `${p.localId} · ${p.label}` }),
      h('div', { class: 'kv' },
        h('b', { text: '类别' }), h('span', { text: KIND_NAMES[p.kind] }),
        h('b', { text: '层位' }), h('span', { text: `第 ${p.level} 层` }),
        h('b', { text: '斗口尺寸' }), h('span', { text: p.size.map((n) => n.toFixed(2)).join(' × ') }),
        h('b', { text: '实测毫米' }), h('span', { text: p.size.map((n) => Math.round(n * hall.doukouMm)).join(' × ') }),
        h('b', { text: '拆卸序号' }), h('span', { text: `第 ${p.disassemblyOrder + 1} 步` }),
        h('b', { text: '受力份额' }), h('span', { text: p.loadShare.toFixed(3) })),
      h('div', { style: 'height:10px' }),
      h('div', { class: 'mortise-note', text: mortiseNote(p) }),
      h('div', { class: 'row', style: 'margin-top:8px' },
        h('button', { class: 'small ghost', text: '去档案登记残损', onclick: () => navigate(`#/archive?code=${appState.placements[0].code}-${p.localId}`) })),
    );
  }

  /* 3D */
  const scene = new BracketScene(viewport, {
    onSelect: (id) => {
      const p = cache.parts.find((x) => x.localId === id);
      if (p) showDetail(p);
    },
  });
  scene.load(cache.parts, cache.steps, type);

  const isMortise = !!query.localId;
  const toolbar = h('div', { class: 'overlay-toolbar' },
    h('button', { class: 'small ghost', text: '复位视角' }),
    h('button', {
      class: 'small',
      text: isMortise ? '退出榫卯放大' : '榫卯节点放大',
      onclick: () => navigate(isMortise ? `#/parts?type=${type}` : `#/parts?type=${type}&localId=L1-M`),
    }),
    h('button', { class: 'small ghost', text: '去拆装演示', onclick: () => navigate(`#/assembly?type=${type}`) }),
  );
  viewport.append(toolbar);

  const info = h('div', { class: 'overlay-info' },
    h('h4', { text: `${TYPE_NAMES[type]} · 构件参数化模型` }),
    h('p', { class: 'muted', text: '点击构件查看参数；拱眼卷杀、昂嘴、斗的十字刻口与凸榫均为程序生成。' }));
  viewport.append(info);

  if (isMortise) {
    const target = cache.parts.find((p) => p.localId === query.localId) ?? cache.parts[0];
    scene.select(target.localId);
    scene.focusPart(target.localId);
    showDetail(target);
    info.append(h('p', { style: 'color:var(--accent);font-weight:600', text: '榫卯放大：高亮件背部凸榫与下层斗的十字卯口互相咬合，拆卸时先垂直起吊越过交点，再水平移出。' }));
  }

  const onLeave = () => {
    scene.dispose();
    window.removeEventListener('hashchange', onLeave);
  };
  window.addEventListener('hashchange', onLeave);
}

function mortiseNote(p: ComponentPart): string {
  switch (p.kind) {
    case 'dou':
      return '斗盘开十字刻口（斗耳 + 斗欹围合），拱身横向嵌入口内，斗底做暗榫落入柱头/平板枋，复原时先坐斗再上拱。';
    case 'sheng':
      return '升底留单榫（长 0.3 斗口），插入拱端榫眼；升口承接上一层拱/翘，拆卸时同层先取升后取拱。';
    case 'gong':
      return '拱背两端及中点做凸榫，对应升底卯眼；拱眼卷杀减轻自重。水平沿拱轴退出卯口后再起吊。';
    case 'ang':
      return '昂身前端为昂嘴，后端做榫交入正心构件；角科斜昂沿 45° 对角线退出，避免与搭角拱干涉。';
    case 'fang':
      return '正心枋两端做螳螂榫（示意直榫）通长拉结，拆卸位于顶层，先于桁椀取下。';
    default:
      return '桁椀顶面椀口承托桁条，两腮帮限位，属于最顶层构件，最后拆、最先装。';
  }
}
