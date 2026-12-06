// 档案页：构件编号清单、残损登记与照片关联、导出
import { h, clear, toast, fmtDate } from '../ui/dom';
import { archiveRepo, damageRepo, photoRepo } from '../db/idb';
import { archivesToCsv, download, exportJsonBundle } from '../core/export';
import { KIND_NAMES, TYPE_NAMES } from '../core/bracket';
import type { ComponentArchive, DamageRecord, PhotoMeta } from '../types';
import { navigate, type RouterQuery } from '../main';
import { appState } from '../core/state';

const DAMAGE_LABEL: Record<DamageRecord['damageType'], string> = {
  crack: '开裂',
  rot: '糟朽',
  insect: '虫蛀',
  'tenon-missing': '缺榫',
  deform: '变形',
};
const SEVERITY_LABEL = ['', '轻微', '中等', '严重'];

export async function renderArchivePage(root: HTMLElement, query: RouterQuery) {
  clear(root);
  const hall = appState.hall!;
  const [allRows, allDamage] = await Promise.all([archiveRepo.byHall(hall.id), damageRepo.list()]);
  const damageOf = new Map<string, DamageRecord[]>();
  for (const d of allDamage) {
    const list = damageOf.get(d.componentCode) ?? [];
    list.push(d);
    damageOf.set(d.componentCode, list);
  }

  const sidebar = h('div', { class: 'sidebar' });
  const main = h('div', { class: 'full-scroll scroll' });
  root.append(sidebar, main);

  /* ---- 侧栏：筛选与导出 ---- */
  const filterInput = h('input', { placeholder: '输入编号/名称关键字', value: query.code ? '' : '' }) as HTMLInputElement;
  const typeSel = h('select', {},
    h('option', { value: '', text: '全部类型' }),
    ...Object.entries(TYPE_NAMES).map(([v, t]) => h('option', { value: v, text: t }))) as HTMLSelectElement;
  const damageOnly = h('input', { type: 'checkbox' }) as HTMLInputElement;

  sidebar.append(
    h('div', { class: 'card' }, h('h3', { text: '筛选' }),
      h('div', { class: 'row' }, h('label', { text: '关键字' }), filterInput),
      h('div', { class: 'row' }, h('label', { text: '斗拱类型' }), typeSel),
      h('div', { class: 'row' }, h('label', { text: '仅残损件' }), damageOnly)),
    h('div', { class: 'card' }, h('h3', { text: '档案导出' }),
      h('p', { class: 'muted', text: `共 ${allRows.length} 条构件档案、${allDamage.length} 条残损记录。` }),
      h('div', { class: 'row' },
        h('button', {
          text: '导出编号清单 CSV',
          onclick: () => {
            const csv = archivesToCsv(hall, filteredRows(), allDamage);
            download(`${hall.id}-构件编号清单.csv`, csv, 'text/csv');
            toast('CSV 已导出');
          },
        })),
      h('div', { class: 'row' },
        h('button', {
          class: 'ghost',
          text: '导出全量档案 JSON',
          onclick: async () => {
            const json = await exportJsonBundle();
            download(`${hall.id}-全量档案.json`, json, 'application/json');
            toast('JSON 已导出（照片本体除外，仅含元数据）');
          },
        }))),
  );
  const damageOverview = h('div', { class: 'card' }, h('h3', { text: '残损概览' }));
  for (const k of ['crack', 'rot', 'insect', 'tenon-missing', 'deform'] as const) {
    damageOverview.append(
      h('div', { class: 'flex-between', style: 'margin:4px 0' },
        h('span', { text: DAMAGE_LABEL[k] }),
        h('b', { text: String(allDamage.filter((d) => d.damageType === k && d.status === 'open').length) })),
    );
  }
  sidebar.append(damageOverview);

  /* ---- 主区：构件表 ---- */
  const tableHost = h('div', { class: 'card' });
  main.append(h('div', { class: 'card' },
    h('h3', { text: `${hall.name} · 构件档案` }),
    h('p', { class: 'muted', text: '编号规则：殿宇-斗拱位(类型+序号)-层位构件号；点击行登记残损或查看照片。' })), tableHost);

  function filteredRows(): ComponentArchive[] {
    const kw = filterInput.value.trim().toLowerCase();
    return allRows.filter((r) => {
      if (typeSel.value && r.bracketType !== typeSel.value) return false;
      if (damageOnly.checked && !(damageOf.get(r.code)?.length)) return false;
      if (kw && !(`${r.code} ${r.label} ${KIND_NAMES[r.kind]}`.toLowerCase().includes(kw))) return false;
      return true;
    });
  }

  function renderTable() {
    const rows = filteredRows();
    clear(tableHost);
    const tb = h('tbody', {});
    for (const r of rows.slice(0, 400)) {
      const damages = damageOf.get(r.code) ?? [];
      const openCount = damages.filter((d) => d.status === 'open').length;
      tb.append(h('tr', { class: 'clickable', onclick: () => openDamageDrawer(r) },
        h('td', { text: r.code }),
        h('td', {}, h('span', { class: `tag ${r.bracketType}`, text: TYPE_NAMES[r.bracketType] })),
        h('td', { text: `L${r.level} ${KIND_NAMES[r.kind]}` }),
        h('td', { text: r.label }),
        h('td', { text: r.sizeMm.join('×') }),
        h('td', { text: String(r.disassemblyOrder + 1) }),
        h('td', {}, openCount
          ? h('span', { class: `tag sev-${Math.max(...damages.map((d) => d.severity))}`, text: `残损 ${openCount}` })
          : h('span', { class: 'tag ok', text: '完好' }))));
    }
    tableHost.append(
      h('table', {},
        h('thead', {}, h('tr', {}, ...['编号', '类型', '层/类别', '名称', '尺寸mm', '拆卸序', '状态'].map((t) => h('th', { text: t })))),
        tb),
      h('p', { class: 'muted', style: 'margin-top:8px', text: rows.length > 400 ? `仅显示前 400 / ${rows.length} 条，请用筛选缩小范围` : `显示 ${rows.length} 条` }),
    );
  }
  filterInput.addEventListener('input', renderTable);
  typeSel.addEventListener('change', renderTable);
  damageOnly.addEventListener('change', renderTable);
  renderTable();
  if (query.code) {
    filterInput.value = query.code;
    renderTable();
    const target = allRows.find((r) => r.code === query.code);
    if (target) openDamageDrawer(target);
  }

  /* ---- 残损登记抽屉 ---- */
  async function openDamageDrawer(row: ComponentArchive) {
    const existing = document.getElementById('drawer-mask');
    existing?.remove();
    const mask = h('div', { id: 'drawer-mask', style: 'position:fixed;inset:0;background:rgba(30,20,10,0.4);z-index:40' });
    const drawer = h('div', {
      style: 'position:fixed;right:0;top:0;height:100%;width:480px;max-width:92vw;background:var(--panel);z-index:41;box-shadow:-4px 0 24px rgba(0,0,0,0.25);padding:22px;overflow:auto',
    });
    mask.append(drawer);
    mask.addEventListener('click', (e) => { if (e.target === mask) mask.remove(); });
    document.body.append(mask);

    drawer.append(
      h('div', { class: 'flex-between' }, h('h3', { style: 'margin:0;color:var(--accent)', text: row.code }), h('button', { class: 'small ghost', text: '关闭', onclick: () => mask.remove() })),
      h('p', { class: 'muted', text: `${TYPE_NAMES[row.bracketType]} · ${row.label} · ${row.sizeMm.join('×')}mm · 拆卸第 ${row.disassemblyOrder + 1} 步` }),
    );

    /* 新登记表单 */
    const typeInput = h('select', {}, ...Object.entries(DAMAGE_LABEL).map(([v, t]) => h('option', { value: v, text: t }))) as HTMLSelectElement;
    const sevInput = h('select', {}, ...[1, 2, 3].map((v) => h('option', { value: String(v), text: SEVERITY_LABEL[v] }))) as HTMLSelectElement;
    const descInput = h('textarea', { placeholder: '描述残损位置、长度、走向…' }) as HTMLTextAreaElement;
    const recorderInput = h('input', { value: '修缮队-木工组', placeholder: '登记人' }) as HTMLInputElement;
    const photoInput = h('input', { type: 'file', accept: 'image/*', multiple: true }) as HTMLInputElement;
    const form = h('div', { class: 'card' },
      h('h3', { text: '残损登记' }),
      h('div', { class: 'row' }, h('label', { text: '残损类型' }), typeInput),
      h('div', { class: 'row' }, h('label', { text: '严重程度' }), sevInput),
      h('div', { class: 'row' }, h('label', { text: '情况描述' }), descInput),
      h('div', { class: 'row' }, h('label', { text: '登记人' }), recorderInput),
      h('div', { class: 'row' }, h('label', { text: '现场照片' }), photoInput),
      h('div', { class: 'row' }, h('button', {
        text: '保存登记',
        onclick: async () => {
          if (!descInput.value.trim()) return toast('请填写情况描述');
          const id = `dmg-${Date.now()}`;
          const photoKeys: string[] = [];
          for (const file of Array.from(photoInput.files ?? [])) {
            const key = `photo-${Date.now()}-${Math.round(Math.random() * 1e4)}`;
            const meta: PhotoMeta = {
              key, componentCode: row.code, fileName: file.name, mime: file.type,
              size: file.size, createdAt: Date.now(),
            };
            await photoRepo.add(meta, file);
            photoKeys.push(key);
          }
          const rec: DamageRecord = {
            id,
            componentCode: row.code,
            hallId: row.hallId,
            damageType: typeInput.value as DamageRecord['damageType'],
            severity: Number(sevInput.value) as 1 | 2 | 3,
            description: descInput.value.trim(),
            photoKeys,
            recorder: recorderInput.value || '未署名',
            createdAt: Date.now(),
            status: 'open',
          };
          await damageRepo.put(rec);
          toast('残损已登记并关联照片');
          mask.remove();
          navigate(`#/archive`);
          renderArchivePage(root, {});
        },
      })));
    drawer.append(form);

    /* 历史记录与照片 */
    const listCard = h('div', { class: 'card' }, h('h3', { text: '历史残损记录' }));
    const records = await damageRepo.byComponent(row.code);
    if (!records.length) {
      listCard.append(h('p', { class: 'muted', text: '暂无记录' }));
    }
    for (const rec of records) {
      const photoHost = h('div', { class: 'photo-grid', style: 'margin-top:8px' });
      for (const key of rec.photoKeys) {
        const blob = await photoRepo.getBlob(key);
        if (blob) {
          const url = URL.createObjectURL(blob);
          const img = h('img', { src: url, title: key }) as HTMLImageElement;
          img.addEventListener('load', () => URL.revokeObjectURL(url));
          photoHost.append(img);
        }
      }
      listCard.append(
        h('div', { style: 'border-top:1px solid var(--line);padding-top:10px;margin-top:10px' },
          h('div', { class: 'flex-between' },
            h('div', {},
              h('span', { class: `tag sev-${rec.severity}`, text: `${DAMAGE_LABEL[rec.damageType]}·${SEVERITY_LABEL[rec.severity]}` }),
              h('span', { class: 'pill', style: 'margin-left:6px', text: rec.status === 'open' ? '待修' : '已修复' })),
            h('div', {},
              h('button', {
                class: 'small ghost', text: rec.status === 'open' ? '标记已修复' : '重新打开',
                onclick: async () => {
                  rec.status = rec.status === 'open' ? 'repaired' : 'open';
                  await damageRepo.put(rec);
                  openDamageDrawer(row);
                },
              }),
              h('button', {
                class: 'small danger', style: 'margin-left:6px', text: '删除',
                onclick: async () => {
                  for (const key of rec.photoKeys) await photoRepo.remove(key);
                  await damageRepo.remove(rec.id);
                  toast('记录已删除');
                  openDamageDrawer(row);
                },
              }))),
          h('p', { style: 'margin:6px 0', text: rec.description }),
          h('p', { class: 'muted', text: `${rec.recorder} · ${fmtDate(rec.createdAt)}` }),
          photoHost));
    }
    drawer.append(listCard);
  }
}
