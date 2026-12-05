/** 页面3: 构件 —— 斗/拱/昂/升 参数化建模实验室 + 全殿构件目录 */
import * as THREE from 'three';
import { h, toast } from '../ui/dom';
import { getData } from '../core/appData';
import { KIND_LABEL } from '../core/doukou';
import { Viewer } from '../three/Viewer';
import { getComponentGeometry, makeWoodMaterial } from '../three/geometry';
import type { ComponentKind, ComponentSpec } from '../core/types';

interface CatalogRow {
  kind: ComponentKind;
  subtype: string;
  count: number;
  L: number;
  H: number;
  W: number;
  exampleCode: string;
  bracketType: string;
}

export function mountComponentsPage(root: HTMLElement): () => void {
  const d = getData();
  const K = d.hall.doukouMm;

  // ---- 目录聚合 ----
  const agg = new Map<string, CatalogRow>();
  for (const c of d.components) {
    const key = `${c.kind}|${c.subtype}`;
    const row = agg.get(key);
    if (row) row.count += 1;
    else agg.set(key, {
      kind: c.kind, subtype: c.subtype, count: 1,
      L: c.size.x, H: c.size.y, W: c.size.z,
      exampleCode: c.code,
      bracketType: d.bracketById.get(c.bracketId)?.typeName ?? '',
    });
  }
  const kindOrder: ComponentKind[] = ['dou', 'gong', 'ang', 'sheng'];
  const rows = [...agg.values()].sort((a, b) => kindOrder.indexOf(a.kind) - kindOrder.indexOf(b.kind) || b.count - a.count);
  const subtypesOf = (kind: ComponentKind): string[] => rows.filter((r) => r.kind === kind).map((r) => r.subtype);
  const defaultRow = (kind: ComponentKind, subtype?: string): CatalogRow =>
    rows.find((r) => r.kind === kind && r.subtype === subtype) ?? rows.find((r) => r.kind === kind)!;

  let curKind: ComponentKind = 'dou';
  let curSubtype = defaultRow('dou').subtype;
  let dims = { L: defaultRow('dou').L, H: defaultRow('dou').H, W: defaultRow('dou').W };

  root.innerHTML = '';
  root.appendChild(h('div', { class: 'page-head' },
    h('div', { class: 'page-title' },
      h('h1', null, '构件参数化'),
      h('span', { class: 'sub' }, '斗 · 拱 · 昂 · 升 四类构件全部由尺寸参数程序化建模, 调整参数即时重建'),
    ),
    h('div', { class: 'page-actions' },
      h('a', { class: 'btn btn-primary', href: '#/demo' }, '🎬 拆装演示'),
      h('a', { class: 'btn btn-wood', href: '#/archive' }, '📚 构件档案'),
    ),
  ));

  // ---- 实验室 ----
  const viewHost = h('div', { class: 'viewer-canvas-host' });
  const previewGroup = new THREE.Group();
  let previewMesh: THREE.Mesh | null = null;
  const viewer = new Viewer(viewHost, { background: 0x22262e, cameraPos: [8, 5, 10], cameraTarget: [0, 0, 0], fov: 40, pixelRatioCap: 2 });
  viewer.scene.add(previewGroup);
  let fpsTimer = window.setInterval(() => {
    (window as unknown as { __currentViewerFps?: number }).__currentViewerFps = viewer.fps;
  }, 700);

  const kindSeg = h('div', { class: 'seg' },
    ...kindOrder.map((k) => h('button', { type: 'button', dataset: { kind: k }, class: k === curKind ? 'active' : '' }, KIND_LABEL[k])),
  );
  const subtypeSel = h('select', null) as HTMLSelectElement;

  const mkSlider = (label: string, key: 'L' | 'H' | 'W', min: number, max: number, step: number): { row: HTMLElement; input: HTMLInputElement; out: HTMLElement } => {
    const input = h('input', { type: 'range', min: String(min), max: String(max), step: String(step), value: String(dims[key]) }) as HTMLInputElement;
    const out = h('output', null, `${dims[key].toFixed(1)}dk`);
    const row = h('div', { class: 'param-slider' }, h('span', null, label), input, out);
    input.addEventListener('input', () => {
      dims[key] = Number(input.value);
      out.textContent = `${dims[key].toFixed(1)}dk / ${Math.round(dims[key] * K)}mm`;
      rebuildPreview();
    });
    return { row, input, out };
  };
  const lSlider = mkSlider('长/面阔', 'L', 1, 10, 0.1);
  const hSlider = mkSlider('高', 'H', 0.6, 2.6, 0.05);
  const wSlider = mkSlider('厚/宽', 'W', 0.6, 1.8, 0.05);
  const rotateChk = h('input', { type: 'checkbox' }) as HTMLInputElement;

  const mmReadout = h('div', { class: 'form-hint', id: 'mm-readout' });
  const resetBtn = h('button', { class: 'btn btn-ghost btn-sm' }, '复位为该子型默认参数');

  const controlsCard = h('div', { class: 'card' },
    h('div', { class: 'card-title' }, '建模参数'),
    h('div', { class: 'field', style: { marginBottom: '12px' } }, h('label', null, '构件大类'), kindSeg),
    h('div', { class: 'field', style: { marginBottom: '12px' } }, h('label', null, '子型(来自全殿构件)'), subtypeSel),
    h('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px', marginBottom: '12px' } },
      lSlider.row, hSlider.row, wSlider.row),
    mmReadout,
    h('div', { class: 'btn-row', style: { marginTop: '12px' } },
      resetBtn,
      h('label', { class: 'btn btn-sm', style: { cursor: 'pointer' } }, rotateChk, ' 自动旋转'),
    ),
    h('div', { class: 'form-hint', style: { marginTop: '12px', lineHeight: 1.7 } },
      '几何特征: 斗/升为斗底—斗腰—带缺口斗耳的参数化拼合; 拱/翘为带卷杀倒角的挤出轮廓; 昂为带下垂昂嘴的侧向轮廓挤出。全部几何由 BufferGeometry 自行构建并按参数缓存。'),
  );

  const viewerCard = h('div', { class: 'viewer-card' },
    h('div', { class: 'viewer-wrap lab-viewer', style: { height: '520px', borderRadius: 'var(--radius)' } },
      viewHost,
      h('div', { class: 'viewer-toolbar' }, h('span', { class: 'btn', style: { pointerEvents: 'none' }, id: 'lab-title' }, '')),
      h('div', { class: 'viewer-hint' }, '拖拽旋转 · 滚轮缩放 · 滑块实时重建'),
    ),
  );

  const labLayout = h('div', { class: 'lab-layout' }, controlsCard, viewerCard);

  // ---- 目录表 ----
  const catalogCard = h('div', { class: 'card', style: { marginTop: '14px' } },
    h('div', { class: 'card-title' }, `全殿构件目录(按子型聚合, 共 ${d.components.length} 件)`),
    h('div', { class: 'filter-bar' },
      h('span', { class: 'small muted' }, '点击「实验室预览」可将该子型载入左侧参数化建模台'),
    ),
    h('div', { class: 'table-wrap', style: { maxHeight: '460px' } },
      h('table', { class: 'data', id: 'catalog-table' },
        h('thead', null, h('tr', null,
          h('th', null, '大类'), h('th', null, '子型'), h('th', { class: 'num' }, '数量'),
          h('th', null, '典型尺寸(斗口)'), h('th', null, '折合毫米'), h('th', null, '示例编号'), h('th', null, '操作'))),
        h('tbody', null),
      ),
    ),
  );

  root.appendChild(labLayout);
  root.appendChild(catalogCard);

  const tbody = catalogCard.querySelector('tbody')!;
  const labTitle = root.querySelector('#lab-title') as HTMLElement;

  function fillSubtypes(): void {
    subtypeSel.innerHTML = '';
    for (const s of subtypesOf(curKind)) {
      subtypeSel.appendChild(h('option', { value: s, selected: s === curSubtype }, s));
    }
  }

  function syncSliders(): void {
    lSlider.input.value = String(dims.L);
    hSlider.input.value = String(dims.H);
    wSlider.input.value = String(dims.W);
    lSlider.out.textContent = `${dims.L.toFixed(1)}dk`;
    hSlider.out.textContent = `${dims.H.toFixed(1)}dk`;
    wSlider.out.textContent = `${dims.W.toFixed(1)}dk`;
  }

  function updateReadout(): void {
    mmReadout.innerHTML = '';
    mmReadout.appendChild(document.createTextNode(
      `包围尺寸: 长 ${dims.L.toFixed(2)} dk × 高 ${dims.H.toFixed(2)} dk × 厚 ${dims.W.toFixed(2)} dk` +
      ` ＝ ${Math.round(dims.L * K)} × ${Math.round(dims.H * K)} × ${Math.round(dims.W * K)} mm(斗口 ${K}mm)`,
    ));
    labTitle.textContent = `${KIND_LABEL[curKind]} · ${curSubtype}`;
  }

  function rebuildPreview(): void {
    updateReadout();
    if (previewMesh) {
      previewGroup.remove(previewMesh);
      (previewMesh.material as THREE.Material).dispose();
      previewMesh = null;
    }
    const spec: ComponentSpec = {
      id: 'lab-preview', code: 'LAB', bracketId: '', hallId: '',
      seq: 0, removeOrder: 0,
      kind: curKind, subtype: curSubtype, name: curSubtype, category: KIND_LABEL[curKind],
      pos: { x: 0, y: 0, z: 0 }, rotY: 0,
      size: { x: dims.L, y: dims.H, z: dims.W }, params: {},
      role: 'lab-preview', tier: 0,
    };
    const geo = getComponentGeometry(spec);
    previewMesh = new THREE.Mesh(geo, makeWoodMaterial(curKind));
    previewMesh.castShadow = true;
    previewGroup.add(previewMesh);
    // 直接取景(避免滑块拖动时相机补间打架)
    const box = new THREE.Box3().setFromObject(previewMesh);
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z, 1.5);
    const dist = (maxDim / 2 / Math.tan((viewer.camera.fov * Math.PI) / 360)) * 1.7;
    viewer.controls.target.copy(center);
    viewer.camera.position.copy(center).add(new THREE.Vector3(0.8, 0.5, 1).normalize().multiplyScalar(dist));
    viewer.controls.update();
  }

  function loadRow(row: CatalogRow): void {
    curKind = row.kind;
    curSubtype = row.subtype;
    dims = { L: row.L, H: row.H, W: row.W };
    kindSeg.querySelectorAll('button').forEach((b) => b.classList.toggle('active', (b as HTMLElement).dataset.kind === curKind));
    fillSubtypes();
    syncSliders();
    rebuildPreview();
    document.querySelector('.lab-layout')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    toast(`已载入「${row.subtype}」参数`);
  }

  // 目录行
  for (const r of rows) {
    const tr = h('tr', null,
      h('td', null, h('span', { class: `badge badge-k-${r.kind}` }, KIND_LABEL[r.kind])),
      h('td', { style: { fontWeight: 700 } }, r.subtype),
      h('td', { class: 'num' }, String(r.count)),
      h('td', { class: 'small num' }, `${r.L.toFixed(1)} × ${r.H.toFixed(1)} × ${r.W.toFixed(1)}`),
      h('td', { class: 'small num muted' }, `${Math.round(r.L * K)}×${Math.round(r.H * K)}×${Math.round(r.W * K)}`),
      h('td', { class: 'code-cell small' }, r.exampleCode),
      h('td', null, h('button', {
        class: 'btn btn-sm btn-wood',
        onClick: () => loadRow(r),
      }, '实验室预览')),
    );
    tbody.appendChild(tr);
  }

  kindSeg.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest('button[data-kind]') as HTMLButtonElement | null;
    if (!btn) return;
    curKind = btn.dataset.kind as ComponentKind;
    const first = defaultRow(curKind);
    curSubtype = first.subtype;
    dims = { L: first.L, H: first.H, W: first.W };
    kindSeg.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b === btn));
    fillSubtypes();
    syncSliders();
    rebuildPreview();
  });
  subtypeSel.addEventListener('change', () => {
    curSubtype = subtypeSel.value;
    const row = defaultRow(curKind, curSubtype);
    dims = { L: row.L, H: row.H, W: row.W };
    syncSliders();
    rebuildPreview();
  });
  resetBtn.addEventListener('click', () => {
    const row = defaultRow(curKind, curSubtype);
    dims = { L: row.L, H: row.H, W: row.W };
    syncSliders();
    rebuildPreview();
    toast('已恢复默认参数');
  });
  rotateChk.addEventListener('change', () => { viewer.controls.autoRotate = rotateChk.checked; viewer.controls.autoRotateSpeed = 1.2; });

  fillSubtypes();
  syncSliders();
  rebuildPreview();

  return () => {
    window.clearInterval(fpsTimer);
    viewer.dispose();
  };
}
