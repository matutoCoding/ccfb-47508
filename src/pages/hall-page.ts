// 殿宇页：参数录入 + 全殿斗拱实例化总览
import type { Hall } from '../types';
import { appState } from '../core/state';
import { h, clear, toast } from '../ui/dom';
import { HallScene } from '../three/hall-scene';
import { buildBracketSpec, expandParts, TYPE_NAMES } from '../core/bracket';
import { navigate, type RouterQuery } from '../main';
import type { BracketType } from '../types';

export async function renderHallPage(root: HTMLElement, _query: RouterQuery) {
  clear(root);
  const hall = appState.hall!;
  const summary = appState.summary;

  const sidebar = h('div', { class: 'sidebar' });
  const viewport = h('div', { class: 'viewport' });
  root.append(sidebar, viewport);

  /* ---- 参数表单 ---- */
  const inputs: { key: keyof Hall; label: string; type: string }[] = [
    { key: 'name', label: '殿宇名称', type: 'text' },
    { key: 'dynasty', label: '朝代', type: 'text' },
    { key: 'bays', label: '面阔开间', type: 'number' },
    { key: 'rafters', label: '进深间数', type: 'number' },
    { key: 'doukouMm', label: '斗口(mm)', type: 'number' },
    { key: 'columnHeight', label: '檐柱高(斗口)', type: 'number' },
  ];
  const fieldEls = new Map<string, HTMLInputElement>();
  const formCard = h('div', { class: 'card' }, h('h3', { text: '殿宇参数（斗口制）' }));
  for (const f of inputs) {
    const input = h('input', { type: f.type, value: String(hall[f.key]) }) as HTMLInputElement;
    fieldEls.set(f.key, input);
    formCard.append(h('div', { class: 'row' }, h('label', { text: f.label }), input));
  }
  const bayInput = h('input', { value: hall.bayWidths.join(',') }) as HTMLInputElement;
  const rafterInput = h('input', { value: hall.rafterWidths.join(',') }) as HTMLInputElement;
  formCard.append(
    h('div', { class: 'row' }, h('label', { text: '各间面阔' }), bayInput),
    h('div', { class: 'muted', text: '斗口为单位，逗号分隔，数量须等于开间数' }),
    h('div', { class: 'row' }, h('label', { text: '各进深' }), rafterInput),
    h('div', { class: 'muted', text: '斗口为单位，逗号分隔，数量须等于进深间数' }),
  );

  const saveBtn = h('button', {
    text: '保存并重建斗拱',
    onclick: async () => {
      try {
        const next: Hall = { ...hall };
        for (const f of inputs) {
          const v = fieldEls.get(f.key)!.value.trim();
          if (f.type === 'number') (next[f.key] as number) = Number(v);
          else (next[f.key] as string) = v;
        }
        const bays = bayInput.value.split(',').map((s) => Number(s.trim()));
        const rafters = rafterInput.value.split(',').map((s) => Number(s.trim()));
        if (bays.length !== next.bays || bays.some((n) => !n || n <= 0)) throw new Error('面阔数组与开间数不符或含非法值');
        if (rafters.length !== next.rafters || rafters.some((n) => !n || n <= 0)) throw new Error('进深数组与间数不符或含非法值');
        next.bayWidths = bays;
        next.rafterWidths = rafters;
        await appState.saveHall(next);
        toast('殿宇参数已保存，斗拱已重新布点');
        renderHallPage(root, _query);
      } catch (e) {
        toast((e as Error).message);
      }
    },
  });
  formCard.append(h('div', { class: 'row' }, saveBtn));
  sidebar.append(formCard);

  /* ---- 统计 ---- */
  const partsPer = {
    zhutou: appState.cache('zhutou').parts.length,
    pingshen: appState.cache('pingshen').parts.length,
    jiao: appState.cache('jiao').parts.length,
  };
  const totalComponents =
    summary.zhutou * partsPer.zhutou + summary.pingshen * partsPer.pingshen + summary.jiao * partsPer.jiao;
  const statCard = h(
    'div',
    { class: 'card' },
    h('h3', { text: '斗拱布点统计' }),
    h(
      'div',
      { class: 'stat-grid' },
      h('div', { class: 'stat' }, h('b', { text: String(summary.total) }), h('span', { text: '总攒数' })),
      h('div', { class: 'stat' }, h('b', { text: String(summary.zhutou) }), h('span', { text: '柱头科' })),
      h('div', { class: 'stat' }, h('b', { text: String(summary.pingshen) }), h('span', { text: '平身科' })),
      h('div', { class: 'stat' }, h('b', { text: String(summary.jiao) }), h('span', { text: '角科' })),
      h('div', { class: 'stat' }, h('b', { text: `${partsPer.zhutou}/${partsPer.pingshen}/${partsPer.jiao}` }), h('span', { text: '每攒构件(柱/平/角)' })),
      h('div', { class: 'stat' }, h('b', { text: String(totalComponents) }), h('span', { text: '构件总数' })),
    ),
  );
  sidebar.append(statCard);

  /* ---- 性能与说明 ---- */
  const perfCard = h('div', { class: 'card' }, h('h3', { text: '渲染方式' }));
  const perfText = h('p', { class: 'muted', text: '全殿同类构件合并为 6 个 InstancedMesh（斗/拱/昂/升/枋/桁椀），旋转只走相机轨道，无逐构件矩阵更新。' });
  const drawText = h('p', { class: 'muted', text: '绘制调用统计中…' });
  perfCard.append(perfText, drawText);
  perfCard.append(
    h('button', {
      class: 'ghost small',
      text: '进入拆装演示 →',
      onclick: () => navigate('#/assembly'),
    }),
  );
  sidebar.append(perfCard);

  /* ---- 3D 总览 ---- */
  const partsByType = {} as Record<BracketType, ReturnType<typeof expandParts>>;
  (Object.keys(TYPE_NAMES) as BracketType[]).forEach((t) => {
    partsByType[t] = expandParts(buildBracketSpec(t));
  });
  const scene = new HallScene(viewport);
  scene.load(hall, appState.placements, partsByType);
  scene.setForceMode(false, null);
  scene.setLoadArrows(appState.placementIntensity());
  requestAnimationFrame(() => (drawText.textContent = `实际绘制调用：${scene.drawCalls} 次（含殿身与标签）`));
  scene.onPick = (placementId) => {
    const pl = appState.placements.find((p) => p.id === placementId);
    if (pl) navigate(`#/assembly?type=${pl.type}&code=${encodeURIComponent(pl.code)}`);
  };

  const info = h(
    'div',
    { class: 'overlay-info' },
    h('h4', { text: hall.name }),
    h('p', { text: `${hall.dynasty}代 · 面阔 ${hall.bays} 间 / 进深 ${hall.rafters} 间` }),
    h('p', { text: `斗口 ${hall.doukouMm}mm · 斗拱 ${summary.total} 攒` }),
    h('p', { class: 'muted', text: '点击任一斗拱可进入该攒拆装演示' }),
  );
  viewport.append(info);

  // 页面离开时释放 WebGL 资源
  const onLeave = () => {
    scene.dispose();
    window.removeEventListener('hashchange', onLeave);
  };
  window.addEventListener('hashchange', onLeave);
}
