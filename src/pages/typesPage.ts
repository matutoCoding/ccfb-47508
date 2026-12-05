/** 页面2: 斗拱类型 —— 柱头科 / 平身科 / 角科 的参数化预览与形制说明 */
import { h } from '../ui/dom';
import { getData } from '../core/appData';
import { generateComponents } from '../core/generator';
import { buildPlan } from '../core/generator';
import { TYPE_LABEL, jumpsOfSteps } from '../core/doukou';
import { BracketView } from '../three/BracketView';
import type { BracketType, BracketInstance, HallConfig } from '../core/types';

const TYPE_INFO: Record<BracketType, { desc: string; points: string[]; role: string }> = {
  zhutou: {
    role: '柱顶承檐 · 受力最集中',
    desc: '柱头科安放在檐柱柱头与平板枋之上, 直接把檐部荷载传向柱身, 是一殿斗拱中受力最大、形制最雄壮的一类。其坐斗(大斗)面宽加大, 翘、昂与柱中线对位。',
    points: ['坐斗加大(约 3.6 斗口见方)', '翘昂沿柱中线挑出, 与柱身对位', '全殿檐柱柱顶共 16 攒(角柱归角科)'],
  },
  pingshen: {
    role: '开间均匀排列 · 装饰与辅助承檐',
    desc: '平身科位于两柱之间的额枋、平板枋上, 不直接落在柱头, 沿每开间均匀布置(本测试殿每间 2 攒), 主要作用是挑承檐檩、均匀分布屋面荷载并形成节奏化的立面装饰。',
    points: ['坐斗为标准 3.2 斗口见方', '每檐面每开间 2 攒, 间距随开间均分', '七开间殿共 40 攒(前/后檐各 14, 两山各 6)'],
  },
  jiao: {
    role: '转角两向承檐 · 构造最复杂',
    desc: '角科位于殿宇四角, 同时承接两个方向檐面的荷载与转角扭矩。本系统按清式做法生成两套正交挑出系统(前檐向、山面向)错层咬合, 并增设 45° 对角角昂与交角斗。',
    points: ['角斗加大(3.8 斗口见方), 三向开口', '两向翘/昂系统错层布置, 交角斗过渡', '45° 对角角昂直指角梁, 全殿 4 攒'],
  },
};

export function mountTypesPage(root: HTMLElement, params: URLSearchParams): () => void {
  let view: BracketView | null = null;
  let fpsTimer = 0;
  let destroyed = false;
  let currentType: BracketType = (params.get('type') as BracketType) || 'zhutou';
  let currentSteps = getData().hall.steps;

  root.innerHTML = '';
  const d = getData();

  const head = h('div', { class: 'page-head' },
    h('div', { class: 'page-title' },
      h('h1', null, '斗拱类型'),
      h('span', { class: 'sub' }, '按柱头科 · 平身科 · 角科三类参数化生成, 切换踩数查看层级变化'),
    ),
    h('div', { class: 'page-actions' },
      h('a', { class: 'btn btn-primary', id: 'goto-demo', href: '#/demo' }, '🎬 在拆装演示中打开'),
    ),
  );

  const viewHost = h('div', { class: 'viewer-canvas-host' });
  const typeSeg = h('div', { class: 'seg', id: 'type-seg' },
    ...(['zhutou', 'pingshen', 'jiao'] as BracketType[]).map((t) =>
      h('button', { type: 'button', dataset: { type: t }, class: t === currentType ? 'active' : '' }, TYPE_LABEL[t]),
    ),
  );
  const stepsSel = h('select', { id: 'steps-sel' },
    ...[3, 5, 7, 9].map((s) => h('option', { value: String(s), selected: s === currentSteps }, `${s} 踩 · 出 ${jumpsOfSteps(s)} 跳`)),
  ) as HTMLSelectElement;
  const rotateChk = h('input', { type: 'checkbox', checked: 'checked' }) as HTMLInputElement;

  const viewerCard = h('div', { class: 'viewer-card' },
    h('div', { class: 'viewer-wrap', style: { height: '600px', borderRadius: 'var(--radius)' } },
      viewHost,
      h('div', { class: 'viewer-toolbar' },
        typeSeg,
        h('label', { class: 'btn', style: { cursor: 'pointer' } }, '踩数 ', stepsSel),
        h('label', { class: 'btn', style: { cursor: 'pointer', gap: '6px' } },
          rotateChk, '自动旋转'),
      ),
      h('div', { class: 'viewer-hint' }, '拖拽旋转 · 滚轮缩放 · 三类斗拱均为参数化构件'),
    ),
  );

  const infoBody = h('div', { id: 'type-info' });
  const sideCard = h('div', { class: 'card', style: { position: 'sticky', top: '72px' } }, infoBody);

  const layout = h('div', { class: 'grid-main-side' }, viewerCard, sideCard);
  root.appendChild(head);
  root.appendChild(layout);

  const gotoDemo = root.querySelector('#goto-demo') as HTMLAnchorElement;

  function buildPreview(): void {
    if (view) { view.dispose(); view = null; }
    if (destroyed) return;
    const hall: HallConfig = { ...getData().hall, steps: currentSteps };
    // 取该类型的一个实例作为骨架, 但用当前踩数重新生成
    const base = getData().brackets.find((b) => b.type === currentType) ?? getData().brackets[0];
    const bracket: BracketInstance = { ...base, steps: currentSteps, id: `${base.id}-preview-${currentSteps}`, code: `${base.code}·预览` };
    const comps = generateComponents(hall, bracket);
    const plan = buildPlan(bracket, comps);
    view = new BracketView(viewHost, bracket, comps, plan, { showTray: false, showLabels: false, autoRotate: rotateChk.checked });
    window.setTimeout(() => view?.frameInstalled(), 60);
    renderInfo(hall, bracket, comps.length);
    gotoDemo.href = `#/demo?type=${currentType}`;
  }

  function renderInfo(hall: HallConfig, bracket: BracketInstance, compCount: number): void {
    const info = TYPE_INFO[currentType];
    const mm = (dk: number): string => `${Math.round(dk * hall.doukouMm)} mm`;
    const count = getData().brackets.filter((b) => b.type === currentType).length;
    infoBody.innerHTML = '';
    infoBody.appendChild(h('div', { class: 'card-title' }, `${TYPE_LABEL[currentType]} · ${info.role}`));
    infoBody.appendChild(h('p', { class: 'small', style: { lineHeight: '1.8', color: 'var(--ink-2)', margin: '0 0 12px' } }, info.desc));
    infoBody.appendChild(h('div', { class: 'form-hint', style: { marginBottom: '10px' } }, '形制要点'));
    for (const p of info.points) {
      infoBody.appendChild(h('div', { class: 'check-row', style: { marginBottom: '7px' } },
        h('span', { class: 'check-icon ok' }, '✓'),
        h('span', { class: 'check-detail' }, p)));
    }
    infoBody.appendChild(h('div', { class: 'form-hint', style: { margin: '14px 0 8px' } }, '关键尺寸(斗口 = ' + hall.doukouMm + ' mm)'));
    const rows: Array<[string, string]> = [
      ['生成踩数 / 出跳', `${currentSteps} 踩 / ${jumpsOfSteps(currentSteps)} 跳`],
      ['本攒构件数', `${compCount} 件`],
      ['全殿该类型攒数', `${count} 攒`],
      ['坐斗面宽', currentType === 'jiao' ? mm(3.8) : currentType === 'zhutou' ? mm(3.6) : mm(3.2)],
      ['拱厚(1 斗口)', mm(1)],
      ['正心万拱长', mm(9.4)],
      ['每拽架出跳', mm(3)],
    ];
    const table = h('table', { class: 'data', style: { minWidth: '0' } },
      h('tbody', null, ...rows.map(([k, v]) => h('tr', null,
        h('td', { class: 'small muted', style: { width: '52%' } }, k),
        h('td', { class: 'code-cell', style: { color: 'var(--ink)' } }, v)))));
    const wrap = h('div', { class: 'table-wrap', style: { maxHeight: 'none' } }, table);
    infoBody.appendChild(wrap);
    infoBody.appendChild(h('div', { class: 'btn-row', style: { marginTop: '14px' } },
      h('a', { class: 'btn btn-primary', href: `#/demo?type=${currentType}` }, '🎬 查看该类型拆装顺序'),
      h('a', { class: 'btn btn-ghost', href: `#/force?type=${currentType}` }, '📊 受力着色'),
    ));
    void bracket;
  }

  typeSeg.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest('button[data-type]') as HTMLButtonElement | null;
    if (!btn) return;
    currentType = btn.dataset.type as BracketType;
    typeSeg.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b === btn));
    buildPreview();
  });
  stepsSel.addEventListener('change', () => {
    currentSteps = Number(stepsSel.value);
    buildPreview();
  });
  rotateChk.addEventListener('change', () => view?.setAutoRotate(rotateChk.checked));

  buildPreview();
  fpsTimer = window.setInterval(() => {
    (window as unknown as { __currentViewerFps?: number }).__currentViewerFps = view?.getFps();
  }, 700);

  return () => {
    destroyed = true;
    window.clearInterval(fpsTimer);
    view?.dispose();
    view = null;
  };
}
