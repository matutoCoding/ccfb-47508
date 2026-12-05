/**
 * 简化屋面荷载传力模型(教学演示用)。
 * 屋面均布荷载 q(kN/m²) × 每攒斗拱从属面积 → 该攒总反力;
 * 再按斗→升/斗→拱/昂的传力路径分配到各构件, 估算轴力/弯矩/应力,
 * 颜色按「本攒内相对受力程度」映射蓝→红(力流热力图)。
 * 数值为方案阶段估算, 不替代结构计算。
 */
import { stressColor } from './doukou';
import type {
  BracketForceSummary,
  BracketInstance,
  ComponentSpec,
  ForceResult,
  HallConfig,
} from './types';

const WOOD_COMPRESS_ALLOW_MPA = 8.0; // 老木顺纹抗压(残损折减后演示取值)
const WOOD_BEND_ALLOW_MPA = 9.0;

/** 每攒从属檐面宽度(m) */
function tributaryWidth(hall: HallConfig, b: BracketInstance): number {
  const p = Math.max(1, hall.pingshenPerBay);
  switch (b.type) {
    case 'pingshen':
      return b.side === 'left' || b.side === 'right' ? hall.depthBayM / p : hall.bayWidthM / p;
    case 'zhutou':
      return b.side === 'left' || b.side === 'right' ? hall.depthBayM : hall.bayWidthM;
    case 'jiao':
      return (hall.bayWidthM + hall.depthBayM) / 2;
  }
}

/** 屋面坡向从属进深(m): 檐口至脊线水平距离 + 檐出 */
function tributaryRun(hall: HallConfig, b: BracketInstance): number {
  const depthHalf = (hall.depthBays * hall.depthBayM) / 2;
  const widthHalf = (hall.bayCount * hall.bayWidthM) / 2;
  if (b.side === 'front' || b.side === 'back') return depthHalf + hall.eaveOverhangM;
  if (b.side === 'left' || b.side === 'right') return widthHalf + hall.eaveOverhangM;
  return (depthHalf + widthHalf) / 2 + hall.eaveOverhangM;
}

export function bracketTotalLoad(hall: HallConfig, b: BracketInstance, q = hall.roofLoadKPa): number {
  const area = tributaryWidth(hall, b) * tributaryRun(hall, b);
  return q * area;
}

/** 构件在传力路径中的荷载分配系数(占该攒总反力比例, 近似) */
function loadShare(c: ComponentSpec): number {
  const r = c.role;
  if (r === 'base-dou' || r === 'corner-base-dou') return 1.0;
  if (r === 'corner-connector-dou') return 0.92;
  if (r === 'hub-dou') return 0.82;
  if (r.startsWith('jump-dou') || r.startsWith('jiao-dou-')) {
    const j = Number(r.match(/(\d+)$/)?.[1] ?? 1);
    return [0.42, 0.55, 0.68, 0.75][Math.min(3, j - 1)] ?? 0.5;
  }
  if (r === 'zhengxin-gong-low') return 0.62;
  if (r === 'zhengxin-gong-high') return 0.74;
  if (r === 'cross-gong-1' || r.startsWith('jiao-cross-z-1') || r.startsWith('jiao-cross-x-1')) return 0.45;
  if (r === 'cross-gong-2' || r.startsWith('jiao-cross-z-2') || r.startsWith('jiao-cross-x-2')) return 0.56;
  if (r === 'cross-gong-3' || r.startsWith('jiao-cross-z-3') || r.startsWith('jiao-cross-x-3')) return 0.66;
  if (r === 'qiao-radial' || r.startsWith('jiao-radial-')) {
    const j = Number(r.match(/(\d+)$/)?.[1] ?? 1);
    return j === 1 ? 0.5 : 0.6;
  }
  if (r.startsWith('ang-radial-') || r === 'corner-diagonal-ang') return 0.72;
  if (r === 'end-sheng') return 0.22;
  if (r === 'cross-end-sheng' || r.startsWith('jiao-sheng-')) return 0.16;
  return 0.3;
}

function hash01(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 1000) / 1000;
}

export interface BracketForceResult {
  results: Record<string, ForceResult>;
  totalKN: number;
  maxStressMPa: number;
}

/** 计算一攒斗拱全部构件的受力着色结果 */
export function computeBracketForces(
  hall: HallConfig,
  bracket: BracketInstance,
  components: ComponentSpec[],
  qOverride?: number,
): BracketForceResult {
  const q = qOverride ?? hall.roofLoadKPa;
  const totalKN = bracketTotalLoad(hall, bracket, q);
  const K = hall.doukouMm / 1000; // m/dk
  const raw: Array<{ c: ComponentSpec; axialKN: number; momentKNm: number; stressMPa: number; mode: 'compression' | 'bending' }> = [];

  for (const c of components) {
    const share = loadShare(c);
    const N = totalKN * share * (0.92 + hash01(c.id) * 0.16); // 确定性小幅离散
    const bM = c.size.z * K * 1000; // 截面宽 mm(拱厚/斗面宽方向)
    const hM = c.size.y * K * 1000; // 截面高 mm
    let stress = 0;
    let moment = 0;
    let mode: 'compression' | 'bending' = 'compression';

    if (c.kind === 'dou' || c.kind === 'sheng') {
      // 受压: 面积取水平截面 L×W
      const aMm2 = Math.max(1, c.size.x * c.size.z * K * K * 1e6);
      stress = (N * 1000) / aMm2; // MPa
      mode = 'compression';
    } else {
      // 拱/昂: 以跨中弯矩估算弯曲应力, 拱长为计算跨度
      const spanM = c.size.x * K;
      moment = (N * spanM) / 8; // kN·m (简化简支梁)
      const wMm3 = (bM * hM * hM) / 6; // 截面模量 mm³
      stress = (moment * 1e6) / Math.max(1, wMm3); // MPa
      // 昂为悬臂杠杆, 叠加轴压分量
      if (c.kind === 'ang') stress += (N * 1000) / Math.max(1, c.size.z * c.size.y * K * K * 1e6);
      mode = 'bending';
    }
    raw.push({ c, axialKN: N, momentKNm: moment, stressMPa: stress, mode });
  }

  const maxStress = Math.max(...raw.map((r) => r.stressMPa), 0.01);
  const results: Record<string, ForceResult> = {};
  for (const r of raw) {
    // 颜色按本攒相对受力程度归一(力流热力), 最受力件=红
    const rel = Math.max(0.06, r.stressMPa / maxStress);
    const allow = r.mode === 'compression' ? WOOD_COMPRESS_ALLOW_MPA : WOOD_BEND_ALLOW_MPA;
    results[r.c.id] = {
      componentId: r.c.id,
      axialKN: round3(r.axialKN),
      momentKNm: round3(r.momentKNm),
      stressMPa: round3(r.stressMPa),
      allowableMPa: allow,
      ratio: round3(rel),
      color: stressColor(rel),
      mode: r.mode,
    };
  }
  return { results, totalKN: round3(totalKN), maxStressMPa: round3(maxStress) };
}

/** 全殿各攒荷载摘要(全殿热力图) */
export function computeHallSummaries(hall: HallConfig, brackets: BracketInstance[], qOverride?: number): BracketForceSummary[] {
  const q = qOverride ?? hall.roofLoadKPa;
  const loads = brackets.map((b) => ({ b, load: bracketTotalLoad(hall, b, q) }));
  return loads.map(({ b, load }) => {
    const typeBoost = b.type === 'jiao' ? 0.06 : b.type === 'zhutou' ? 0.03 : 0;
    return {
      bracketId: b.id,
      bracketCode: b.code,
      type: b.type,
      location: b.location,
      loadKN: round3(load),
      // 以 150kN 为满色参考(固定标尺), 荷载滑块变化时热力随之变化
      heat: Math.min(1, Math.max(0.08, load / 150 + typeBoost)),
      maxRatio: 0,
    };
  });
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}
