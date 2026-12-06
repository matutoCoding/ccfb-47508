// 单攒斗拱场景：装配实体、拆装路径动画、受力配色、拾取高亮
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { AssemblyStep, BracketType, ComponentPart } from '../types';
import { buildPartGeometry, tenonGeometry, KIND_COLORS } from './geometry';

const DOUKOU_VIS = 1; // 渲染单位：1 斗口 = 1 世界单位

interface PartObject {
  part: ComponentPart;
  object: THREE.Object3D;
  baseMaterials: THREE.MeshStandardMaterial[];
  rest: THREE.Vector3;
}

export interface BracketSceneOptions {
  onSelect?: (localId: string | null) => void;
}

export class BracketScene {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2();
  private group = new THREE.Group();
  private parts = new Map<string, PartObject>();
  private steps: AssemblyStep[] = [];
  private raf = 0;
  private forceMode = false;
  private forceRatios = new Map<string, number>();
  private selected: PartObject | null = null;
  private container: HTMLElement;
  private opts: BracketSceneOptions;
  private resizeObs: ResizeObserver;
  private ground: THREE.Mesh;

  constructor(container: HTMLElement, opts: BracketSceneOptions = {}) {
    this.container = container;
    this.opts = opts;
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(this.renderer.domElement);

    this.camera = new THREE.PerspectiveCamera(45, 1, 0.1, 500);
    this.camera.position.set(14, 16, 20);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.target.set(0, 6, 0);

    this.scene.add(new THREE.HemisphereLight(0xfff4e0, 0x4a3b2c, 1.1));
    const sun = new THREE.DirectionalLight(0xfff1d6, 1.6);
    sun.position.set(12, 24, 10);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = sun.shadow.camera.bottom = -20;
    sun.shadow.camera.right = sun.shadow.camera.top = 20;
    this.scene.add(sun);
    this.scene.background = new THREE.Color(0xf3ede1);

    this.ground = new THREE.Mesh(
      new THREE.CircleGeometry(26, 48),
      new THREE.MeshStandardMaterial({ color: 0xd9cdb8, roughness: 0.95 }),
    );
    this.ground.rotation.x = -Math.PI / 2;
    this.ground.receiveShadow = true;
    this.scene.add(this.ground);
    this.scene.add(this.group);

    this.resizeObs = new ResizeObserver(() => this.resize());
    this.resizeObs.observe(container);
    this.resize();
    this.animate();
    this.renderer.domElement.addEventListener('pointerdown', this.onPointerDown);
  }

  /** 加载一攒（含已展开构件与拆装步骤） */
  load(partList: ComponentPart[], steps: AssemblyStep[], type: BracketType) {
    this.disposeGroup();
    this.parts.clear();
    this.steps = steps;
    this.selected = null;
    this.group.rotation.y = type === 'jiao' ? Math.PI / 4 : 0;

    for (const part of partList) {
      const obj = buildPartGeometry(part.kind, part.size);
      // 翘/昂/桁椀等进深构件绕竖轴转 90°
      if (part.axis === 'y') obj.rotation.y = Math.PI / 2;
      const [x, y, z] = part.position;
      obj.position.set(x * DOUKOU_VIS, z * DOUKOU_VIS, y * DOUKOU_VIS);
      obj.userData.localId = part.localId;
      this.addTenons(obj, part);
      this.group.add(obj);
      const mats: THREE.MeshStandardMaterial[] = [];
      obj.traverse((c) => {
        if (c instanceof THREE.Mesh && c.material instanceof THREE.MeshStandardMaterial) mats.push(c.material);
      });
      this.parts.set(part.localId, { part, object: obj, baseMaterials: mats, rest: obj.position.clone() });
    }
    this.applyColors();
  }

  /** 在主构件背端加凸榫，示意榫卯咬合（升下亦加小榫） */
  private addTenons(obj: THREE.Object3D, part: ComponentPart) {
    if (part.kind === 'sheng' || part.kind === 'dou') {
      const t = new THREE.Mesh(
        tenonGeometry(0.34, 0.22, 0.3),
        new THREE.MeshStandardMaterial({ color: 0x7a4f2a, roughness: 0.8 }),
      );
      t.position.y = -part.size[2] / 2 - 0.12;
      obj.add(t);
      return;
    }
    if (part.kind === 'gong' || part.kind === 'ang') {
      const t = new THREE.Mesh(
        tenonGeometry(0.36, part.size[1] * 0.5, 0.3),
        new THREE.MeshStandardMaterial({ color: 0x7a4f2a, roughness: 0.8 }),
      );
      t.position.set(0, part.size[1] / 2, part.size[2] / 2 + 0.1);
      obj.add(t);
    }
  }

  /* ---------------- 动画 ---------------- */

  /**
   * progress: 0=完全装配，1=完全拆完。
   * 每步占 1/N，段内沿“安装位→避让→起吊”折线移动（拆卸方向）。
   */
  setProgress(progress: number) {
    const n = this.steps.length;
    if (!n) return;
    const p = THREE.MathUtils.clamp(progress, 0, 1) * n;
    for (const step of this.steps) {
      const entry = this.parts.get(step.partLocalId);
      if (!entry) continue;
      const local = THREE.MathUtils.clamp(p - step.order, 0, 1);
      const [a, b, c] = step.path;
      const pos = local <= 0.5
        ? lerp(a, b, local * 2)
        : lerp(b, c, (local - 0.5) * 2);
      entry.object.position.set(pos[0], pos[2], pos[1]);
    }
  }

  /** 单步定位到第 k 步完成后的状态 */
  setStep(k: number) {
    this.setProgress(this.steps.length ? k / this.steps.length : 0);
  }

  get stepCount() {
    return this.steps.length;
  }

  /* ---------------- 受力模式 ---------------- */

  setForceMode(on: boolean, ratios?: Map<string, number>) {
    this.forceMode = on;
    if (ratios) this.forceRatios = ratios;
    this.applyColors();
  }

  private applyColors() {
    for (const entry of this.parts.values()) {
      const ratio = this.forceRatios.get(entry.part.localId) ?? entry.part.loadShare;
      const base = new THREE.Color(KIND_COLORS[entry.part.kind]);
      const target = this.forceMode ? this.forceColor(ratio) : base;
      for (const m of entry.baseMaterials) m.color.copy(target);
    }
  }

  private forceColor(t: number): THREE.Color {
    const c = new THREE.Color();
    if (t < 0.5) c.set(0x2e9e5b).lerp(new THREE.Color(0xe6b422), t * 2);
    else c.set(0xe6b422).lerp(new THREE.Color(0xd23b2e), (t - 0.5) * 2);
    return c;
  }

  /* ---------------- 拾取 ---------------- */

  private onPointerDown = (e: PointerEvent) => {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hits = this.raycaster.intersectObjects(this.group.children, true);
    if (!hits.length) {
      this.select(null);
      return;
    }
    let obj: THREE.Object3D | null = hits[0].object;
    while (obj && !obj.userData.localId) obj = obj.parent;
    this.select(obj ? (obj.userData.localId as string) : null);
  };

  select(localId: string | null) {
    if (this.selected) for (const m of this.selected.baseMaterials) m.emissive.setHex(0x000000);
    this.selected = localId ? this.parts.get(localId) ?? null : null;
    if (this.selected) for (const m of this.selected.baseMaterials) m.emissive.setHex(0x332200);
    this.opts.onSelect?.(localId);
  }

  focusPart(localId: string) {
    const entry = this.parts.get(localId);
    if (!entry) return;
    const wp = new THREE.Vector3();
    entry.object.getWorldPosition(wp);
    this.controls.target.copy(wp);
  }

  /* ---------------- 生命周期 ---------------- */

  private resize() {
    const w = this.container.clientWidth || 800;
    const h = this.container.clientHeight || 600;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  private animate = () => {
    this.raf = requestAnimationFrame(this.animate);
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  };

  private disposeGroup() {
    this.group.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.geometry?.dispose();
        if (Array.isArray(o.material)) o.material.forEach((m) => m.dispose());
        else o.material?.dispose();
      }
      if (o instanceof THREE.LineSegments) o.geometry.dispose();
    });
    while (this.group.children.length) this.group.remove(this.group.children[0]);
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.resizeObs.disconnect();
    this.renderer.domElement.removeEventListener('pointerdown', this.onPointerDown);
    this.disposeGroup();
    this.controls.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}

function lerp(a: number[], b: number[], t: number): [number, number, number] {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}
