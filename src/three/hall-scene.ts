// 殿宇总览场景：全殿斗拱按构件类型 InstancedMesh 实例化，保证旋转流畅
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { BracketPlacement, ComponentPart, Hall, ComponentKind } from '../types';
import { TYPE_NAMES } from '../core/bracket';
import { buildPartGeometry, KIND_COLORS } from './geometry';

/** 一攒的实例矩阵项（相对攒中心的局部位姿） */
interface PartInstance {
  part: ComponentPart;
  localPos: THREE.Vector3;
  localRotY: number;
}

export class HallScene {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private raf = 0;
  private resizeObs: ResizeObserver;
  private container: HTMLElement;
  private instanced: { kind: ComponentKind; mesh: THREE.InstancedMesh }[] = [];
  private ratioIndexByKind = new Map<ComponentKind, Map<number, string>>();
  private placements: BracketPlacement[] = [];
  private baseColorOf = new Map<ComponentKind, THREE.Color>();
  private loadArrows: THREE.Group = new THREE.Group();
  private labels: { sprite: THREE.Sprite; placementId: string }[] = [];
  onPick?: (placementId: string) => void;
  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2();
  private bracketGroup = new THREE.Group();
  /** 每攒包围盒（拾取代理，实例网格本身难做精确拾取） */
  private pickBoxes: { placement: BracketPlacement; box: THREE.Box3 }[] = [];

  constructor(container: HTMLElement) {
    this.container = container;
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(this.renderer.domElement);

    this.camera = new THREE.PerspectiveCamera(45, 1, 1, 1200);
    this.camera.position.set(60, 55, 80);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.target.set(0, 14, 0);

    this.scene.add(new THREE.HemisphereLight(0xfff4e0, 0x534331, 1.0));
    const sun = new THREE.DirectionalLight(0xfff1d6, 1.7);
    sun.position.set(50, 90, 40);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = sun.shadow.camera.bottom = -90;
    sun.shadow.camera.right = sun.shadow.camera.top = 90;
    sun.shadow.camera.far = 260;
    this.scene.add(sun);
    this.scene.background = new THREE.Color(0xece3d3);

    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(320, 260),
      new THREE.MeshStandardMaterial({ color: 0xcfc3ac, roughness: 0.95 }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    this.scene.add(ground);
    this.scene.add(this.bracketGroup);
    this.scene.add(this.loadArrows);

    this.resizeObs = new ResizeObserver(() => this.resize());
    this.resizeObs.observe(container);
    this.resize();
    this.animate();
    this.renderer.domElement.addEventListener('pointerdown', this.onPointerDown);
  }

  /**
   * 装载殿宇与全部斗拱。
   * partsByType：每种类型一攒的展开构件（同类型各攒同构，靠矩阵实例化）。
   */
  load(
    hall: Hall,
    placements: BracketPlacement[],
    partsByType: Record<BracketPlacement['type'], ComponentPart[]>,
  ) {
    this.clearBrackets();
    this.placements = placements;
    this.buildHallShell(hall);

    // 每类型 → 每构件局部矩阵
    const localByType: Record<string, PartInstance[]> = {};
    for (const [type, parts] of Object.entries(partsByType)) {
      localByType[type] = parts.map((part) => {
        const [x, y, z] = part.position;
        return {
          part,
          localPos: new THREE.Vector3(x, z, y),
          localRotY: part.axis === 'y' ? Math.PI / 2 : 0,
        };
      });
    }

    // 按构件类别汇总实例
    const kinds: ComponentKind[] = ['dou', 'gong', 'ang', 'sheng', 'fang', 'dingzhen'];
    const totalByKind = new Map<ComponentKind, number>();
    for (const pl of placements) for (const inst of localByType[pl.type]) totalByKind.set(inst.part.kind, (totalByKind.get(inst.part.kind) ?? 0) + 1);

    const ratioIndexByKind = new Map<ComponentKind, Map<number, string>>();
    for (const kind of kinds) {
      const count = totalByKind.get(kind) ?? 0;
      if (!count) continue;
      // 同类别共用一套模板几何，实例矩阵用缩放补偿各攒尺寸差异
      const sample = this.findSample(kind, localByType);
      const template = buildPartGeometry(kind, sample.part.size);
      const geo = this.flattenGeometry(template);
      const mesh = new THREE.InstancedMesh(
        geo,
        new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.74, metalness: 0.04 }),
        count,
      );
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.instanceMatrix.setUsage(THREE.StaticDrawUsage);

      let idx = 0;
      const instanceKey = new Map<number, string>();
      for (const pl of placements) {
        const base = new THREE.Matrix4().makeRotationY(pl.rotation);
        base.setPosition(pl.x, pl.z, pl.y);
        for (const inst of localByType[pl.type].filter((i) => i.part.kind === kind)) {
          const sx = inst.part.size[0] / sample.part.size[0];
          const sy = inst.part.size[1] / sample.part.size[1];
          const sz = inst.part.size[2] / sample.part.size[2];
          const m = new THREE.Matrix4()
            .compose(
              inst.localPos,
              new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), inst.localRotY),
              new THREE.Vector3(sx, sy, sz),
            )
            .premultiply(base);
          mesh.setMatrixAt(idx, m);
          instanceKey.set(idx, pl.id);
          mesh.setColorAt(idx, new THREE.Color(KIND_COLORS[kind]));
          idx++;
        }
      }
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      this.bracketGroup.add(mesh);
      this.instanced.push({ kind, mesh });
      this.baseColorOf.set(kind, new THREE.Color(KIND_COLORS[kind]));
      ratioIndexByKind.set(kind, instanceKey);
    }
    this.ratioIndexByKind = ratioIndexByKind;

    // 拾取代理：每攒一个 AABB
    this.pickBoxes = placements.map((pl) => {
      const box = new THREE.Box3(
        new THREE.Vector3(pl.x - 5, pl.z - 1, pl.y - 5),
        new THREE.Vector3(pl.x + 5, pl.z + 12, pl.y + 5),
      );
      return { placement: pl, box };
    });
  }

  private findSample(kind: ComponentKind, localByType: Record<string, PartInstance[]>): PartInstance {
    for (const list of Object.values(localByType)) {
      const f = list.find((i) => i.part.kind === kind);
      if (f) return f;
    }
    throw new Error(`no sample for ${kind}`);
  }

  /** 把可能含子组的构件模板烘焙成单个 BufferGeometry，供 InstancedMesh 使用 */
  private flattenGeometry(template: THREE.Object3D): THREE.BufferGeometry {
    template.updateMatrixWorld(true);
    const merged: THREE.BufferGeometry[] = [];
    template.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        const g = o.geometry.clone();
        g.applyMatrix4(o.matrixWorld);
        merged.push(g);
      }
    });
    const head = mergeGeometries(merged, false);
    if (!head) throw new Error('merge failed');
    head.computeVertexNormals();
    template.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
    return head;
  }

  /* ---------------- 殿身 ---------------- */

  private buildHallShell(hall: Hall) {
    const old = this.scene.getObjectByName('shell');
    if (old) {
      old.traverse((o) => { if (o instanceof THREE.Mesh) o.geometry.dispose(); });
      this.scene.remove(old);
    }
    const shell = new THREE.Group();
    shell.name = 'shell';
    const xs = axisCoords(hall.bayWidths);
    const ys = axisCoords(hall.rafterWidths);
    const H = hall.columnHeight;
    const wood = new THREE.MeshStandardMaterial({ color: 0x7d5230, roughness: 0.8 });
    const colGeo = new THREE.CylinderGeometry(0.9, 1.05, H, 12);
    for (const x of xs) {
      for (const y of [ys[0], ys[ys.length - 1]]) {
        const col = new THREE.Mesh(colGeo, wood);
        col.position.set(x, H / 2, y);
        col.castShadow = true;
        shell.add(col);
      }
    }
    for (const y of ys.slice(1, -1)) {
      for (const x of [xs[0], xs[xs.length - 1]]) {
        const col = new THREE.Mesh(colGeo, wood);
        col.position.set(x, H / 2, y);
        col.castShadow = true;
        shell.add(col);
      }
    }
    // 额枋
    const beamMat = new THREE.MeshStandardMaterial({ color: 0x6b4527, roughness: 0.8 });
    for (const y of [ys[0], ys[ys.length - 1]]) {
      const beam = new THREE.Mesh(new THREE.BoxGeometry(xs[xs.length - 1] - xs[0] + 2, 1.4, 1.6), beamMat);
      beam.position.set(0, H - 2.2, y);
      shell.add(beam);
    }
    // 屋面（简化歇山顶：两块斜板 + 正脊）
    const totalW = xs[xs.length - 1] - xs[0];
    const totalD = ys[ys.length - 1] - ys[0];
    const roofMat = new THREE.MeshStandardMaterial({ color: 0x4a4640, roughness: 0.9 });
    const rise = 9;
    const halfD = totalD / 2 + 5;
    const slopeLen = Math.hypot(halfD, rise);
    const roofGeo = new THREE.BoxGeometry(totalW + 10, 0.8, slopeLen);
    const front = new THREE.Mesh(roofGeo, roofMat);
    front.position.set(0, H + 13 + rise / 2, halfD / 2);
    front.rotation.x = Math.atan2(halfD, rise);
    front.castShadow = true;
    shell.add(front);
    const back = front.clone();
    back.position.z = -halfD / 2;
    back.rotation.x = -Math.atan2(halfD, rise);
    shell.add(back);
    const ridge = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.7, totalW + 11, 10), roofMat);
    ridge.rotation.z = Math.PI / 2;
    ridge.position.set(0, H + 13 + rise, 0);
    shell.add(ridge);
    this.scene.add(shell);

    // 角科/柱头科文字标签（Sprite）
    this.clearLabels();
    for (const pl of this.placements) {
      if (pl.type === 'pingshen') continue;
      this.labels.push({ sprite: makeLabel(`${TYPE_NAMES[pl.type]}`), placementId: pl.id });
      const last = this.labels[this.labels.length - 1];
      last.sprite.position.set(pl.x, pl.z + 13.5, pl.y);
      this.scene.add(last.sprite);
    }
  }

  /* ---------------- 受力 / 荷载 ---------------- */

  setForceMode(on: boolean, ratioByPlacement: Map<string, number> | null) {
    for (const { kind, mesh } of this.instanced) {
      const base = this.baseColorOf.get(kind)!;
      const n = mesh.count;
      for (let i = 0; i < n; i++) {
        if (!on) {
          mesh.setColorAt(i, base);
          continue;
        }
        // 实例→所属攒的受力强度：从 perBracketRatios 反查
        const t = ratioByPlacement?.get(this.placementOfInstance(kind, i)) ?? 0.4;
        mesh.setColorAt(i, forceColor(t));
      }
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }

  private placementOfInstance(kind: ComponentKind, instanceIndex: number): string {
    return this.ratioIndexByKind.get(kind)?.get(instanceIndex) ?? '';
  }

  /** 屋面荷载箭头（每攒一列，强度映射长度与颜色） */
  setLoadArrows(intensities: Map<string, number>) {
    this.clearArrows();
    const mat = new THREE.MeshStandardMaterial({ color: 0xd23b2e, roughness: 0.5 });
    for (const pl of this.placements) {
      const t = intensities.get(pl.id) ?? 0.5;
      const h = 3 + t * 5;
      const g = new THREE.Group();
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, h, 8), mat);
      shaft.position.y = h / 2;
      const head = new THREE.Mesh(new THREE.ConeGeometry(0.4, 1, 10), mat);
      head.position.y = h + 0.5;
      g.add(shaft, head);
      g.position.set(pl.x, pl.z + 12, pl.y);
      this.loadArrows.add(g);
    }
  }

  private clearArrows() {
    this.loadArrows.traverse((o) => { if (o instanceof THREE.Mesh) o.geometry.dispose(); });
    while (this.loadArrows.children.length) this.loadArrows.remove(this.loadArrows.children[0]);
  }

  private clearLabels() {
    for (const l of this.labels) {
      this.scene.remove(l.sprite);
      l.sprite.material.map?.dispose();
      l.sprite.material.dispose();
    }
    this.labels = [];
  }

  /* ---------------- 拾取 ---------------- */

  private onPointerDown = (e: PointerEvent) => {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    let best: { placement: BracketPlacement; d: number } | null = null;
    for (const { placement, box } of this.pickBoxes) {
      const hit = this.raycaster.ray.intersectBox(box, new THREE.Vector3());
      if (hit) {
        const d = this.raycaster.ray.origin.distanceTo(hit);
        if (!best || d < best.d) best = { placement, d };
      }
    }
    if (best) this.onPick?.(best.placement.id);
  };

  /* ---------------- 生命周期 ---------------- */

  private clearBrackets() {
    for (const { mesh } of this.instanced) {
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
      this.bracketGroup.remove(mesh);
    }
    this.instanced = [];
    this.ratioIndexByKind.clear();
    this.pickBoxes = [];
  }

  private resize() {
    const w = this.container.clientWidth || 900;
    const h = this.container.clientHeight || 640;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  private animate = () => {
    this.raf = requestAnimationFrame(this.animate);
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  };

  get drawCalls() {
    return this.renderer.info.render.calls;
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.resizeObs.disconnect();
    this.renderer.domElement.removeEventListener('pointerdown', this.onPointerDown);
    this.clearBrackets();
    this.clearLabels();
    this.clearArrows();
    this.controls.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}

function axisCoords(widths: number[]): number[] {
  const total = widths.reduce((s, w) => s + w, 0);
  let acc = -total / 2;
  const coords: number[] = [];
  for (const w of widths) {
    coords.push(acc);
    acc += w;
  }
  coords.push(acc);
  return coords;
}

function forceColor(t: number): THREE.Color {
  const c = new THREE.Color();
  if (t < 0.5) c.set(0x2e9e5b).lerp(new THREE.Color(0xe6b422), t * 2);
  else c.set(0xe6b422).lerp(new THREE.Color(0xd23b2e), (t - 0.5) * 2);
  return c;
}

function makeLabel(text: string): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 160;
  canvas.height = 48;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = 'rgba(40,28,16,0.78)';
  ctx.roundRect(4, 6, 152, 36, 8);
  ctx.fill();
  ctx.fillStyle = '#f3e9d6';
  ctx.font = '22px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 80, 25);
  const tex = new THREE.CanvasTexture(canvas);
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false }));
  sp.scale.set(6, 1.8, 1);
  return sp;
}
