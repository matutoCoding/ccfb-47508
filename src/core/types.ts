/**
 * 斗拱拆装与受力演示系统 —— 核心领域类型
 * 所有尺寸在斗拱生成器内部统一以「斗口 (dk)」为单位,
 * 1 dk = hall.doukouMm 毫米; 3D 场景(BracketView)直接使用 dk 作为世界单位。
 */

/** 斗拱类型: 柱头科 / 平身科 / 角科 */
export type BracketType = 'zhutou' | 'pingshen' | 'jiao';

/** 构件四大类: 斗 / 拱 / 昂 / 升 */
export type ComponentKind = 'dou' | 'gong' | 'ang' | 'sheng';

export type SideKey = 'front' | 'back' | 'left' | 'right';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** 殿宇配置(页面1 录入) */
export interface HallConfig {
  id: string;
  name: string;
  /** 开间数(面阔方向间数), 测试殿宇 = 7 */
  bayCount: number;
  /** 进深间数, 默认 3 */
  depthBays: number;
  /** 每开间面阔(米) */
  bayWidthM: number;
  /** 每进深间(米) */
  depthBayM: number;
  /** 斗口尺寸(毫米), 清代斗拱基本模数 */
  doukouMm: number;
  /** 每开间每檐面平身科攒数 */
  pingshenPerBay: number;
  /** 斗拱踩数: 3 / 5 / 7 / 9 */
  steps: number;
  /** 檐出(米, 檐柱中心线至檐口) */
  eaveOverhangM: number;
  /** 屋面荷载标准值 kN/m² (恒载+活载简化) */
  roofLoadKPa: number;
  builtin?: boolean;
  createdAt: number;
  updatedAt: number;
}

/** 榫卯节点描述 */
export interface JointInfo {
  id: string;
  /** 节点名称, 如「拱端榫 — 十八斗卯口」 */
  label: string;
  /** 配合构件 id */
  mateId: string;
  /** 拔出方向(构件局部坐标, 单位向量) */
  axis: Vec3;
  /** 榫头长度(dk) */
  tenonLengthDk: number;
}

/**
 * 单个参数化构件规格。
 * 几何以构件自身中心为原点构建, 长度轴沿本地 +X;
 * 通过 pos + rotY 放到斗拱局部坐标系(X=檐面横向, Z=出跳方向, Y=竖直)。
 */
export interface ComponentSpec {
  id: string;
  /** 全局编号, 如 BG-ZT-004-C07 */
  code: string;
  bracketId: string;
  hallId: string;
  /** 装配顺序(自底向上) 0..n-1 */
  seq: number;
  /** 拆卸顺序(自顶向下) 0..n-1 */
  removeOrder: number;
  kind: ComponentKind;
  /** 子型: 坐斗 / 十八斗 / 三才升 / 正心瓜拱 / 正心万拱 / 厢拱 / 头翘 / 头昂 / 二昂 / 角昂 ... */
  subtype: string;
  /** 中文构件名 */
  name: string;
  /** 大类中文名(斗/拱/昂/升) */
  category: string;
  /** 安装中心位置(dk) */
  pos: Vec3;
  /** 绕 Y 轴旋转(弧度), 把长度轴从 +X 转到目标方向 */
  rotY: number;
  /** 包围尺寸(dk): x=长度方向, y=高度, z=宽度方向 */
  size: Vec3;
  /** 参数化尺寸表(dk), 供几何工厂与档案展示 */
  params: Record<string, number>;
  /** 受力路径角色 */
  role: string;
  /** 竖直层位(越大越靠屋面) */
  tier: number;
  /** 榫卯节点(若该构件参与关键节点) */
  joint?: JointInfo;
}

/** 斗拱实例(一攒) */
export interface BracketInstance {
  id: string;
  code: string;
  hallId: string;
  type: BracketType;
  typeName: string;
  /** 位置描述, 如「前檐 · 第4开间」 */
  location: string;
  side: SideKey | 'corner';
  /** 柱网索引 i(面阔) / j(进深), 平身科为插值位置时记录所在开间 */
  gridI: number;
  gridJ: number;
  /** 所在开间序号(平身科/檐面分段) */
  bayIndex?: number;
  /** 局部坐标系基向量(世界方向, 无量纲): tan=本地+X 的世界像, out=本地+Z 的世界像 */
  frame: { tan: Vec3; out: Vec3 };
  /** 绕世界 Y 的偏航角(与 frame 等价, 角科四角旋转用) */
  yaw: number;
  /** 安装位置(世界坐标, 米; y 为大斗底面标高) */
  positionM: Vec3;
  steps: number;
  componentIds: string[];
  createdAt: number;
}

/** 路径关键帧(斗拱局部坐标, dk) */
export interface PathKeyframe {
  pos: Vec3;
  stage: 'installed' | 'hoist' | 'traverse' | 'parked';
  note: string;
}

/** 单个构件的拆装运动规划 */
export interface PartMotion {
  componentId: string;
  code: string;
  name: string;
  kind: ComponentKind;
  /** 拆卸顺序序号 */
  removeIndex: number;
  /** 路径关键帧(安装 → 起吊高空点 → 托盘上方 → 托盘位) */
  frames: PathKeyframe[];
  /** 托盘槽位 */
  slot: { col: number; row: number };
}

export interface CheckResult {
  name: string;
  ok: boolean;
  detail: string;
}

export interface CollisionHit {
  motionCode: string;
  otherCode: string;
  segment: string;
  depth: number;
}

/** 一攒斗拱的完整拆装规划 + 无穿模校验结果 */
export interface AssemblyPlan {
  bracketId: string;
  bracketCode: string;
  totalSteps: number;
  motions: PartMotion[];
  /** 高空运输中心高度(dk, 构件中心) */
  flyY: number;
  /** 托盘中心(dk) */
  trayCenter: Vec3;
  traySize: { w: number; d: number };
  slotGap: number;
  checks: CheckResult[];
  collisions: CollisionHit[];
  ok: boolean;
}

/** 残损登记 */
export type DamageType = 'crack' | 'decay' | 'deform' | 'missing' | 'insect' | 'water';
export type DamageSeverity = 'light' | 'medium' | 'severe';
export type DamageStatus = 'open' | 'repaired';

export interface DamageRecord {
  id: string;
  hallId: string;
  bracketId: string;
  bracketCode: string;
  componentId: string;
  componentCode: string;
  componentName: string;
  type: DamageType;
  severity: DamageSeverity;
  description: string;
  inspector: string;
  date: string;
  photoIds: string[];
  status: DamageStatus;
  createdAt: number;
}

export interface PhotoRecord {
  id: string;
  damageId: string;
  name: string;
  type: string;
  blob: Blob;
  createdAt: number;
}

/** 单个构件受力结果 */
export interface ForceResult {
  componentId: string;
  /** 轴力 kN(压) */
  axialKN: number;
  /** 弯矩 kN·m */
  momentKNm: number;
  /** 应力 MPa */
  stressMPa: number;
  /** 容许应力 MPa */
  allowableMPa: number;
  /** 应力比(利用系数) */
  ratio: number;
  color: string;
  mode: 'compression' | 'bending';
}

export interface BracketForceSummary {
  bracketId: string;
  bracketCode: string;
  type: BracketType;
  location: string;
  /** 该攒承担的屋面荷载 kN */
  loadKN: number;
  /** 全殿热力归一化值 0..1 */
  heat: number;
  /** 构件最大应力比 */
  maxRatio: number;
}

export interface ForceModel {
  qKPa: number;
  results: Record<string, ForceResult>;
  brackets: BracketForceSummary[];
}

/** 路由参数 */
export interface RouteParams {
  [key: string]: string | undefined;
}
