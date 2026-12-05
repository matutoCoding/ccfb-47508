/**
 * 榫卯节点放大查看器: 拱端榫头 ↔ 十八斗底卯口 的咬合演示。
 * setExplode(0..1) 控制斗沿榫轴拔起/回落, 用于「放大看咬合」。
 */
import * as THREE from 'three';
import { Viewer } from './Viewer';
import { makeLabelSprite, makeWoodMaterial } from './geometry';
import { easeInOut } from '../core/util';

export class JointView {
  readonly viewer: Viewer;
  private douGroup = new THREE.Group();
  private explode = 0;
  private target = 0;
  private off: () => void;
  private disposed = false;

  constructor(container: HTMLElement, title = '拱端榫 — 十八斗卯口') {
    this.viewer = new Viewer(container, {
      background: 0x20242c,
      cameraPos: [9.2, 6.6, 11.5],
      cameraTarget: [0, 1.9, 0],
      fov: 40,
      pixelRatioCap: 2,
    });
    const scene = this.viewer.scene;
    scene.add(this.douGroup);

    // 地面
    const ground = new THREE.Mesh(
      new THREE.CircleGeometry(30, 48),
      new THREE.MeshStandardMaterial({ color: 0x8f887a, roughness: 1 }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -1.45;
    ground.receiveShadow = true;
    scene.add(ground);

    const gongMat = makeWoodMaterial('gong');
    const douMat = makeWoodMaterial('dou');
    const shengMat = makeWoodMaterial('sheng');

    // —— 下方拱身(沿 X), 带卷杀轮廓简化为倒角盒 ——
    const gong = new THREE.Mesh(new THREE.BoxGeometry(7.2, 1.3, 1.15), gongMat);
    gong.position.y = 0;
    gong.castShadow = gong.receiveShadow = true;
    scene.add(gong);
    // 拱端卷杀(两端楔形)
    for (const s of [-1, 1]) {
      const tip = new THREE.Mesh(new THREE.BoxGeometry(0.7, 1.0, 1.0), gongMat);
      tip.position.set(s * 3.75, -0.08, 0);
      tip.rotation.z = s * 0.12;
      tip.castShadow = true;
      scene.add(tip);
    }

    // —— 拱顶榫头(榫) ——
    const tenon = new THREE.Mesh(new THREE.BoxGeometry(0.52, 1.15, 0.52), shengMat);
    tenon.position.set(0, 1.22, 0); // 拱顶 0.65 → 榫顶 1.8
    tenon.castShadow = true;
    scene.add(tenon);

    // 榫肩(拱顶与榫交接的加宽台)
    const shoulder = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.18, 0.95), gongMat);
    shoulder.position.set(0, 0.72, 0);
    shoulder.castShadow = true;
    scene.add(shoulder);

    // —— 十八斗: 顶板 + 四壁围成底部卯口(卯), 套在榫外 ——
    // 斗总高 1.5, 面宽 2.0; 卯口 0.62×0.62, 深 0.95(自底向上)
    const cap = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.5, 2.0), douMat);
    cap.position.y = 0.5; // 斗顶区 [0.25,0.75]
    cap.castShadow = cap.receiveShadow = true;
    this.douGroup.add(cap);
    const wallH = 0.95;
    const wallY = -0.225; // 壁区间 [-0.7,0.25]
    const wallZ = new THREE.Mesh(new THREE.BoxGeometry(2.0, wallH, 0.69), douMat);
    wallZ.position.set(0, wallY, 0.655);
    const wallZ2 = wallZ.clone();
    wallZ2.position.z = -0.655;
    const wallX = new THREE.Mesh(new THREE.BoxGeometry(0.69, wallH, 0.62), douMat);
    wallX.position.set(0.655, wallY, 0);
    const wallX2 = wallX.clone();
    wallX2.position.x = -0.655;
    for (const w of [wallZ, wallZ2, wallX, wallX2]) {
      w.castShadow = w.receiveShadow = true;
      this.douGroup.add(w);
    }
    // 斗耳(顶部 U 口, 承上一层拱)
    for (const s of [-1, 1]) {
      const ear = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.55, 2.0), douMat);
      ear.position.set(s * 0.79, 1.02, 0);
      ear.castShadow = true;
      this.douGroup.add(ear);
    }
    // 斗内卯口阴影示意(深色方框底面)
    const mortiseDark = new THREE.Mesh(
      new THREE.BoxGeometry(0.62, 0.04, 0.62),
      new THREE.MeshStandardMaterial({ color: 0x2a1a0c, roughness: 1 }),
    );
    mortiseDark.position.set(0, 0.24, 0);
    this.douGroup.add(mortiseDark);

    // 斗组初始位置: 卯口套住榫头(咬合位)。斗局部原点在斗几何中心附近;
    // 咬合时斗底(y=-0.7 局部)应位于拱肩上方约 0.8 → group y ≈ 1.55
    this.douGroup.position.y = 1.55;

    // —— 标注精灵(相机距离近, 用较小 scale 避免遮挡构件) ——
    const addLabel = (text: string, pos: [number, number, number], color = '#ffe9c2', scale = 0.62): void => {
      const sp = makeLabelSprite(text, { scale, fontSize: 36, color });
      sp.position.set(...pos);
      scene.add(sp);
    };
    addLabel('榫头(拱端出榫)', [2.6, 2.0, 0.9], '#ffd9a0');
    addLabel('卯口(斗底凿孔)', [-2.8, 1.9, 0.5], '#ffb3a0');
    addLabel('十八斗(斗耳承拱)', [0.4, 3.0, 0.5], '#ffe9c2', 0.7);
    addLabel('拱身', [-3.7, 0.7, 0.7], '#d9c3a3', 0.7);
    addLabel(title, [0, 5.7, -1.2], '#9be7ff', 0.85);

    // 虚线指示拔出轴
    const axisGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0.8, 0),
      new THREE.Vector3(0, 4.6, 0),
    ]);
    const axisLine = new THREE.Line(
      axisGeo,
      new THREE.LineDashedMaterial({ color: 0x67e8f9, dashSize: 0.25, gapSize: 0.18, transparent: true, opacity: 0.7 }),
    );
    axisLine.computeLineDistances();
    scene.add(axisLine);

    this.off = this.viewer.addUpdater((dt) => {
      // 平滑趋近目标 explode
      this.explode += (this.target - this.explode) * Math.min(1, dt * 6);
      const e = easeInOut(this.explode);
      this.douGroup.position.y = 1.55 + e * 2.15;
    });
  }

  /** 0=完全咬合, 1=完全拔开 */
  setExplode(p: number): void {
    this.target = Math.max(0, Math.min(1, p));
  }

  setAutoRotate(v: boolean): void {
    this.viewer.controls.autoRotate = v;
    this.viewer.controls.autoRotateSpeed = 1.4;
  }

  resetView(): void {
    this.viewer.flyTo(new THREE.Vector3(0, 1.9, 0), new THREE.Vector3(9.2, 6.6, 11.5), 500);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.off();
    this.viewer.dispose();
  }
}
