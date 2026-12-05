/**
 * 殿宇布局 + 斗拱参数化生成 + 拆装路径规划 + 无穿模校验。
 *
 * 坐标系(每攒斗拱局部, 单位 dk=斗口):
 *   X = 檐面横向(拱长度方向), Z = 出跳方向(翘/昂长度方向, 向外), Y = 竖直向上。
 * 构件几何以自身中心为原点、长度轴沿 +X 构建, 用 rotY 转向。
 *
 * 防穿模核心策略(自己写的装配约束):
 *  1. 生成顺序严格自底向上, 每个构件占据独立的竖直层带; 同层带内各构件
 *     平面(XZ)投影互不相交(交叉的拱/翘安排在不同高度层带, 由斗/升过渡)。
 *  2. 拆卸顺序 = 装配顺序逆序(自顶向下)。拆某件时, 其上方所有件已入托盘。
 *  3. 每件路径 = 原位 → 竖直起吊到全局高空净空 → 水平平移到托盘槽上方
 *     → 竖直落入编号槽位。高空段高于全部安装构件; 托盘槽位网格互不重叠且
 *     整体位于斗拱投影之外。装回沿同一路径逆放, 路径天然可逆。
 *  4. validatePlan() 对全部路径段做 AABB 扫掠检测, 并用 scripts/verify-plan.ts
 *     对七开间全殿 60 攒(及各踩数/各类型)批量验证。
 */
import { DIM, JUMP_DK, TYPE_CODE, TYPE_LABEL, jumpsOfSteps } from './doukou';
import type {
  AssemblyPlan,
  BracketInstance,
  BracketType,
  CheckResult,
  CollisionHit,
  ComponentSpec,
  HallConfig,
  PartMotion,
  PathKeyframe,
  Vec3,
} from './types';
import { pad2 } from './util';

/** 尺寸表 PartDim(长L/高H/宽W) → 构件包围盒 Vec3(x=长轴, y=高, z=宽) */
function dimVec(d: { L: number; H: number; W: number }): Vec3 {
  return { x: d.L, y: d.H, z: d.W };
}

/* ------------------------------------------------------------------ */
/* 测试殿宇: 自己造的一座七开间清代大殿                                 */
/* ------------------------------------------------------------------ */

export function createDefaultHall(now = Date.now()): HallConfig {
  return {
    id: 'hall-qijian-001',
    name: '测试殿宇 · 七开间清代大殿',
    bayCount: 7,
    depthBays: 3,
    bayWidthM: 4.2,
    depthBayM: 3.6,
    doukouMm: 110,
    pingshenPerBay: 2,
    steps: 7,
    eaveOverhangM: 1.5,
    roofLoadKPa: 3.2,
    builtin: true,
    createdAt: now,
    updatedAt: now,
  };
}

/** 台基顶面标高 / 柱高 / 平板枋厚度 → 大斗底面世界标高(米) */
export const PLATFORM_H_M = 0.6;
export const COLUMN_H_M = 4.0;
export const PLATE_H_M = 0.35;
export const BRACKET_BASE_Y_M = PLATFORM_H_M + COLUMN_H_M + PLATE_H_M; // 4.95

export function doukouToM(hall: HallConfig, dk: number): number {
  return (dk * hall.doukouMm) / 1000;
}

interface GridPoint {
  i: number;
  j: number;
  x: number;
  z: number;
}

/** 柱网(米, 殿宇中心为原点; X=面阔, Z=进深; 前檐在 +Z) */
export function columnGrid(hall: HallConfig): { xs: number[]; zs: number[]; points: GridPoint[] } {
  const W = hall.bayCount * hall.bayWidthM;
  const D = hall.depthBays * hall.depthBayM;
  const xs = Array.from({ length: hall.bayCount + 1 }, (_, i) => -W / 2 + i * hall.bayWidthM);
  const zs = Array.from({ length: hall.depthBays + 1 }, (_, j) => -D / 2 + j * hall.depthBayM);
  const points: GridPoint[] = [];
  for (let j = 0; j < zs.length; j++) {
    for (let i = 0; i < xs.length; i++) points.push({ i, j, x: xs[i], z: zs[j] });
  }
  return { xs, zs, points };
}

/** 由偏航角求本地 +X / +Z 的世界像(与 three.js Y 旋转一致) */
export function yawFrame(yaw: number): { tan: Vec3; out: Vec3 } {
  return {
    tan: { x: Math.cos(yaw), y: 0, z: -Math.sin(yaw) },
    out: { x: Math.sin(yaw), y: 0, z: Math.cos(yaw) },
  };
}

interface RawBracket {
  type: BracketType;
  x: number;
  z: number;
  yaw: number;
  location: string;
  side: BracketInstance['side'];
  gridI: number;
  gridJ: number;
  bayIndex?: number;
}

/** 规划全殿全部斗拱攒位: 角科4 + 柱头科( perimeter 柱 ) + 平身科(各开间插值) */
export function planBracketLayout(hall: HallConfig): RawBracket[] {
  const { xs, zs } = columnGrid(hall);
  const raws: RawBracket[] = [];
  const p = hall.pingshenPerBay;

  const isCorner = (i: number, j: number) =>
    (i === 0 || i === hall.bayCount) && (j === 0 || j === hall.depthBays);
  const sideOf = (i: number, j: number): RawBracket['side'] => {
    if (j === hall.depthBays) return 'front';
    if (j === 0) return 'back';
    if (i === 0) return 'left';
    return 'right';
  };
  // 各檐面的偏航: 本地 +Z = 出跳外向
  const yawOfSide = (side: RawBracket['side']): number => {
    switch (side) {
      case 'front':
        return 0; // out +Z
      case 'back':
        return Math.PI; // out -Z
      case 'right':
        return Math.PI / 2; // out +X
      case 'left':
        return -Math.PI / 2; // out -X
      default:
        return 0;
    }
  };

  // 1) 檐柱上的斗拱: 角柱→角科, 其余 perimeter 柱→柱头科
  for (let j = 0; j < zs.length; j++) {
    for (let i = 0; i < xs.length; i++) {
      const perimeter = i === 0 || i === hall.bayCount || j === 0 || j === hall.depthBays;
      if (!perimeter) continue;
      const corner = isCorner(i, j);
      const side = sideOf(i, j);
      if (corner) {
        // 四角偏航: 让配方的 (+X,+Z) 对角系统对准实际外角象限
        const right = i === hall.bayCount;
        const front = j === hall.depthBays;
        const yaw = right && front ? 0 : !right && front ? -Math.PI / 2 : !right && !front ? Math.PI : Math.PI / 2;
        raws.push({
          type: 'jiao',
          x: xs[i],
          z: zs[j],
          yaw,
          location: `${sideName(side)}转角 · 角科`,
          side: 'corner',
          gridI: i,
          gridJ: j,
        });
      } else {
        raws.push({
          type: 'zhutou',
          x: xs[i],
          z: zs[j],
          yaw: yawOfSide(side),
          location: `${sideName(side)}檐 · 柱位(${i + 1}/${hall.bayCount + 1})`,
          side,
          gridI: i,
          gridJ: j,
        });
      }
    }
  }

  // 2) 平身科: 每个檐面开间段内均匀布置 p 攒
  // 前/后檐: 沿 X 分段
  for (const j of [0, hall.depthBays]) {
    const side: RawBracket['side'] = j === hall.depthBays ? 'front' : 'back';
    const yaw = yawOfSide(side);
    for (let i = 0; i < hall.bayCount; i++) {
      for (let k = 1; k <= p; k++) {
        const f = k / (p + 1);
        raws.push({
          type: 'pingshen',
          x: xs[i] + (xs[i + 1] - xs[i]) * f,
          z: zs[j],
          yaw,
          location: `${sideName(side)} · 第${i + 1}开间 · 平身科${k}`,
          side,
          gridI: i,
          gridJ: j,
          bayIndex: i + 1,
        });
      }
    }
  }
  // 山面(左/右): 沿 Z 分段(进深间)
  for (const i of [0, hall.bayCount]) {
    const side: RawBracket['side'] = i === hall.bayCount ? 'right' : 'left';
    const yaw = yawOfSide(side);
    for (let j = 0; j < hall.depthBays; j++) {
      for (let k = 1; k <= p; k++) {
        const f = k / (p + 1);
        raws.push({
          type: 'pingshen',
          x: xs[i],
          z: zs[j] + (zs[j + 1] - zs[j]) * f,
          yaw,
          location: `${sideName(side)} · 第${j + 1}进深 · 平身科${k}`,
          side,
          gridI: i,
          gridJ: j,
          bayIndex: j + 1,
        });
      }
    }
  }
  return raws;
}

export function sideName(side: RawBracket['side']): string {
  switch (side) {
    case 'front':
      return '前檐';
    case 'back':
      return '后檐';
    case 'left':
      return '西山';
    case 'right':
      return '东山';
    case 'corner':
      return '角';
  }
}

/** 生成全殿斗拱实例(带稳定编号) */
export function generateBrackets(hall: HallConfig, now = Date.now()): BracketInstance[] {
  const raws = planBracketLayout(hall);
  const counters: Record<BracketType, number> = { zhutou: 0, pingshen: 0, jiao: 0 };
  return raws.map((r) => {
    counters[r.type] += 1;
    const code = `BG-${TYPE_CODE[r.type]}-${pad2(counters[r.type])}`;
    const frame = yawFrame(r.yaw);
    return {
      id: `BR-${code}`,
      code,
      hallId: hall.id,
      type: r.type,
      typeName: TYPE_LABEL[r.type],
      location: r.location,
      side: r.side,
      gridI: r.gridI,
      gridJ: r.gridJ,
      bayIndex: r.bayIndex,
      frame,
      yaw: r.yaw,
      positionM: { x: r.x, y: BRACKET_BASE_Y_M, z: r.z },
      steps: hall.steps,
      componentIds: [],
      createdAt: now,
    };
  });
}

/* ------------------------------------------------------------------ */
/* 构件参数化生成                                                       */
/* ------------------------------------------------------------------ */

interface AddCtx {
  hall: HallConfig;
  bracket: BracketInstance;
  out: ComponentSpec[];
  seq: number;
}

function addPart(
  ctx: AddCtx,
  init: Omit<ComponentSpec, 'id' | 'code' | 'bracketId' | 'hallId' | 'seq' | 'removeOrder'>,
): ComponentSpec {
  const seq = ctx.seq;
  const n = ctx.out.length + 1;
  const spec: ComponentSpec = {
    ...init,
    id: `CMP-${ctx.bracket.code}-C${pad2(n)}`,
    code: `${ctx.bracket.code}-C${pad2(n)}`,
    bracketId: ctx.bracket.id,
    hallId: ctx.hall.id,
    seq,
    removeOrder: -1, // 稍后按 seq 逆序回填
  };
  ctx.out.push(spec);
  ctx.seq += 1;
  return spec;
}

/** 一攒标准正交斗拱(柱头科/平身科共用配方, 柱头科坐斗加大) */
function buildStandard(ctx: AddCtx): void {
  const J = jumpsOfSteps(ctx.hall.steps);
  const isZT = ctx.bracket.type === 'zhutou';

  // —— 1. 坐斗(大斗) ——
  const zd = isZT ? { L: 3.6, H: 2.2, W: 3.6 } : DIM.zuodou;
  const zuo = addPart(ctx, {
    kind: 'dou',
    subtype: isZT ? '柱头坐斗' : '坐斗',
    name: isZT ? '柱头大斗' : '坐斗(大斗)',
    category: '斗',
    pos: { x: 0, y: zd.H / 2, z: 0 },
    rotY: 0,
    size: dimVec(zd),
    params: { 面阔: zd.L, 进深: zd.W, 高: zd.H },
    role: 'base-dou',
    tier: 0,
    joint: { id: 'J-zuo', label: '坐斗十字口 — 正心瓜拱 / 头翘', mateId: '', axis: { x: 0, y: 1, z: 0 }, tenonLengthDk: 0.9 },
  });

  // —— 2. 正心瓜拱(沿 X, z=0), 座于坐斗顶 ——
  const g1 = DIM.zhengxinGua;
  const yG1 = zd.H + g1.H / 2;
  const gua = addPart(ctx, {
    kind: 'gong', subtype: '正心瓜拱', name: '正心瓜拱', category: '拱',
    pos: { x: 0, y: yG1, z: 0 }, rotY: 0, size: { x: g1.L, y: g1.H, z: g1.W },
    params: { 长: g1.L, 高: g1.H, 厚: g1.W }, role: 'zhengxin-gong-low', tier: 1,
    joint: { id: 'J-g1', label: '瓜拱拱脚榫 — 坐斗卯口', mateId: zuo.id, axis: { x: 0, y: 1, z: 0 }, tenonLengthDk: 0.8 },
  });

  // —— 3. 瓜拱两端三才升 ——
  const sc = DIM.sancaiSheng;
  const yS1 = zd.H + g1.H + sc.H / 2;
  const xEnd1 = g1.L / 2 - 0.55;
  const shengL = addPart(ctx, {
    kind: 'sheng', subtype: '三才升', name: '三才升(左)', category: '升',
    pos: { x: -xEnd1, y: yS1, z: 0 }, rotY: 0, size: dimVec(sc),
    params: { 面阔: sc.L, 高: sc.H, 进深: sc.W }, role: 'end-sheng', tier: 2,
    joint: { id: 'J-s1l', label: '拱端榫 — 三才升卯口', mateId: gua.id, axis: { x: 0, y: 1, z: 0 }, tenonLengthDk: 0.6 },
  });
  addPart(ctx, {
    kind: 'sheng', subtype: '三才升', name: '三才升(右)', category: '升',
    pos: { x: xEnd1, y: yS1, z: 0 }, rotY: 0, size: dimVec(sc),
    params: { 面阔: sc.L, 高: sc.H, 进深: sc.W }, role: 'end-sheng', tier: 2,
    joint: { id: 'J-s1r', label: '拱端榫 — 三才升卯口', mateId: gua.id, axis: { x: 0, y: 1, z: 0 }, tenonLengthDk: 0.6 },
  });

  // —— 4. 正心万拱(沿 X), 承于两端三才升 ——
  const g2 = DIM.zhengxinWan;
  const yG2 = zd.H + g1.H + sc.H + g2.H / 2;
  const wan = addPart(ctx, {
    kind: 'gong', subtype: '正心万拱', name: '正心万拱', category: '拱',
    pos: { x: 0, y: yG2, z: 0 }, rotY: 0, size: { x: g2.L, y: g2.H, z: g2.W },
    params: { 长: g2.L, 高: g2.H, 厚: g2.W }, role: 'zhengxin-gong-high', tier: 3,
    joint: { id: 'J-g2', label: '万拱底榫 — 三才升顶卯', mateId: shengL.id, axis: { x: 0, y: 1, z: 0 }, tenonLengthDk: 0.7 },
  });

  // —— 5. 万拱两端槽升子 ——
  const yS2 = zd.H + g1.H + sc.H + g2.H + sc.H / 2;
  const xEnd2 = g2.L / 2 - 0.6;
  addPart(ctx, {
    kind: 'sheng', subtype: '槽升子', name: '槽升子(左)', category: '升',
    pos: { x: -xEnd2, y: yS2, z: 0 }, rotY: 0, size: dimVec(sc),
    params: { 面阔: sc.L, 高: sc.H, 进深: sc.W }, role: 'end-sheng', tier: 4,
    joint: { id: 'J-s2l', label: '万拱端榫 — 槽升子卯口', mateId: wan.id, axis: { x: 0, y: 1, z: 0 }, tenonLengthDk: 0.6 },
  });
  addPart(ctx, {
    kind: 'sheng', subtype: '槽升子', name: '槽升子(右)', category: '升',
    pos: { x: xEnd2, y: yS2, z: 0 }, rotY: 0, size: dimVec(sc),
    params: { 面阔: sc.L, 高: sc.H, 进深: sc.W }, role: 'end-sheng', tier: 4,
    joint: { id: 'J-s2r', label: '万拱端榫 — 槽升子卯口', mateId: wan.id, axis: { x: 0, y: 1, z: 0 }, tenonLengthDk: 0.6 },
  });

  // —— 6. 中央交接斗(正心顶层, 径向挑出系统的枢纽) ——
  const db = DIM.shibaDou;
  const yHub = zd.H + g1.H + sc.H + g2.H + sc.H + db.H / 2;
  const hub = addPart(ctx, {
    kind: 'dou', subtype: '十八斗', name: '中央十八斗(交互斗)', category: '斗',
    pos: { x: 0, y: yHub, z: 0 }, rotY: 0, size: dimVec(db),
    params: { 面阔: db.L, 高: db.H, 进深: db.W }, role: 'hub-dou', tier: 5,
    joint: { id: 'J-hub', label: '交互斗口 — 头翘尾榫', mateId: zuo.id, axis: { x: 0, y: 1, z: 0 }, tenonLengthDk: 0.8 },
  });

  // —— 7. 逐跳挑出: 径向翘/昂 → 跳头十八斗 → 横拱 → 端升 ——
  //    每跳自成竖直层带并逐级抬高, 保证同层带平面投影不相交。
  let prevTop = yHub + db.H / 2; // 中央斗顶
  for (let j = 1; j <= J; j++) {
    const isQiao = j === 1; // 七踩=单翘重昂: 第一跳头翘, 其后为昂
    const radDim = isQiao ? DIM.touQiao : j === 2 ? DIM.touAng : DIM.erAng;
    const radKind = isQiao ? 'gong' : 'ang';
    const radSub = isQiao ? '头翘(华拱)' : j === 2 ? '头昂' : '二昂';
    const radName = isQiao ? '头翘' : j === 2 ? '头昂' : '二昂';
    const zCenter = (j - 0.5) * JUMP_DK;
    // 径向件座于前一节点顶面(首跳座中央交互斗)
    const yRad = prevTop + radDim.H / 2 - 0.05;
    const rad = addPart(ctx, {
      kind: radKind, subtype: radSub, name: `${radName}·第${j}跳`, category: isQiao ? '拱' : '昂',
      pos: { x: 0, y: yRad, z: zCenter }, rotY: -Math.PI / 2, size: { x: radDim.L, y: radDim.H, z: radDim.W },
      params: { 长: radDim.L, 高: radDim.H, 厚: radDim.W, 跳距: JUMP_DK },
      role: isQiao ? 'qiao-radial' : `ang-radial-${j}`, tier: 5 + j * 3,
      joint: {
        id: `J-rad-${j}`, label: `${radName}尾榫 — 前节点斗口`, mateId: hub.id,
        axis: { x: 0, y: 0, z: 1 }, tenonLengthDk: 0.9,
      },
    });
    prevTop = yRad + radDim.H / 2;

    // 跳头十八斗(位于 z = j*JUMP)
    const yD = prevTop + db.H / 2 - 0.05;
    const douJ = addPart(ctx, {
      kind: 'dou', subtype: '十八斗', name: `跳头十八斗·第${j}跳`, category: '斗',
      pos: { x: 0, y: yD, z: j * JUMP_DK }, rotY: 0, size: dimVec(db),
      params: { 面阔: db.L, 高: db.H, 进深: db.W }, role: 'jump-dou', tier: 5 + j * 3 + 1,
      joint: { id: `J-dou-${j}`, label: `${radName}头榫 — 十八斗卯口`, mateId: rad.id, axis: { x: 0, y: 1, z: 0 }, tenonLengthDk: 0.8 },
    });
    prevTop = yD + db.H / 2;

    // 该跳横拱(沿 X): j=1 外拽瓜拱, j=2 外拽万拱, j=3 厢拱
    const crossDim = j === 1 ? DIM.waiGua : j === 2 ? DIM.waiWan : DIM.xiang;
    const crossSub = j === 1 ? '外拽瓜拱' : j === 2 ? '外拽万拱' : '厢拱';
    const yC = prevTop + crossDim.H / 2 - 0.05;
    const cross = addPart(ctx, {
      kind: 'gong', subtype: crossSub, name: `${crossSub}·第${j}跳`, category: '拱',
      pos: { x: 0, y: yC, z: j * JUMP_DK }, rotY: 0, size: { x: crossDim.L, y: crossDim.H, z: crossDim.W },
      params: { 长: crossDim.L, 高: crossDim.H, 厚: crossDim.W }, role: `cross-gong-${j}`, tier: 5 + j * 3 + 2,
      joint: { id: `J-cg-${j}`, label: `${crossSub}底榫 — 十八斗卯口`, mateId: douJ.id, axis: { x: 0, y: 1, z: 0 }, tenonLengthDk: 0.7 },
    });
    prevTop = yC + crossDim.H / 2;

    // 横拱两端升
    const yE = prevTop + sc.H / 2 - 0.05;
    const xE = crossDim.L / 2 - 0.6;
    addPart(ctx, {
      kind: 'sheng', subtype: '三才升', name: `${crossSub}端升(左)·${j}`, category: '升',
      pos: { x: -xE, y: yE, z: j * JUMP_DK }, rotY: 0, size: dimVec(sc),
      params: { 面阔: sc.L, 高: sc.H, 进深: sc.W }, role: 'cross-end-sheng', tier: 5 + j * 3 + 3,
      joint: { id: `J-es${j}l`, label: '横拱端榫 — 端升卯口', mateId: cross.id, axis: { x: 0, y: 1, z: 0 }, tenonLengthDk: 0.5 },
    });
    addPart(ctx, {
      kind: 'sheng', subtype: '三才升', name: `${crossSub}端升(右)·${j}`, category: '升',
      pos: { x: xE, y: yE, z: j * JUMP_DK }, rotY: 0, size: dimVec(sc),
      params: { 面阔: sc.L, 高: sc.H, 进深: sc.W }, role: 'cross-end-sheng', tier: 5 + j * 3 + 3,
      joint: { id: `J-es${j}r`, label: '横拱端榫 — 端升卯口', mateId: cross.id, axis: { x: 0, y: 1, z: 0 }, tenonLengthDk: 0.5 },
    });
    prevTop = yE + sc.H / 2;
  }
}

/**
 * 角科: 角斗 + 沿两檐面的两套挑出系统 + 45° 对角角昂。
 * 两套系统在角部平面投影必然相交, 故采用「错层」约束:
 *   前檐向(z)系统自角斗顶起, 第一层头翘与角斗口相接;
 *   两系统在角部交叉的同一层带处, 增设一枚「交角斗」座于 z 向头翘之上,
 *   山面向(x)系统整体抬高一个层带、由交角斗承托。
 * 这样任意平面相交的构件其 Y 层带互不重叠(仅 0.05dk 座接公差),
 * 配合自顶向下的拆卸顺序, 竖直起吊路径无穿模(verify-plan 批量验证)。
 */
function buildJiao(ctx: AddCtx): void {
  const J = jumpsOfSteps(ctx.hall.steps);
  const jd = DIM.jiaodou;
  const jiaoDou = addPart(ctx, {
    kind: 'dou', subtype: '角科坐斗(角斗)', name: '角科坐斗', category: '斗',
    pos: { x: 0, y: jd.H / 2, z: 0 }, rotY: 0, size: dimVec(jd),
    params: { 面阔: jd.L, 高: jd.H, 进深: jd.W }, role: 'corner-base-dou', tier: 0,
    joint: { id: 'J-jd', label: '角斗三向十字口 — 两向拱与角昂', mateId: '', axis: { x: 0, y: 1, z: 0 }, tenonLengthDk: 1.0 },
  });

  const sc = DIM.sancaiSheng;
  const db = DIM.shibaDou;

  /**
   * 沿单一檐面方向的挑出系统(与 buildStandard 同构)。
   * axis='z': 径向沿 +Z(rotY=-π/2), 横拱沿 X;
   * axis='x': 径向沿 +X(rotY=0), 横拱沿 Z(rotY=-π/2)。
   * startTop: 该系统第一枚径向件所座构件的顶面标高(dk)。
   */
  const buildArmSystem = (axis: 'z' | 'x', startTop: number, tierBase: number, nameTag: string): number => {
    const radRot = axis === 'z' ? -Math.PI / 2 : 0;
    const crossRot = axis === 'z' ? 0 : -Math.PI / 2;
    const along = (dist: number): Vec3 => (axis === 'z' ? { x: 0, y: 0, z: dist } : { x: dist, y: 0, z: 0 });
    const stationPos = (alongDist: number, y: number): Vec3 =>
      axis === 'z' ? { x: 0, y, z: alongDist } : { x: alongDist, y, z: 0 };
    const endPos = (crossHalf: number, y: number, station: number): Vec3 =>
      axis === 'z' ? { x: crossHalf, y, z: station } : { x: station, y, z: crossHalf };

    let prevTop = startTop;
    for (let j = 1; j <= J; j++) {
      const isQiao = j === 1;
      const radDim = isQiao ? DIM.touQiao : j === 2 ? DIM.touAng : DIM.erAng;
      const radKind = isQiao ? ('gong' as const) : ('ang' as const);
      const face = axis === 'z' ? '前檐' : '山面';
      const radSub = isQiao ? `角科${face}头翘` : j === 2 ? `角科${face}头昂` : `角科${face}二昂`;

      const yRad = prevTop + radDim.H / 2 - 0.05;
      const rc = along((j - 0.5) * JUMP_DK);
      const rad = addPart(ctx, {
        kind: radKind, subtype: radSub, name: `${radSub}·${j}`, category: isQiao ? '拱' : '昂',
        pos: { x: rc.x, y: yRad, z: rc.z }, rotY: radRot, size: { x: radDim.L, y: radDim.H, z: radDim.W },
        params: { 长: radDim.L, 高: radDim.H, 厚: radDim.W }, role: `jiao-radial-${axis}-${j}`, tier: tierBase + j * 3,
        joint: { id: `J-jr-${axis}-${j}`, label: `${radSub}尾榫 — 角部斗口`, mateId: jiaoDou.id, axis: axis === 'z' ? { x: 0, y: 0, z: 1 } : { x: 1, y: 0, z: 0 }, tenonLengthDk: 0.9 },
      });
      prevTop = yRad + radDim.H / 2;

      const st = j * JUMP_DK;
      const yD = prevTop + db.H / 2 - 0.05;
      const douJ = addPart(ctx, {
        kind: 'dou', subtype: '十八斗', name: `角科${face}跳头十八斗·${j}`, category: '斗',
        pos: stationPos(st, yD), rotY: 0, size: dimVec(db), params: { 面阔: db.L, 高: db.H, 进深: db.W },
        role: `jiao-dou-${axis}-${j}`, tier: tierBase + j * 3 + 1,
        joint: { id: `J-jd2-${axis}-${j}`, label: '径向构件头榫 — 十八斗卯口', mateId: rad.id, axis: { x: 0, y: 1, z: 0 }, tenonLengthDk: 0.8 },
      });
      prevTop = yD + db.H / 2;

      const crossDim = j === 1 ? DIM.waiGua : j === 2 ? DIM.waiWan : DIM.xiang;
      const crossSub = j === 1 ? `角${face}外拽瓜拱` : j === 2 ? `角${face}外拽万拱` : `角${face}厢拱`;
      const yC = prevTop + crossDim.H / 2 - 0.05;
      const cross = addPart(ctx, {
        kind: 'gong', subtype: crossSub, name: `${crossSub}·${j}`, category: '拱',
        pos: stationPos(st, yC), rotY: crossRot, size: { x: crossDim.L, y: crossDim.H, z: crossDim.W },
        params: { 长: crossDim.L, 高: crossDim.H, 厚: crossDim.W }, role: `jiao-cross-${axis}-${j}`, tier: tierBase + j * 3 + 2,
        joint: { id: `J-jc-${axis}-${j}`, label: '横拱底榫 — 十八斗卯口', mateId: douJ.id, axis: { x: 0, y: 1, z: 0 }, tenonLengthDk: 0.7 },
      });
      prevTop = yC + crossDim.H / 2;

      const yE = prevTop + sc.H / 2 - 0.05;
      const xE = crossDim.L / 2 - 0.6;
      for (const sign of [-1, 1]) {
        addPart(ctx, {
          kind: 'sheng', subtype: '三才升', name: `角科${face}横拱端升·${j}·${sign > 0 ? 'A' : 'B'}`, category: '升',
          pos: endPos(sign * xE, yE, st), rotY: crossRot, size: dimVec(sc), params: { 面阔: sc.L, 高: sc.H, 进深: sc.W },
          role: `jiao-sheng-${axis}-${j}`, tier: tierBase + j * 3 + 3,
          joint: { id: `J-jes-${axis}-${j}-${sign}`, label: '横拱端榫 — 端升卯口', mateId: cross.id, axis: { x: 0, y: 1, z: 0 }, tenonLengthDk: 0.5 },
        });
      }
      prevTop = yE + sc.H / 2;
    }
    void nameTag;
    return prevTop;
  };

  // 前檐向(z)系统: 直接座于角斗
  const topZ = buildArmSystem('z', jd.H, 1, 'front');

  // 角部交角斗: 座于 z 向头翘顶(头翘顶 = jd.H + touQiao.H - 0.05)
  const zQiaoTop = jd.H + DIM.touQiao.H - 0.05;
  const connectorH = 0.9;
  const connector = addPart(ctx, {
    kind: 'dou', subtype: '交角斗(搭角)', name: '角科交角斗', category: '斗',
    pos: { x: 0, y: zQiaoTop + connectorH / 2, z: 0 }, rotY: 0, size: { x: 1.8, y: connectorH, z: 1.8 },
    params: { 面阔: 1.8, 高: connectorH, 进深: 1.8 }, role: 'corner-connector-dou', tier: 20,
    joint: { id: 'J-jconn', label: '交角斗 — 两向头翘搭角咬合', mateId: jiaoDou.id, axis: { x: 0, y: 1, z: 0 }, tenonLengthDk: 0.7 },
  });
  const connectorTop = zQiaoTop + connectorH;

  // 山面向(x)系统: 整体错层高起, 由交角斗承托
  const topX = buildArmSystem('x', connectorTop, 40, 'side');

  // 对角角昂(45°), 居于两系统之上的独立高层带
  const ja = DIM.jiaoAng;
  const yDiag = Math.max(topZ, topX) + ja.H / 2 + 0.4;
  const diagCenterDist = (J * JUMP_DK) / 2 + 0.6;
  // 本地 +X 映到 (1,0,1)/√2 → rotY = -π/4
  addPart(ctx, {
    kind: 'ang', subtype: '角昂(45°)', name: '对角角昂', category: '昂',
    pos: { x: diagCenterDist / Math.SQRT2, y: yDiag, z: diagCenterDist / Math.SQRT2 },
    rotY: -Math.PI / 4, size: { x: ja.L, y: ja.H, z: ja.W },
    params: { 长: ja.L, 高: ja.H, 厚: ja.W, 方向角: 45 }, role: 'corner-diagonal-ang', tier: 99,
    joint: { id: 'J-jang', label: '角昂尾榫 — 角斗斜口', mateId: connector.id, axis: { x: 1, y: 0, z: 1 }, tenonLengthDk: 1.0 },
  });
}

/** 生成一攒斗拱的全部构件(装配顺序) */
export function generateComponents(hall: HallConfig, bracket: BracketInstance): ComponentSpec[] {
  const ctx: AddCtx = { hall, bracket, out: [], seq: 0 };
  if (bracket.type === 'jiao') buildJiao(ctx);
  else buildStandard(ctx);
  // 回填拆卸顺序(逆序)
  const n = ctx.out.length;
  ctx.out.forEach((c, i) => {
    c.seq = i;
    c.removeOrder = n - 1 - i;
  });
  bracket.componentIds = ctx.out.map((c) => c.id);
  return ctx.out;
}

/* ------------------------------------------------------------------ */
/* AABB 工具与路径规划 + 校验                                           */
/* ------------------------------------------------------------------ */

interface AABB {
  min: Vec3;
  max: Vec3;
}

/** 绕 Y 旋转后的中心盒 → 世界 AABB */
export function rotatedAABB(pos: Vec3, rotY: number, size: Vec3): AABB {
  const cos = Math.cos(rotY);
  const sin = Math.sin(rotY);
  const hx = size.x / 2;
  const hy = size.y / 2;
  const hz = size.z / 2;
  // 盒 8 角
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const lx = sx * hx;
        const ly = sy * hy;
        const lz = sz * hz;
        // three.js Y 旋转: x' = x cos + z sin; z' = -x sin + z cos
        const wx = pos.x + lx * cos + lz * sin;
        const wy = pos.y + ly;
        const wz = pos.z - lx * sin + lz * cos;
        minX = Math.min(minX, wx); maxX = Math.max(maxX, wx);
        minY = Math.min(minY, wy); maxY = Math.max(maxY, wy);
        minZ = Math.min(minZ, wz); maxZ = Math.max(maxZ, wz);
      }
    }
  }
  return { min: { x: minX, y: minY, z: minZ }, max: { x: maxX, y: maxY, z: maxZ } };
}

function overlapDepth(a: AABB, b: AABB): number {
  const ox = Math.min(a.max.x, b.max.x) - Math.max(a.min.x, b.min.x);
  const oy = Math.min(a.max.y, b.max.y) - Math.max(a.min.y, b.min.y);
  const oz = Math.min(a.max.z, b.max.z) - Math.max(a.min.z, b.min.z);
  if (ox <= 0 || oy <= 0 || oz <= 0) return 0;
  return Math.min(ox, oy, oz);
}

function lerpVec(a: Vec3, b: Vec3, t: number): Vec3 {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t };
}

/** 托盘与场景常量(dk) */
export const TRAY = {
  GROUND_Y: -9, // 柱脚/地面
  SLAB_TOP_Y: -8.6, // 托盘板面
  COLS: 5,
  CELL: 11.5, // 槽格边长(容纳最长万拱 9.4 + 余量)
  CENTER_X: 42, // 托盘中心(本地 +X 侧)
  CENTER_Z: 0,
  PAD: 10.6,
};

/** 托盘槽位编号 → 字母行+数字列 */
export function slotLabel(col: number, row: number): string {
  return `${String.fromCharCode(65 + row)}${col + 1}`;
}

/** 为一攒斗拱构建拆装规划并做无穿模校验 */
export function buildPlan(bracket: BracketInstance, components: ComponentSpec[]): AssemblyPlan {
  const ordered = [...components].sort((a, b) => a.removeOrder - b.removeOrder);
  const n = ordered.length;
  const rows = Math.ceil(n / TRAY.COLS);
  const maxTopY = Math.max(...components.map((c) => c.pos.y + c.size.y / 2));
  const HOIST_MARGIN = 3.0;

  // 槽位分配(按拆卸顺序依次入格, 编号即槽号)
  const slotOf = new Map<string, { col: number; row: number }>();
  ordered.forEach((c, idx) => {
    const col = idx % TRAY.COLS;
    const row = Math.floor(idx / TRAY.COLS);
    slotOf.set(c.id, { col, row });
  });

  const motions: PartMotion[] = ordered.map((c, idx) => {
    const slot = slotOf.get(c.id)!;
    // 构件落在凸起的槽垫顶面(槽垫顶 = SLAB_TOP_Y + 0.12)
    const parkY = TRAY.SLAB_TOP_Y + 0.12 + c.size.y / 2;
    const park: Vec3 = {
      x: TRAY.CENTER_X + (slot.col - (TRAY.COLS - 1) / 2) * TRAY.CELL,
      y: parkY,
      z: TRAY.CENTER_Z + (slot.row - (rows - 1) / 2) * TRAY.CELL,
    };
    const hoistY = maxTopY + HOIST_MARGIN + c.size.y / 2;
    const installed: Vec3 = { ...c.pos };
    const frames: PathKeyframe[] = [
      { pos: installed, stage: 'installed', note: `就位 ${c.code} · ${c.name}` },
      { pos: { x: installed.x, y: hoistY, z: installed.z }, stage: 'hoist', note: '竖直起吊, 脱离榫卯' },
      { pos: { x: park.x, y: hoistY, z: park.z }, stage: 'traverse', note: '高空平移至编号槽位上方' },
      { pos: park, stage: 'parked', note: `落入托盘 ${slotLabel(slot.col, slot.row)}` },
    ];
    return {
      componentId: c.id,
      code: c.code,
      name: c.name,
      kind: c.kind,
      removeIndex: idx,
      frames,
      slot,
    };
  });

  const traySize = { w: TRAY.COLS * TRAY.CELL, d: rows * TRAY.CELL };
  const plan: AssemblyPlan = {
    bracketId: bracket.id,
    bracketCode: bracket.code,
    totalSteps: n,
    motions,
    flyY: maxTopY + HOIST_MARGIN,
    trayCenter: { x: TRAY.CENTER_X, y: TRAY.SLAB_TOP_Y, z: TRAY.CENTER_Z },
    traySize,
    slotGap: TRAY.CELL - 9.4,
    checks: [],
    collisions: [],
    ok: false,
  };

  validatePlan(plan, components);
  return plan;
}


/** 路径扫掠 + 槽位 + 顺序约束校验 */
export function validatePlan(plan: AssemblyPlan, components: ComponentSpec[]): void {
  const checks: CheckResult[] = [];
  const collisions: CollisionHit[] = [];
  const EPS = 0.35; // dk, 接触/公差容限

  // 检查 0: 参数完整性(尺寸/坐标必须为有限正数, 否则碰撞检测会被 NaN 静默跳过)
  const finiteOk = components.every(
    (c) =>
      [c.size.x, c.size.y, c.size.z, c.pos.x, c.pos.y, c.pos.z, c.rotY].every(Number.isFinite) &&
      c.size.x > 0 && c.size.y > 0 && c.size.z > 0,
  );
  checks.push({
    name: '构件参数完整',
    ok: finiteOk,
    detail: finiteOk ? `${components.length} 件构件尺寸/坐标均为有效参数` : '存在 NaN/非法尺寸, 规划结果不可信',
  });

  const byId = new Map(components.map((c) => [c.id, c]));
  const installedAABB = new Map<string, AABB>();
  const parkedAABB = new Map<string, AABB>();
  for (const c of components) {
    installedAABB.set(c.id, rotatedAABB(c.pos, c.rotY, c.size));
    const m = plan.motions.find((mm) => mm.componentId === c.id)!;
    parkedAABB.set(c.id, rotatedAABB(m.frames[3].pos, c.rotY, c.size));
  }

  // 检查 1: 拆卸顺序是装配逆序的合法排列
  const seqs = components.map((c) => c.seq).sort((a, b) => a - b);
  const removeOrders = components.map((c) => c.removeOrder).sort((a, b) => a - b);
  const orderOk =
    seqs.every((v, i) => v === i) &&
    removeOrders.every((v, i) => v === i) &&
    components.every((c) => c.removeOrder === components.length - 1 - c.seq);
  checks.push({
    name: '拆装顺序约束',
    ok: orderOk,
    detail: orderOk ? '拆卸顺序严格为装配逆序(自顶向下), 无逆序返工风险' : '顺序排列异常',
  });

  // 检查 2: 托盘槽位两两不重叠
  let slotOk = true;
  const slotHits: string[] = [];
  const ids = [...parkedAABB.keys()];
  for (let i = 0; i < ids.length; i++) {
    for (let k = i + 1; k < ids.length; k++) {
      const d = overlapDepth(parkedAABB.get(ids[i])!, parkedAABB.get(ids[k])!);
      if (d > EPS) {
        slotOk = false;
        slotHits.push(`${byId.get(ids[i])!.code} vs ${byId.get(ids[k])!.code} 嵌入 ${d.toFixed(2)}dk`);
      }
    }
  }
  checks.push({ name: '托盘编号槽位', ok: slotOk, detail: slotOk ? `${ids.length} 个槽位互不重叠, 每槽一构件` : slotHits.slice(0, 3).join('; ') });

  // 检查 3: 高空平移段净空(高于全部安装构件顶面 + 容限)
  const maxTop = Math.max(...components.map((c) => c.pos.y + c.size.y / 2));
  let flyOk = true;
  for (const m of plan.motions) {
    const c = byId.get(m.componentId)!;
    const traverseY = m.frames[2].pos.y - c.size.y / 2; // 构件底面
    if (traverseY < maxTop + 0.5) flyOk = false;
  }
  checks.push({ name: '高空运输净空', ok: flyOk, detail: flyOk ? `平移段构件底面高于殿架构件顶 ${(plan.flyY - maxTop).toFixed(1)} dk 以上` : '高空段净空不足' });

  // 检查 4: 全路径 AABB 扫掠。按拆装时序取现场状态:
  //   执行 removeIndex=r 这一步时, removeOrder<r 的件已在托盘(停放态),
  //   removeOrder>r 的件仍在斗拱上(安装态)。装回沿同一路径逆序, 状态划分相同。
  const SEG_SAMPLES = 20;
  for (const m of plan.motions) {
    const c = byId.get(m.componentId)!;
    const remainingInstalled = components.filter((o) => o.removeOrder > m.removeIndex);
    const alreadyParked = components.filter((o) => o.removeOrder < m.removeIndex);
    for (let seg = 0; seg < 3; seg++) {
      const a = m.frames[seg].pos;
      const b = m.frames[seg + 1].pos;
      for (let s = 0; s <= SEG_SAMPLES; s++) {
        const t = s / SEG_SAMPLES;
        const p = lerpVec(a, b, t);
        const mover = rotatedAABB(p, c.rotY, c.size);
        for (const o of remainingInstalled) {
          const box = installedAABB.get(o.id)!;
          const d = overlapDepth(mover, box);
          if (d > EPS) {
            collisions.push({ motionCode: m.code, otherCode: o.code, segment: m.frames[seg + 1].note, depth: round2(d) });
          }
        }
        for (const o of alreadyParked) {
          const box = parkedAABB.get(o.id)!;
          const d = overlapDepth(mover, box);
          if (d > EPS) {
            collisions.push({ motionCode: m.code, otherCode: o.code, segment: m.frames[seg + 1].note + '(托盘)', depth: round2(d) });
          }
        }
      }
    }
  }
  // 去重
  const seen = new Set<string>();
  plan.collisions = collisions.filter((h) => {
    const key = `${h.motionCode}|${h.otherCode}|${h.segment}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const sweepOk = plan.collisions.length === 0;
  checks.push({
    name: '路径扫掠无穿模',
    ok: sweepOk,
    detail: sweepOk
      ? `3 段路径 × ${SEG_SAMPLES + 1} 采样点 × ${components.length * 2} 姿态, 全部 AABB 无超差相交(容限 ${EPS}dk)`
      : `发现 ${plan.collisions.length} 处疑似穿模, 首处: ${plan.collisions[0].motionCode} ↔ ${plan.collisions[0].otherCode} (${plan.collisions[0].segment})`,
  });

  // 检查 5: 托盘整体位于斗拱投影之外(最近槽位与安装包围盒水平间距)
  const bracketBox = components.reduce<AABB>(
    (acc, c) => {
      const b = installedAABB.get(c.id)!;
      return { min: { x: Math.min(acc.min.x, b.min.x), y: Math.min(acc.min.y, b.min.y), z: Math.min(acc.min.z, b.min.z) }, max: { x: Math.max(acc.max.x, b.max.x), y: Math.max(acc.max.y, b.max.y), z: Math.max(acc.max.z, b.max.z) } };
    },
    { min: { x: Infinity, y: Infinity, z: Infinity }, max: { x: -Infinity, y: -Infinity, z: -Infinity } },
  );
  let trayClear = true;
  for (const m of plan.motions) {
    const pb = parkedAABB.get(m.componentId)!;
    const dx = Math.max(bracketBox.min.x - pb.max.x, pb.min.x - bracketBox.max.x, 0);
    const dz = Math.max(bracketBox.min.z - pb.max.z, pb.min.z - bracketBox.max.z, 0);
    if (dx < 0.5 && dz < 0.5) trayClear = false;
  }
  checks.push({ name: '托盘布局避让', ok: trayClear, detail: trayClear ? '托盘槽位整体在斗拱水平投影之外' : '托盘与斗拱投影重叠' });

  plan.checks = checks;
  plan.ok = checks.every((c) => c.ok);
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

/** 批量生成全殿数据(供种子与校验脚本使用) */
export function generateHallDataset(hall: HallConfig): {
  brackets: BracketInstance[];
  components: ComponentSpec[];
  plans: Map<string, AssemblyPlan>;
} {
  const brackets = generateBrackets(hall);
  const components: ComponentSpec[] = [];
  const plans = new Map<string, AssemblyPlan>();
  for (const b of brackets) {
    const cs = generateComponents(hall, b);
    components.push(...cs);
    plans.set(b.id, buildPlan(b, cs));
  }
  return { brackets, components, plans };
}
