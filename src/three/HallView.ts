/**
 * 全殿查看器: 七开间殿宇 + 全部斗拱。
 * 性能策略: 每攒斗拱按四大类把构件几何烘焙合并为 ≤4 个 Mesh
 * (全殿 60 攒 ≈ 240 绘制调用 + 建筑约 40), 共享材质;
 * 旋转/缩放由 OrbitControls 阻尼驱动, 保证全殿斗拱旋转流畅。
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Viewer } from './Viewer';
import { getComponentGeometry, makeRoofTexture, makeWoodMaterial, WOOD_COLORS } from './geometry';
import { BRACKET_BASE_Y_M, columnGrid, doukouToM } from '../core/generator';
import type { BracketInstance, ComponentSpec, HallConfig } from '../core/types';

export interface HallViewOptions {
  onPickBracket?: (bracketId: string | null) => void;
  autoRotate?: boolean;
}

export class HallView {
  readonly viewer: Viewer;
  private hallRoot = new THREE.Group();
  private bracketGroups = new Map<string, THREE.Group>();
  private bracketMeshes = new Map<string, THREE.Mesh[]>();
  private pickables: THREE.Mesh[] = [];
  private woodMats: Record<string, THREE.MeshStandardMaterial> = {};
  private heatMats: THREE.MeshStandardMaterial[] = [];
  private heat: Map<string, string> | null = null;
  private onPick?: (id: string | null) => void;
  private downPos = { x: 0, y: 0 };
  private disposed = false;

  constructor(
    container: HTMLElement,
    hall: HallConfig,
    brackets: BracketInstance[],
    componentsByBracket: Map<string, ComponentSpec[]>,
    opts: HallViewOptions = {},
  ) {
    this.onPick = opts.onPickBracket;
    this.viewer = new Viewer(container, {
      background: 0x22262e,
      cameraPos: [36, 24, 44],
      cameraTarget: [0, 6, 0],
      fov: 45,
      autoRotate: opts.autoRotate ?? true,
      autoRotateSpeed: 0.55,
      pixelRatioCap: 1.75,
    });
    this.viewer.scene.add(this.hallRoot);
    this.viewer.controls.addEventListener('start', () => {
      this.viewer.controls.autoRotate = false;
    });

    for (const k of ['dou', 'gong', 'ang', 'sheng'] as const) {
      this.woodMats[k] = makeWoodMaterial(k);
    }

    this.buildGroundAndPlatform(hall);
    this.buildColumnsAndBeams(hall);
    this.buildRoof(hall, componentsByBracket);
    this.buildBrackets(hall, brackets, componentsByBracket);

    const el = this.viewer.renderer.domElement;
    el.addEventListener('pointerdown', this.handleDown);
    el.addEventListener('pointerup', this.handleUp);

    // 初始取景全殿
    requestAnimationFrame(() => this.frameHall());
  }

  /* ---------------- 建筑本体 ---------------- */

  private buildGroundAndPlatform(hall: HallConfig): void {
    const W = hall.bayCount * hall.bayWidthM;
    const D = hall.depthBays * hall.depthBayM;

    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(400, 400),
      new THREE.MeshStandardMaterial({ color: 0x8f887a, roughness: 1 }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.02;
    ground.receiveShadow = true;
    // 地面直接挂到 scene, 不进 hallRoot —— 否则取景包围盒会被 400m 地面撑爆
    this.viewer.scene.add(ground);

    const platformH = 0.6;
    const platform = new THREE.Mesh(
      new THREE.BoxGeometry(W + 7, platformH, D + 7),
      new THREE.MeshStandardMaterial({ color: WOOD_COLORS.platform, roughness: 0.95 }),
    );
    platform.position.y = platformH / 2;
    platform.castShadow = platform.receiveShadow = true;
    this.hallRoot.add(platform);

    const cap = new THREE.Mesh(
      new THREE.BoxGeometry(W + 7.6, 0.16, D + 7.6),
      new THREE.MeshStandardMaterial({ color: 0xb0aa9e, roughness: 0.95 }),
    );
    cap.position.y = platformH + 0.08;
    cap.receiveShadow = true;
    this.hallRoot.add(cap);

    // 前檐台阶(三段)
    const stepMat = new THREE.MeshStandardMaterial({ color: 0xa8a294, roughness: 0.95 });
    for (let i = 0; i < 3; i++) {
      const h = 0.2 * (3 - i);
      const step = new THREE.Mesh(new THREE.BoxGeometry(7 - i * 0.6, h, 1.1), stepMat);
      step.position.set(0, h / 2, D / 2 + 3.9 + i * 1.0);
      step.castShadow = step.receiveShadow = true;
      this.hallRoot.add(step);
    }
  }

  private buildColumnsAndBeams(hall: HallConfig): void {
    const { points } = columnGrid(hall);
    const colMat = new THREE.MeshStandardMaterial({ color: WOOD_COLORS.column, roughness: 0.8 });
    const colH = 4.0;
    for (const p of points) {
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.3, colH, 20), colMat);
      col.position.set(p.x, 0.6 + colH / 2, p.z);
      col.castShadow = col.receiveShadow = true;
      this.hallRoot.add(col);
      // 柱顶石/柱头
      const cap = new THREE.Mesh(
        new THREE.CylinderGeometry(0.34, 0.34, 0.18, 20),
        new THREE.MeshStandardMaterial({ color: WOOD_COLORS.platform, roughness: 0.9 }),
      );
      cap.position.set(p.x, 0.6 + colH + 0.09, p.z);
      this.hallRoot.add(cap);
    }

    const W = hall.bayCount * hall.bayWidthM;
    const D = hall.depthBays * hall.depthBayM;
    const beamMat = new THREE.MeshStandardMaterial({ color: WOOD_COLORS.beam, roughness: 0.82 });
    const addBeam = (w: number, h: number, d: number, x: number, y: number, z: number) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), beamMat);
      m.position.set(x, y, z);
      m.castShadow = m.receiveShadow = true;
      this.hallRoot.add(m);
    };
    // 额枋(柱顶)
    addBeam(W + 0.8, 0.5, 0.42, 0, 4.35, D / 2);
    addBeam(W + 0.8, 0.5, 0.42, 0, 4.35, -D / 2);
    addBeam(0.42, 0.5, D + 0.8, W / 2, 4.35, 0);
    addBeam(0.42, 0.5, D + 0.8, -W / 2, 4.35, 0);
    // 平板枋(斗拱底座层, 顶标高 = BRACKET_BASE_Y_M)
    addBeam(W + 1.4, 0.35, 0.56, 0, BRACKET_BASE_Y_M - 0.175, D / 2);
    addBeam(W + 1.4, 0.35, 0.56, 0, BRACKET_BASE_Y_M - 0.175, -D / 2);
    addBeam(0.56, 0.35, D + 1.4, W / 2, BRACKET_BASE_Y_M - 0.175, 0);
    addBeam(0.56, 0.35, D + 1.4, -W / 2, BRACKET_BASE_Y_M - 0.175, 0);
  }

  private buildRoof(hall: HallConfig, byBracket: Map<string, ComponentSpec[]>): void {
    const W = hall.bayCount * hall.bayWidthM;
    const D = hall.depthBays * hall.depthBayM;
    const K = doukouToM(hall, 1);
    let maxTopDk = 0;
    for (const cs of byBracket.values()) for (const c of cs) maxTopDk = Math.max(maxTopDk, c.pos.y + c.size.y / 2);
    const eaveY = BRACKET_BASE_Y_M + maxTopDk * K + 0.25;
    const ex = W / 2 + hall.eaveOverhangM + 1.1;
    const ez = D / 2 + hall.eaveOverhangM + 1.1;
    const ridgeY = eaveY + ez * 0.52;
    const rx = Math.max(2.5, ex - ez * 0.92);

    // 庑殿顶四坡(非索引三角形, 法线分面)
    const E = [
      new THREE.Vector3(-ex, eaveY, ez),
      new THREE.Vector3(ex, eaveY, ez),
      new THREE.Vector3(ex, eaveY, -ez),
      new THREE.Vector3(-ex, eaveY, -ez),
    ];
    const R0 = new THREE.Vector3(-rx, ridgeY, 0);
    const R1 = new THREE.Vector3(rx, ridgeY, 0);
    const tris: Array<[THREE.Vector3, THREE.Vector3, THREE.Vector3]> = [
      [E[0], E[1], R1], [E[0], R1, R0], // 前坡
      [E[2], E[3], R0], [E[2], R0, R1], // 后坡
      [E[1], E[2], R1], // 右山花坡
      [E[3], E[0], R0], // 左山花坡
    ];
    const positions: number[] = [];
    const uvs: number[] = [];
    for (const tri of tris) {
      for (const p of tri) {
        positions.push(p.x, p.y, p.z);
        uvs.push(p.x * 0.22, p.z * 0.22);
      }
    }
    const roofGeo = new THREE.BufferGeometry();
    roofGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    roofGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    roofGeo.computeVertexNormals();
    const tex = makeRoofTexture();
    const roofMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.92, metalness: 0.02, side: THREE.DoubleSide });
    const roof = new THREE.Mesh(roofGeo, roofMat);
    roof.castShadow = roof.receiveShadow = true;
    this.hallRoot.add(roof);

    // 正脊 + 吻兽
    const ridgeMat = new THREE.MeshStandardMaterial({ color: 0x2f3642, roughness: 0.9 });
    const ridge = new THREE.Mesh(new THREE.BoxGeometry(rx * 2 + 1.4, 0.55, 0.8), ridgeMat);
    ridge.position.set(0, ridgeY + 0.22, 0);
    ridge.castShadow = true;
    this.hallRoot.add(ridge);
    for (const s of [-1, 1]) {
      const wen = new THREE.Mesh(new THREE.BoxGeometry(0.9, 1.1, 0.9), ridgeMat);
      wen.position.set(s * (rx + 0.5), ridgeY + 0.7, 0);
      wen.castShadow = true;
      this.hallRoot.add(wen);
    }
    // 檐口封檐板
    const fasciaMat = new THREE.MeshStandardMaterial({ color: WOOD_COLORS.beam, roughness: 0.85 });
    const f1 = new THREE.Mesh(new THREE.BoxGeometry(ex * 2 + 0.5, 0.4, 0.28), fasciaMat);
    f1.position.set(0, eaveY - 0.2, ez);
    const f2 = f1.clone();
    f2.position.z = -ez;
    const f3 = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.4, ez * 2 + 0.5), fasciaMat);
    f3.position.set(ex, eaveY - 0.2, 0);
    const f4 = f3.clone();
    f4.position.x = -ex;
    for (const f of [f1, f2, f3, f4]) {
      f.castShadow = true;
      this.hallRoot.add(f);
    }
  }

  /* ---------------- 斗拱(按攒合并) ---------------- */

  private buildBrackets(hall: HallConfig, brackets: BracketInstance[], byBracket: Map<string, ComponentSpec[]>): void {
    const K = doukouToM(hall, 1);
    const m4 = new THREE.Matrix4();
    const posV = new THREE.Vector3();

    for (const b of brackets) {
      const comps = byBracket.get(b.id) ?? [];
      const group = new THREE.Group();
      group.position.set(b.positionM.x, b.positionM.y, b.positionM.z);
      group.rotation.y = b.yaw;
      group.scale.setScalar(K);

      const buckets: Record<string, THREE.BufferGeometry[]> = { dou: [], gong: [], ang: [], sheng: [] };
      for (const c of comps) {
        const g = getComponentGeometry(c).clone();
        m4.makeRotationY(c.rotY);
        posV.set(c.pos.x, c.pos.y, c.pos.z);
        m4.setPosition(posV);
        g.applyMatrix4(m4);
        if (g.index) {
          const ni = g.toNonIndexed();
          g.dispose();
          buckets[c.kind].push(ni);
        } else {
          buckets[c.kind].push(g);
        }
      }

      const meshes: THREE.Mesh[] = [];
      for (const kind of ['dou', 'gong', 'ang', 'sheng'] as const) {
        const geos = buckets[kind];
        if (!geos.length) continue;
        const merged = mergeGeometries(geos, false);
        for (const g of geos) g.dispose();
        if (!merged) continue;
        merged.computeBoundingSphere();
        const mesh = new THREE.Mesh(merged, this.woodMats[kind]);
        mesh.castShadow = mesh.receiveShadow = true;
        mesh.userData.bracketId = b.id;
        mesh.userData.kind = kind;
        group.add(mesh);
        meshes.push(mesh);
        this.pickables.push(mesh);
      }
      this.bracketGroups.set(b.id, group);
      this.bracketMeshes.set(b.id, meshes);
      this.hallRoot.add(group);
    }
  }

  /* ---------------- 热力 / 拾取 / 取景 ---------------- */

  /** 全殿受力热力: bracketId → 颜色; null 恢复木色 */
  setHeat(colors: Map<string, string> | null): void {
    this.heat = colors;
    for (const m of this.heatMats) m.dispose();
    this.heatMats = [];
    for (const [bid, meshes] of this.bracketMeshes) {
      const color = colors?.get(bid);
      for (const mesh of meshes) {
        if (color) {
          const mat = new THREE.MeshStandardMaterial({
            color: new THREE.Color(color),
            roughness: 0.7,
            metalness: 0.05,
            emissive: new THREE.Color(color),
            emissiveIntensity: 0.14,
          });
          mesh.material = mat;
          this.heatMats.push(mat);
        } else {
          mesh.material = this.woodMats[mesh.userData.kind as string] ?? this.woodMats.gong;
        }
      }
    }
  }

  setAutoRotate(v: boolean): void {
    this.viewer.controls.autoRotate = v;
  }

  frameHall(): void {
    const box = new THREE.Box3().setFromObject(this.hallRoot);
    this.viewer.frameBox(box, { direction: [0.82, 0.52, 1], margin: 1.18, durationMs: 800 });
  }

  focusBracket(bracketId: string): void {
    const g = this.bracketGroups.get(bracketId);
    if (!g) return;
    const box = new THREE.Box3().setFromObject(g);
    this.viewer.frameBox(box, { direction: [0.7, 0.5, 1], margin: 2.2, durationMs: 700 });
  }

  private handleDown = (e: PointerEvent): void => {
    this.downPos = { x: e.clientX, y: e.clientY };
  };

  private handleUp = (e: PointerEvent): void => {
    if (Math.hypot(e.clientX - this.downPos.x, e.clientY - this.downPos.y) > 6) return;
    const hit = this.viewer.pick(e.clientX, e.clientY, this.pickables);
    let id: string | null = null;
    if (hit) {
      let obj: THREE.Object3D | null = hit.object;
      while (obj && !obj.userData.bracketId) obj = obj.parent;
      id = (obj?.userData.bracketId as string | undefined) ?? null;
    }
    this.onPick?.(id);
  };

  getFps(): number {
    return this.viewer.fps;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const el = this.viewer.renderer.domElement;
    el.removeEventListener('pointerdown', this.handleDown);
    el.removeEventListener('pointerup', this.handleUp);
    this.hallRoot.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
    });
    for (const m of this.heatMats) m.dispose();
    this.viewer.dispose();
  }
}
