// 斗拱领域核心：类型生成、构件展开、拆装顺序、受力分配、穿模检测
// 全部纯函数、纯数据（斗口单位），three.js 仅在渲染层使用，便于单测
import type {
  AssemblyStep,
  BracketLayer,
  BracketPlacement,
  BracketSpec,
  BracketType,
  CollisionReport,
  ComponentPart,
  Hall,
} from '../types';

export const TYPE_NAMES: Record<BracketType, string> = {
  zhutou: '柱头科',
  pingshen: '平身科',
  jiao: '角科',
};

export const KIND_NAMES: Record<string, string> = {
  dou: '斗',
  gong: '拱',
  ang: '昂',
  sheng: '升',
  fang: '枋',
  dingzhen: '桁椀',
};

/** 五踩斗拱标准层（自下而上），z 为层带底面，由 buildBracketSpec 统一堆叠计算 */
function baseLayers(type: BracketType): Omit<BracketLayer, 'z'>[] {
  const commonTop: Omit<BracketLayer, 'z'>[] = [
    { level: 5, kind: 'fang', axis: 'x', length: 12, width: 1.6, height: 1.2, label: '正心枋' },
    { level: 6, kind: 'dingzhen', axis: 'y', length: 3.2, width: 2.4, height: 1.5, label: '桁椀' },
  ];
  if (type === 'pingshen') {
    return [
      { level: 0, kind: 'dou', axis: 'z', length: 3.2, width: 3.2, height: 2.0, blockCount: 1, label: '坐斗（大斗）' },
      { level: 1, kind: 'gong', axis: 'x', length: 6.2, width: 1.0, height: 1.4, blockCount: 3, label: '正心瓜拱' },
      { level: 2, kind: 'gong', axis: 'y', length: 7.2, width: 1.0, height: 1.4, blockCount: 3, cantilever: true, label: '头翘' },
      { level: 3, kind: 'gong', axis: 'x', length: 9.2, width: 1.0, height: 1.4, blockCount: 3, label: '正心万拱' },
      { level: 4, kind: 'ang', axis: 'y', length: 10.2, width: 1.0, height: 1.6, blockCount: 2, cantilever: true, label: '头昂' },
      ...commonTop,
    ];
  }
  if (type === 'zhutou') {
    // 柱头科承梁，翘昂更宽（2 斗口），间距受压于梁头
    return [
      { level: 0, kind: 'dou', axis: 'z', length: 4.0, width: 4.0, height: 2.0, blockCount: 1, label: '坐斗（加大）' },
      { level: 1, kind: 'gong', axis: 'x', length: 6.2, width: 1.4, height: 1.4, blockCount: 3, label: '正心瓜拱' },
      { level: 2, kind: 'gong', axis: 'y', length: 8.2, width: 2.0, height: 1.6, blockCount: 2, cantilever: true, label: '翘（加宽）' },
      { level: 3, kind: 'gong', axis: 'x', length: 9.2, width: 1.4, height: 1.4, blockCount: 3, label: '正心万拱' },
      { level: 4, kind: 'ang', axis: 'y', length: 11.2, width: 2.4, height: 1.8, blockCount: 2, cantilever: true, label: '昂（承梁头）' },
      ...commonTop,
    ];
  }
  // 角科：45° 斜翘斜昂，正交两向构件缩短，斜件长度 ×√2
  return [
    { level: 0, kind: 'dou', axis: 'z', length: 3.6, width: 3.6, height: 2.0, blockCount: 1, label: '坐斗（角）' },
    { level: 1, kind: 'gong', axis: 'x', length: 5.2, width: 1.0, height: 1.4, blockCount: 2, label: '搭角正瓜拱' },
    { level: 2, kind: 'gong', axis: 'y', length: 6.2, width: 1.0, height: 1.4, blockCount: 2, cantilever: true, label: '搭角头翘' },
    { level: 3, kind: 'ang', axis: 'y', length: 13.0, width: 1.2, height: 1.6, blockCount: 0, cantilever: true, label: '角斜昂（45°）' },
    { level: 4, kind: 'gong', axis: 'x', length: 8.2, width: 1.0, height: 1.4, blockCount: 2, label: '搭角万拱' },
    ...commonTop,
  ];
}

/** 随层升的统一高度（斗口） */
export const SHENG_H = 0.9;
/** 木构件间静态净隙（斗口），保证静止装配 AABB 不互嵌 */
const GAP = 0.06;

export function buildBracketSpec(type: BracketType): BracketSpec {
  // 层带底面自下而上堆叠：主构件 + 缝隙 + 随层升（若有）
  let bandBottom = 0;
  const layers: BracketLayer[] = baseLayers(type).map((l) => {
    const withZ: BracketLayer = { ...l, z: bandBottom };
    const bandH = l.height + (l.kind !== 'dou' && (l.blockCount ?? 0) > 0 ? GAP + SHENG_H : 0);
    bandBottom += bandH + GAP;
    return withZ;
  });
  return { type, typeName: TYPE_NAMES[type], layers };
}

/** 展开一攒斗拱为独立构件（含随层升），并给出拆装顺序与受力份额 */
export function expandParts(spec: BracketSpec): ComponentPart[] {
  const parts: ComponentPart[] = [];
  // 拆卸顺序：层越高越先拆；同层先升后主构件（升坐在拱端，先取下）
  let order = 0;
  const maxLevel = Math.max(...spec.layers.map((l) => l.level));
  for (const layer of [...spec.layers].sort((a, b) => b.level - a.level)) {
    const blocks = layer.blockCount ?? 0;
    // 先排随层升/斗（坐斗层除外，它本身就是斗）
    if (layer.kind !== 'dou' && blocks > 0) {
      for (let b = 0; b < blocks; b++) {
        const off = blockOffset(layer, b, blocks);
        parts.push(makePart(spec.type, layer, `L${layer.level}-S${b + 1}`, 'sheng', off, order++, maxLevel));
      }
    }
    parts.push(makePart(spec.type, layer, `L${layer.level}-M`, layer.kind, [0, 0, 0], order++, maxLevel));
  }
  return parts;
}

function blockOffset(layer: BracketLayer, index: number, count: number): [number, number, number] {
  // 三升：两端 + 中点；两升：两端；一升：居中。z 为相对层带底面的中心高度
  const span = layer.length * 0.42;
  if (count === 1) return [0, 0, layer.height + GAP + SHENG_H / 2];
  const t = count === 2 ? [ -1, 1 ] : [ -1, 0, 1 ];
  const along = t[index] * span;
  const zc = layer.height + GAP + SHENG_H / 2;
  return layer.axis === 'x' ? [along, 0, zc] : [0, along, zc];
}

function makePart(
  type: BracketType,
  layer: BracketLayer,
  localId: string,
  kind: ComponentPart['kind'],
  offset: [number, number, number],
  orderSeq: number,
  maxLevel: number,
): ComponentPart {
  const isBlock = kind === 'sheng';
  // 尺寸分量与位置分量一一对应：(x向尺寸, y向尺寸, z向高度)
  const size: [number, number, number] = isBlock
    ? [1.4, 1.4, SHENG_H]
    : [layer.axis === 'y' ? layer.width : layer.length, layer.axis === 'y' ? layer.length : layer.width, layer.height];
  // 几何以自身中心为原点（升的偏移 z 已是中心高度）
  const position: [number, number, number] = [offset[0], offset[1], layer.z + offset[2] + (isBlock ? 0 : layer.height / 2)];
  // 角科斜昂沿对角线退出；其余按构件轴向退出
  const diagonal = type === 'jiao' && layer.kind === 'ang';
  const exitDir: [number, number] = diagonal
    ? [Math.SQRT1_2, Math.SQRT1_2]
    : layer.axis === 'y'
      ? [0, 1]
      : [1, 0];
  // 受力：越靠近坐斗传力份额越大；昂/翘挑件承担挑檐荷载
  const depth = 1 - layer.level / (maxLevel + 2);
  const cantileverBonus = layer.cantilever ? 0.08 : 0;
  const loadShare = clamp01(0.12 + depth * 0.55 + cantileverBonus);
  return {
    localId,
    kind,
    label: isBlock ? `升（${layer.label}上）` : layer.label,
    level: layer.level,
    axis: layer.axis,
    position,
    size,
    disassemblyOrder: orderSeq,
    exitDir,
    loadShare,
  };
}

function clamp01(v: number) {
  return Math.max(0, Math.min(1, v));
}

/**
 * 拆装路径（领域坐标 x,y,z）：先垂直起吊越过正交构件交点，再水平移出。
 * 这与落架大修实际吊装顺序一致，也从几何上避免十字交叉构件互穿；装配反向播放。
 */
export function buildAssemblySteps(parts: ComponentPart[], type: BracketType): AssemblyStep[] {
  const exitDistance = type === 'jiao' ? 8.5 : 7.5;
  const liftHeight = 14;
  return [...parts]
    .sort((a, b) => a.disassemblyOrder - b.disassemblyOrder)
    .map((p) => {
      const [px, py, pz] = p.position;
      const [ex, ey] = p.exitDir;
      const lifted: [number, number, number] = [px, py, pz + liftHeight];
      const side: [number, number, number] = [px + ex * exitDistance, py + ey * exitDistance, pz + liftHeight];
      return {
        order: p.disassemblyOrder,
        partLocalId: p.localId,
        // 拆卸走向：安装位 → 垂直起吊 → 水平移出；装配时逆序回放
        path: [
          [px, py, pz],
          lifted,
          side,
        ],
        label: `第 ${p.disassemblyOrder + 1} 步：拆下 ${p.label}`,
      };
    });
}

/** AABB（斗口单位） */
export interface Box {
  min: [number, number, number];
  max: [number, number, number];
}

/**
 * 构件 AABB。入参 pos 为领域坐标 (x, y, z)；
 * size 约定为 (x向尺寸, y向尺寸, z向尺寸)，与 position 分量一一对应。
 */
export function partBox(p: ComponentPart, pos: [number, number, number] = p.position): Box {
  const h: [number, number, number] = [p.size[0] / 2, p.size[1] / 2, p.size[2] / 2];
  return {
    min: [pos[0] - h[0], pos[1] - h[1], pos[2] - h[2]],
    max: [pos[0] + h[0], pos[1] + h[1], pos[2] + h[2]],
  };
}

/**
 * AABB 间距：任一轴存在正间隙即两盒分离，故取三轴间隙的最大值。
 * >0 为最小分离距离，=0 贴面，<0 为三轴同时重叠时的最大穿透深度（负值）。
 */
function gap(a: Box, b: Box): number {
  let minGap = -Infinity;
  for (const i of [0, 1, 2] as const) {
    const g = Math.max(b.min[i] - a.max[i], a.min[i] - b.max[i]);
    minGap = Math.max(minGap, g);
  }
  return minGap;
}

function lerp3(a: number[], b: number[], t: number): [number, number, number] {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

/**
 * 扫掠穿模检测：按拆装顺序逐件模拟。拆卸序号更小的构件已离场，
 * 运动件沿“水平避让 → 垂直起吊”折线采样 AABB，与所有仍在安装位的静止件求交，
 * 同时记录路径上的最小净距。这是用户最在意的保证项。
 */
export function detectCollisions(parts: ComponentPart[], steps: AssemblyStep[]): CollisionReport[] {
  const reports: CollisionReport[] = [];
  const byId = new Map(parts.map((p) => [p.localId, p]));
  const SAMPLES = 32;

  for (const step of steps) {
    const moving = byId.get(step.partLocalId)!;
    const stationary = parts.filter((p) => p.disassemblyOrder > moving.disassemblyOrder);
    let collided = false;
    let worstPenetration = 0;
    let minClearance = Infinity;
    let against: string | undefined;

    for (let s = 0; s <= SAMPLES; s++) {
      const t = s / SAMPLES;
      const pos = t <= 0.5
        ? lerp3(step.path[0], step.path[1], t * 2)
        : lerp3(step.path[1], step.path[2], (t - 0.5) * 2);
      const movingBox = partBox(moving, pos);
      for (const other of stationary) {
        const otherBox = partBox(other);
        const g = gap(movingBox, otherBox);
        if (g < minClearance) minClearance = g;
        if (g < 0 && g < worstPenetration) {
          worstPenetration = g;
          against = other.localId;
          collided = true;
        }
      }
    }
    reports.push({
      step: step.order,
      partCode: moving.localId,
      collided,
      against,
      clearance: Math.round((collided ? worstPenetration : minClearance) * 100) / 100,
    });
  }
  return reports;
}

/** 屋面荷载分配（kN/攒 → 各构件），按 loadShare 归一 */
export function distributeLoad(parts: ComponentPart[], totalLoadKn: number) {
  const sum = parts.reduce((s, p) => s + p.loadShare, 0);
  return parts.map((p) => ({
    localId: p.localId,
    loadKn: +((p.loadShare / sum) * totalLoadKn).toFixed(2),
    ratio: p.loadShare / sum,
  }));
}

/** 受力颜色映射：0 绿 → 黄 → 红（three.js 渲染层转 Color） */
export function loadColorStops(): { t: number; hex: number }[] {
  return [
    { t: 0, hex: 0x2e9e5b },
    { t: 0.5, hex: 0xe6b422 },
    { t: 1, hex: 0xd23b2e },
  ];
}

/** 七开间（或任意开间）殿宇斗拱布点：柱头科在柱顶，角科在四角，平身科补间 */
export function placeBrackets(hall: Hall): BracketPlacement[] {
  const out: BracketPlacement[] = [];
  const xs = axisCoords(hall.bayWidths);
  const ys = axisCoords(hall.rafterWidths);
  let pingCount = 0;
  let zhuCount = 0;
  let jiaoCount = 0;

  for (let j = 0; j < ys.length; j++) {
    for (let i = 0; i < xs.length; i++) {
      const perimeter = i === 0 || i === xs.length - 1 || j === 0 || j === ys.length - 1;
      if (!perimeter) continue; // 斗拱只在檐圈
      const isCorner = (i === 0 || i === xs.length - 1) && (j === 0 || j === ys.length - 1);
      // 檐圈网格点即柱位：四角角科，其余柱头科；补间平身科在下方逐间插入
      const type: BracketType = isCorner ? 'jiao' : 'zhutou';
      if (isCorner) jiaoCount++; else zhuCount++;
      const rot = isCorner ? cornerRotation(i, j, xs.length, ys.length) : 0;
      const prefix = type === 'jiao' ? 'JIAO' : type === 'zhutou' ? 'ZHU' : 'PING';
      const seq = type === 'jiao' ? jiaoCount : type === 'zhutou' ? zhuCount : pingCount;
      out.push({
        id: `${prefix}-${seq}`,
        type,
        gridI: i,
        gridJ: j,
        x: xs[i],
        y: ys[j],
        z: hall.columnHeight,
        rotation: rot,
        code: `${hall.id.split('-')[1] ?? 'H'}-${prefix}-${String(seq).padStart(2, '0')}`,
      });
    }
  }

  // 补间平身科：每间檐面正中加一攒
  const addInter = (coords: number[], fixedAxis: 'x' | 'y', edge: number) => {
    for (let k = 0; k < coords.length - 1; k++) {
      const mid = (coords[k] + coords[k + 1]) / 2;
      pingCount++;
      const [x, y] = fixedAxis === 'x' ? [mid, edge] : [edge, mid];
      out.push({
        id: `PING-${pingCount}`,
        type: 'pingshen',
        gridI: k,
        gridJ: 0,
        x,
        y,
        z: hall.columnHeight,
        rotation: 0,
        code: `${hall.id.split('-')[1] ?? 'H'}-PING-${String(pingCount).padStart(2, '0')}`,
      });
    }
  };
  addInter(xs, 'x', ys[0]);
  addInter(xs, 'x', ys[ys.length - 1]);
  addInter(ys, 'y', xs[0]);
  addInter(ys, 'y', xs[xs.length - 1]);
  return out;
}

function axisCoords(widths: number[]): number[] {
  const total = widths.reduce((s, w) => s + w, 0);
  let acc = -total / 2;
  const coords: number[] = [];
  for (const w of widths) {
    coords.push(acc);
    acc += w;
  }
  coords.push(acc); // 末柱轴
  return coords;
}

function cornerRotation(i: number, j: number, nx: number, _ny: number): number {
  const right = i === nx - 1;
  const front = j === 0;
  // 让角科斜昂（局部 +x+y）指向外对角
  if (right && front) return 0;
  if (!right && front) return -Math.PI / 2;
  if (right && !front) return Math.PI / 2;
  return Math.PI;
}

/** 统计一殿斗拱数量 */
export function summarizePlacements(placements: BracketPlacement[]) {
  const count = { zhutou: 0, pingshen: 0, jiao: 0, total: placements.length };
  for (const p of placements) count[p.type]++;
  return count;
}
