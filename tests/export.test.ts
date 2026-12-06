import { test } from 'node:test';
import assert from 'node:assert/strict';
import { archivesToCsv } from '../src/core/export.ts';
import { seedHall, appState } from '../src/core/state.ts';
import { placeBrackets } from '../src/core/bracket.ts';
import type { ComponentArchive, DamageRecord } from '../src/types.ts';

// 直接构造内存数据，不依赖 IndexedDB（IDB 由浏览器层验证）
test('CSV 编号清单：表头、行数、字段与残损计数', () => {
  const hall = seedHall();
  const placements = placeBrackets(hall);
  // 取前 3 攒构造档案行
  const rows: ComponentArchive[] = [];
  for (const pl of placements.slice(0, 3)) {
    const { parts } = appState.cache(pl.type);
    for (const p of parts.slice(0, 4)) {
      rows.push({
        code: `${pl.code}-${p.localId}`, hallId: hall.id, placementId: pl.id, localId: p.localId,
        kind: p.kind, label: p.label, bracketType: pl.type, level: p.level,
        sizeMm: [100, 90, 80], material: '东北红松', damageIds: [],
        disassemblyOrder: p.disassemblyOrder, loadShare: p.loadShare, updatedAt: Date.now(),
      });
    }
  }
  const damage: DamageRecord[] = [{
    id: 'd1', componentCode: rows[0].code, hallId: hall.id, damageType: 'crack',
    severity: 3, description: '顺纹裂缝', photoKeys: [], recorder: '木工组',
    createdAt: Date.now(), status: 'open',
  }];
  const csv = archivesToCsv(hall, rows, damage);
  const lines = csv.replace(/^﻿/, '').split('\n');
  assert.equal(lines[0], '编号,殿宇,斗拱类型,斗拱位,层,构件类别,名称,长mm,宽mm,高mm,材料,拆卸序,受力份额,残损数');
  assert.equal(lines.length, rows.length + 1);
  // 残损件那行末列为 1，其余为 0
  const damagedLine = lines.find((l) => l.startsWith(rows[0].code))!;
  assert.ok(damagedLine.endsWith(',1'));
  const cleanLine = lines.find((l) => l.startsWith(rows[1].code))!;
  assert.ok(cleanLine.endsWith(',0'));
  // 含中文且无引号包裹（普通文本）
  assert.ok(lines[1].includes(hall.name));
});

test('CSV 转义：含逗号/引号的字段被双引号包裹', () => {
  const hall = seedHall();
  const rows: ComponentArchive[] = [{
    code: 'X-1', hallId: hall.id, placementId: 'p', localId: 'L0-M', kind: 'dou',
    label: '坐斗,特殊"刻口"', bracketType: 'jiao', level: 0, sizeMm: [1, 2, 3],
    material: '木', damageIds: [], disassemblyOrder: 0, loadShare: 0.5, updatedAt: 0,
  }];
  const csv = archivesToCsv(hall, rows, []);
  assert.ok(csv.includes('"坐斗,特殊""刻口"""'));
});
