// 全局类型定义：殿宇、斗拱、构件、档案

/** 斗口制尺寸，所有长度以“斗口”为单位，渲染时乘实际斗口毫米数 */
export type BracketType = 'zhutou' | 'pingshen' | 'jiao';
export type ComponentKind = 'dou' | 'gong' | 'ang' | 'sheng' | 'fang' | 'dingzhen';
export type Axis = 'x' | 'y' | 'z';

/** 殿宇档案 */
export interface Hall {
  id: string;
  name: string;
  dynasty: string;
  /** 面阔开间数（七开间=7） */
  bays: number;
  /** 进深间数 */
  rafters: number;
  /** 斗口尺寸，毫米 */
  doukouMm: number;
  /** 每间面阔（斗口） */
  bayWidths: number[];
  /** 每进深（斗口） */
  rafterWidths: number[];
  /** 檐柱高（斗口） */
  columnHeight: number;
  createdAt: number;
  updatedAt: number;
  notes?: string;
}

/** 斗拱层定义（自下而上） */
export interface BracketLayer {
  /** 层序号，0 为最底层（大斗/坐斗） */
  level: number;
  kind: ComponentKind;
  /** 构件在该层的朝向：x=面阔方向横拱，y=进深方向翘/昂 */
  axis: Axis;
  /** 长度（斗口） */
  length: number;
  /** 截面宽（斗口） */
  width: number;
  /** 截面高（斗口） */
  height: number;
  /** 层底标高（斗口，相对大斗底面 0） */
  z: number;
  /** 该层包含的升/斗数量（拱两端+中间） */
  blockCount?: number;
  /** 是否为外挑昂（仅角科/柱头科） */
  cantilever?: boolean;
  label: string;
}

/** 单攒斗拱的装配方案 */
export interface BracketSpec {
  type: BracketType;
  /** 类型中文名 */
  typeName: string;
  /** 标准层（不含随层升，升由 blockCount 展开） */
  layers: BracketLayer[];
}

/** 展开后的单个构件实例（一攒内） */
export interface ComponentPart {
  /** 攒内唯一编号，如 L3-G1 */
  localId: string;
  kind: ComponentKind;
  label: string;
  level: number;
  axis: Axis;
  /** 相对攒中心的安装位（斗口单位） */
  position: [number, number, number];
  /** 尺寸（斗口） */
  size: [number, number, number];
  /** 拆装顺序序号，越小越先拆（顶=最大先拆）；装配相反 */
  disassemblyOrder: number;
  /** 拆卸避让方向（水平退出方向） */
  exitDir: [number, number];
  /** 受力占比（0~1，屋面荷载经该构件传递的份额） */
  loadShare: number;
}

/** 殿宇上的一攒斗拱定位 */
export interface BracketPlacement {
  id: string;
  type: BracketType;
  /** 网格坐标：面阔方向柱位 i，进深方向 j */
  gridI: number;
  gridJ: number;
  /** 世界坐标（斗口，相对殿宇中心） */
  x: number;
  y: number;
  /** 檐口标高（斗口） */
  z: number;
  /** 角科旋转（绕 z，弧度），柱头/平身为 0 */
  rotation: number;
  /** 构件编号前缀，如 ZT-03-东 */
  code: string;
}

/** 残损记录 */
export interface DamageRecord {
  id: string;
  componentCode: string;
  hallId: string;
  /** 残损类型：开裂/糟朽/虫蛀/缺榫/变形 */
  damageType: 'crack' | 'rot' | 'insect' | 'tenon-missing' | 'deform';
  severity: 1 | 2 | 3;
  description: string;
  /** IndexedDB 内照片 key 列表 */
  photoKeys: string[];
  recorder: string;
  createdAt: number;
  status: 'open' | 'repaired';
}

/** 照片元数据（二进制本体存 blob store） */
export interface PhotoMeta {
  key: string;
  componentCode: string;
  fileName: string;
  mime: string;
  size: number;
  createdAt: number;
}

/** 构件档案（编号清单行） */
export interface ComponentArchive {
  /** 全局编号：殿宇-斗拱位-层-构件 */
  code: string;
  hallId: string;
  placementId: string;
  localId: string;
  kind: ComponentKind;
  label: string;
  bracketType: BracketType;
  level: number;
  /** 实测/标称尺寸，毫米 */
  sizeMm: [number, number, number];
  material: string;
  damageIds: string[];
  disassemblyOrder: number;
  loadShare: number;
  updatedAt: number;
}

/** 穿模检测结果 */
export interface CollisionReport {
  step: number;
  partCode: string;
  /** 扫掠路径上是否与静止构件相交 */
  collided: boolean;
  /** 相交构件编号（如有） */
  against?: string;
  /** 最小间距（斗口），负值表示穿透 */
  clearance: number;
}

/** 拆装动画单步 */
export interface AssemblyStep {
  order: number;
  partLocalId: string;
  /** 路径关键点（相对攒中心，斗口）：安装位 → 水平避让点 → 吊装点 */
  path: [number, number, number][];
  /** disassembly=true 时路径反向播放 */
  label: string;
}
