/**
 * 参数化构件几何工厂(three.js)。
 * 所有几何以构件中心为原点、长度轴沿 +X 构建, 与 ComponentSpec.size(Vec3: x长 y高 z宽) 对齐。
 * 同参数几何缓存共享; 供 BracketView(单件 Mesh) 与 HallView(按攒合并) 使用。
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { ComponentSpec } from '../core/types';

const geomCache = new Map<string, THREE.BufferGeometry>();

function cacheKey(s: ComponentSpec): string {
  return `${s.kind}|${s.subtype}|${s.size.x.toFixed(2)}|${s.size.y.toFixed(2)}|${s.size.z.toFixed(2)}`;
}

/** 合并多个盒体(统一转非索引, 保证可合并) */
function mergeBoxes(boxes: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const nonIndexed = boxes.map((g) => (g.index ? g.toNonIndexed() : g));
  const merged = mergeGeometries(nonIndexed, false);
  if (!merged) throw new Error('geometry merge failed');
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

function box(w: number, h: number, d: number, x: number, y: number, z: number): THREE.BoxGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(x, y, z);
  return g;
}

/**
 * 斗 / 升: 斗底 + 斗腰 + 带口的斗耳(U 形缺口), 整体包围盒 ≈ L×H×W。
 * kind='sheng' 时比例更小巧、口更浅。
 */
function buildDouLike(L: number, H: number, W: number, isSheng: boolean): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const sx = isSheng ? 0.92 : 1; // 升的斗耳更收拢
  // 斗底(底枋)
  const hBase = H * (isSheng ? 0.24 : 0.2);
  parts.push(box(L * 0.8 * sx, hBase, W * 0.8 * sx, 0, -H / 2 + hBase / 2, 0));
  // 斗腰(收分)
  const hWaist = H * (isSheng ? 0.3 : 0.28);
  parts.push(box(L * 0.62 * sx, hWaist, W * 0.62 * sx, 0, -H / 2 + hBase + hWaist / 2 - 0.02, 0));
  // 口底板(斗耳下的实心层)
  const earZoneY0 = -H / 2 + hBase + hWaist - 0.04;
  const hFloor = H * 0.16;
  parts.push(box(L, hFloor, W, 0, earZoneY0 + hFloor / 2, 0));
  // 两只斗耳(沿 X 方向开口, 口宽约 0.5L)
  const hEar = H / 2 - (earZoneY0 + hFloor);
  const earW = L * 0.24;
  const earY = earZoneY0 + hFloor + hEar / 2;
  parts.push(box(earW, hEar, W, -(L / 2 - earW / 2), earY, 0));
  parts.push(box(earW, hEar, W, L / 2 - earW / 2, earY, 0));
  // 斗耳顶面微出檐(卷边)
  parts.push(box(earW * 1.12, H * 0.06, W * 1.04, -(L / 2 - earW / 2), H / 2 - H * 0.03, 0));
  parts.push(box(earW * 1.12, H * 0.06, W * 1.04, L / 2 - earW / 2, H / 2 - H * 0.03, 0));
  return mergeBoxes(parts);
}

/** 拱(含翘): 侧视带卷杀倒角的拱身轮廓, 沿 Z 挤出拱厚 W */
function buildGong(L: number, H: number, W: number): THREE.BufferGeometry {
  const e = Math.min(L * 0.07, H * 0.5); // 卷杀长度
  const chamfer = H * 0.28;
  const shape = new THREE.Shape();
  shape.moveTo(-L / 2 + e, -H / 2);
  shape.lineTo(L / 2 - e, -H / 2);
  shape.lineTo(L / 2, -H / 2 + chamfer);
  shape.lineTo(L / 2, H / 2 - chamfer);
  shape.lineTo(L / 2 - e * 1.25, H / 2);
  shape.lineTo(-L / 2 + e * 1.25, H / 2);
  shape.lineTo(-L / 2, H / 2 - chamfer);
  shape.lineTo(-L / 2, -H / 2 + chamfer);
  shape.closePath();
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: W,
    bevelEnabled: true,
    bevelThickness: Math.min(0.05, W * 0.08),
    bevelSize: Math.min(0.05, H * 0.05),
    bevelSegments: 2,
    steps: 1,
  });
  g.translate(0, 0, -W / 2);
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

/** 昂: 拱身 + 外端下垂的昂嘴(轮廓控制在名义包围盒内) */
function buildAng(L: number, H: number, W: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  const xTail = -L / 2;
  const xTip = L / 2;
  const xNose = L / 2 - L * 0.16; // 昂嘴起点
  const yBeamTop = H * 0.34;
  const yBeamBot = -H * 0.12;
  const e = L * 0.06;
  // 从尾端下角沿底边向前
  shape.moveTo(xTail + e, yBeamBot - H * 0.1);
  shape.lineTo(xNose, yBeamBot - H * 0.1);
  // 昂嘴下缘斜收至尖端(右下角)
  shape.lineTo(xTip, -H / 2);
  // 昂嘴前缘上行
  shape.lineTo(xTip, yBeamTop - H * 0.18);
  // 昂嘴上缘斜接拱顶
  shape.lineTo(xNose + L * 0.03, yBeamTop);
  // 拱顶回到尾端
  shape.lineTo(xTail + e * 1.2, yBeamTop);
  // 尾端卷杀倒角闭合
  shape.lineTo(xTail, yBeamTop - H * 0.22);
  shape.lineTo(xTail, yBeamBot - H * 0.1 + H * 0.22);
  shape.closePath();
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: W,
    bevelEnabled: true,
    bevelThickness: Math.min(0.05, W * 0.08),
    bevelSize: Math.min(0.04, H * 0.04),
    bevelSegments: 2,
    steps: 1,
  });
  g.translate(0, 0, -W / 2);
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

/** 按构件规格取(缓存的)参数化几何 */
export function getComponentGeometry(spec: ComponentSpec): THREE.BufferGeometry {
  const key = cacheKey(spec);
  const hit = geomCache.get(key);
  if (hit) return hit;
  const { x: L, y: H, z: W } = spec.size;
  let geo: THREE.BufferGeometry;
  if (spec.kind === 'dou') geo = buildDouLike(L, H, W, false);
  else if (spec.kind === 'sheng') geo = buildDouLike(L, H, W, true);
  else if (spec.kind === 'ang') geo = buildAng(L, H, W);
  else geo = buildGong(L, H, W);
  geomCache.set(key, geo);
  return geo;
}

/** 材质配色(木作四类 + 建筑) */
export const WOOD_COLORS: Record<string, number> = {
  dou: 0x7a4a26, // 斗: 深栗
  sheng: 0x9c6b3c, // 升: 浅木
  gong: 0x8a5a2e, // 拱: 中胡桃
  ang: 0x6f4322, // 昂: 深棕
  column: 0x8c3b2e, // 柱: 朱红褐
  beam: 0x7c3327,
  platform: 0x9a958c, // 台基青石
  roof: 0x39414f, // 瓦顶青灰
  ground: 0xb7b0a2,
  tray: 0x6b4a2b,
  pad: 0xc9a86a,
};

export function makeWoodMaterial(kind: string, colorOverride?: string | number): THREE.MeshStandardMaterial {
  const color = colorOverride ?? WOOD_COLORS[kind] ?? WOOD_COLORS.gong;
  return new THREE.MeshStandardMaterial({
    color: new THREE.Color(color),
    roughness: 0.78,
    metalness: 0.04,
  });
}

/** 生成文字标签精灵(编号/节点标注) */
export function makeLabelSprite(text: string, opts: { color?: string; bg?: string; scale?: number; fontSize?: number } = {}): THREE.Sprite {
  const { color = '#fff7e6', bg = 'rgba(38,28,18,0.82)', scale = 1, fontSize = 44 } = opts;
  const pad = 18;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d')!;
  const font = `600 ${fontSize}px "Microsoft YaHei", "PingFang SC", sans-serif`;
  ctx.font = font;
  const w = Math.ceil(ctx.measureText(text).width) + pad * 2;
  const h = fontSize + pad * 1.4;
  canvas.width = w;
  canvas.height = h;
  const c2 = canvas.getContext('2d')!;
  c2.font = font;
  c2.fillStyle = bg;
  roundRect(c2, 0, 0, w, h, 14);
  c2.fill();
  c2.fillStyle = color;
  c2.textBaseline = 'middle';
  c2.textAlign = 'center';
  c2.fillText(text, w / 2, h / 2 + 2);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false });
  const sprite = new THREE.Sprite(mat);
  const s = (scale ?? 1) * 0.012;
  sprite.scale.set(w * s, h * s, 1);
  sprite.renderOrder = 999;
  return sprite;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** 瓦片纹理(屋面) */
export function makeRoofTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#39414f';
  ctx.fillRect(0, 0, 256, 256);
  // 瓦垄(竖向)
  for (let x = 0; x < 256; x += 16) {
    const grad = ctx.createLinearGradient(x, 0, x + 16, 0);
    grad.addColorStop(0, '#2c333f');
    grad.addColorStop(0.5, '#4a5466');
    grad.addColorStop(1, '#2c333f');
    ctx.fillStyle = grad;
    ctx.fillRect(x, 0, 16, 256);
  }
  // 横向瓦当行
  ctx.strokeStyle = 'rgba(20,24,32,0.55)';
  ctx.lineWidth = 2;
  for (let y = 0; y < 256; y += 32) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(256, y);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
