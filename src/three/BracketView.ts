/**
 * 单攒斗拱交互查看器(拆装演示 / 类型预览 / 受力页共用)。
 * 负责: 构件 Mesh 构建、编号托盘、路径线、标签、拾取高亮、
 * 逐帧沿规划路径的拆/装动画、相机聚焦、受力着色、荷载箭头。
 */
import * as THREE from 'three';
import { Viewer } from './Viewer';
import { getComponentGeometry, makeLabelSprite, makeWoodMaterial, WOOD_COLORS } from './geometry';
import { TRAY, rotatedAABB } from '../core/generator';
import { easeInOut } from '../core/util';
import type { AssemblyPlan, BracketInstance, ComponentSpec, ForceResult, PartMotion, Vec3 } from '../core/types';

function v3(p: Vec3): THREE.Vector3 {
  return new THREE.Vector3(p.x, p.y, p.z);
}

/** 沿 4 关键帧路径采样(u∈[0,1], 三段各自缓动) */
export function samplePath(frames: PartMotion['frames'], u: number): THREE.Vector3 {
  const clamped = Math.max(0, Math.min(1, u));
  const seg = Math.min(2, Math.floor(clamped * 3));
  const local = clamped * 3 - seg;
  const e = easeInOut(local);
  const a = frames[seg].pos;
  const b = frames[seg + 1].pos;
  return new THREE.Vector3(
    a.x + (b.x - a.x) * e,
    a.y + (b.y - a.y) * e,
    a.z + (b.z - a.z) * e,
  );
}

interface Tween {
  motion: PartMotion;
  fromU: number;
  toU: number;
  t0: number;
  dur: number;
  resolve: () => void;
}

export interface BracketViewOptions {
  showTray?: boolean;
  showLabels?: boolean;
  showPaths?: boolean;
  autoRotate?: boolean;
  onPick?: (partId: string | null) => void;
}

export class BracketView {
  readonly viewer: Viewer;
  readonly bracket: BracketInstance;
  readonly components: ComponentSpec[];
  readonly plan: AssemblyPlan;
  private partRoot = new THREE.Group();
  private envRoot = new THREE.Group();
  private trayRoot = new THREE.Group();
  private pathRoot = new THREE.Group();
  private labelRoot = new THREE.Group();
  private arrowRoot = new THREE.Group();
  private arrows: THREE.ArrowHelper[] = [];
  private arrowTopY = 0;
  private meshByPart = new Map<string, THREE.Mesh>();
  private lineByPart = new Map<string, THREE.Line>();
  private labelByPart = new Map<string, THREE.Sprite>();
  private tween: Tween | null = null;
  /** 已拆卸步数(0=全装, N=全拆) */
  step = 0;
  private labelsOn: boolean;
  private pathsOn: boolean;
  private forceResults: Record<string, ForceResult> | null = null;
  private forceMode = false;
  private onPick?: (partId: string | null) => void;
  private downPos = { x: 0, y: 0 };
  private disposed = false;
  private offUpdater: () => void;

  constructor(container: HTMLElement, bracket: BracketInstance, components: ComponentSpec[], plan: AssemblyPlan, opts: BracketViewOptions = {}) {
    this.bracket = bracket;
    this.components = components;
    this.plan = plan;
    this.labelsOn = opts.showLabels ?? false;
    this.pathsOn = opts.showPaths ?? false;
    this.onPick = opts.onPick;

    this.viewer = new Viewer(container, {
      background: 0x22262e,
      cameraPos: [26, 17, 32],
      cameraTarget: [2, 9, 3],
      autoRotate: opts.autoRotate ?? false,
      pixelRatioCap: 2,
    });
    const scene = this.viewer.scene;
    scene.add(this.envRoot, this.trayRoot, this.partRoot, this.pathRoot, this.labelRoot, this.arrowRoot);

    this.buildEnvironment();
    if (opts.showTray ?? true) this.buildTray();
    this.buildParts();
    this.buildPaths();
    this.buildLoadArrows();

    this.viewer.controls.addEventListener('start', () => {
      this.viewer.controls.autoRotate = false;
    });

    const el = this.viewer.renderer.domElement;
    el.addEventListener('pointerdown', this.handleDown);
    el.addEventListener('pointerup', this.handleUp);

    this.offUpdater = this.viewer.addUpdater((_dt) => this.updateTween());
    // 初始姿态
    this.jumpTo(0);
    if (!this.labelsOn) this.setLabelsVisible(false);
    if (!this.pathsOn) this.setPathsVisible(false);
    if (opts.showTray === false) this.trayRoot.visible = false;
  }

  /* ---------------- 场景构建 ---------------- */

  private buildEnvironment(): void {
    // 地面
    const ground = new THREE.Mesh(
      new THREE.CircleGeometry(170, 64),
      new THREE.MeshStandardMaterial({ color: WOOD_COLORS.ground, roughness: 1, metalness: 0 }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = TRAY.GROUND_Y;
    ground.receiveShadow = true;
    this.envRoot.add(ground);

    const grid = new THREE.GridHelper(150, 30, 0x8d8574, 0xa39a86);
    grid.position.y = TRAY.GROUND_Y + 0.02;
    (grid.material as THREE.Material).transparent = true;
    (grid.material as THREE.Material).opacity = 0.32;
    this.envRoot.add(grid);

    // 檐柱段 + 平板枋(固定不动的支撑语境)
    const col = new THREE.Mesh(
      new THREE.CylinderGeometry(2.0, 2.35, 8.4, 28),
      new THREE.MeshStandardMaterial({ color: WOOD_COLORS.column, roughness: 0.82 }),
    );
    col.position.y = TRAY.GROUND_Y + 4.2; // 顶约 -0.6
    col.castShadow = col.receiveShadow = true;
    this.envRoot.add(col);

    const plate = new THREE.Mesh(
      new THREE.BoxGeometry(5.6, 0.9, 5.6),
      new THREE.MeshStandardMaterial({ color: WOOD_COLORS.beam, roughness: 0.8 }),
    );
    plate.position.y = -0.45; // 顶 = 0(大斗底面)
    plate.castShadow = plate.receiveShadow = true;
    this.envRoot.add(plate);

    // 柱础
    const base = new THREE.Mesh(
      new THREE.CylinderGeometry(2.9, 3.1, 0.7, 28),
      new THREE.MeshStandardMaterial({ color: WOOD_COLORS.platform, roughness: 0.95 }),
    );
    base.position.y = TRAY.GROUND_Y + 0.35;
    base.receiveShadow = true;
    this.envRoot.add(base);
  }

  private buildTray(): void {
    const { trayCenter, traySize } = this.plan;
    const slab = new THREE.Mesh(
      new THREE.BoxGeometry(traySize.w + 3, 0.5, traySize.d + 3),
      new THREE.MeshStandardMaterial({ color: WOOD_COLORS.tray, roughness: 0.9 }),
    );
    slab.position.set(trayCenter.x, TRAY.SLAB_TOP_Y - 0.25, trayCenter.z);
    slab.receiveShadow = slab.castShadow = true;
    this.trayRoot.add(slab);

    for (const m of this.plan.motions) {
      const park = m.frames[3].pos;
      const pad = new THREE.Mesh(
        new THREE.BoxGeometry(TRAY.PAD, 0.12, TRAY.PAD),
        new THREE.MeshStandardMaterial({ color: WOOD_COLORS.pad, roughness: 0.92 }),
      );
      pad.position.set(park.x, TRAY.SLAB_TOP_Y + 0.06, park.z);
      pad.receiveShadow = true;
      this.trayRoot.add(pad);

      const label = makeLabelSprite(`${String.fromCharCode(65 + m.slot.row)}${m.slot.col + 1}`, {
        scale: 1.15,
        fontSize: 40,
        bg: 'rgba(94,64,28,0.92)',
        color: '#ffe9c2',
      });
      label.position.set(park.x, TRAY.SLAB_TOP_Y + 0.55, park.z + TRAY.PAD / 2 - 0.4);
      this.trayRoot.add(label);
    }
  }

  private buildParts(): void {
    for (const spec of this.components) {
      const geo = getComponentGeometry(spec);
      const mat = makeWoodMaterial(spec.kind);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.copy(v3(spec.pos));
      mesh.rotation.y = spec.rotY;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData.partId = spec.id;
      mesh.userData.baseColor = WOOD_COLORS[spec.kind] ?? WOOD_COLORS.gong;
      this.partRoot.add(mesh);
      this.meshByPart.set(spec.id, mesh);

      // 跟随构件的编号标签
      const tag = makeLabelSprite(spec.code.split('-').pop() ?? spec.code, {
        scale: 0.95,
        fontSize: 46,
        bg: 'rgba(20,16,12,0.78)',
      });
      tag.position.set(0, spec.size.y / 2 + 1.0, 0);
      tag.visible = this.labelsOn;
      mesh.add(tag);
      this.labelByPart.set(spec.id, tag);
    }
  }

  private buildPaths(): void {
    for (const m of this.plan.motions) {
      const pts = m.frames.map((f) => v3(f.pos));
      const geo = new THREE.BufferGeometry().setFromPoints(pts);
      const mat = new THREE.LineBasicMaterial({ color: 0x5eead4, transparent: true, opacity: 0.28 });
      const line = new THREE.Line(geo, mat);
      line.visible = this.pathsOn;
      this.pathRoot.add(line);
      this.lineByPart.set(m.componentId, line);
    }
  }

  private buildLoadArrows(): void {
    const top = this.plan.flyY - 3; // 最高构件顶附近
    this.arrowTopY = top;
    const spots: Array<[number, number]> = [
      [-3.2, 9], [0, 9], [3.2, 9], [0, 5.5], [0, 1.5],
    ];
    for (const [x, z] of spots) {
      const arrow = new THREE.ArrowHelper(
        new THREE.Vector3(0, -1, 0),
        new THREE.Vector3(x, top + 4.2, z),
        4.2,
        0xef4444,
        0.9,
        0.5,
      );
      arrow.visible = false;
      this.arrowRoot.add(arrow);
      this.arrows.push(arrow);
    }
  }

  /** 按该攒总荷载(kN)调整荷载箭头长度 */
  setLoadLevel(totalKN: number): void {
    const len = Math.max(2.2, Math.min(7, 2.0 + totalKN / 28));
    for (const a of this.arrows) {
      a.setLength(len, len * 0.22, len * 0.12);
      a.position.y = this.arrowTopY + len;
    }
  }

  /* ---------------- 动画状态机 ---------------- */

  private updateTween(): void {
    const tw = this.tween;
    if (!tw || this.disposed) return;
    const k = Math.min(1, (performance.now() - tw.t0) / tw.dur);
    const e = easeInOut(k);
    const u = tw.fromU + (tw.toU - tw.fromU) * e;
    const mesh = this.meshByPart.get(tw.motion.componentId);
    if (mesh) mesh.position.copy(samplePath(tw.motion.frames, u));
    if (k >= 1) {
      if (mesh) mesh.position.copy(samplePath(tw.motion.frames, tw.toU));
      this.tween = null;
      tw.resolve();
    }
  }

  /** 瞬时跳到指定拆卸步数(0..N) */
  jumpTo(step: number): void {
    if (this.tween) {
      const t = this.tween;
      this.tween = null;
      t.resolve();
    }
    this.step = Math.max(0, Math.min(this.plan.totalSteps, Math.round(step)));
    for (const m of this.plan.motions) {
      const mesh = this.meshByPart.get(m.componentId);
      if (!mesh) continue;
      const u = m.removeIndex < this.step ? 1 : 0;
      mesh.position.copy(samplePath(m.frames, u));
    }
  }

  /**
   * 播放一步。dir=+1 拆开下一步; dir=-1 装回上一步。
   * 返回在该步动画结束(或被 jumpTo 取消)时 resolve 的 Promise。
   */
  playStep(dir: 1 | -1, durationMs = 850): Promise<void> {
    if (this.tween) return Promise.resolve();
    const N = this.plan.totalSteps;
    let motion: PartMotion | null = null;
    let fromU = 0;
    let toU = 1;
    if (dir === 1 && this.step < N) {
      motion = this.plan.motions[this.step];
      fromU = 0;
      toU = 1;
    } else if (dir === -1 && this.step > 0) {
      motion = this.plan.motions[this.step - 1];
      fromU = 1;
      toU = 0;
    }
    if (!motion) return Promise.resolve();
    return new Promise<void>((resolve) => {
      this.tween = { motion: motion!, fromU, toU, t0: performance.now(), dur: durationMs, resolve };
      // 逻辑步数在动画启动时即推进(UI 列表高亮跟随)
      this.step += dir;
      this.setHighlight(motion.componentId);
    });
  }

  isAnimating(): boolean {
    return this.tween !== null;
  }

  /* ---------------- 交互 / 显示开关 ---------------- */

  private handleDown = (e: PointerEvent): void => {
    this.downPos = { x: e.clientX, y: e.clientY };
  };

  private handleUp = (e: PointerEvent): void => {
    const dx = e.clientX - this.downPos.x;
    const dy = e.clientY - this.downPos.y;
    if (Math.hypot(dx, dy) > 6) return; // 拖拽旋转, 不算点击
    const hit = this.viewer.pick(e.clientX, e.clientY, [...this.meshByPart.values()]);
    let partId: string | null = null;
    if (hit) {
      let obj: THREE.Object3D | null = hit.object;
      while (obj && !obj.userData.partId) obj = obj.parent;
      partId = obj?.userData.partId as string | undefined ?? null;
    }
    this.setHighlight(partId);
    this.onPick?.(partId);
  };

  setHighlight(partId: string | null): void {
    this.highlightedId = partId;
    for (const [id, mesh] of this.meshByPart) {
      const mat = mesh.material as THREE.MeshStandardMaterial;
      if (id === partId) {
        mat.emissive.setHex(0xff9d1f);
        mat.emissiveIntensity = 0.85;
      } else if (!this.forceMode) {
        mat.emissive.setHex(0x000000);
        mat.emissiveIntensity = 1;
      }
    }
    for (const [id, line] of this.lineByPart) {
      const mat = line.material as THREE.LineBasicMaterial;
      if (id === partId) {
        mat.color.setHex(0xfbbf24);
        mat.opacity = 0.95;
      } else {
        mat.color.setHex(0x5eead4);
        mat.opacity = this.pathsOn ? 0.28 : 0;
      }
    }
  }

  focusPart(partId: string): void {
    const mesh = this.meshByPart.get(partId);
    if (!mesh) return;
    const target = mesh.position.clone();
    const dir = new THREE.Vector3(0.65, 0.5, 0.95).normalize();
    this.viewer.flyTo(target, target.clone().add(dir.multiplyScalar(15)), 650);
  }

  frameInstalled(): void {
    const box = new THREE.Box3();
    for (const c of this.components) {
      const a = rotatedAABB(c.pos, c.rotY, c.size);
      box.expandByPoint(new THREE.Vector3(a.min.x, a.min.y, a.min.z));
      box.expandByPoint(new THREE.Vector3(a.max.x, a.max.y, a.max.z));
    }
    this.viewer.frameBox(box, { direction: [0.72, 0.5, 1], margin: 1.5 });
  }

  frameAll(): void {
    const box = new THREE.Box3();
    for (const m of this.plan.motions) {
      const c = this.components.find((x) => x.id === m.componentId)!;
      for (const f of m.frames) {
        const a = rotatedAABB(f.pos, c.rotY, c.size);
        box.expandByPoint(new THREE.Vector3(a.min.x, a.min.y, a.min.z));
        box.expandByPoint(new THREE.Vector3(a.max.x, a.max.y, a.max.z));
      }
    }
    box.expandByPoint(new THREE.Vector3(TRAY.CENTER_X - this.plan.traySize.w / 2 - 2, TRAY.GROUND_Y, TRAY.CENTER_Z - this.plan.traySize.d / 2 - 2));
    box.expandByPoint(new THREE.Vector3(TRAY.CENTER_X + this.plan.traySize.w / 2 + 2, 2, TRAY.CENTER_Z + this.plan.traySize.d / 2 + 2));
    this.viewer.frameBox(box, { direction: [0.85, 0.62, 1], margin: 1.15, durationMs: 800 });
  }

  resetView(): void {
    this.viewer.flyTo(new THREE.Vector3(2, 9, 3), new THREE.Vector3(26, 17, 32), 600);
  }

  setLabelsVisible(v: boolean): void {
    this.labelsOn = v;
    for (const s of this.labelByPart.values()) s.visible = v;
  }

  setPathsVisible(v: boolean): void {
    this.pathsOn = v;
    for (const [id, line] of this.lineByPart) {
      const mat = line.material as THREE.LineBasicMaterial;
      const active = this.highlightedId === id;
      line.visible = v || active;
      if (!active) mat.opacity = v ? 0.28 : 0;
    }
  }

  private highlightedId: string | null = null;

  setAutoRotate(v: boolean): void {
    this.viewer.controls.autoRotate = v;
    this.viewer.controls.autoRotateSpeed = 1.1;
  }

  setLoadArrowsVisible(v: boolean): void {
    this.arrowRoot.visible = v;
  }

  /** 受力着色; results=null 恢复木色 */
  applyForce(results: Record<string, ForceResult> | null): void {
    this.forceResults = results;
    this.forceMode = results !== null;
    for (const [id, mesh] of this.meshByPart) {
      const mat = mesh.material as THREE.MeshStandardMaterial;
      const r = results?.[id];
      if (r) {
        mat.color.set(r.color);
        mat.emissive.set(r.color);
        mat.emissiveIntensity = 0.18;
        mat.roughness = 0.62;
      } else {
        mat.color.setHex(mesh.userData.baseColor as number);
        mat.emissive.setHex(0x000000);
        mat.emissiveIntensity = 1;
        mat.roughness = 0.78;
      }
    }
  }

  getFps(): number {
    return this.viewer.fps;
  }

  dispose(): void {
    this.disposed = true;
    // 释放可能正在等待的步移动画 Promise, 避免播放循环挂起
    if (this.tween) {
      const t = this.tween;
      this.tween = null;
      t.resolve();
    }
    this.offUpdater();
    const el = this.viewer.renderer.domElement;
    el.removeEventListener('pointerdown', this.handleDown);
    el.removeEventListener('pointerup', this.handleUp);
    this.viewer.dispose();
  }
}
