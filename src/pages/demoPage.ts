/** 页面4: 拆装演示 —— 选攒、逐步拆/装动画、顺序清单、约束校验、榫卯放大、构件详情 */
import { h, openModal, toast } from '../ui/dom';
import { getData } from '../core/appData';
import { KIND_LABEL, TYPE_LABEL } from '../core/doukou';
import { BracketView } from '../three/BracketView';
import { JointView } from '../three/JointView';
import type { ComponentSpec, PartMotion } from '../core/types';

export function mountDemoPage(root: HTMLElement, params: URLSearchParams): () => void {
  const d = getData();
  root.innerHTML = '';

  /* ---------- 选择初始斗拱 ---------- */
  const initialBracketId = params.get('bracket') ?? undefined;
  const initialType = params.get('type') as Parameters<typeof pickBracket>[0] | null;
  let bracketId: string;
  if (initialBracketId && d.bracketById.has(initialBracketId)) {
    bracketId = initialBracketId;
  } else if (initialType) {
    bracketId = pickBracket(initialType).id;
  } else {
    const frontCenter = d.brackets.find((b) => b.type === 'zhutou' && b.side === 'front' && b.gridI === 3);
    bracketId = (frontCenter ?? d.brackets.find((b) => b.type === 'zhutou') ?? d.brackets[0]).id;
  }

  /* ---------- 顶栏 ---------- */
  const bracketSelect = h('select', { id: 'bracket-select', style: { minWidth: '300px', maxWidth: '46vw' } }) as HTMLSelectElement;
  for (const type of ['zhutou', 'pingshen', 'jiao'] as const) {
    const group = h('optgroup', { label: TYPE_LABEL[type] });
    for (const b of d.brackets.filter((x) => x.type === type)) {
      group.appendChild(h('option', { value: b.id, selected: b.id === bracketId }, `${b.code} · ${b.location}`));
    }
    bracketSelect.appendChild(group);
  }

  const jointBtn = h('button', { class: 'btn btn-primary btn-sm' }, '🔍 榫卯节点放大');
  const labelBtn = h('button', { class: 'btn btn-sm active' }, '🏷 编号标签');
  const pathBtn = h('button', { class: 'btn btn-sm' }, '〰 路径线');
  const rotateBtn = h('button', { class: 'btn btn-sm' }, '↻ 旋转');
  const focusBtn = h('button', { class: 'btn btn-sm' }, '🎯 聚焦构件');
  const trayBtn = h('button', { class: 'btn btn-sm' }, '📦 托盘全景');
  const resetBtn = h('button', { class: 'btn btn-sm' }, '⟲ 复位视角');

  const toolbar = h('div', { class: 'viewer-toolbar', style: { position: 'relative', left: 0, top: 0, padding: '10px 10px 0', maxWidth: 'none' } },
    bracketSelect, jointBtn, labelBtn, pathBtn, rotateBtn, focusBtn, trayBtn, resetBtn,
  );

  const viewHost = h('div', { class: 'viewer-canvas-host' });
  const viewerWrap = h('div', { class: 'viewer-wrap', style: { position: 'relative', height: '100%', minHeight: '420px', borderRadius: 0 } }, viewHost);

  /* ---------- 播放控制条 ---------- */
  const toStartBtn = h('button', { class: 'btn btn-icon', title: '全部装回(回到装配态)' }, '⏮');
  const prevBtn = h('button', { class: 'btn btn-icon', title: '上一步(装回一件)' }, '◀');
  const playBtn = h('button', { class: 'btn btn-primary', style: { minWidth: '92px' } }, '▶ 播放');
  const nextBtn = h('button', { class: 'btn btn-icon', title: '下一步(拆一件)' }, '▶');
  const toEndBtn = h('button', { class: 'btn btn-icon', title: '全部拆开' }, '⏭');
  const speedSel = h('select', { style: { width: '86px' } },
    h('option', { value: '0.5' }, '0.5×'),
    h('option', { value: '1', selected: 'selected' }, '1×'),
    h('option', { value: '2' }, '2×'),
    h('option', { value: '4' }, '4×'),
  ) as HTMLSelectElement;
  const scrub = h('input', { type: 'range', min: '0', max: '1', value: '0' }) as HTMLInputElement;
  const readout = h('span', { class: 'step-readout' }, '已拆 0 / 0');

  const controlsBar = h('div', { class: 'demo-controls' },
    h('div', { class: 'btn-row', style: { justifyContent: 'center' } },
      toStartBtn, prevBtn, playBtn, nextBtn, toEndBtn,
      speedSel,
    ),
    h('div', { class: 'scrub-row' }, scrub, readout),
  );

  const viewCard = h('div', { class: 'card demo-viewport-card' }, toolbar, viewerWrap, controlsBar);

  /* ---------- 右侧面板 ---------- */
  const seqList = h('div', { class: 'sequence-list' });
  const seqCount = h('span', { class: 'badge badge-ok' }, '');
  const seqCard = h('div', { class: 'card sequence-card' },
    h('div', { class: 'card-title' }, '拆装顺序清单', seqCount, h('span', { class: 'spacer' }),
      h('span', { class: 'small muted' }, '点击任意步骤可跳转并选中')),
    seqList,
  );

  const detailBody = h('div', null);
  const detailCard = h('div', { class: 'card detail-card' },
    h('div', { class: 'card-title' }, '构件档案'),
    detailBody,
  );

  const checkBody = h('div', { class: 'check-list' });
  const checkCard = h('div', { class: 'card detail-card' },
    h('div', { class: 'card-title' }, '装配约束校验'),
    checkBody,
  );

  const side = h('div', { class: 'demo-side' }, seqCard, detailCard, checkCard);
  const layout = h('div', { class: 'demo-layout' }, viewCard, side);
  root.appendChild(h('div', { class: 'page-head' },
    h('div', { class: 'page-title' },
      h('h1', null, '拆装演示'),
      h('span', { class: 'sub' }, '自顶向下逐件拆卸 · 沿无穿模路径入编号托盘 · 装回按逆序回放'),
    ),
  ));
  root.appendChild(layout);

  /* ---------- 控制器状态 ---------- */
  let view: BracketView | null = null;
  let fpsTimer = 0;
  let playToken = 0;
  let playing = false;
  let speed = 1;
  let selectedId: string | null = null;
  let jointModal: ReturnType<typeof openModal> | null = null;
  let jointView: JointView | null = null;
  let destroyed = false;

  function currentPlan() {
    return d.plans.get(bracketId)!;
  }
  function currentComps(): ComponentSpec[] {
    return d.byBracket.get(bracketId) ?? [];
  }
  function currentBracket() {
    return d.bracketById.get(bracketId)!;
  }

  function renderChecks(): void {
    const plan = currentPlan();
    checkBody.innerHTML = '';
    for (const c of plan.checks) {
      checkBody.appendChild(h('div', { class: 'check-row' },
        h('span', { class: `check-icon ${c.ok ? 'ok' : 'fail'}` }, c.ok ? '✓' : '✕'),
        h('div', null,
          h('div', { style: { fontWeight: 700, fontSize: '12.5px' } }, c.name),
          h('div', { class: 'check-detail' }, c.detail),
        ),
      ));
    }
    seqCount.textContent = plan.ok ? `约束通过 · ${plan.totalSteps} 步` : `存在 ${plan.collisions.length} 处问题`;
    seqCount.className = `badge ${plan.ok ? 'badge-ok' : 'badge-bad'}`;
  }

  function renderSequence(): void {
    const plan = currentPlan();
    seqList.innerHTML = '';
    scrub.max = String(plan.totalSteps);
    for (const m of plan.motions) {
      const item = h('div', {
        class: 'seq-item',
        dataset: { id: m.componentId, index: String(m.removeIndex) },
        onClick: () => {
          stopPlay();
          view?.jumpTo(m.removeIndex + 1);
          syncUI();
          selectPart(m.componentId, false);
        },
      },
        h('span', { class: 'seq-no' }, String(m.removeIndex + 1)),
        h('div', { style: { minWidth: 0 } },
          h('div', { class: 'seq-code' }, m.code),
          h('div', { class: 'seq-name' }, m.name),
        ),
        h('div', { style: { textAlign: 'right' } },
          h('div', { class: 'seq-slot' }, `槽 ${String.fromCharCode(65 + m.slot.row)}${m.slot.col + 1}`),
          h('div', { class: 'seq-status muted', dataset: { status: '1' } }, '在位'),
        ),
      );
      seqList.appendChild(item);
    }
  }

  function syncUI(): void {
    if (!view) return;
    const k = view.step;
    const N = currentPlan().totalSteps;
    scrub.value = String(k);
    readout.textContent = `已拆 ${k} / ${N}`;
    toStartBtn.disabled = k === 0;
    prevBtn.disabled = k === 0;
    nextBtn.disabled = k === N;
    toEndBtn.disabled = k === N;
    playBtn.textContent = playing ? '⏸ 暂停' : '▶ 播放';
    const items = seqList.querySelectorAll('.seq-item');
    items.forEach((it) => {
      const idx = Number((it as HTMLElement).dataset.index);
      it.classList.toggle('done', idx < k);
      it.classList.toggle('current', idx === k - 1 && k > 0);
      const st = (it as HTMLElement).querySelector('[data-status]');
      if (st) st.textContent = idx < k ? '已入槽' : '在位';
    });
    // 自动滚动到当前项
    const cur = seqList.querySelector('.seq-item.current') as HTMLElement | null;
    if (cur && !seqList.matches(':hover')) cur.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    (window as unknown as { __currentViewerFps?: number }).__currentViewerFps = view.getFps();
  }

  function renderDetail(partId: string | null): void {
    detailBody.innerHTML = '';
    if (!partId) {
      detailBody.appendChild(h('p', { class: 'small muted', style: { margin: 0, lineHeight: 1.8 } },
        '点击 3D 构件或左侧步骤查看档案。播放时当前拆卸构件会高亮为琥珀色。'));
      return;
    }
    const c = currentComps().find((x) => x.id === partId);
    if (!c) return;
    selectedId = partId;
    const paramRows = Object.entries(c.params).flatMap(([k, v]) => [h('dt', null, k), h('dd', { class: 'num' }, String(v))]);
    const jointText = c.joint ? c.joint.label : '本构件为层级承托件, 以榫头/座接与相邻构件咬合';
    detailBody.appendChild(h('div', { class: 'btn-row', style: { marginBottom: '10px' } },
      h('span', { class: `badge badge-k-${c.kind}` }, KIND_LABEL[c.kind]),
      h('span', { class: 'badge badge-type-' + currentBracket().type }, currentBracket().typeName),
      h('span', { class: 'code-cell' }, c.code),
    ));
    detailBody.appendChild(h('h4', { style: { margin: '0 0 8px', fontSize: '15px' } }, c.name));
    const kv = h('dl', { class: 'detail-kv' },
      h('dt', null, '所属斗拱'), h('dd', null, `${currentBracket().code} · ${currentBracket().location}`),
      h('dt', null, '子型'), h('dd', null, c.subtype),
      h('dt', null, '层位'), h('dd', { class: 'num' }, `第 ${c.tier} 层`),
      h('dt', null, '包围尺寸'), h('dd', { class: 'num' }, `${c.size.x.toFixed(1)} × ${c.size.y.toFixed(1)} × ${c.size.z.toFixed(1)} 斗口`),
      h('dt', null, '毫米'), h('dd', { class: 'num' }, `${Math.round(c.size.x * d.hall.doukouMm)} × ${Math.round(c.size.y * d.hall.doukouMm)} × ${Math.round(c.size.z * d.hall.doukouMm)} mm`),
      ...paramRows,
      h('dt', null, '榫卯节点'), h('dd', null, jointText),
    );
    detailBody.appendChild(kv);
    detailBody.appendChild(h('div', { class: 'btn-row', style: { marginTop: '12px' } },
      h('button', { class: 'btn btn-primary btn-sm', onClick: () => openJointFor(c) }, '🔍 放大榫卯咬合'),
      h('button', {
        class: 'btn btn-wood btn-sm',
        onClick: () => { location.hash = `#/archive?component=${encodeURIComponent(c.id)}`; },
      }, '📝 登记残损'),
      h('button', { class: 'btn btn-ghost btn-sm', onClick: () => view?.focusPart(c.id) }, '🎯 镜头聚焦'),
    ));
  }

  function selectPart(partId: string | null, focus = true): void {
    view?.setHighlight(partId);
    renderDetail(partId);
    if (partId && focus) view?.focusPart(partId);
  }

  /* ---------- 榫卯弹窗 ---------- */
  function openJointFor(c: ComponentSpec | null): void {
    if (jointModal) { jointModal.close(); jointModal = null; }
    const title = c?.joint?.label ?? '拱端榫 — 十八斗卯口';
    const slider = h('input', { type: 'range', min: '0', max: '1', step: '0.01', value: '0' }) as HTMLInputElement;
    const valLabel = h('span', { class: 'joint-readout' }, '咬合 100%');
    const autoChk = h('input', { type: 'checkbox' }) as HTMLInputElement;
    const host = h('div', { class: 'joint-viewer' });
    const panel = h('div', { class: 'joint-panel' },
      h('div', { class: 'card', style: { boxShadow: 'none', border: '1px solid var(--line)' } },
        h('div', { class: 'card-title' }, '节点构造'),
        h('p', { class: 'small', style: { lineHeight: 1.8, margin: 0, color: 'var(--ink-2)' } },
          '放大展示「拱端榫头」与「十八斗底卯口」的咬合关系: 榫头自拱顶伸出, 插入斗底凿出的卯口; 拖动滑块可沿榫轴拔开, 观察榫、卯、斗耳与拱身的配合。'),
      ),
      h('div', { class: 'card', style: { boxShadow: 'none', border: '1px solid var(--line)' } },
        h('div', { class: 'card-title' }, '咬合分解'),
        h('div', { class: 'joint-slider-row' }, slider, valLabel),
        h('label', { class: 'btn btn-sm', style: { cursor: 'pointer', marginTop: '8px' } }, autoChk, ' 节点自动旋转'),
        h('button', { class: 'btn btn-ghost btn-sm', style: { marginTop: '8px' }, onClick: () => jointView?.resetView() }, '复位镜头'),
      ),
      h('div', { class: 'card', style: { boxShadow: 'none', border: '1px solid var(--line)' } },
        h('div', { class: 'card-title' }, '当前节点'),
        h('div', { class: 'small', style: { lineHeight: 1.7, color: 'var(--ink-2)' } }, title),
        c ? h('div', { class: 'code-cell', style: { marginTop: '6px' } }, c.code) : null,
      ),
    );
    const content = h('div', { class: 'joint-layout' }, host, panel);
    jointModal = openModal('榫卯节点放大 · ' + title, content, {
      width: '1060px',
      onClose: () => { jointView?.dispose(); jointView = null; jointModal = null; },
    });
    jointModal.overlay.classList.add('joint-modal');
    jointView = new JointView(host, title);
    slider.addEventListener('input', () => {
      const p = Number(slider.value);
      jointView?.setExplode(p);
      valLabel.textContent = p < 0.02 ? '咬合 100%' : `拔开 ${Math.round(p * 100)}%`;
    });
    autoChk.addEventListener('change', () => jointView?.setAutoRotate(autoChk.checked));
  }

  /* ---------- 装载一攒 ---------- */
  function loadBracket(id: string): void {
    stopPlay();
    if (view) { view.dispose(); view = null; }
    bracketId = id;
    const b = currentBracket();
    const comps = currentComps();
    const plan = currentPlan();
    selectedId = null;
    renderSequence();
    renderChecks();
    renderDetail(null);
    view = new BracketView(viewHost, b, comps, plan, {
      showTray: true,
      showLabels: labelBtn.classList.contains('active'),
      showPaths: pathBtn.classList.contains('active'),
      autoRotate: rotateBtn.classList.contains('active'),
      onPick: (pid) => {
        if (pid) selectPart(pid, false);
        else renderDetail(selectedId);
      },
    });
    view.jumpTo(0);
    syncUI();
    window.clearInterval(fpsTimer);
    fpsTimer = window.setInterval(syncUI, 600);
    // 初始取景斗拱本体
    setTimeout(() => view?.frameInstalled(), 80);
  }

  /* ---------- 播放/步进 ---------- */
  function stopPlay(): void {
    playToken += 1;
    playing = false;
  }

  async function runStep(dir: 1 | -1): Promise<void> {
    if (!view) return;
    stopPlay();
    await view.playStep(dir, Math.round(850 / speed));
    syncUI();
    const k = view.step;
    const plan = currentPlan();
    const m: PartMotion | undefined = dir === 1 ? plan.motions[k - 1] : plan.motions[k];
    if (m) renderDetail(m.componentId);
  }

  async function playAll(): Promise<void> {
    if (!view) return;
    if (playing) { stopPlay(); syncUI(); return; }
    if (view.step >= currentPlan().totalSteps) view.jumpTo(0);
    const token = ++playToken;
    playing = true;
    syncUI();
    while (token === playToken && view && view.step < currentPlan().totalSteps) {
      await view.playStep(1, Math.round(900 / speed));
      if (token !== playToken) break;
      syncUI();
      const k = view.step;
      const m = currentPlan().motions[k - 1];
      if (m) renderDetail(m.componentId);
    }
    playing = false;
    syncUI();
  }

  /* ---------- 事件绑定 ---------- */
  bracketSelect.addEventListener('change', () => loadBracket(bracketSelect.value));
  playBtn.addEventListener('click', () => void playAll());
  nextBtn.addEventListener('click', () => void runStep(1));
  prevBtn.addEventListener('click', () => void runStep(-1));
  toStartBtn.addEventListener('click', () => { stopPlay(); view?.jumpTo(0); syncUI(); renderDetail(null); });
  toEndBtn.addEventListener('click', async () => {
    stopPlay();
    const target = currentPlan().totalSteps;
    // 快速连续播放到末尾
    const token = ++playToken;
    playing = true; syncUI();
    while (token === playToken && view && view.step < target) {
      await view.playStep(1, Math.max(160, Math.round(300 / speed)));
      if (token !== playToken) break;
      syncUI();
    }
    playing = false; syncUI();
  });
  scrub.addEventListener('input', () => {
    stopPlay();
    view?.jumpTo(Number(scrub.value));
    syncUI();
    const k = view?.step ?? 0;
    const m = k > 0 ? currentPlan().motions[k - 1] : null;
    if (m) renderDetail(m.componentId);
  });
  speedSel.addEventListener('change', () => { speed = Number(speedSel.value); });
  labelBtn.addEventListener('click', () => {
    const on = labelBtn.classList.toggle('active');
    view?.setLabelsVisible(on);
  });
  pathBtn.addEventListener('click', () => {
    const on = pathBtn.classList.toggle('active');
    view?.setPathsVisible(on);
  });
  rotateBtn.addEventListener('click', () => {
    const on = rotateBtn.classList.toggle('active');
    view?.setAutoRotate(on);
  });
  focusBtn.addEventListener('click', () => {
    const id = selectedId ?? (view?.step ? currentPlan().motions[Math.min(view.step - 1, currentPlan().totalSteps - 1)].componentId : null);
    if (id) selectPart(id, true);
    else view?.frameInstalled();
  });
  trayBtn.addEventListener('click', () => view?.frameAll());
  resetBtn.addEventListener('click', () => view?.resetView());
  jointBtn.addEventListener('click', () => openJointFor(selectedId ? currentComps().find((c) => c.id === selectedId) ?? null : null));

  const onKey = (e: KeyboardEvent): void => {
    const t = e.target as HTMLElement;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA')) return;
    if (e.code === 'Space') { e.preventDefault(); void playAll(); }
    else if (e.code === 'ArrowRight') { e.preventDefault(); void runStep(1); }
    else if (e.code === 'ArrowLeft') { e.preventDefault(); void runStep(-1); }
  };
  window.addEventListener('keydown', onKey);

  loadBracket(bracketId);

  return () => {
    destroyed = true;
    playToken += 1;
    window.clearInterval(fpsTimer);
    window.removeEventListener('keydown', onKey);
    if (jointModal) jointModal.close();
    jointView?.dispose();
    view?.dispose();
    view = null;
    void destroyed;
  };
}

function pickBracket(type: 'zhutou' | 'pingshen' | 'jiao'): { id: string } {
  const d = getData();
  return d.brackets.find((b) => b.type === type) ?? d.brackets[0];
}

// 避免未使用告警(PartMotion 类型在内部使用)
export type { PartMotion };
