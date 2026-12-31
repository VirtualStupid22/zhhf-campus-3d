import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

export interface SceneStats {
  fps: number;
  drawCalls: number;
  triangles: number;
}

export type UpdateCallback = (dt: number, elapsed: number) => void;

const DEFAULT_CAMERA_POS = new THREE.Vector3(210, 295, 560);
const DEFAULT_CAMERA_TARGET = new THREE.Vector3(-10, 0, 45);

function createSkyGradientTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 4;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 0, canvas.height);
  grad.addColorStop(0.0, '#7cbdf7');
  grad.addColorStop(0.45, '#b8ddff');
  grad.addColorStop(0.75, '#dceeff');
  grad.addColorStop(1.0, '#eef6fb');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

export class CampusScene {
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly renderer: THREE.WebGLRenderer;
  readonly controls: OrbitControls;

  private readonly container: HTMLElement;
  private readonly skyTexture: THREE.CanvasTexture;
  private readonly updateCallbacks = new Set<UpdateCallback>();
  private readonly onResizeBound: () => void;

  private rafId: number | null = null;
  private disposed = false;
  private lastTime = 0;
  private elapsed = 0;

  // FPS 采样
  private frameCount = 0;
  private fpsAccum = 0;
  private currentFps = 0;

  constructor(container: HTMLElement) {
    this.container = container;

    const width = Math.max(container.clientWidth, 1);
    const height = Math.max(container.clientHeight, 1);

    // 渲染器
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    container.appendChild(this.renderer.domElement);

    // 场景与晴朗低模卡通天空
    this.scene = new THREE.Scene();
    this.skyTexture = createSkyGradientTexture();
    this.scene.background = this.skyTexture;
    this.scene.fog = new THREE.FogExp2('#cfe8ff', 0.00072);

    // 相机
    this.camera = new THREE.PerspectiveCamera(50, width / height, 0.5, 2500);
    this.camera.position.copy(DEFAULT_CAMERA_POS);

    // 轨道控制器
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.maxPolarAngle = Math.PI * 0.48;
    this.controls.minDistance = 12;
    this.controls.maxDistance = 1150;
    this.controls.target.copy(DEFAULT_CAMERA_TARGET);
    this.controls.update();

    // 灯光系统
    this.setupLights();

    // 窗口缩放
    this.onResizeBound = () => this.resize();
    window.addEventListener('resize', this.onResizeBound);

    this.lastTime = performance.now();
    this.loop(this.lastTime);
  }

  private setupLights(): void {
    // 天空 / 地面半球环境光
    const hemi = new THREE.HemisphereLight('#e6f3ff', '#a8ba9b', 1.15);
    this.scene.add(hemi);

    // 主太阳平行光（南偏东南高角度，覆盖东西两区 ±420m）
    const sun = new THREE.DirectionalLight('#fff8eb', 1.9);
    sun.position.set(240, 340, 270);
    sun.target.position.set(-10, 0, 45);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -420;
    sun.shadow.camera.right = 420;
    sun.shadow.camera.top = 420;
    sun.shadow.camera.bottom = -420;
    sun.shadow.camera.near = 20;
    sun.shadow.camera.far = 1100;
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.08;
    this.scene.add(sun);
    this.scene.add(sun.target);

    // 柔和天蓝补光（不投阴影，保证背阴面清爽明亮）
    const fill = new THREE.DirectionalLight('#bddfff', 0.45);
    fill.position.set(-220, 140, -180);
    this.scene.add(fill);
  }

  private loop = (now: number): void => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.loop);

    const rawDt = (now - this.lastTime) / 1000;
    this.lastTime = now;
    const dt = Math.min(Math.max(rawDt, 0), 0.1);
    this.elapsed += dt;

    // 统计 FPS
    this.frameCount += 1;
    this.fpsAccum += rawDt;
    if (this.fpsAccum >= 0.5) {
      this.currentFps = Math.round(this.frameCount / this.fpsAccum);
      this.frameCount = 0;
      this.fpsAccum = 0;
    }

    if (this.controls.enabled) {
      this.controls.update();
    }
    for (const cb of this.updateCallbacks) {
      cb(dt, this.elapsed);
    }

    this.renderer.render(this.scene, this.camera);
  };

  onUpdate(cb: UpdateCallback): () => void {
    this.updateCallbacks.add(cb);
    return () => {
      this.updateCallbacks.delete(cb);
    };
  }

  getStats(): SceneStats {
    const info = this.renderer.info.render;
    return {
      fps: this.currentFps,
      drawCalls: info.calls,
      triangles: info.triangles,
    };
  }

  resetCamera(): void {
    this.camera.position.copy(DEFAULT_CAMERA_POS);
    this.controls.target.copy(DEFAULT_CAMERA_TARGET);
    this.controls.update();
  }

  focusOn(box: THREE.Box3, padding = 1.8): void {
    if (box.isEmpty()) return;
    const center = new THREE.Vector3();
    const size = new THREE.Vector3();
    box.getCenter(center);
    box.getSize(size);

    const maxDim = Math.max(size.x, size.y, size.z, 10);
    const fovRad = THREE.MathUtils.degToRad(this.camera.fov);
    const dist = (maxDim / (2 * Math.tan(fovRad / 2))) * padding;

    const dir = new THREE.Vector3()
      .subVectors(this.camera.position, this.controls.target)
      .normalize();
    if (dir.lengthSq() < 0.0001) {
      dir.set(0.4, 0.5, 0.8).normalize();
    }
    // 保持一定俯角
    dir.y = Math.max(dir.y, 0.35);
    dir.normalize();

    this.controls.target.copy(center);
    this.camera.position.copy(center).addScaledVector(dir, THREE.MathUtils.clamp(dist, 24, 900));
    this.controls.update();
  }

  resize(): void {
    if (this.disposed) return;
    const width = Math.max(this.container.clientWidth, 1);
    const height = Math.max(this.container.clientHeight, 1);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    window.removeEventListener('resize', this.onResizeBound);
    this.updateCallbacks.clear();
    this.controls.dispose();
    this.skyTexture.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}

export function createCampusScene(container: HTMLElement): CampusScene {
  return new CampusScene(container);
}
