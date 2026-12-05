/**
 * 斗口模数与清式斗拱参数表。
 * 内部长度单位统一为「斗口 dk」: 1 dk = hall.doukouMm / 1000 米。
 * 尺寸参照《清式营造则例》斗口制的常用比例, 并做了教学演示化简化。
 */
import type { BracketType, ComponentKind } from './types';

/** 斗口(模数)在场景中的世界单位 —— BracketView 直接以 dk 为单位 */
export const DK = 1;

export const KIND_LABEL: Record<ComponentKind, string> = {
  dou: '斗',
  gong: '拱',
  ang: '昂',
  sheng: '升',
};

export const TYPE_LABEL: Record<BracketType, string> = {
  zhutou: '柱头科',
  pingshen: '平身科',
  jiao: '角科',
};

export const TYPE_CODE: Record<BracketType, string> = {
  zhutou: 'ZT',
  pingshen: 'PS',
  jiao: 'JK',
};

/** 斗拱踩数 → 出跳数(每跳一个拽架) */
export function jumpsOfSteps(steps: number): number {
  // 三踩=出一跳, 五踩=两跳, 七踩=三跳, 九踩=四跳
  return Math.round((steps - 1) / 2);
}

/** 每拽架(每跳水平出挑)长度, 斗口 */
export const JUMP_DK = 3.0;

/** 各类构件的默认参数(斗口) */
export interface PartDim {
  /** 长度/面阔 */
  L: number;
  /** 高度 */
  H: number;
  /** 宽度(拱厚/斗面宽) */
  W: number;
}

export const DIM = {
  /** 坐斗(大斗) */
  zuodou: { L: 3.2, H: 2.0, W: 3.2 } as PartDim,
  /** 角科坐斗(角斗, 更大) */
  jiaodou: { L: 3.8, H: 2.2, W: 3.8 } as PartDim,
  /** 十八斗(翘/昂跳头承拱) */
  shibaDou: { L: 1.8, H: 1.2, W: 1.8 } as PartDim,
  /** 三才升 / 槽升子(拱端) */
  sancaiSheng: { L: 1.5, H: 1.0, W: 1.5 } as PartDim,
  /** 正心瓜拱 */
  zhengxinGua: { L: 6.4, H: 1.5, W: 1.1 } as PartDim,
  /** 正心万拱 */
  zhengxinWan: { L: 9.4, H: 1.5, W: 1.1 } as PartDim,
  /** 外拽瓜拱(跳头第一横拱) */
  waiGua: { L: 6.2, H: 1.4, W: 1.0 } as PartDim,
  /** 外拽万拱 */
  waiWan: { L: 9.0, H: 1.4, W: 1.0 } as PartDim,
  /** 厢拱(最外跳横拱) */
  xiang: { L: 7.2, H: 1.4, W: 1.0 } as PartDim,
  /** 头翘(华拱, 第一跳径向) */
  touQiao: { L: 4.8, H: 1.5, W: 1.1 } as PartDim,
  /** 二翘 */
  erQiao: { L: 4.8, H: 1.5, W: 1.1 } as PartDim,
  /** 头昂 */
  touAng: { L: 5.0, H: 1.5, W: 1.1 } as PartDim,
  /** 二昂 */
  erAng: { L: 5.0, H: 1.5, W: 1.1 } as PartDim,
  /** 角昂(角科 45° 斜向) */
  jiaoAng: { L: 5.6, H: 1.6, W: 1.2 } as PartDim,
} satisfies Record<string, PartDim>;

/** 残损类型元数据 */
export const DAMAGE_META: Record<string, { label: string; color: string }> = {
  crack: { label: '开裂', color: '#b91c1c' },
  decay: { label: '糟朽', color: '#7c4a21' },
  deform: { label: '变形', color: '#c2410c' },
  missing: { label: '缺失', color: '#4b5563' },
  insect: { label: '虫蛀', color: '#854d0e' },
  water: { label: '水浸', color: '#1d4ed8' },
};

export const SEVERITY_META: Record<string, { label: string; color: string }> = {
  light: { label: '轻微', color: '#16a34a' },
  medium: { label: '中等', color: '#d97706' },
  severe: { label: '严重', color: '#dc2626' },
};

/** 受力应力比 → 颜色(蓝=低 → 绿 → 黄 → 橙 → 红=超限) */
export function stressColor(ratio: number): string {
  const r = Math.max(0, Math.min(1.4, ratio));
  const stops: Array<[number, [number, number, number]]> = [
    [0.0, [37, 99, 235]], // blue-600
    [0.35, [34, 197, 94]], // green-500
    [0.6, [234, 179, 8]], // yellow-500
    [0.85, [249, 115, 22]], // orange-500
    [1.0, [220, 38, 38]], // red-600
    [1.4, [127, 29, 29]], // red-900
  ];
  for (let i = 0; i < stops.length - 1; i++) {
    const [t0, c0] = stops[i];
    const [t1, c1] = stops[i + 1];
    if (r <= t1) {
      const t = (r - t0) / (t1 - t0);
      const c = c0.map((v, k) => Math.round(v + (c1[k] - v) * t));
      return `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
    }
  }
  return '#7f1d1d';
}

/** CSS 渐变图例 */
export const STRESS_LEGEND_CSS =
  'linear-gradient(90deg,#2563eb 0%,#22c55e 35%,#eab308 60%,#f97316 85%,#dc2626 100%)';
