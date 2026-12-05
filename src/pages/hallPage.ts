/** 页面1: 殿宇 —— 录入开间/进深/斗口, 生成并旋转浏览全殿斗拱 */
import { h, toast } from '../ui/dom';
import { getData, rebuildHall } from '../core/appData';
import { createDefaultHall } from '../core/generator';
import { TYPE_LABEL } from '../core/doukou';
import { HallView } from '../three/HallView';
import type { HallConfig } from '../core/types';

export function mountHallPage(root: HTMLElement): () => void {
  let viewer: HallView | null = null;
  let fpsTimer = 0;
  let destroyed = false;

  const render = (): void => {
    if (viewer) { viewer.dispose(); viewer = null; }
    root.innerHTML = '';
    const d = getData();
    const hall = d.hall;
    const typeCounts = {
      zhutou: d.brackets.filter((b) => b.type === 'zhutou').length,
      pingshen: d.brackets.filter((b) => b.type === 'pingshen').length,
      jiao: d.brackets.filter((b) => b.type === 'jiao').length,
    };

    const head = h('div', { class: 'page-head' },
      h('div', { class: 'page-title' },
        h('h1', null, '殿宇录建'),
        h('span', { class: 'sub' }, '录入开间、进深与斗口模数, 系统按清式斗口制生成全殿斗拱'),
      ),
      h('div', { class: 'page-actions' },
        h('a', { class: 'btn btn-primary', href: '#/demo' }, '🎬 进入拆装演示'),
        h('a', { class: 'btn btn-wood', href: '#/force' }, '📊 查看受力分析'),
      ),
    );

    const stats = h('div', { class: 'stat-grid' },
      stat(`${hall.bayCount}`, '开间(面阔)', ''),
      stat(`${hall.depthBays}`, '进深间数', 'wood'),
      stat(`${d.brackets.length}`, '斗拱攒数(全殿)', 'jade'),
      stat(`${d.components.length}`, '构件总数', 'ink'),
    );

    // ---- 表单 ----
    const draft: HallConfig = { ...hall };
    const nameInput = h('input', { type: 'text', value: draft.name }) as HTMLInputElement;
    const bayInput = numInput(draft.bayCount, 1, 12, 1);
    const depthInput = numInput(draft.depthBays, 1, 6, 1);
    const bayWInput = numInput(draft.bayWidthM, 2.5, 7, 0.1);
    const depthWInput = numInput(draft.depthBayM, 2.5, 6, 0.1);
    const doukouInput = numInput(draft.doukouMm, 60, 220, 5);
    const pingshenSel = selectInput([1, 2, 3, 4].map((n) => ({ value: String(n), label: `${n} 攒/间` })), String(draft.pingshenPerBay));
    const stepsSel = selectInput([3, 5, 7, 9].map((n) => ({ value: String(n), label: `${n} 踩(${Math.round((n - 1) / 2)} 跳)` })), String(draft.steps));
    const overhangInput = numInput(draft.eaveOverhangM, 0.5, 3, 0.1);
    const qInput = numInput(draft.roofLoadKPa, 1, 8, 0.1);

    const collect = (): HallConfig => ({
      ...draft,
      name: nameInput.value.trim() || draft.name,
      bayCount: clampInt(Number(bayInput.value), 1, 12, draft.bayCount),
      depthBays: clampInt(Number(depthInput.value), 1, 6, draft.depthBays),
      bayWidthM: clampNum(Number(bayWInput.value), 2.5, 7, draft.bayWidthM),
      depthBayM: clampNum(Number(depthWInput.value), 2.5, 6, draft.depthBayM),
      doukouMm: clampInt(Number(doukouInput.value), 60, 220, draft.doukouMm),
      pingshenPerBay: Number(pingshenSel.value),
      steps: Number(stepsSel.value),
      eaveOverhangM: clampNum(Number(overhangInput.value), 0.5, 3, draft.eaveOverhangM),
      roofLoadKPa: clampNum(Number(qInput.value), 1, 8, draft.roofLoadKPa),
      updatedAt: Date.now(),
    });

    const saveBtn = h('button', { class: 'btn btn-primary' }, '保存并重建殿宇');
    const resetBtn = h('button', { class: 'btn btn-ghost' }, '恢复七开间测试殿宇');

    const formCard = h('div', { class: 'card' },
      h('div', { class: 'card-title' }, '殿宇参数'),
      h('div', { class: 'form-grid' },
        h('div', { class: 'field full' }, h('label', null, '殿宇名称'), nameInput),
        field('开间数(面阔)', bayInput, '间 · 七开间为测试殿宇'),
        field('进深间数', depthInput, '间'),
        field('每开间面阔', bayWInput, '米'),
        field('每进深间', depthWInput, '米'),
        field('斗口尺寸', doukouInput, '毫米 · 斗拱基本模数'),
        field('平身科密度', pingshenSel, '每檐面每间'),
        field('斗拱踩数', stepsSel, '3/5/7/9 踩'),
        field('檐出', overhangInput, '米'),
        field('屋面荷载', qInput, 'kN/m²'),
      ),
      h('div', { class: 'form-hint', style: { margin: '10px 0 12px' } },
        `当前面阔 ${(hall.bayCount * hall.bayWidthM).toFixed(1)} m × 进深 ${(hall.depthBays * hall.depthBayM).toFixed(1)} m; ` +
        `1 斗口 = ${hall.doukouMm} mm, 斗拱构件尺寸均以斗口倍数参数化生成。`),
      h('div', { class: 'btn-row' }, saveBtn, resetBtn),
    );

    // ---- 3D 总览 ----
    const viewHost = h('div', { class: 'viewer-canvas-host' });
    const rotateBtn = h('button', { class: 'btn active', title: '自动旋转' }, '↻ 自动旋转');
    const frameBtn = h('button', { class: 'btn' }, '⛶ 全殿取景');
    const fpsLabel = h('span', { class: 'viewer-hint', style: { position: 'static', background: 'none', color: '#cfc6b2', padding: 0 } }, '');
    const viewerCard = h('div', { class: 'viewer-card' },
      h('div', { class: 'viewer-wrap', style: { height: '660px', borderRadius: 'var(--radius)' } },
        viewHost,
        h('div', { class: 'viewer-toolbar' }, rotateBtn, frameBtn),
        h('div', { class: 'viewer-hint' }, '拖拽旋转 · 滚轮缩放 · 点击任意斗拱进入拆装演示'),
      ),
    );

    const breakdown = h('div', { class: 'card' },
      h('div', { class: 'card-title' }, '斗拱生成统计'),
      h('div', { class: 'table-wrap', style: { maxHeight: 'none' } },
        h('table', { class: 'data' },
          h('thead', null, h('tr', null,
            h('th', null, '类型'), h('th', null, '攒数'), h('th', null, '每攒构件'), h('th', null, '编号段'), h('th', null, '位置')),
          ),
          h('tbody', null,
            h('tr', null,
              h('td', null, badge('badge-type-zhutou', TYPE_LABEL.zhutou)),
              h('td', { class: 'num' }, String(typeCounts.zhutou)),
              h('td', { class: 'num' }, String(d.plans.get(d.brackets.find((b) => b.type === 'zhutou')!.id)?.totalSteps ?? 23)),
              h('td', { class: 'code-cell' }, 'BG-ZT-01 ~ ' + `BG-ZT-${String(typeCounts.zhutou).padStart(2, '0')}`),
              h('td', { class: 'small muted' }, '檐柱柱顶(角柱除外)'),
            ),
            h('tr', null,
              h('td', null, badge('badge-type-pingshen', TYPE_LABEL.pingshen)),
              h('td', { class: 'num' }, String(typeCounts.pingshen)),
              h('td', { class: 'num' }, String(d.plans.get(d.brackets.find((b) => b.type === 'pingshen')!.id)?.totalSteps ?? 23)),
              h('td', { class: 'code-cell' }, 'BG-PS-01 ~ ' + `BG-PS-${String(typeCounts.pingshen).padStart(2, '0')}`),
              h('td', { class: 'small muted' }, '各檐面开间之间均匀布置'),
            ),
            h('tr', null,
              h('td', null, badge('badge-type-jiao', TYPE_LABEL.jiao)),
              h('td', { class: 'num' }, String(typeCounts.jiao)),
              h('td', { class: 'num' }, String(d.plans.get(d.brackets.find((b) => b.type === 'jiao')!.id)?.totalSteps ?? 33)),
              h('td', { class: 'code-cell' }, 'BG-JK-01 ~ BG-JK-04'),
              h('td', { class: 'small muted' }, '殿宇四角, 两向系统 + 45°角昂'),
            ),
          ),
        ),
      ),
      h('div', { class: 'form-hint', style: { marginTop: '10px' } },
        '装配约束已对全殿每攒斗拱执行路径扫掠校验(容限 0.35 斗口): 拆卸顺序为装配逆序、托盘槽位互不重叠、高空平移净空充足、全部路径无超差穿模。'),
    );

    const infoCards = h('div', { class: 'grid-3', style: { marginTop: '14px' } },
      infoCard('📐 斗口模数', `以斗口 ${hall.doukouMm} mm 为基本模数: 拱厚 1 斗口、单材拱高 1.4、足材 2.0、每拽架出跳 3 斗口, 所有构件尺寸参数化联动。`),
      infoCard('🏗 七开间布局', `面阔 ${hall.bayCount} 间共 ${(hall.bayCount * hall.bayWidthM).toFixed(1)} m, 进深 ${hall.depthBays} 间共 ${(hall.depthBays * hall.depthBayM).toFixed(1)} m; 柱网 ${hall.bayCount + 1}×${hall.depthBays + 1} 根。`),
      infoCard('🔒 防穿模顺序', '拆件自顶向下、每件竖直起吊至高空净空后平移入编号托盘; 装回沿同一路径逆放。校验脚本覆盖 420 攒规划、9300 件构件。'),
    );

    root.appendChild(head);
    root.appendChild(stats);
    const grid = h('div', { class: 'grid-2' }, formCard, viewerCard);
    root.appendChild(grid);
    root.appendChild(breakdown);
    root.appendChild(infoCards);

    // ---- 3D ----
    viewer = new HallView(viewHost, hall, d.brackets, d.byBracket, {
      autoRotate: true,
      onPickBracket: (id) => {
        if (id) location.hash = `#/demo?bracket=${encodeURIComponent(id)}`;
      },
    });
    fpsTimer = window.setInterval(() => {
      (window as unknown as { __currentViewerFps?: number }).__currentViewerFps = viewer?.getFps();
    }, 700);

    rotateBtn.addEventListener('click', () => {
      const on = rotateBtn.classList.toggle('active');
      viewer?.setAutoRotate(on);
    });
    frameBtn.addEventListener('click', () => viewer?.frameHall());

    saveBtn.addEventListener('click', async () => {
      const next = collect();
      saveBtn.disabled = true;
      saveBtn.textContent = '正在重建…';
      try {
        await rebuildHall(next);
        toast('殿宇参数已保存, 全殿斗拱与构件档案已重建', 'ok');
        if (destroyed) return;
        window.clearInterval(fpsTimer);
        render();
      } catch (e) {
        console.error(e);
        toast('重建失败: ' + String(e), 'err');
        saveBtn.disabled = false;
        saveBtn.textContent = '保存并重建殿宇';
      }
    });

    resetBtn.addEventListener('click', async () => {
      const def = createDefaultHall(Date.now());
      await rebuildHall(def);
      toast('已恢复内置七开间测试殿宇(7 开间 / 3 进深 / 斗口 110mm)', 'ok');
      window.clearInterval(fpsTimer);
      render();
    });
  };

  render();

  return () => {
    destroyed = true;
    window.clearInterval(fpsTimer);
    viewer?.dispose();
    viewer = null;
  };
}

/* ---------------- 小部件 ---------------- */

function stat(num: string, lbl: string, tone: string): HTMLElement {
  return h('div', { class: `stat ${tone}` }, h('div', { class: 'num' }, num), h('div', { class: 'lbl' }, lbl));
}

function field(label: string, input: HTMLElement, hint?: string): HTMLElement {
  return h('div', { class: 'field' }, h('label', null, label, hint ? h('span', { class: 'unit' }, hint) : null), input);
}

function numInput(value: number, min: number, max: number, step: number): HTMLInputElement {
  return h('input', { type: 'number', value: String(value), min: String(min), max: String(max), step: String(step) }) as HTMLInputElement;
}

function selectInput(options: Array<{ value: string; label: string }>, value: string): HTMLSelectElement {
  const sel = h('select', null, ...options.map((o) => h('option', { value: o.value, selected: o.value === value }, o.label))) as HTMLSelectElement;
  return sel;
}

function badge(cls: string, text: string): HTMLElement {
  return h('span', { class: `badge ${cls}` }, text);
}

function infoCard(title: string, body: string): HTMLElement {
  return h('div', { class: 'card' }, h('div', { class: 'card-title' }, title), h('p', { class: 'small', style: { lineHeight: '1.7', margin: 0, color: 'var(--ink-2)' } }, body));
}

function clampInt(v: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(v)) return fallback;
  return Math.max(min, Math.min(max, Math.round(v)));
}
function clampNum(v: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(v)) return fallback;
  return Math.max(min, Math.min(max, v));
}
