// 受力页：屋面荷载调节、全殿受力配色、单攒构件级受力分解
import { h, clear } from '../ui/dom';
import { HallScene } from '../three/hall-scene';
import { BracketScene } from '../three/bracket-scene';
import { appState } from '../core/state';
import { buildBracketSpec, distributeLoad, expandParts, KIND_NAMES, TYPE_NAMES } from '../core/bracket';
import type { BracketType } from '../types';
import { navigate, type RouterQuery } from '../main';

const TYPES: BracketType[] = ['zhutou', 'pingshen', 'jiao'];
const BASE_LOAD: Record<BracketType, number> = { zhutou: 55, pingshen: 30, jiao: 45 };

export async function renderForcePage(root: HTMLElement, _query: RouterQuery) {
  clear(root);
  const hall = appState.hall!;
  const sidebar = h('div', { class: 'sidebar' });
  const viewport = h('div', { class: 'viewport' });
  root.append(sidebar, viewport);

  let factor = 1;
  let detailType: BracketType | null = null;
  let hallScene: HallScene | null = null;
  let detailScene: BracketScene | null = null;

  /* ---- 荷载调节 ---- */
  const factorLabel = h('span', { text: '1.00 ×' });
  const slider = h('input', { type: 'range', min: '0.4', max: '2', step: '0.05', value: '1' }) as HTMLInputElement;
  const loadCard = h('div', { class: 'card' },
    h('h3', { text: '屋面荷载' }),
    h('p', { class: 'muted', text: `基准（kN/攒）：柱头科 ${BASE_LOAD.zhutou}，平身科 ${BASE_LOAD.pingshen}，角科 ${BASE_LOAD.jiao}；含望板、瓦面与雪荷载组合。` }),
    h('div', { class: 'range-row' }, h('span', { class: 'muted', text: '0.4×' }), slider, h('span', { class: 'muted', text: '2×' })),
    h('div', { class: 'row' }, h('label', { text: '荷载系数' }), factorLabel),
  );
  slider.addEventListener('input', () => {
    factor = Number(slider.value);
    factorLabel.textContent = `${factor.toFixed(2)} ×`;
    refresh();
  });
  sidebar.append(loadCard);

  /* ---- 图例 ---- */
  sidebar.append(h('div', { class: 'card' },
    h('h3', { text: '受力配色' }),
    h('div', { class: 'legend' }, h('span', { text: '低' }), h('div', { class: 'grad' }), h('span', { text: '高' })),
    h('p', { class: 'muted', text: '绿色为传力份额小的顶层构件，红色为靠近坐斗的主要传力构件；箭头长度随每攒总荷载变化。' })));

  /* ---- 单攒分解 ---- */
  const detailCard = h('div', { class: 'card' }, h('h3', { text: '单攒构件受力分解' }));
  sidebar.append(detailCard);

  function renderDetailTable(type: BracketType) {
    const spec = buildBracketSpec(type);
    const parts = expandParts(spec);
    const loads = distributeLoad(parts, BASE_LOAD[type] * factor);
    const max = Math.max(...loads.map((l) => l.loadKn));
    detailCard.replaceChildren(h('h3', { text: `${TYPE_NAMES[type]} · 构件受力分解` }));
    const table = h('table', {},
      h('thead', {}, h('tr', {}, ...['构件', '类别', 'kN', '占比', '强度'].map((t) => h('th', { text: t })))));
    const tb = h('tbody', {});
    for (const l of [...loads].sort((a, b) => b.loadKn - a.loadKn)) {
      const p = parts.find((x) => x.localId === l.localId)!;
      const t = l.loadKn / max;
      tb.append(h('tr', {},
        h('td', { text: p.label }),
        h('td', { text: KIND_NAMES[p.kind] }),
        h('td', { text: l.loadKn.toFixed(1) }),
        h('td', { text: `${(l.ratio * 100).toFixed(1)}%` }),
        h('td', {}, h('div', { style: `height:8px;width:${Math.round(t * 100)}%;min-width:6px;border-radius:4px;background:${barColor(t)}` }))));
    }
    table.append(tb);
    detailCard.append(table,
      h('div', { class: 'row', style: 'margin-top:8px' },
        h('button', { class: 'small ghost', text: '返回全殿视图', onclick: () => { detailType = null; refresh(); } }),
        h('button', { class: 'small ghost', text: '看该攒拆装', onclick: () => navigate(`#/assembly?type=${type}`) })));
  }

  function refresh() {
    clear(viewport);
    hallScene?.dispose();
    detailScene?.dispose();
    hallScene = null;
    detailScene = null;

    if (detailType) {
      const type = detailType;
      const cache = appState.cache(type);
      detailScene = new BracketScene(viewport);
      detailScene.load(cache.parts, cache.steps, type);
      const ratio = new Map(distributeLoad(cache.parts, BASE_LOAD[type] * factor).map((l) => [l.localId, l.ratio]));
      // 归一到 0~1 用于配色
      const maxR = Math.max(...ratio.values());
      const norm = new Map([...ratio].map(([k, v]) => [k, v / maxR]));
      detailScene.setForceMode(true, norm);
      renderDetailTable(type);
      viewport.append(h('div', { class: 'overlay-info' },
        h('h4', { text: `${TYPE_NAMES[type]} · 构件级受力` }),
        h('p', { class: 'muted', text: `屋面荷载 ${(BASE_LOAD[type] * factor).toFixed(1)} kN/攒，颜色越红传力越大。` })));
      return;
    }

    const partsByType = {} as Record<BracketType, ReturnType<typeof expandParts>>;
    TYPES.forEach((t) => { partsByType[t] = expandParts(buildBracketSpec(t)); });
    hallScene = new HallScene(viewport);
    hallScene.load(hall, appState.placements, partsByType);
    const intensity = new Map<string, number>();
    for (const pl of appState.placements) intensity.set(pl.id, appState.placementIntensity().get(pl.id)! * factor / 2 + 0.25);
    // 归一
    const mx = Math.max(...intensity.values());
    const norm = new Map([...intensity].map(([k, v]) => [k, Math.min(1, v / mx)]));
    hallScene.setForceMode(true, norm);
    hallScene.setLoadArrows(norm);
    hallScene.onPick = (id) => {
      const pl = appState.placements.find((p) => p.id === id);
      if (pl) {
        detailType = pl.type;
        refresh();
      }
    };
    detailCard.replaceChildren(
      h('h3', { text: '单攒构件受力分解' }),
      h('p', { class: 'muted', text: '在大殿中点击任一攒斗拱，或选择类型：' }),
      h('div', { class: 'row' }, ...TYPES.map((t) => h('button', { class: 'small ghost', text: TYPE_NAMES[t], onclick: () => { detailType = t; refresh(); } }))),
    );
    viewport.append(h('div', { class: 'overlay-info' },
      h('h4', { text: '全殿屋面荷载受力图' }),
      h('p', { class: 'muted', text: '红箭头为屋面荷载传递方向；柱头科与角科颜色更红，因其承担梁架集中荷载。点击斗拱查看构件级分解。' })));
  }

  refresh();
  const onLeave = () => {
    hallScene?.dispose();
    detailScene?.dispose();
    window.removeEventListener('hashchange', onLeave);
  };
  window.addEventListener('hashchange', onLeave);
}

function barColor(t: number): string {
  if (t < 0.5) return '#2e9e5b';
  if (t < 0.8) return '#e6b422';
  return '#d23b2e';
}
