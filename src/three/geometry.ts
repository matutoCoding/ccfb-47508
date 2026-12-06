// 参数化构件建模：斗 / 拱 / 昂 / 升 / 枋 / 桁椀，全部由基础几何自写组合
import * as THREE from 'three';
import type { ComponentKind } from '../types';

/** 木纹基调（按构件类别） */
export const KIND_COLORS: Record<ComponentKind, number> = {
  dou: 0x9c6b3f,
  gong: 0xb58250,
  ang: 0xa8763e,
  sheng: 0xc08d57,
  fang: 0x8f6038,
  dingzhen: 0x96683c,
};

function edgeLines(geo: THREE.BufferGeometry, color = 0x3a2a1c): THREE.LineSegments {
  return new THREE.LineSegments(
    new THREE.EdgesGeometry(geo, 25),
    new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.45 }),
  );
}

function meshWithEdges(geo: THREE.BufferGeometry, color: number): THREE.Group {
  const g = new THREE.Group();
  const mesh = new THREE.Mesh(
    geo,
    new THREE.MeshStandardMaterial({ color, roughness: 0.72, metalness: 0.04 }),
  );
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  g.add(mesh);
  g.add(edgeLines(geo));
  return g;
}

/** 统一朝向：轮廓在 XY（长×高）、挤出沿 Z，转为 长X × 宽Y × 高Z */
function orientExtrude(geo: THREE.ExtrudeGeometry, width: number): THREE.BufferGeometry {
  geo.translate(0, 0, -width / 2);
  geo.rotateX(Math.PI / 2); // profile 高度 y → 世界 z；挤出 z → 世界 -y
  geo.computeVertexNormals();
  return geo;
}

/** 拱：卷杀轮廓 + 拱眼凹曲，length/height/width 单位斗口 */
export function gongGeometry(length: number, height: number, width: number): THREE.BufferGeometry {
  const L = length;
  const H = height;
  const s = new THREE.Shape();
  const top = H * 0.55;
  s.moveTo(-L / 2, top);
  // 顶边两端卷杀圆角
  s.quadraticCurveTo(-L / 2, top + H * 0.18, -L * 0.44, top + H * 0.18);
  s.lineTo(L * 0.44, top + H * 0.18);
  s.quadraticCurveTo(L / 2, top + H * 0.18, L / 2, top);
  s.lineTo(L / 2, 0);
  s.lineTo(L * 0.3, 0);
  // 拱眼：底边向中心弧收
  s.quadraticCurveTo(L * 0.14, -H * 0.42, 0, -H * 0.42);
  s.quadraticCurveTo(-L * 0.14, -H * 0.42, -L * 0.3, 0);
  s.lineTo(-L / 2, 0);
  s.closePath();
  const geo = new THREE.ExtrudeGeometry(s, { depth: width, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.03, bevelSegments: 1, curveSegments: 10 });
  return orientExtrude(geo, width);
}

/** 昂：前带昂嘴的楔形斜臂 */
export function angGeometry(length: number, height: number, width: number): THREE.BufferGeometry {
  const L = length;
  const H = height;
  const s = new THREE.Shape();
  s.moveTo(-L / 2, H * 0.5); // 后背上沿
  s.lineTo(L * 0.12, H * 0.42); // 斜向前压
  s.lineTo(L * 0.38, H * 0.12); // 昂背收分
  s.lineTo(L / 2, -H * 0.05); // 昂嘴尖上沿
  s.lineTo(L / 2, -H * 0.28); // 嘴尖厚
  s.lineTo(L * 0.36, -H * 0.18); // 嘴下线
  s.lineTo(-L / 2, -H * 0.32); // 底平
  s.closePath();
  const geo = new THREE.ExtrudeGeometry(s, { depth: width, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.03, bevelSegments: 1, curveSegments: 8 });
  return orientExtrude(geo, width);
}

/**
 * 斗（坐斗/交互斗通用）：方形斗底（截锥）+ 斗盘 + 十字刻口（四角斗欹 + 两斗耳）
 * 刻口用实体分块表达，无需布尔运算
 */
export function douGeometry(size: number, height: number): THREE.Group {
  const g = new THREE.Group();
  const color = KIND_COLORS.dou;
  const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.75, metalness: 0.04 });

  // 斗底：四棱截锥
  const baseH = height * 0.42;
  const frustum = new THREE.Mesh(new THREE.CylinderGeometry(size * 0.46, size * 0.3, baseH, 4, 1), mat);
  frustum.rotation.y = Math.PI / 4;
  frustum.position.y = -height / 2 + baseH / 2;
  frustum.castShadow = frustum.receiveShadow = true;
  g.add(frustum);
  g.add(edgeLines(frustum.geometry));

  // 斗盘
  const plateH = height * 0.16;
  const plate = new THREE.Mesh(new THREE.BoxGeometry(size, plateH, size), mat);
  plate.position.y = -height / 2 + baseH + plateH / 2;
  plate.castShadow = plate.receiveShadow = true;
  g.add(plate);
  g.add(edgeLines(plate.geometry));

  // 斗耳 + 四角欹块，围出十字卯口（口宽约 0.55 斗口）
  const earH = height * 0.42;
  const earY = height / 2 - earH / 2;
  const lug = size * 0.26;
  const earGeo = new THREE.BoxGeometry(lug, earH, size * 0.94);
  for (const sx of [-1, 1]) {
    const ear = new THREE.Mesh(earGeo, mat);
    ear.position.set(sx * (size / 2 - lug / 2), earY, 0);
    ear.castShadow = ear.receiveShadow = true;
    g.add(ear);
    g.add(edgeLines(earGeo));
  }
  const cornerGeo = new THREE.BoxGeometry(lug, earH, lug);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const c = new THREE.Mesh(cornerGeo, mat);
      c.position.set(sx * (size / 2 - lug / 2), earY, sz * (size / 2 - lug / 2));
      c.castShadow = c.receiveShadow = true;
      g.add(c);
    }
  }
  g.add(edgeLines(cornerGeo));
  return g;
}

/** 升：缩小版的斗，单卯口（两耳即可） */
export function shengGeometry(size = 1.4, height = 0.9): THREE.Group {
  const g = douGeometry(size, height);
  g.scale.setScalar(0.86);
  return g;
}

/** 枋：带轻微收分的矩形梁 */
export function fangGeometry(length: number, height: number, width: number): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(length, width, height);
  geo.computeVertexNormals();
  return geo;
}

/** 桁椀：顶面带弧形椀口的枕块（两侧腮帮 + 枕底表达椀口） */
export function dingzhenGeometry(length: number, height: number, width: number): THREE.Group {
  const g = new THREE.Group();
  const color = KIND_COLORS.dingzhen;
  const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.75 });
  const baseH = height * 0.55;
  const base = new THREE.Mesh(new THREE.BoxGeometry(length, width, baseH), mat);
  base.position.y = -(height - baseH) / 2;
  base.castShadow = base.receiveShadow = true;
  g.add(base);
  g.add(edgeLines(base.geometry));
  // 两腮帮夹出弧形椀口
  const cheekH = height - baseH;
  const cheekW = width * 0.26;
  const cheekGeo = new THREE.BoxGeometry(length, cheekW, cheekH);
  for (const sy of [-1, 1]) {
    const cheek = new THREE.Mesh(cheekGeo, mat);
    cheek.position.set(0, sy * (width / 2 - cheekW / 2), baseH / 2);
    cheek.castShadow = cheek.receiveShadow = true;
    g.add(cheek);
  }
  g.add(edgeLines(cheekGeo));
  // 椀底半圆柱面暗示
  const saddle = new THREE.Mesh(
    new THREE.CylinderGeometry(width * 0.22, width * 0.22, length * 0.92, 16, 1, false, 0, Math.PI),
    new THREE.MeshStandardMaterial({ color: 0x6e4a2b, roughness: 0.8 }),
  );
  saddle.rotation.z = Math.PI / 2;
  saddle.rotation.y = Math.PI / 2;
  saddle.position.set(0, 0, baseH / 2);
  g.add(saddle);
  return g;
}

/** 凸榫：拱/昂背上的榫头（带榫肩） */
export function tenonGeometry(tenonW = 0.4, tenonH = 0.35, tenonD = 0.5): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(tenonW, tenonD, tenonH);
  geo.computeVertexNormals();
  return geo;
}

/** 按构件类别生成几何（拱/昂沿局部 X，翘类由渲染层绕 Z 旋转 90°） */
export function buildPartGeometry(kind: ComponentKind, size: [number, number, number]): THREE.Object3D {
  const [sx, sy, sz] = size;
  switch (kind) {
    case 'dou':
      return douGeometry(sx, sz);
    case 'sheng':
      return shengGeometry(sx, sz);
    case 'gong':
      return meshWithEdges(gongGeometry(sx, sz, sy), KIND_COLORS.gong);
    case 'ang':
      return meshWithEdges(angGeometry(sx, sz, sy), KIND_COLORS.ang);
    case 'fang':
      return meshWithEdges(fangGeometry(sx, sz, sy), KIND_COLORS.fang);
    case 'dingzhen':
      return dingzhenGeometry(sx, sz, sy);
  }
}
