// 拆装演示页：逐步拆/装动画 + 顺序时间线 + 扫掠穿模检测报告
import { h, clear, toast } from '../ui/dom';
import { BracketScene } from '../three/bracket-scene';
import { appState } from '../core/state';
import { KIND_NAMES, TYPE_NAMES } from '../core/bracket';
import type { BracketType } from '../types';
import { navigate, type RouterQuery } from '../main';

const TYPES: BracketType[] = ['zhutou', 'pingshen', 'jiao'];

export async function renderAssemblyPage(root: HTMLElement, query: RouterQuery) {
  clear(root);
  const type = (TYPES.includes(query.type as BracketType) ? query.type : 'pingshen') as BracketType;
  const cache = appState.cache(type);
  const n = cache.steps.length;

  const sidebar = h('div', { class: 'sidebar' });
  const viewport = h('div', { class: 'viewport' });
  root.append(sidebar, viewport);

  /* ---- 控制卡 ---- */
  let mode: 'disasm' | 'asm' = 'disasm' as 'disasm' | 'asm';
  let current = 0; // 当前已完成步数（拆卸口径）
  let playing = false;
  let raf = 0;

  const modeLabel = h('span', { class: 'pill', text: '拆卸模式（自顶向下）' });
  const stepTitle = h('div', { style: 'font-weight:600; margin:6px 0; min-height:20px' });
  const range = h('input', { type: 'range', min: '0', max: String(n), value: '0', step: '1' }) as HTMLInputElement;
  const stepEls: HTMLElement[] = [];

  const scene = new BracketScene(viewport);
  scene.load(cache.parts, cache.steps, type);

  function applyView() {
    // 拆卸模式 progress 与 current 同向；装配模式反向
    const progress = mode === 'disasm' ? current / n : 1 - current / n;
    scene.setProgress(progress);
    range.value = String(current);
    const step = cache.steps[Math.min(current, n - 1)];
    stepTitle.textContent = current === 0
      ? (mode === 'disasm' ? '初始装配状态' : '全部拆完，待装配')
      : `${mode === 'disasm' ? '拆卸' : '装配'}第 ${current} / ${n} 步：${cache.parts.find((p) => p.localId === step.partLocalId)?.label ?? ''}`;
    stepEls.forEach((el, i) => {
      el.classList.toggle('current', i === current - 1);
      el.classList.toggle('done', i < current - 1);
    });
  }

  function stopPlay() {
    playing = false;
    cancelAnimationFrame(raf);
    playBtn.textContent = '▶ 播放';
  }

  function play() {
    if (playing) {
      stopPlay();
      return;
    }
    playing = true;
    playBtn.textContent = '⏸ 暂停';
    const dir = mode === 'disasm' ? 1 : -1;
    if ((dir === 1 && current === n) || (dir === -1 && current === 0)) current = dir === 1 ? 0 : n;
    let last = performance.now();
    const tick = (now: number) => {
      if (!playing) return;
      if (now - last > 650) {
        last = now;
        current += dir;
        if (current < 0) current = 0;
        if (current > n) current = n;
        applyView();
        if (current === n || current === 0) {
          stopPlay();
          toast(mode === 'disasm' ? '拆卸完成' : '装配完成');
          return;
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
  }

  const playBtn = h('button', { text: '▶ 播放', onclick: play });
  const controlCard = h('div', { class: 'card' },
    h('h3', { text: '拆装控制' }),
    h('div', { class: 'row' },
      h('label', { text: '斗拱类型' }),
      h('select', { onchange: (e) => { stopPlay(); navigate(`#/assembly?type=${(e.target as HTMLSelectElement).value}`); } },
        ...TYPES.map((t) => h('option', { value: t, ...(t === type ? { selected: true } : {}), text: TYPE_NAMES[t] })))),
    h('div', { class: 'row' }, modeLabel),
    h('div', { class: 'row' },
      h('button', { class: mode === 'disasm' ? 'small' : 'small ghost', text: '拆卸', onclick: () => { stopPlay(); mode = 'disasm'; modeLabel.textContent = '拆卸模式（自顶向下）'; applyView(); } }),
      h('button', { class: mode === 'asm' ? 'small' : 'small ghost', text: '装配', onclick: () => { stopPlay(); mode = 'asm'; modeLabel.textContent = '装配模式（自底向上）'; applyView(); } })),
    h('div', { class: 'row' },
      h('button', { class: 'small ghost', text: '上一步', onclick: () => { stopPlay(); current = Math.max(0, current - 1); applyView(); } }),
      playBtn,
      h('button', { class: 'small ghost', text: '下一步', onclick: () => { stopPlay(); current = Math.min(n, current + 1); applyView(); } }),
      h('button', { class: 'small ghost', text: '复位', onclick: () => { stopPlay(); current = 0; applyView(); } })),
    h('div', { class: 'range-row' }, h('span', { class: 'muted', text: '0' }), range, h('span', { class: 'muted', text: String(n) })),
    stepTitle,
  );
  range.addEventListener('input', () => {
    stopPlay();
    current = Number(range.value);
    applyView();
  });
  sidebar.append(controlCard);

  /* ---- 顺序时间线（可查） ---- */
  const timeline = h('div', { class: 'timeline' });
  cache.steps.forEach((s, i) => {
    const part = cache.parts.find((p) => p.localId === s.partLocalId)!;
    const el = h('div', {
      class: 'step',
      onclick: () => { stopPlay(); current = i + 1; applyView(); scene.select(s.partLocalId); },
    }, h('div', { text: `${i + 1}. ${s.label}` }), h('div', { class: 'muted', text: `${KIND_NAMES[part.kind]} · 垂直起吊后沿${part.exitDir[0] !== 0 ? '面阔' : '进深'}方向水平移出` }));
    stepEls.push(el);
    timeline.append(el);
  });
  sidebar.append(h('div', { class: 'card' }, h('h3', { text: '拆装顺序（点击跳转）' }), timeline));

  /* ---- 穿模检测报告 ---- */
  const bad = cache.collisions.filter((c) => c.collided);
  const minClear = Math.min(...cache.collisions.map((c) => c.clearance));
  const reportCard = h('div', { class: 'card' },
    h('h3', { text: '扫掠穿模检测' }),
    h('div', { class: 'row' },
      h('span', { class: `tag ${bad.length ? 'fail' : 'ok'}`, text: bad.length ? `发现 ${bad.length} 处穿模` : '全部步骤无穿模' }),
      h('span', { class: 'muted', text: `路径最小净距 ${minClear.toFixed(2)} 斗口` })),
    h('p', { class: 'muted', text: '对每步“安装位→垂直起吊→水平移出”折线路径采样 33 个 AABB，与所有未拆静止件求交。' }),
  );
  const reportTable = h('table', {},
    h('thead', {}, h('tr', {}, ...['步', '构件', '结果', '净距'].map((t) => h('th', { text: t })))));
  const tb = h('tbody', {});
  cache.collisions.forEach((c) => {
    tb.append(h('tr', { class: 'clickable', onclick: () => { current = c.step + 1; stopPlay(); applyView(); } },
      h('td', { text: String(c.step + 1) }),
      h('td', { text: c.partCode }),
      h('td', {}, h('span', { class: `tag ${c.collided ? 'fail' : 'ok'}`, text: c.collided ? `穿${c.against}` : '通过' })),
      h('td', { text: c.clearance.toFixed(2) })));
  });
  reportTable.append(tb);
  const wrap = h('div', { style: 'max-height:240px; overflow:auto' }, reportTable);
  reportCard.append(wrap);
  sidebar.append(reportCard);

  /* ---- 视口信息 ---- */
  viewport.append(
    h('div', { class: 'overlay-info' },
      h('h4', { text: `${TYPE_NAMES[type]} · 拆装动画` }),
      h('p', { class: 'muted', text: '每步先垂直起吊越过正交构件，再沿构件轴向水平移出；装配为逆序回放，路径相同、方向相反。' }),
      h('p', { class: 'muted', text: `共 ${n} 个构件 / ${n} 步，穿模检测 ${bad.length ? '未通过' : '通过'}` })),
  );

  applyView();

  const onLeave = () => {
    stopPlay();
    scene.dispose();
    window.removeEventListener('hashchange', onLeave);
  };
  window.addEventListener('hashchange', onLeave);
}
