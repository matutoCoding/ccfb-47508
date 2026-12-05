/**
 * 通用 three.js 查看器基类: 渲染器 / 场景 / 相机 / OrbitControls / 自适应 / 帧循环 / 拾取 / 销毁。
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

export interface ViewerOptions {
  background?: number | string;
  shadows?: boolean;
  pixelRatioCap?: number;
  cameraPos?: [number, number, number];
  cameraTarget?: [number, number, number];
  fov?: number;
  autoRotate?: boolean;
  autoRotateSpeed?: number;
}

type Updater = (dt: number, elapsed: number) => void;

export class Viewer {
  readonly container: HTMLElement;
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly controls: OrbitControls;
  readonly clock = new THREE.Clock();
  private raf = 0;
  private ro: ResizeObserver;
  private updaters = new Set<Updater>();
  private disposed = false;
  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2();
  fps = 60;
  private fpsAccum = 0;
  private fpsFrames = 0;

  constructor(container: HTMLElement, opts: ViewerOptions = {}) {
    this.container = container;
    const w = container.clientWidth || 800;
    const h = container.clientHeight || 600;

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, opts.pixelRatioCap ?? 2));
    this.renderer.setSize(w, h);
    this.renderer.shadowMap.enabled = opts.shadows ?? true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(opts.background ?? 0x23272f);
    this.scene.fog = new THREE.Fog(opts.background ?? 0x23272f, 120, 320);

    this.camera = new THREE.PerspectiveCamera(opts.fov ?? 42, w / h, 0.5, 2000);
    this.camera.position.set(...(opts.cameraPos ?? [26, 18, 34]));

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.target.set(...(opts.cameraTarget ?? [0, 6, 2]));
    this.controls.minDistance = 4;
    this.controls.maxDistance = 260;
    this.controls.autoRotate = opts.autoRotate ?? false;
    this.controls.autoRotateSpeed = opts.autoRotateSpeed ?? 0.8;
    this.controls.update();

    // 灯光: 半球环境 + 主平行光(阴影) + 补光
    const hemi = new THREE.HemisphereLight(0xfff4e0, 0x3a332c, 0.85);
    this.scene.add(hemi);
    const sun = new THREE.DirectionalLight(0xfff0d8, 2.1);
    sun.position.set(34, 52, 26);
    sun.castShadow = opts.shadows ?? true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.near = 1;
    sun.shadow.camera.far = 200;
    const sc = sun.shadow.camera as THREE.OrthographicCamera;
    sc.left = -60;
    sc.right = 60;
    sc.top = 60;
    sc.bottom = -60;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.02;
    this.scene.add(sun);
    const fill = new THREE.DirectionalLight(0xbcd2ff, 0.5);
    fill.position.set(-30, 20, -24);
    this.scene.add(fill);

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(container);

    this.loop();
  }

  addUpdater(fn: Updater): () => void {
    this.updaters.add(fn);
    return () => this.updaters.delete(fn);
  }

  private loop = (): void => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    const dt = Math.min(0.05, this.clock.getDelta());
    const t = this.clock.elapsedTime;
    this.controls.update();
    for (const u of this.updaters) u(dt, t);
    this.renderer.render(this.scene, this.camera);

    this.fpsAccum += dt;
    this.fpsFrames += 1;
    if (this.fpsAccum >= 0.5) {
      this.fps = Math.round(this.fpsFrames / this.fpsAccum);
      this.fpsAccum = 0;
      this.fpsFrames = 0;
    }
  };

  resize(): void {
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  setBackground(color: number | string): void {
    (this.scene.background as THREE.Color).set(color);
    (this.scene.fog as THREE.Fog).color.set(color);
  }

  /** 相机平滑飞行到目标 */
  flyTo(target: THREE.Vector3, position?: THREE.Vector3, durationMs = 700): Promise<void> {
    const fromPos = this.camera.position.clone();
    const fromTarget = this.controls.target.clone();
    const toTarget = target.clone();
    const toPos = position ? position.clone() : fromPos.clone().add(target.clone().sub(fromTarget).normalize().multiplyScalar(fromPos.distanceTo(fromTarget)));
    const t0 = performance.now();
    return new Promise((resolve) => {
      const off = this.addUpdater(() => {
        const k = Math.min(1, (performance.now() - t0) / durationMs);
        const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
        this.camera.position.lerpVectors(fromPos, toPos, e);
        this.controls.target.lerpVectors(fromTarget, toTarget, e);
        if (k >= 1) {
          off();
          resolve();
        }
      });
    });
  }

  /** 把 Box3 收入视野 */
  frameBox(box: THREE.Box3, opts: { direction?: [number, number, number]; margin?: number; durationMs?: number } = {}): void {
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z);
    const fov = (this.camera.fov * Math.PI) / 180;
    const dist = (maxDim / 2 / Math.tan(fov / 2)) * (opts.margin ?? 1.35);
    const dir = new THREE.Vector3(...(opts.direction ?? [0.75, 0.55, 1])).normalize();
    const pos = center.clone().add(dir.multiplyScalar(dist));
    void this.flyTo(center, pos, opts.durationMs ?? 650);
  }

  /** 屏幕坐标拾取; 返回命中的第一个带 userData 的对象与交点 */
  pick(clientX: number, clientY: number, objects: THREE.Object3D[]): THREE.Intersection | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hits = this.raycaster.intersectObjects(objects, true);
    return hits[0] ?? null;
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.updaters.clear();
    this.controls.dispose();
    this.scene.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      // 注意: 构件几何来自 geometry.ts 的共享缓存, 不在此 dispose;
      // 仅释放材质与贴图(各查看器自建的材质)。
      const mat = (mesh as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
      const disposeMat = (m: THREE.Material): void => {
        const anyMat = m as THREE.Material & { map?: THREE.Texture };
        anyMat.map?.dispose?.();
        m.dispose();
      };
      if (Array.isArray(mat)) mat.forEach(disposeMat);
      else if (mat) disposeMat(mat);
    });
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
