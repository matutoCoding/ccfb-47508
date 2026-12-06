// 档案导出：CSV 编号清单 + JSON 全量
import type { ComponentArchive, DamageRecord, Hall, PhotoMeta } from '../types';
import { KIND_NAMES, TYPE_NAMES } from './bracket';
import { exportAll } from '../db/idb';

const CSV_HEAD = ['编号', '殿宇', '斗拱类型', '斗拱位', '层', '构件类别', '名称', '长mm', '宽mm', '高mm', '材料', '拆卸序', '受力份额', '残损数'];

function csvCell(v: unknown): string {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function archivesToCsv(hall: Hall, rows: ComponentArchive[], damage: DamageRecord[]): string {
  const damageCount = new Map<string, number>();
  for (const d of damage) damageCount.set(d.componentCode, (damageCount.get(d.componentCode) ?? 0) + 1);
  const lines = [CSV_HEAD.join(',')];
  for (const r of [...rows].sort((a, b) => a.code.localeCompare(b.code))) {
    lines.push(
      [
        r.code,
        hall.name,
        TYPE_NAMES[r.bracketType],
        r.placementId,
        r.level,
        KIND_NAMES[r.kind],
        r.label,
        r.sizeMm[0],
        r.sizeMm[1],
        r.sizeMm[2],
        r.material,
        r.disassemblyOrder + 1,
        r.loadShare.toFixed(3),
        damageCount.get(r.code) ?? 0,
      ].map(csvCell).join(','),
    );
  }
  return '﻿' + lines.join('\n');
}

export function download(filename: string, content: string | Blob, mime = 'text/plain') {
  const blob = content instanceof Blob ? content : new Blob([content], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export async function exportJsonBundle(): Promise<string> {
  const bundle = await exportAll();
  return JSON.stringify(bundle, null, 2);
}

export type { PhotoMeta };
