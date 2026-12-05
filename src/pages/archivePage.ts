/** 页面6: 构件档案 —— 编号清单检索/导出、残损登记、照片关联(IndexedDB Blob) */
import { h, openModal, confirmDialog, toast, objectUrl } from '../ui/dom';
import { getData } from '../core/appData';
import { archive, idbGetAll, STORE } from '../core/db';
import { DAMAGE_META, SEVERITY_META, KIND_LABEL, TYPE_LABEL } from '../core/doukou';
import { downloadText, todayISO, uid } from '../core/util';
import type {
  ComponentSpec, DamageRecord, DamageType, DamageSeverity, PhotoRecord,
} from '../core/types';

const PAGE_SIZE = 50;

export function mountArchivePage(root: HTMLElement, params: URLSearchParams): () => void {
  const d = getData();
  root.innerHTML = '';

  let tab: 'components' | 'damages' = 'components';
  let kindFilter = 'all';
  let typeFilter = 'all';
  let keyword = '';
  let damageFilter = 'all';
  let page = 1;
  let damages: DamageRecord[] = [];
  const urlCache = new Set<string>();

  /* ---------- 头部统计 + 导出 ---------- */
  const statsHost = h('div', { class: 'stat-grid' });
  const exportCsvBtn = h('button', { class: 'btn btn-primary' }, '⬇ 导出编号清单(CSV)');
  const exportDamageBtn = h('button', { class: 'btn btn-wood' }, '⬇ 导出残损档案(CSV)');
  const registerBtn = h('button', { class: 'btn', style: { background: 'var(--vermilion)', color: '#ffeedd', borderColor: 'var(--vermilion-d)' } }, '＋ 残损登记');

  const head = h('div', { class: 'page-head' },
    h('div', { class: 'page-title' },
      h('h1', null, '构件档案'),
      h('span', { class: 'sub' }, '全部构件编号、参数与残损记录存于浏览器 IndexedDB, 照片随记录本地保存'),
    ),
    h('div', { class: 'page-actions' }, exportCsvBtn, exportDamageBtn, registerBtn),
  );

  const tabs = h('div', { class: 'archive-tabs' },
    h('button', { class: 'archive-tab active', dataset: { tab: 'components' } }, `构件清单 (${d.components.length})`),
    h('button', { class: 'archive-tab', dataset: { tab: 'damages' } }, '残损登记'),
  );

  const contentHost = h('div');
  root.appendChild(head);
  root.appendChild(statsHost);
  root.appendChild(tabs);
  root.appendChild(contentHost);

  /* ---------- 数据加载 ---------- */
  async function reloadDamages(): Promise<void> {
    damages = await archive.listDamages();
  }

  async function refreshStats(): Promise<void> {
    const photos = await idbGetAll<PhotoRecord>(STORE.photos);
    statsHost.innerHTML = '';
    statsHost.appendChild(stat(d.components.length, '构件档案总数', 'ink'));
    statsHost.appendChild(stat(d.brackets.length, '斗拱攒数', 'jade'));
    statsHost.appendChild(stat(damages.length, '残损记录', damages.some((x) => x.status === 'open') ? '' : 'wood'));
    statsHost.appendChild(stat(photos.length, '关联照片', 'wood'));
  }

  function damagesOf(componentId: string): DamageRecord[] {
    return damages.filter((x) => x.componentId === componentId);
  }

  /* ---------- 构件清单页 ---------- */
  const filterKind = h('select', null,
    h('option', { value: 'all' }, '全部大类'),
    ...(['dou', 'gong', 'ang', 'sheng'] as const).map((k) => h('option', { value: k }, KIND_LABEL[k])),
  ) as HTMLSelectElement;
  const filterType = h('select', null,
    h('option', { value: 'all' }, '全部类型'),
    ...(['zhutou', 'pingshen', 'jiao'] as const).map((t) => h('option', { value: t }, TYPE_LABEL[t])),
  ) as HTMLSelectElement;
  const filterDamage = h('select', null,
    h('option', { value: 'all' }, '残损状态: 全部'),
    h('option', { value: 'registered' }, '已登记残损'),
    h('option', { value: 'none' }, '无残损记录'),
  ) as HTMLSelectElement;
  const searchInput = h('input', { type: 'search', placeholder: '搜索编号 / 名称 / 位置…', style: { minWidth: '220px', flex: '1' } }) as HTMLInputElement;

  const tableBody = h('tbody');
  const pagerHost = h('div', { class: 'pager' });
  const tableCard = h('div', { class: 'card' },
    h('div', { class: 'filter-bar' }, filterKind, filterType, filterDamage, searchInput),
    h('div', { class: 'table-wrap', style: { maxHeight: '60vh' } },
      h('table', { class: 'data', id: 'catalog-table' },
        h('thead', null, h('tr', null,
          h('th', null, '编号'), h('th', null, '大类'), h('th', null, '子型 / 名称'),
          h('th', null, '所属斗拱 / 位置'), h('th', { class: 'num' }, '尺寸(dk)'),
          h('th', null, '残损'), h('th', null, '操作'))),
        tableBody,
      ),
    ),
    pagerHost,
  );

  function filteredComponents(): ComponentSpec[] {
    const kw = keyword.trim().toLowerCase();
    return d.components.filter((c) => {
      if (kindFilter !== 'all' && c.kind !== kindFilter) return false;
      const b = d.bracketById.get(c.bracketId);
      if (typeFilter !== 'all' && b?.type !== typeFilter) return false;
      const dm = damagesOf(c.id);
      if (damageFilter === 'registered' && dm.length === 0) return false;
      if (damageFilter === 'none' && dm.length > 0) return false;
      if (kw) {
        const hay = `${c.code} ${c.name} ${c.subtype} ${b?.code ?? ''} ${b?.location ?? ''}`.toLowerCase();
        if (!hay.includes(kw)) return false;
      }
      return true;
    });
  }

  function renderComponentTable(): void {
    const list = filteredComponents();
    const pages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
    page = Math.min(page, pages);
    const slice = list.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
    tableBody.innerHTML = '';
    for (const c of slice) {
      const b = d.bracketById.get(c.bracketId);
      const dm = damagesOf(c.id);
      const openSev = dm.some((x) => x.status === 'open' && x.severity === 'severe');
      const badge = dm.length === 0
        ? h('span', { class: 'badge badge-gray' }, '未登记')
        : openSev
          ? h('span', { class: 'badge badge-bad' }, `严重残损×${dm.length}`)
          : dm.some((x) => x.status === 'open')
            ? h('span', { class: 'badge badge-warn' }, `残损×${dm.length}`)
            : h('span', { class: 'badge badge-ok' }, `已修复×${dm.length}`);
      const tr = h('tr', null,
        h('td', null, h('span', { class: 'code-cell' }, c.code)),
        h('td', null, h('span', { class: `badge badge-k-${c.kind}` }, KIND_LABEL[c.kind])),
        h('td', null, h('div', { style: { fontWeight: 700 } }, c.name), h('div', { class: 'small muted' }, c.subtype)),
        h('td', null, h('div', { class: 'code-cell small', style: { color: 'var(--ink-2)' } }, b?.code ?? ''), h('div', { class: 'small muted' }, b?.location ?? '')),
        h('td', { class: 'small num' }, `${c.size.x.toFixed(1)}×${c.size.y.toFixed(1)}×${c.size.z.toFixed(1)}`),
        h('td', null, badge),
        h('td', null, h('div', { class: 'btn-row', style: { gap: '4px' } },
          h('button', { class: 'btn btn-sm', onClick: () => void openComponentDetail(c.id) }, '档案'),
          h('button', { class: 'btn btn-sm btn-wood', onClick: () => openDamageForm(c.id) }, '登记'),
        )),
      );
      tr.addEventListener('click', (e) => {
        if ((e.target as HTMLElement).closest('button')) return;
        void openComponentDetail(c.id);
      });
      tableBody.appendChild(tr);
    }
    pagerHost.innerHTML = '';
    pagerHost.appendChild(h('span', { class: 'muted' }, `共 ${list.length} 件, 第 ${page}/${pages} 页`));
    pagerHost.appendChild(h('button', { class: 'btn btn-sm', disabled: page <= 1, onClick: () => { page -= 1; renderComponentTable(); } }, '上一页'));
    pagerHost.appendChild(h('button', { class: 'btn btn-sm', disabled: page >= pages, onClick: () => { page += 1; renderComponentTable(); } }, '下一页'));
  }

  filterKind.addEventListener('change', () => { kindFilter = filterKind.value; page = 1; renderComponentTable(); });
  filterType.addEventListener('change', () => { typeFilter = filterType.value; page = 1; renderComponentTable(); });
  filterDamage.addEventListener('change', () => { damageFilter = filterDamage.value; page = 1; renderComponentTable(); });
  let searchTimer = 0;
  searchInput.addEventListener('input', () => {
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(() => { keyword = searchInput.value; page = 1; renderComponentTable(); }, 220);
  });

  /* ---------- 残损登记页 ---------- */
  const damageListHost = h('div');
  const damageCountLabel = h('span', null, `残损记录 (${damages.length})`);
  const damageTabCard = h('div', { class: 'card' },
    h('div', { class: 'card-title' }, damageCountLabel, h('span', { class: 'spacer' }),
      h('button', { class: 'btn btn-primary btn-sm', onClick: () => openDamageForm() }, '＋ 新建登记')),
    damageListHost,
  );

  function renderDamageList(): void {
    damageCountLabel.textContent = `残损记录 (${damages.length})`;
    damageListHost.innerHTML = '';
    if (damages.length === 0) {
      damageListHost.appendChild(h('div', { class: 'form-hint', style: { padding: '24px 0', textAlign: 'center', fontSize: '13.5px' } },
        '暂无残损记录。可在构件清单中点「登记」, 或点右上角「残损登记」为构件建立残损档案并关联现场照片。'));
      return;
    }
    for (const dm of damages) {
      const meta = DAMAGE_META[dm.type];
      const sev = SEVERITY_META[dm.severity];
      const card = h('div', { class: 'damage-card' },
        h('div', { class: 'damage-head' },
          h('span', { class: 'badge', style: { background: meta.color + '22', color: meta.color } }, meta.label),
          h('span', { class: 'badge', style: { background: sev.color + '22', color: sev.color } }, sev.label),
          h('span', { class: `badge ${dm.status === 'open' ? 'badge-warn' : 'badge-ok'}` }, dm.status === 'open' ? '待修缮' : '已修复'),
          h('span', { class: 'code-cell' }, dm.componentCode),
          h('span', { class: 'small muted', style: { cursor: 'pointer', textDecoration: 'underline' }, onClick: () => void openComponentDetail(dm.componentId) }, dm.componentName),
        ),
        h('p', { style: { margin: '4px 0 8px', lineHeight: 1.7, fontSize: '13.5px' } }, dm.description || '（无描述）'),
        h('div', { class: 'damage-meta' },
          h('span', null, `登记人: ${dm.inspector || '—'}`),
          h('span', null, `日期: ${dm.date}`),
          h('span', null, `${dm.bracketCode}`),
          h('span', null, `照片 ${dm.photoIds.length} 张`),
        ),
        h('div', { class: 'photo-grid', id: `photos-${dm.id}` }),
        h('div', { class: 'btn-row', style: { marginTop: '10px' } },
          dm.status === 'open'
            ? h('button', { class: 'btn btn-sm', onClick: () => void toggleStatus(dm) }, '✔ 标记已修复')
            : h('button', { class: 'btn btn-sm', onClick: () => void toggleStatus(dm) }, '↺ 重新打开'),
          h('button', { class: 'btn btn-sm btn-danger', onClick: () => void removeDamage(dm) }, '删除记录'),
        ),
      );
      damageListHost.appendChild(card);
      void loadDamagePhotos(dm, card.querySelector(`#photos-${dm.id}`) as HTMLElement);
    }
  }

  async function loadDamagePhotos(dm: DamageRecord, host: HTMLElement): Promise<void> {
    for (const pid of dm.photoIds) {
      const photo = await archive.getPhoto(pid);
      if (!photo) continue;
      const url = objectUrl(photo.blob);
      urlCache.add(url);
      const thumb = h('div', { class: 'photo-thumb', title: photo.name },
        h('img', { src: url, alt: photo.name }),
      );
      host.appendChild(thumb);
    }
  }

  async function toggleStatus(dm: DamageRecord): Promise<void> {
    dm.status = dm.status === 'open' ? 'repaired' : 'open';
    await archive.putDamage(dm);
    await reloadDamages();
    renderDamageList();
    renderComponentTable();
    await refreshStats();
    toast(dm.status === 'repaired' ? '已标记为修复完成' : '已重新打开残损记录', 'ok');
  }

  async function removeDamage(dm: DamageRecord): Promise<void> {
    const ok = await confirmDialog(`确定删除 ${dm.componentCode} 的残损记录及其 ${dm.photoIds.length} 张照片? 此操作不可撤销。`, '删除', true);
    if (!ok) return;
    await archive.deleteDamageCascade(dm);
    await reloadDamages();
    renderDamageList();
    renderComponentTable();
    await refreshStats();
    toast('残损记录已删除', 'ok');
  }

  /* ---------- 构件详情弹窗 ---------- */
  async function openComponentDetail(componentId: string): Promise<void> {
    const c = d.components.find((x) => x.id === componentId);
    if (!c) { toast('构件档案不存在(殿宇参数可能已重建)', 'err'); return; }
    const b = d.bracketById.get(c.bracketId);
    const dm = damagesOf(c.id);
    const paramRows = Object.entries(c.params);
    const photoHost = h('div', { class: 'photo-grid' });
    const dmHost = h('div');
    for (const rec of dm) {
      dmHost.appendChild(h('div', { class: 'damage-card', style: { marginBottom: '8px' } },
        h('div', { class: 'damage-head' },
          h('span', { class: 'badge', style: { background: DAMAGE_META[rec.type].color + '22', color: DAMAGE_META[rec.type].color } }, DAMAGE_META[rec.type].label),
          h('span', { class: 'badge', style: { background: SEVERITY_META[rec.severity].color + '22', color: SEVERITY_META[rec.severity].color } }, SEVERITY_META[rec.severity].label),
          h('span', { class: `badge ${rec.status === 'open' ? 'badge-warn' : 'badge-ok'}` }, rec.status === 'open' ? '待修缮' : '已修复'),
          h('span', { class: 'small muted' }, `${rec.date} · ${rec.inspector}`),
        ),
        h('p', { class: 'small', style: { margin: '4px 0', lineHeight: 1.7 } }, rec.description),
      ));
      void loadDamagePhotos(rec, photoHost);
    }
    const content = h('div', null,
      h('div', { class: 'btn-row', style: { marginBottom: '10px' } },
        h('span', { class: `badge badge-k-${c.kind}` }, KIND_LABEL[c.kind]),
        h('span', { class: `badge badge-type-${b?.type ?? 'pingshen'}` }, b?.typeName ?? ''),
        h('span', { class: 'code-cell' }, c.code),
      ),
      h('h3', { style: { margin: '0 0 10px', fontFamily: '"STKaiti","KaiTi",serif' } }, `${c.name} · ${c.subtype}`),
      h('div', { class: 'detail-kv' },
        h('dt', null, '所属斗拱'), h('dd', null, `${b?.code ?? ''} ${b?.location ?? ''}`),
        h('dt', null, '安装坐标'), h('dd', { class: 'num' }, `(${c.pos.x.toFixed(2)}, ${c.pos.y.toFixed(2)}, ${c.pos.z.toFixed(2)}) dk, rotY=${c.rotY.toFixed(2)}`),
        h('dt', null, '包围尺寸'), h('dd', { class: 'num' }, `${c.size.x.toFixed(2)}×${c.size.y.toFixed(2)}×${c.size.z.toFixed(2)} dk ≈ ${Math.round(c.size.x * d.hall.doukouMm)}×${Math.round(c.size.y * d.hall.doukouMm)}×${Math.round(c.size.z * d.hall.doukouMm)} mm`),
        ...paramRows.flatMap(([k, v]) => [h('dt', null, k), h('dd', { class: 'num' }, String(v))]),
        h('dt', null, '榫卯节点'), h('dd', null, c.joint?.label ?? '座接承托'),
      ),
      h('div', { style: { margin: '14px 0 6px', fontWeight: 700, fontSize: '13.5px' } }, `残损记录 (${dm.length})`),
      dmHost,
      photoHost,
      h('div', { class: 'btn-row', style: { marginTop: '16px' } },
        h('button', { class: 'btn btn-primary', onClick: () => { m.close(); openDamageForm(c.id); } }, '📝 登记残损 / 上传照片'),
        h('a', { class: 'btn btn-ghost', href: `#/demo?bracket=${encodeURIComponent(c.bracketId)}` }, '🎬 在拆装演示中查看该攒'),
      ),
    );
    const m = openModal(`构件档案 · ${c.code}`, content, { width: '820px' });
    void m;
  }

  /* ---------- 残损登记表单 ---------- */
  function openDamageForm(presetComponentId?: string): void {
    const compOptions = d.components
      .slice()
      .sort((a, b) => a.code.localeCompare(b.code))
      .map((c) => h('option', { value: c.id, selected: c.id === presetComponentId }, `${c.code} · ${c.name}`));
    const compSel = h('select', null, h('option', { value: '' }, '— 选择构件 —'), ...compOptions) as HTMLSelectElement;
    const typeSel = h('select', null,
      ...Object.entries(DAMAGE_META).map(([k, m]) => h('option', { value: k }, m.label)),
    ) as HTMLSelectElement;
    const sevSel = h('select', null,
      ...Object.entries(SEVERITY_META).map(([k, m]) => h('option', { value: k, selected: k === 'medium' }, m.label)),
    ) as HTMLSelectElement;
    const inspectorInput = h('input', { type: 'text', placeholder: '修缮队 / 检查人姓名' }) as HTMLInputElement;
    const dateInput = h('input', { type: 'date', value: todayISO() }) as HTMLInputElement;
    const descInput = h('textarea', { placeholder: '残损位置、长度/范围、发展情况、初步处理建议…' }) as HTMLTextAreaElement;
    const fileInput = h('input', { type: 'file', accept: 'image/*', multiple: 'multiple', style: { display: 'none' } }) as HTMLInputElement;
    const photoGrid = h('div', { class: 'photo-grid' });
    interface PendingPhoto { file: File; url: string; }
    const pending: PendingPhoto[] = [];
    const addPhotoBtn = h('div', { class: 'photo-add', onClick: () => fileInput.click() }, '＋ 上传现场照片<br/>(可多张)');

    const renderPending = (): void => {
      photoGrid.innerHTML = '';
      for (const p of pending) {
        const thumb = h('div', { class: 'photo-thumb' },
          h('img', { src: p.url, alt: p.file.name }),
          h('button', {
            class: 'ph-del', title: '移除',
            onClick: (e: Event) => {
              e.stopPropagation();
              const i = pending.indexOf(p);
              if (i >= 0) pending.splice(i, 1);
              URL.revokeObjectURL(p.url);
              renderPending();
            },
          }, '✕'),
        );
        photoGrid.appendChild(thumb);
      }
      photoGrid.appendChild(addPhotoBtn);
    };
    fileInput.addEventListener('change', () => {
      for (const f of Array.from(fileInput.files ?? [])) {
        if (!f.type.startsWith('image/')) continue;
        pending.push({ file: f, url: URL.createObjectURL(f) });
      }
      fileInput.value = '';
      renderPending();
    });
    renderPending();

    const saveBtn = h('button', { class: 'btn btn-primary' }, '保存残损档案');
    const form = h('div', { class: 'form-grid' },
      h('div', { class: 'field full' }, h('label', null, '关联构件(编号)'), compSel),
      h('div', { class: 'field' }, h('label', null, '残损类型'), typeSel),
      h('div', { class: 'field' }, h('label', null, '严重程度'), sevSel),
      h('div', { class: 'field' }, h('label', null, '检查人'), inspectorInput),
      h('div', { class: 'field' }, h('label', null, '登记日期'), dateInput),
      h('div', { class: 'field full' }, h('label', null, '残损描述'), descInput),
      h('div', { class: 'field full' }, h('label', null, `现场照片 (${pending.length})`), photoGrid, fileInput),
      h('div', { class: 'field full btn-row', style: { justifyContent: 'flex-end' } }, saveBtn),
    );

    const modal = openModal('残损登记', form, { width: '760px' });
    if (presetComponentId) compSel.value = presetComponentId;

    saveBtn.addEventListener('click', async () => {
      const cid = compSel.value;
      if (!cid) { toast('请先选择关联构件', 'err'); return; }
      const c = d.components.find((x) => x.id === cid)!;
      const b = d.bracketById.get(c.bracketId)!;
      saveBtn.disabled = true;
      saveBtn.textContent = '保存中…';
      try {
        const dmId = uid('dm');
        const photoIds: string[] = [];
        for (const p of pending) {
          const pid = uid('ph');
          await archive.putPhoto({ id: pid, damageId: dmId, name: p.file.name, type: p.file.type, blob: p.file, createdAt: Date.now() });
          photoIds.push(pid);
        }
        const rec: DamageRecord = {
          id: dmId,
          hallId: d.hall.id,
          bracketId: b.id,
          bracketCode: b.code,
          componentId: c.id,
          componentCode: c.code,
          componentName: c.name,
          type: typeSel.value as DamageType,
          severity: sevSel.value as DamageSeverity,
          description: descInput.value.trim(),
          inspector: inspectorInput.value.trim(),
          date: dateInput.value || todayISO(),
          photoIds,
          status: 'open',
          createdAt: Date.now(),
        };
        await archive.putDamage(rec);
        pending.forEach((p) => URL.revokeObjectURL(p.url));
        modal.close();
        await reloadDamages();
        renderDamageList();
        renderComponentTable();
        await refreshStats();
        toast(`残损档案已保存, 关联照片 ${photoIds.length} 张`, 'ok', 3400);
        switchTab('damages');
      } catch (e) {
        console.error(e);
        toast('保存失败: ' + String(e), 'err');
        saveBtn.disabled = false;
        saveBtn.textContent = '保存残损档案';
      }
    });
  }

  /* ---------- Tab 切换 ---------- */
  function switchTab(t: 'components' | 'damages'): void {
    tab = t;
    tabs.querySelectorAll('.archive-tab').forEach((b) => b.classList.toggle('active', (b as HTMLElement).dataset.tab === t));
    contentHost.innerHTML = '';
    if (t === 'components') contentHost.appendChild(tableCard);
    else contentHost.appendChild(damageTabCard);
  }
  tabs.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest('.archive-tab') as HTMLButtonElement | null;
    if (btn) switchTab((btn.dataset.tab as 'components' | 'damages'));
  });

  /* ---------- 导出 ---------- */
  exportCsvBtn.addEventListener('click', () => {
    const header = ['构件编号', '殿宇', '斗拱编号', '斗拱类型', '位置', '大类', '子型', '构件名称', '层位',
      '长_dk', '高_dk', '厚_dk', '长_mm', '高_mm', '厚_mm', '残损状态'];
    const lines = [header.join(',')];
    for (const c of d.components) {
      const b = d.bracketById.get(c.bracketId);
      const dm = damagesOf(c.id);
      const dmg = dm.length ? dm.map((x) => `${DAMAGE_META[x.type].label}(${SEVERITY_META[x.severity].label}${x.status === 'open' ? '·待修' : '·已修'})`).join('|') : '无';
      const row = [
        c.code, d.hall.name, b?.code ?? '', b ? TYPE_LABEL[b.type] : '', b?.location ?? '',
        c.category, c.subtype, c.name, String(c.tier),
        c.size.x.toFixed(2), c.size.y.toFixed(2), c.size.z.toFixed(2),
        String(Math.round(c.size.x * d.hall.doukouMm)), String(Math.round(c.size.y * d.hall.doukouMm)), String(Math.round(c.size.z * d.hall.doukouMm)),
        dmg,
      ].map(csvCell);
      lines.push(row.join(','));
    }
    downloadText(`斗拱构件编号清单_${d.hall.bayCount}开间_${todayISO()}.csv`, lines.join('\r\n'));
    toast(`已导出 ${d.components.length} 件构件编号清单(CSV, 可用 Excel 打开)`, 'ok', 3600);
  });

  exportDamageBtn.addEventListener('click', () => {
    if (damages.length === 0) { toast('暂无残损记录可导出', 'err'); return; }
    const header = ['记录编号', '登记日期', '检查人', '构件编号', '构件名称', '斗拱编号', '残损类型', '严重程度', '状态', '照片数', '描述'];
    const lines = [header.join(',')];
    for (const dm of damages) {
      lines.push([
        dm.id, dm.date, dm.inspector, dm.componentCode, dm.componentName, dm.bracketCode,
        DAMAGE_META[dm.type].label, SEVERITY_META[dm.severity].label, dm.status === 'open' ? '待修缮' : '已修复',
        String(dm.photoIds.length), dm.description,
      ].map(csvCell).join(','));
    }
    downloadText(`斗拱残损档案_${todayISO()}.csv`, lines.join('\r\n'));
    toast(`已导出 ${damages.length} 条残损档案`, 'ok');
  });

  registerBtn.addEventListener('click', () => openDamageForm());

  /* ---------- 初始化 ---------- */
  void (async () => {
    await reloadDamages();
    await refreshStats();
    renderComponentTable();
    renderDamageList();
    switchTab('components');
    // 从拆装页「登记残损」跳入: 直接打开该构件登记表单
    const focusComponent = params.get('component');
    if (focusComponent && d.components.some((c) => c.id === focusComponent)) {
      openDamageForm(focusComponent);
    }
  })();

  return () => {
    for (const url of urlCache) URL.revokeObjectURL(url);
  };
}

function stat(num: number | string, lbl: string, tone: string): HTMLElement {
  return h('div', { class: `stat ${tone}` }, h('div', { class: 'num' }, String(num)), h('div', { class: 'lbl' }, lbl));
}

function csvCell(v: string): string {
  const s = String(v ?? '');
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}
