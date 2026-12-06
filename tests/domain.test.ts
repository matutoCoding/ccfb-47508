import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAssemblySteps,
  buildBracketSpec,
  detectCollisions,
  distributeLoad,
  expandParts,
  placeBrackets,
  summarizePlacements,
} from '../src/core/bracket.ts';
import { seedHall } from '../src/core/state.ts';
import type { BracketType } from '../src/types.ts';

const TYPES: BracketType[] = ['zhutou', 'pingshen', 'jiao'];

test('三类斗拱拆装扫掠路径均无穿模', () => {
  for (const type of TYPES) {
    const spec = buildBracketSpec(type);
    const parts = expandParts(spec);
    const steps = buildAssemblySteps(parts, type);
    const reports = detectCollisions(parts, steps);
    const bad = reports.filter((r) => r.collided);
    assert.equal(bad.length, 0, `${type} 存在穿模: ${JSON.stringify(bad)}`);
    // 每步都有正净距
    assert.ok(reports.every((r) => r.clearance > 0), `${type} 存在零/负净距`);
    assert.equal(reports.length, parts.length);
  }
});

test('拆装顺序：顶层先拆、坐斗最后拆；同层先升后构件', () => {
  for (const type of TYPES) {
    const parts = expandParts(buildBracketSpec(type));
    const byOrder = [...parts].sort((a, b) => a.disassemblyOrder - b.disassemblyOrder);
    assert.equal(byOrder[byOrder.length - 1].kind, 'dou', `${type} 最后拆的应是坐斗`);
    const maxLevel = Math.max(...parts.map((p) => p.level));
    assert.equal(byOrder[0].level, maxLevel, `${type} 最先拆的应在最高层`);
    // 同层：升的序号小于主构件
    for (const level of new Set(parts.map((p) => p.level))) {
      const same = parts.filter((p) => p.level === level);
      const sheng = same.filter((p) => p.kind === 'sheng');
      const main = same.filter((p) => p.kind !== 'sheng');
      if (sheng.length && main.length) {
        assert.ok(Math.max(...sheng.map((p) => p.disassemblyOrder)) < Math.min(...main.map((p) => p.disassemblyOrder)));
      }
    }
  }
});

test('七开间大殿斗拱布点：4 角科、柱位柱头科、补间平身科', () => {
  const hall = seedHall();
  const placements = placeBrackets(hall);
  const s = summarizePlacements(placements);
  assert.equal(s.jiao, 4, '四角各一攒角科');
  // 周边柱位点：前后檐 (bays+1)×2 + 两山 (rafters+1)×2，减去 4 角柱重复；
  // 角柱放角科，柱头科 = 周边柱位点 - 4
  const perimeterSites = (hall.bays + 1) * 2 + (hall.rafters + 1) * 2 - 4;
  assert.equal(s.zhutou, perimeterSites - 4);
  // 补间：四面每间一攒平身科
  const inter = hall.bays * 2 + hall.rafters * 2;
  assert.equal(s.pingshen, inter);
  assert.equal(s.total, 4 + (perimeterSites - 4) + inter);
  // 角科旋转角互不相同且覆盖 0/±90/180
  const rots = new Set(placements.filter((p) => p.type === 'jiao').map((p) => p.rotation));
  assert.equal(rots.size, 4);
});

test('受力分配归一且坐斗传力份额最大', () => {
  const parts = expandParts(buildBracketSpec('pingshen'));
  const loads = distributeLoad(parts, 30);
  const sum = loads.reduce((s, l) => s + l.ratio, 0);
  assert.ok(Math.abs(sum - 1) < 1e-6);
  const dou = loads.find((l) => l.localId === 'L0-M')!;
  assert.equal(Math.max(...loads.map((l) => l.ratio)), dou.ratio);
});

test('装配路径为两段折线：先垂直起吊后水平移出', () => {
  const parts = expandParts(buildBracketSpec('jiao'));
  const steps = buildAssemblySteps(parts, 'jiao');
  for (const s of steps) {
    const [a, b, c] = s.path;
    assert.equal(a[0], b[0]);
    assert.equal(a[1], b[1], '第一段水平坐标不变（垂直起吊）');
    assert.ok(b[2] > a[2], '起吊点高于安装位');
    assert.equal(b[2], c[2], '第二段标高不变（水平移出）');
  }
});

test('静止装配状态下所有构件 AABB 互不重叠', () => {
  for (const type of TYPES) {
    const parts = expandParts(buildBracketSpec(type));
    for (let i = 0; i < parts.length; i++) {
      for (let j = i + 1; j < parts.length; j++) {
        const a = parts[i];
        const b = parts[j];
        const overlap = [0, 1, 2].every((k) =>
          Math.abs(a.position[k] - b.position[k]) < (a.size[k] + b.size[k]) / 2);
        assert.ok(!overlap, `${type} 静止状态 ${a.localId} 与 ${b.localId} 重叠`);
      }
    }
  }
});
