/** 页面5: 受力分析 —— 屋面荷载下构件受力颜色(单攒力流 + 全殿热力) */
import { h } from '../ui/dom';
import { getData } from '../core/appData';
import { computeBracketForces, computeHallSummaries } from '../core/force';
import { stressColor, STRESS_LEGEND_CSS, TYPE_LABEL } from '../core/doukou';
import { BracketView } from '../three/BracketView';
import { HallView } from '../three/HallView';
import type { ForceResult } from '../core/types';

type Mode = 'single' | 'hall';

export function mountForcePage(root: HTMLElement, params: URLSearchParams): () => void {
  const d = getData();
  root.innerHTML = '';

  let mode: Mode = (params.get('mode') as Mode) === 'hall' ? 'hall' : 'single';
  const initialType = params.get('type');
  let bracketId: string =
    (initialType ? d.brackets.find((b) => b.type === initialType)?.id : undefined) ??
    d.brackets.find((b) => b.type === 'zhutou' && b.side === 'front' && b.gridI === 3)?.id ??
    d.brackets[0].id;
  let q = d.hall.roofLoadKPa;

  let singleView: BracketView | null = null;
  let hallView: HallView | null = null;
  let fpsTimer = 0;
  let destroyed = false;

  /* ---- 外壳 ---- */
  const modeSeg = h('div', { class: 'seg' },
    h('button', { type: 'button', dataset: { mode: 'single' }, class: mode === 'single' ? 'active' : '' }, '🔩 单攒构件受力'),
    h('button', { type: 'button', dataset: { mode: 'hall' }, class: mode === 'hall' ? 'active' : '' }, '🏛 全殿荷载热力'),
  );

  const bracketSelect = h('select', { style: { minWidth: '260px' } },
    ...(['zhutou', 'pingshen', 'jiao'] as const).map((t) => {
      const g = h('optgroup', { label: TYPE_LABEL[t] });
      for (const b of d.brackets.filter((x) => x.type === t)) {
        g.appendChild(h('option', { value: b.id, selected: b.id === bracketId }, `${b.code} · ${b.location}`));
      }
      return g;
    }),
  ) as HTMLSelectElement;

  const qSlider = h('input', { type: 'range', min: '1.5', max: '6', step: '0.1', value: String(q) }) as HTMLInputElement;
  const qVal = h('span', { class: 'q-val' }, `${q.toFixed(1)} kN/m²`);
  const colorToggle = h('button', { class: 'btn btn-sm active' }, '🎨 受力着色');
  const arrowToggle = h('button', { class: 'btn btn-sm active' }, '⬇ 荷载箭头');

  const viewerHost = h('div', { class: 'viewer-canvas-host' });
  const viewerWrap = h('div', { class: 'viewer-wrap', style: { height: '640px' } }, viewerHost);

  const toolbarSingle = h('div', { class: 'viewer-toolbar', style: { position: 'relative', left: 0, top: 0, padding: '10px 10px 0', maxWidth: 'none', flexWrap: 'wrap' } },
    bracketSelect, colorToggle, arrowToggle,
  );
  const qBar = h('div', { class: 'demo-controls' },
    h('div', { class: 'q-slider-row' }, h('span', { class: 'small muted', style: { whiteSpace: 'nowrap' } }, '屋面荷载 q'), qSlider, qVal),
  );
  const leftCard = h('div', { class: 'viewer-card' }, toolbarSingle, viewerWrap, qBar);

  // 右侧
  const legendCard = h('div', { class: 'card' },
    h('div', { class: 'card-title' }, '受力色标'),
    h('div', { class: 'legend' },
      h('div', { class: 'legend-bar', style: { background: STRESS_LEGEND_CSS } }),
    ),
    h('div', { class: 'legend-ticks', style: { marginBottom: '8px' } },
      h('span', null, '低'), h('span', null, '中'), h('span', null, '高'), h('span', null, '超限')),
    h('p', { class: 'form-hint', style: { margin: 0, lineHeight: 1.7 } },
      '单攒视图按各构件在传力路径中的相对受力程度归一着色(蓝→红); 全殿视图按各攒从属面积荷载以 150kN 为满色参考。应力/轴力/弯矩为简化模型估算值。'),
  );
  const summaryBody = h('div', null);
  const tableBody = h('tbody', null);
  const tableCard = h('div', { class: 'card' },
    h('div', { class: 'card-title', id: 'force-table-title' }, '构件受力明细'),
    h('div', { class: 'table-wrap force-table-wrap' },
      h('table', { class: 'data', style: { minWidth: '640px' } },
        h('thead', null, h('tr', null,
          h('th', null, '构件'), h('th', null, '方式'), h('th', { class: 'num' }, '轴力 kN'),
          h('th', { class: 'num' }, '弯矩 kN·m'), h('th', { class: 'num' }, '应力 MPa'), h('th', null, '相对受力'))),
        tableBody,
      ),
    ),
  );
  const side = h('div', { style: { display: 'flex', flexDirection: 'column', gap: '14px' } }, legendCard, h('div', { class: 'card' }, h('div', { class: 'card-title' }, '本攒荷载'), summaryBody), tableCard);
  const layout = h('div', { class: 'force-layout' }, leftCard, side);

  root.appendChild(h('div', { class: 'page-head' },
    h('div', { class: 'page-title' },
      h('h1', null, '受力分析'),
      h('span', { class: 'sub' }, '屋面荷载沿 屋面→昂/拱→斗→柱 传力, 构件按受力大小着色'),
    ),
    h('div', { class: 'page-actions' }, modeSeg),
  ));
  root.appendChild(layout);

  /* ---- 单攒模式 ---- */
  let colorOn = true;
  let arrowsOn = true;

  function renderSingleTable(results: Record<string, ForceResult>): void {
    const comps = d.byBracket.get(bracketId) ?? [];
    const rows = comps
      .map((c) => ({ c, r: results[c.id] }))
      .filter((x) => x.r)
      .sort((a, b) => b.r.ratio - a.r.ratio);
    tableBody.innerHTML = '';
    for (const { c, r } of rows) {
      const tr = h('tr', {
        style: { cursor: 'pointer' },
        onClick: () => {
          singleView?.setHighlight(c.id);
          singleView?.focusPart(c.id);
          tr.closest('table')?.querySelectorAll('tr').forEach((x) => x.classList.remove('selected'));
          tr.classList.add('selected');
        },
      },
        h('td', null, h('div', { class: 'code-cell' }, c.code), h('div', { class: 'small muted' }, c.name)),
        h('td', null, h('span', { class: `badge ${r.mode === 'compression' ? 'badge-k-dou' : 'badge-k-gong'}` }, r.mode === 'compression' ? '受压' : '受弯')),
        h('td', { class: 'num' }, r.axialKN.toFixed(1)),
        h('td', { class: 'num' }, r.momentKNm.toFixed(2)),
        h('td', { class: 'num' }, r.stressMPa.toFixed(2)),
        h('td', null, h('div', { class: 'force-bar' }, h('i', { style: { width: `${Math.round(r.ratio * 100)}%`, background: r.color } }))),
      );
      tableBody.appendChild(tr);
    }
    const fr = computeBracketForces(d.hall, d.bracketById.get(bracketId)!, comps, q);
    const top = rows[0];
    summaryBody.innerHTML = '';
    summaryBody.appendChild(summaryRow('该攒承担屋面荷载', `${fr.totalKN.toFixed(1)} kN`));
    summaryBody.appendChild(summaryRow('最大计算应力', `${fr.maxStressMPa.toFixed(2)} MPa`));
    summaryBody.appendChild(summaryRow('最受力构件', top ? `${top.c.code} ${top.c.name}` : '—'));
    document.getElementById('force-table-title')!.textContent = `${d.bracketById.get(bracketId)!.code} · 构件受力明细(${comps.length} 件)`;
  }

  function buildSingle(): void {
    disposeView();
    viewerHost.innerHTML = '';
    toolbarSingle.style.display = 'flex';
    qBar.style.display = 'flex';
    const b = d.bracketById.get(bracketId)!;
    const comps = d.byBracket.get(bracketId) ?? [];
    const plan = d.plans.get(bracketId)!;
    singleView = new BracketView(viewerHost, b, comps, plan, {
      showTray: false, showLabels: false, showPaths: false, autoRotate: false,
      onPick: (pid) => {
        if (!pid) return;
        const idx = [...tableBody.children].findIndex((tr) => (tr as HTMLElement).querySelector('.code-cell')?.textContent === comps.find((c) => c.id === pid)?.code);
        if (idx >= 0) {
          tableBody.querySelectorAll('tr').forEach((x) => x.classList.remove('selected'));
          tableBody.children[idx]?.classList.add('selected');
          tableBody.children[idx]?.scrollIntoView({ block: 'nearest' });
        }
      },
    });
    const fr = computeBracketForces(d.hall, b, comps, q);
    singleView.applyForce(colorOn ? fr.results : null);
    singleView.setLoadArrowsVisible(arrowsOn);
    singleView.setLoadLevel(fr.totalKN);
    setTimeout(() => singleView?.frameInstalled(), 60);
    renderSingleTable(fr.results);
  }

  /* ---- 全殿模式 ---- */
  function buildHall(): void {
    disposeView();
    viewerHost.innerHTML = '';
    toolbarSingle.style.display = 'none';
    qBar.style.display = 'flex';
    hallView = new HallView(viewerHost, d.hall, d.brackets, d.byBracket, {
      autoRotate: true,
      onPickBracket: (id) => {
        if (!id) return;
        bracketId = id;
        bracketSelect.value = id;
        setMode('single');
      },
    });
    refreshHallHeat();
    renderHallTable();
  }

  function refreshHallHeat(): void {
    if (!hallView) return;
    const sums = computeHallSummaries(d.hall, d.brackets, q);
    const map = new Map<string, string>();
    for (const s of sums) map.set(s.bracketId, stressColor(s.heat));
    hallView.setHeat(map);
  }

  function renderHallTable(): void {
    const sums = computeHallSummaries(d.hall, d.brackets, q).sort((a, b) => b.loadKN - a.loadKN);
    tableBody.innerHTML = '';
    for (const s of sums) {
      const tr = h('tr', {
        style: { cursor: 'pointer' },
        onClick: () => hallView?.focusBracket(s.bracketId),
      },
        h('td', null, h('div', { class: 'code-cell' }, s.bracketCode), h('div', { class: 'small muted' }, s.location)),
        h('td', null, h('span', { class: `badge badge-type-${s.type}` }, TYPE_LABEL[s.type])),
        h('td', { class: 'num' }, `${s.loadKN.toFixed(1)} kN`),
        h('td', null, h('div', { class: 'force-bar' }, h('i', { style: { width: `${Math.round(s.heat * 100)}%`, background: stressColor(s.heat) } }))),
        h('td', { class: 'small muted' }, '点击定位'),
      );
      tableBody.appendChild(tr);
    }
    const total = sums.reduce((a, s) => a + s.loadKN, 0);
    const top = sums[0];
    summaryBody.innerHTML = '';
    summaryBody.appendChild(summaryRow('全殿斗拱荷载合计', `${total.toFixed(0)} kN`));
    summaryBody.appendChild(summaryRow('荷载最大攒', top ? `${top.bracketCode} ${top.location}` : '—'));
    summaryBody.appendChild(summaryRow('热力标尺', '8% ~ 100% (150kN 满色)'));
    document.getElementById('force-table-title')!.textContent = `全殿 ${sums.length} 攒荷载分布(按荷载排序)`;
  }

  function disposeView(): void {
    singleView?.dispose(); singleView = null;
    hallView?.dispose(); hallView = null;
  }

  function setMode(m: Mode): void {
    mode = m;
    modeSeg.querySelectorAll('button').forEach((b) => b.classList.toggle('active', (b as HTMLElement).dataset.mode === m));
    if (m === 'single') buildSingle();
    else buildHall();
  }

  /* ---- 事件 ---- */
  modeSeg.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest('button[data-mode]') as HTMLButtonElement | null;
    if (btn) setMode((btn.dataset.mode as Mode));
  });
  bracketSelect.addEventListener('change', () => {
    bracketId = bracketSelect.value;
    buildSingle();
  });
  qSlider.addEventListener('input', () => {
    q = Number(qSlider.value);
    qVal.textContent = `${q.toFixed(1)} kN/m²`;
    if (mode === 'single' && singleView) {
      const b = d.bracketById.get(bracketId)!;
      const comps = d.byBracket.get(bracketId) ?? [];
      const fr = computeBracketForces(d.hall, b, comps, q);
      singleView.applyForce(colorOn ? fr.results : null);
      singleView.setLoadLevel(fr.totalKN);
      renderSingleTable(fr.results);
    } else if (mode === 'hall') {
      refreshHallHeat();
      renderHallTable();
    }
  });
  colorToggle.addEventListener('click', () => {
    colorOn = !colorOn;
    colorToggle.classList.toggle('active', colorOn);
    if (mode === 'single' && singleView) {
      const b = d.bracketById.get(bracketId)!;
      const comps = d.byBracket.get(bracketId) ?? [];
      const fr = computeBracketForces(d.hall, b, comps, q);
      singleView.applyForce(colorOn ? fr.results : null);
    }
  });
  arrowToggle.addEventListener('click', () => {
    arrowsOn = !arrowsOn;
    arrowToggle.classList.toggle('active', arrowsOn);
    singleView?.setLoadArrowsVisible(arrowsOn);
  });

  fpsTimer = window.setInterval(() => {
    (window as unknown as { __currentViewerFps?: number }).__currentViewerFps = singleView?.getFps() ?? hallView?.getFps();
  }, 700);

  setMode(mode);

  return () => {
    destroyed = true;
    window.clearInterval(fpsTimer);
    disposeView();
    void destroyed;
  };
}

function summaryRow(k: string, v: string): HTMLElement {
  return h('div', { class: 'detail-kv', style: { gridTemplateColumns: '110px 1fr', marginBottom: '6px' } },
    h('dt', null, k), h('dd', { style: { fontWeight: 700, color: 'var(--vermilion-d)' } }, v));
}
