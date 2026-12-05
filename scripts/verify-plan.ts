/**
 * 拆装规划无穿模批量验证 (Node + tsx):
 *   npm run verify:plan
 * 对默认七开间殿宇的全部斗拱(60 攒)以及 3/5/7/9 踩、不同平身科密度做规划校验。
 */
import {
  buildPlan,
  createDefaultHall,
  generateBrackets,
  generateComponents,
  generateHallDataset,
} from '../src/core/generator';
import type { HallConfig } from '../src/core/types';

declare const process: { exit(code: number): never };

let failures = 0;
let totalPlans = 0;
let totalComponents = 0;

function verifyHall(hall: HallConfig, label: string): void {
  const { brackets, components, plans } = generateHallDataset(hall);
  totalComponents += components.length;
  console.log(`\n=== ${label} ===`);
  console.log(
    `殿宇: ${hall.bayCount}开间×${hall.depthBays}进深, 斗口${hall.doukouMm}mm, ${hall.steps}踩, 每间平身科${hall.pingshenPerBay}` +
      `\n斗拱 ${brackets.length} 攒 (柱头科 ${brackets.filter((b) => b.type === 'zhutou').length}, ` +
      `平身科 ${brackets.filter((b) => b.type === 'pingshen').length}, 角科 ${brackets.filter((b) => b.type === 'jiao').length}), ` +
      `构件 ${components.length} 件`,
  );

  const byType: Record<string, { n: number; comps: number; ok: number }> = {
    zhutou: { n: 0, comps: 0, ok: 0 },
    pingshen: { n: 0, comps: 0, ok: 0 },
    jiao: { n: 0, comps: 0, ok: 0 },
  };

  for (const b of brackets) {
    const plan = plans.get(b.id)!;
    totalPlans += 1;
    byType[b.type].n += 1;
    byType[b.type].comps += plan.totalSteps;
    if (plan.ok) byType[b.type].ok += 1;
    if (!plan.ok) {
      failures += 1;
      console.error(`  [FAIL] ${b.code} ${b.location}`);
      for (const chk of plan.checks) {
        console.error(`    - ${chk.ok ? 'PASS' : 'FAIL'} ${chk.name}: ${chk.detail}`);
      }
      for (const hit of plan.collisions.slice(0, 8)) {
        console.error(`    碰撞: ${hit.motionCode} ↔ ${hit.otherCode} @ ${hit.segment} 嵌入${hit.depth}dk`);
      }
    }
  }
  for (const [t, s] of Object.entries(byType)) {
    console.log(`  ${t.padEnd(10)} ${s.ok}/${s.n} 攒通过, 平均 ${(s.comps / Math.max(1, s.n)).toFixed(1)} 件/攒`);
  }
}

// 1) 测试殿宇: 七开间(用户指定)
verifyHall(createDefaultHall(0), '测试殿宇 · 七开间(默认)');

// 2) 踩数矩阵
for (const steps of [3, 5, 7, 9]) {
  const h = createDefaultHall(0);
  h.steps = steps;
  verifyHall(h, `踩数矩阵 ${steps}踩`);
}

// 3) 平身科密度
for (const p of [1, 3]) {
  const h = createDefaultHall(0);
  h.pingshenPerBay = p;
  verifyHall(h, `平身科密度 ${p} 攒/间`);
}

// 4) 单攒直接校验 + 打印一攒样例顺序(柱头科)
{
  const hall = createDefaultHall(0);
  const brackets = generateBrackets(hall);
  const zt = brackets.find((b) => b.type === 'zhutou')!;
  const comps = generateComponents(hall, zt);
  const plan = buildPlan(zt, comps);
  console.log(`\n=== 样例拆装顺序 ${zt.code} ${zt.location} (${plan.totalSteps}步) ===`);
  plan.motions.slice(0, 12).forEach((m) => {
    console.log(`  ${String(m.removeIndex + 1).padStart(2)}. ${m.code}  ${m.name.padEnd(22)} → 槽位 ${String.fromCharCode(65 + m.slot.row)}${m.slot.col + 1}`);
  });
  console.log(`  ... 共 ${plan.totalSteps} 步`);
  console.log('校验项:');
  for (const c of plan.checks) console.log(`  [${c.ok ? 'PASS' : 'FAIL'}] ${c.name}: ${c.detail}`);
}

console.log(`\n----------------------------------------`);
console.log(`共校验规划 ${totalPlans} 攒, 构件 ${totalComponents} 件, 失败规划 ${failures} 个`);
if (failures > 0) {
  console.error('VERIFY FAILED: 存在穿模/约束问题');
  process.exit(1);
}
console.log('VERIFY OK: 全部拆装路径无超差穿模');
