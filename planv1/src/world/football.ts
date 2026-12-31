/**
 * 架空东操场单机踢足球玩法（本地物理 + HUD + 蓄力踢球动作曲线）
 *
 * 足球五边形贴图 panels()、3 颗球配色/光环与蓄力摆腿曲线 kickMotion() 参考自：
 * zh1z-campus (MIT License) - src/football.js & src/kick-pose.js
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { CampusData } from '../config/campus';

export interface FootballKickSample {
  load: number;
  swing: number;
  brace: number;
}

interface BallState {
  index: number;
  name: string;
  mesh: THREE.Mesh<THREE.SphereGeometry, THREE.MeshStandardMaterial>;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  spawn: THREE.Vector3;
  tint: THREE.Color;
  resetTimer: number; // > 0 表示已进球等待复位到中圈
}

const SURFACE_Y = 4.26;
const BALL_RADIUS = 0.24;
const PITCH_HALF_L = 47; // 草坪尺寸约 58m(±29m) × 94m(±47m)
const FENCE_HALF_W = 44; // 跑道外围虚拟围栏半宽
const FENCE_HALF_L = 78; // 跑道外围虚拟围栏半长
const GOAL_WIDTH = 7.32;
const GOAL_HALF_W = GOAL_WIDTH * 0.5;
const GOAL_HEIGHT = 2.44;
const GOAL_DEPTH = 2.2;
const POST_RADIUS = 0.065;

const GRAVITY = -20;
const BOUNCE_RESTITUTION = 0.58;
const FENCE_RESTITUTION = 0.72;
const INTERACT_REACH = 2.6;
const DRIBBLE_RADIUS = 0.72;
const KICK_MIN_SPEED = 8;
const KICK_MAX_SPEED = 28;
const KICK_MIN_LOFT = 2.5;
const KICK_MAX_LOFT = 10.5;
const KICK_COOLDOWN_MS = 320;

const BALL_NAMES = ['比赛球', '蓝色练习球', '橙色练习球'] as const;
const BALL_COLORS = [0xffffff, 0x54dfff, 0xffa04d] as const;
const RING_COLORS = [0xffdf62, 0x54dfff, 0xffa04d] as const;

const DEFAULT_CENTER_X = 257.0;
const DEFAULT_CENTER_Y = 73.86;

const unit = (x: number): number => Math.min(1, Math.max(0, x));
const ease = (x: number): number => {
  const t = unit(x);
  return t * t * (3 - 2 * t);
};
const kickPower = (ms: number): number => unit((ms - 90) / 870);

/**
 * 与 zh1z-campus/src/kick-pose.js 一致的蓄力摆腿进度曲线
 */
class KickMotion {
  private held = false;
  private at = 0;
  private from: FootballKickSample | null = null;
  private strength: number | null = null;

  sample(now: number): FootballKickSample | null {
    const t = now - this.at;
    if (this.held) {
      const power = kickPower(t);
      const blend = ease(t / 185);
      const load = 0.075 * blend + 0.925 * ease(power);
      return {
        load: load + (this.from?.load ?? 0) * (1 - blend),
        swing: (this.from?.swing ?? 0) * (1 - blend),
        brace: blend + (this.from?.brace ?? 0) * (1 - blend),
      };
    }
    if (!this.from) return null;
    const shot = this.strength !== null;
    const impact = 105 + (this.strength ?? 0) * 68;
    const recover = shot ? impact + 175 : 200;
    if (t >= recover) {
      this.from = null;
      return null;
    }
    const down = 1 - ease(t / (shot ? impact : recover));
    const swing = shot ? ease(t / impact) * (1 - ease((t - impact) / 175)) : 0;
    return {
      load: this.from.load * down,
      swing: this.from.swing * down + swing * (0.55 + 0.45 * (this.strength ?? 0)),
      brace: Math.max(this.from.brace * down, swing),
    };
  }

  begin(now: number): void {
    if (this.held) return;
    this.from = this.sample(now);
    this.at = now;
    this.held = true;
  }

  release(now: number, power: number | null = null): void {
    if (!this.held && power === null) return;
    this.from = this.sample(now) ?? { load: 0, swing: 0, brace: 0 };
    this.at = now;
    this.held = false;
    this.strength = power;
  }

  reset(): void {
    this.held = false;
    this.from = null;
    this.strength = null;
  }
}

/**
 * 将截角二十面体投影到球面，生成经典黑白五边形足球贴图
 */
function createFootballTexture(): THREE.CanvasTexture {
  const ico = new THREE.IcosahedronGeometry(1);
  const v = ico.attributes.position as THREE.BufferAttribute;
  const dirs: THREE.Vector3[] = [];
  for (let i = 0; i < v.count; i++) {
    const p = new THREE.Vector3().fromBufferAttribute(v, i);
    if (!dirs.some((q) => q.distanceToSquared(p) < 0.001)) {
      dirs.push(p);
    }
  }
  ico.dispose();

  const w = 512;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const im = ctx.createImageData(w, h);
  for (let y = 0; y < h; y++) {
    const phi = ((y + 0.5) * Math.PI) / h;
    const sy = Math.cos(phi);
    const r = Math.sin(phi);
    for (let x = 0; x < w; x++) {
      const theta = ((x + 0.5) * Math.PI) / h;
      const sx = -r * Math.cos(theta);
      const sz = r * Math.sin(theta);
      let a = -2;
      let b = -2;
      for (const d of dirs) {
        const t = d.x * sx + d.y * sy + d.z * sz;
        if (t > a) {
          b = a;
          a = t;
        } else if (t > b) {
          b = t;
        }
      }
      const seam = a - b - 0.217;
      const val = seam > 0 ? 20 : seam > -0.012 ? 100 : 247;
      im.data.set([val, val + 3, val + (val < 30 ? 15 : 6), 255], 4 * (x + y * w));
    }
  }
  ctx.putImageData(im, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * 球网细格半透明贴图
 */
function createGoalNetTexture(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);
  ctx.strokeStyle = 'rgba(241, 245, 249, 0.72)';
  ctx.lineWidth = 3;
  ctx.strokeRect(1.5, 1.5, size - 3, size - 3);
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(size * 0.5, 0);
  ctx.lineTo(size * 0.5, size);
  ctx.moveTo(0, size * 0.5);
  ctx.lineTo(size, size * 0.5);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 2;
  return tex;
}

/**
 * 构建 1 座球门的白色门框部件几何体列表（局部原点在球门线中点地面）
 * side: -1 = 北球门（门网向 -Z 延伸），+1 = 南球门（门网向 +Z 延伸）
 */
function pushGoalFrameGeos(
  target: THREE.BufferGeometry[],
  cx: number,
  cz: number,
  side: -1 | 1,
): void {
  const zLine = cz + side * PITCH_HALF_L;
  const zBack = zLine + side * GOAL_DEPTH;
  const postTop = SURFACE_Y + GOAL_HEIGHT;
  const postMidY = SURFACE_Y + GOAL_HEIGHT * 0.5;

  const addBar = (
    p0: [number, number, number],
    p1: [number, number, number],
    radius = POST_RADIUS,
  ): void => {
    const start = new THREE.Vector3(p0[0], p0[1], p0[2]);
    const end = new THREE.Vector3(p1[0], p1[1], p1[2]);
    const dir = new THREE.Vector3().subVectors(end, start);
    const len = dir.length();
    if (len < 1e-4) return;
    const g = new THREE.CylinderGeometry(radius, radius, len, 8);
    const mid = new THREE.Vector3().addVectors(start, end).multiplyScalar(0.5);
    const quat = new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      dir.normalize(),
    );
    const mat4 = new THREE.Matrix4().compose(mid, quat, new THREE.Vector3(1, 1, 1));
    g.applyMatrix4(mat4);
    target.push(g);
  };

  // 前门柱（左右）与横梁
  addBar([cx - GOAL_HALF_W, SURFACE_Y, zLine], [cx - GOAL_HALF_W, postTop, zLine]);
  addBar([cx + GOAL_HALF_W, SURFACE_Y, zLine], [cx + GOAL_HALF_W, postTop, zLine]);
  addBar([cx - GOAL_HALF_W - POST_RADIUS * 0.5, postTop, zLine], [cx + GOAL_HALF_W + POST_RADIUS * 0.5, postTop, zLine]);

  // 后支撑杆（略细）
  const thin = POST_RADIUS * 0.7;
  addBar([cx - GOAL_HALF_W, postTop, zLine], [cx - GOAL_HALF_W, postTop, zBack], thin);
  addBar([cx + GOAL_HALF_W, postTop, zLine], [cx + GOAL_HALF_W, postTop, zBack], thin);
  addBar([cx - GOAL_HALF_W, SURFACE_Y, zBack], [cx - GOAL_HALF_W, postTop, zBack], thin);
  addBar([cx + GOAL_HALF_W, SURFACE_Y, zBack], [cx + GOAL_HALF_W, postTop, zBack], thin);
  addBar([cx - GOAL_HALF_W, SURFACE_Y, zLine], [cx - GOAL_HALF_W, SURFACE_Y, zBack], thin);
  addBar([cx + GOAL_HALF_W, SURFACE_Y, zLine], [cx + GOAL_HALF_W, SURFACE_Y, zBack], thin);
  addBar([cx - GOAL_HALF_W, SURFACE_Y, zBack], [cx + GOAL_HALF_W, SURFACE_Y, zBack], thin);
  addBar([cx - GOAL_HALF_W, postTop, zBack], [cx + GOAL_HALF_W, postTop, zBack], thin);

  // 中间斜撑增强立体感（仅保留不遮挡视线的底边）
  void postMidY;
}

/**
 * 构建 1 座球门的半透明细格球网几何体（后网、顶网、左右侧网）
 */
function pushGoalNetGeos(
  target: THREE.BufferGeometry[],
  cx: number,
  cz: number,
  side: -1 | 1,
): void {
  const zLine = cz + side * PITCH_HALF_L;
  const zBack = zLine + side * GOAL_DEPTH;
  const zMid = (zLine + zBack) * 0.5;
  const yMid = SURFACE_Y + GOAL_HEIGHT * 0.5;
  const yTop = SURFACE_Y + GOAL_HEIGHT;

  const scaleUV = (geo: THREE.PlaneGeometry, uRep: number, vRep: number): THREE.PlaneGeometry => {
    const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, uv.getX(i) * uRep, uv.getY(i) * vRep);
    }
    uv.needsUpdate = true;
    return geo;
  };

  // 后网
  const back = scaleUV(new THREE.PlaneGeometry(GOAL_WIDTH, GOAL_HEIGHT), 12, 4);
  back.translate(cx, yMid, zBack);
  target.push(back);

  // 顶网
  const top = scaleUV(new THREE.PlaneGeometry(GOAL_WIDTH, GOAL_DEPTH), 12, 4);
  top.rotateX(-Math.PI / 2);
  top.translate(cx, yTop, zMid);
  target.push(top);

  // 左侧网
  const left = scaleUV(new THREE.PlaneGeometry(GOAL_DEPTH, GOAL_HEIGHT), 4, 4);
  left.rotateY(Math.PI / 2);
  left.translate(cx - GOAL_HALF_W, yMid, zMid);
  target.push(left);

  // 右侧网
  const right = scaleUV(new THREE.PlaneGeometry(GOAL_DEPTH, GOAL_HEIGHT), 4, 4);
  right.rotateY(Math.PI / 2);
  right.translate(cx + GOAL_HALF_W, yMid, zMid);
  target.push(right);
}

/**
 * 合并 1 条瞄准虚线箭头几何体（指向 -Z 方向）
 */
function buildAimGuideGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (let j = 0; j < 6; j++) {
    const dash = new THREE.PlaneGeometry(0.08, 0.36);
    dash.rotateX(-Math.PI / 2);
    dash.translate(0, 0, -0.68 - j * 0.62);
    parts.push(dash);
  }
  const arrow = new THREE.ConeGeometry(0.22, 0.54, 3);
  arrow.rotateX(-Math.PI / 2);
  arrow.scale(1, 0.06, 1);
  arrow.translate(0, 0, -4.18);
  parts.push(arrow);

  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (!merged) {
    throw new Error('Failed to merge aim guide geometry');
  }
  return merged;
}

function resolveEastTrackCenter(data: CampusData): { cx: number; cy: number } {
  const area = data.areas.find((a) => a.id === 'east_track');
  if (!area || area.points.length === 0) {
    return { cx: DEFAULT_CENTER_X, cy: DEFAULT_CENTER_Y };
  }
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [x, y] of area.points) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
    return { cx: DEFAULT_CENTER_X, cy: DEFAULT_CENTER_Y };
  }
  return { cx: (minX + maxX) * 0.5, cy: (minY + maxY) * 0.5 };
}

function isEditableTarget(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  const tag = el.tagName;
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    el.isContentEditable
  );
}

/**
 * 校园架空东操场单机踢足球模块
 * 总新增 Draw Call：8（球门框架 1 + 球网 1 + 3 颗足球 3 + 阴影 Instanced 1 + 光环 Instanced 1 + 瞄准虚线 1）
 */
export class CampusFootball {
  readonly group = new THREE.Group();

  private readonly centerX: number;
  private readonly centerY: number;
  private readonly centerZ: number;

  private readonly container: HTMLElement;
  private readonly hudEl: HTMLDivElement;
  private readonly styleEl: HTMLStyleElement;
  private readonly northScoreEl: HTMLElement;
  private readonly southScoreEl: HTMLElement;
  private readonly goalBannerEl: HTMLElement;
  private readonly goalDetailEl: HTMLElement;
  private readonly powerFillEl: HTMLElement;
  private readonly kickBtnEl: HTMLButtonElement;
  private readonly resetBtnEl: HTMLButtonElement;
  private readonly tipEl: HTMLElement;

  private readonly balls: BallState[] = [];
  private readonly shadowsInst: THREE.InstancedMesh;
  private readonly ringsInst: THREE.InstancedMesh;
  private readonly aimGuide: THREE.Mesh;

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly textures: THREE.Texture[] = [];

  private readonly motion = new KickMotion();
  private readonly dummy = new THREE.Object3D();
  private readonly axis = new THREE.Vector3();

  private visible = true;
  private inPitchZone = false;
  private canInteractNow = false;
  private northGoals = 0;
  private southGoals = 0;
  private playerLocalX = 0;
  private playerLocalY = 0;
  private playerYawRad = 0;
  private nearBall: BallState | null = null;
  private charge: { at: number; source: 'key' | number; ball: BallState } | null = null;
  private lastKickMs = -1000;
  private bannerTimer: number | null = null;
  private disposed = false;

  private readonly onKeyDown: (e: KeyboardEvent) => void;
  private readonly onKeyUp: (e: KeyboardEvent) => void;
  private readonly onWindowBlur: () => void;

  constructor(container: HTMLElement, data: CampusData) {
    this.container = container;
    this.group.name = 'CampusFootball';

    const center = resolveEastTrackCenter(data);
    this.centerX = center.cx;
    this.centerY = center.cy;
    this.centerZ = -center.cy;

    // 1. 南北两座白色低模球门（合并框架 1 DC + 合并细格球网 1 DC）
    const frameParts: THREE.BufferGeometry[] = [];
    const netParts: THREE.BufferGeometry[] = [];
    pushGoalFrameGeos(frameParts, this.centerX, this.centerZ, -1);
    pushGoalFrameGeos(frameParts, this.centerX, this.centerZ, 1);
    pushGoalNetGeos(netParts, this.centerX, this.centerZ, -1);
    pushGoalNetGeos(netParts, this.centerX, this.centerZ, 1);

    const frameGeo = mergeGeometries(frameParts, false);
    for (const g of frameParts) g.dispose();
    if (!frameGeo) throw new Error('Failed to merge football goal frame geometry');
    const frameMat = new THREE.MeshStandardMaterial({
      color: '#f8fafc',
      roughness: 0.38,
      metalness: 0.18,
    });
    const frameMesh = new THREE.Mesh(frameGeo, frameMat);
    frameMesh.name = 'Football_GoalFrames';
    frameMesh.castShadow = true;
    frameMesh.receiveShadow = true;
    this.group.add(frameMesh);
    this.geometries.push(frameGeo);
    this.materials.push(frameMat);

    const netGeo = mergeGeometries(netParts, false);
    for (const g of netParts) g.dispose();
    if (!netGeo) throw new Error('Failed to merge football goal net geometry');
    const netTex = createGoalNetTexture();
    const netMat = new THREE.MeshBasicMaterial({
      map: netTex,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const netMesh = new THREE.Mesh(netGeo, netMat);
    netMesh.name = 'Football_GoalNets';
    this.group.add(netMesh);
    this.geometries.push(netGeo);
    this.materials.push(netMat);
    this.textures.push(netTex);

    // 2. 3 颗五边形贴图足球（共享几何与纹理，3 DCs）
    const ballTex = createFootballTexture();
    const ballGeo = new THREE.SphereGeometry(BALL_RADIUS, 28, 18);
    this.textures.push(ballTex);
    this.geometries.push(ballGeo);

    const spawns: [number, number, number][] = [
      [this.centerX, SURFACE_Y + BALL_RADIUS, this.centerZ], // 比赛球：中圈
      [this.centerX - 10, SURFACE_Y + BALL_RADIUS, this.centerZ - 18], // 蓝色练习球：北半场偏西
      [this.centerX + 10, SURFACE_Y + BALL_RADIUS, this.centerZ + 18], // 橙色练习球：南半场偏东
    ];

    for (let i = 0; i < 3; i++) {
      const tint = new THREE.Color(BALL_COLORS[i]);
      const mat = new THREE.MeshStandardMaterial({
        map: ballTex,
        color: tint,
        roughness: 0.56,
        metalness: 0.04,
        emissive: tint,
        emissiveMap: ballTex,
        emissiveIntensity: 0.06,
      });
      const mesh = new THREE.Mesh(ballGeo, mat);
      mesh.name = `Football_${BALL_NAMES[i]}`;
      mesh.castShadow = true;
      mesh.position.set(spawns[i][0], spawns[i][1], spawns[i][2]);
      this.group.add(mesh);
      this.materials.push(mat);

      this.balls.push({
        index: i,
        name: BALL_NAMES[i],
        mesh,
        pos: mesh.position,
        vel: new THREE.Vector3(),
        spawn: new THREE.Vector3(spawns[i][0], spawns[i][1], spawns[i][2]),
        tint,
        resetTimer: 0,
      });
    }

    // 3. 足球地面阴影圆片（InstancedMesh: 1 DC）
    const shadeGeo = new THREE.CircleGeometry(0.24, 24);
    shadeGeo.rotateX(-Math.PI / 2);
    const shadeMat = new THREE.MeshBasicMaterial({
      color: 0x09241b,
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
    });
    this.shadowsInst = new THREE.InstancedMesh(shadeGeo, shadeMat, 3);
    this.shadowsInst.name = 'Football_Shadows';
    this.group.add(this.shadowsInst);
    this.geometries.push(shadeGeo);
    this.materials.push(shadeMat);

    // 4. 足球脚下高亮环（InstancedMesh: 1 DC）
    const ringGeo = new THREE.RingGeometry(0.34, 0.39, 36);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.ringsInst = new THREE.InstancedMesh(ringGeo, ringMat, 3);
    this.ringsInst.name = 'Football_Rings';
    for (let i = 0; i < 3; i++) {
      this.ringsInst.setColorAt(i, new THREE.Color(RING_COLORS[i]));
    }
    if (this.ringsInst.instanceColor) {
      this.ringsInst.instanceColor.needsUpdate = true;
    }
    this.group.add(this.ringsInst);
    this.geometries.push(ringGeo);
    this.materials.push(ringMat);

    // 5. 动态瞄准虚线箭头（1 DC）
    const guideGeo = buildAimGuideGeometry();
    const guideMat = new THREE.MeshBasicMaterial({
      color: 0xffef89,
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.aimGuide = new THREE.Mesh(guideGeo, guideMat);
    this.aimGuide.name = 'Football_AimGuide';
    this.aimGuide.visible = false;
    this.group.add(this.aimGuide);
    this.geometries.push(guideGeo);
    this.materials.push(guideMat);

    this.syncBallVisuals();

    // 6. 毛玻璃轻量球场 HUD（默认隐藏，进入东操场范围自动显现）
    this.styleEl = document.createElement('style');
    this.styleEl.textContent = `
      .zhhf-fb-hud {
        position: absolute;
        inset: 0;
        pointer-events: none;
        z-index: 24;
        font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
        user-select: none;
      }
      .zhhf-fb-hud[hidden] { display: none !important; }
      .zhhf-fb-score {
        position: absolute;
        top: 16px;
        left: 50%;
        transform: translateX(-50%);
        display: flex;
        align-items: center;
        gap: 10px;
        padding: 7px 14px;
        border-radius: 999px;
        background: rgba(15, 23, 42, 0.56);
        border: 1px solid rgba(255, 255, 255, 0.22);
        backdrop-filter: blur(12px);
        -webkit-backdrop-filter: blur(12px);
        color: #f8fafc;
        font-size: 13px;
        font-weight: 600;
        box-shadow: 0 8px 24px rgba(15, 23, 42, 0.25);
        pointer-events: auto;
      }
      .zhhf-fb-score strong {
        font-size: 16px;
        min-width: 18px;
        text-align: center;
        color: #fde047;
        font-variant-numeric: tabular-nums;
      }
      .zhhf-fb-sep {
        color: rgba(255, 255, 255, 0.5);
        font-weight: 400;
      }
      .zhhf-fb-reset {
        margin-left: 6px;
        padding: 4px 10px;
        border-radius: 999px;
        border: 1px solid rgba(255, 255, 255, 0.28);
        background: rgba(255, 255, 255, 0.14);
        color: #f8fafc;
        font-size: 12px;
        cursor: pointer;
        transition: background 0.15s ease, transform 0.1s ease;
      }
      .zhhf-fb-reset:hover { background: rgba(255, 255, 255, 0.26); }
      .zhhf-fb-reset:active { transform: scale(0.96); }
      .zhhf-fb-banner {
        position: absolute;
        top: 68px;
        left: 50%;
        transform: translateX(-50%);
        padding: 10px 26px;
        border-radius: 16px;
        background: linear-gradient(135deg, rgba(16, 185, 129, 0.9), rgba(5, 150, 105, 0.92));
        border: 1px solid rgba(255, 255, 255, 0.45);
        backdrop-filter: blur(10px);
        color: #fff;
        text-align: center;
        box-shadow: 0 12px 30px rgba(5, 150, 105, 0.35);
      }
      .zhhf-fb-banner[hidden] { display: none !important; }
      .zhhf-fb-banner-title {
        font-size: 20px;
        font-weight: 800;
        letter-spacing: 2px;
        line-height: 1.2;
      }
      .zhhf-fb-banner-sub {
        font-size: 12px;
        opacity: 0.92;
        margin-top: 2px;
      }
      .zhhf-fb-bottom {
        position: absolute;
        bottom: 22px;
        left: 50%;
        transform: translateX(-50%);
        display: flex;
        align-items: center;
        gap: 12px;
        padding: 8px 14px;
        border-radius: 16px;
        background: rgba(15, 23, 42, 0.56);
        border: 1px solid rgba(255, 255, 255, 0.2);
        backdrop-filter: blur(12px);
        -webkit-backdrop-filter: blur(12px);
        color: #f8fafc;
        box-shadow: 0 10px 28px rgba(15, 23, 42, 0.28);
        pointer-events: auto;
      }
      .zhhf-fb-meter {
        display: flex;
        flex-direction: column;
        gap: 5px;
        min-width: 190px;
      }
      .zhhf-fb-tip {
        font-size: 12px;
        color: rgba(241, 245, 249, 0.94);
        white-space: nowrap;
      }
      .zhhf-fb-tip kbd {
        display: inline-block;
        padding: 0 5px;
        border-radius: 4px;
        background: rgba(255, 255, 255, 0.2);
        font-family: inherit;
        font-weight: 700;
        font-size: 11px;
      }
      .zhhf-fb-bar {
        width: 100%;
        height: 8px;
        border-radius: 999px;
        background: rgba(255, 255, 255, 0.18);
        overflow: hidden;
      }
      .zhhf-fb-fill {
        width: 100%;
        height: 100%;
        transform-origin: left center;
        transform: scaleX(0);
        border-radius: 999px;
        background: linear-gradient(90deg, #34d399, #fde047, #f97316);
      }
      .zhhf-fb-kick {
        padding: 8px 14px;
        border-radius: 12px;
        border: 1px solid rgba(253, 224, 71, 0.45);
        background: rgba(255, 255, 255, 0.14);
        color: #f8fafc;
        font-size: 13px;
        font-weight: 700;
        cursor: pointer;
        touch-action: none;
        white-space: nowrap;
        transition: background 0.15s ease, transform 0.1s ease, border-color 0.15s ease;
      }
      .zhhf-fb-kick.is-ready {
        background: rgba(250, 204, 21, 0.26);
        border-color: rgba(253, 224, 71, 0.85);
        color: #fef9c3;
      }
      .zhhf-fb-kick.is-charging {
        background: linear-gradient(135deg, #f59e0b, #ef4444);
        border-color: #fde047;
        transform: scale(0.96);
      }
    `;
    document.head.appendChild(this.styleEl);

    this.hudEl = document.createElement('div');
    this.hudEl.className = 'zhhf-fb-hud';
    this.hudEl.hidden = true;
    this.hudEl.innerHTML = `
      <div class="zhhf-fb-score">
        <span>北球门</span>
        <strong data-fb="north">0</strong>
        <span class="zhhf-fb-sep">:</span>
        <strong data-fb="south">0</strong>
        <span>南球门</span>
        <button type="button" class="zhhf-fb-reset" data-fb="reset">重置足球</button>
      </div>
      <div class="zhhf-fb-banner" data-fb="banner" hidden>
        <div class="zhhf-fb-banner-title">球进了！</div>
        <div class="zhhf-fb-banner-sub" data-fb="detail"></div>
      </div>
      <div class="zhhf-fb-bottom">
        <div class="zhhf-fb-meter">
          <div class="zhhf-fb-tip" data-fb="tip">按住 <kbd>F</kbd> 或长按此按钮蓄力踢球</div>
          <div class="zhhf-fb-bar"><div class="zhhf-fb-fill" data-fb="fill"></div></div>
        </div>
        <button type="button" class="zhhf-fb-kick" data-fb="kick">蓄力踢球</button>
      </div>
    `;
    this.container.appendChild(this.hudEl);

    this.northScoreEl = this.hudEl.querySelector('[data-fb="north"]') as HTMLElement;
    this.southScoreEl = this.hudEl.querySelector('[data-fb="south"]') as HTMLElement;
    this.goalBannerEl = this.hudEl.querySelector('[data-fb="banner"]') as HTMLElement;
    this.goalDetailEl = this.hudEl.querySelector('[data-fb="detail"]') as HTMLElement;
    this.powerFillEl = this.hudEl.querySelector('[data-fb="fill"]') as HTMLElement;
    this.kickBtnEl = this.hudEl.querySelector('[data-fb="kick"]') as HTMLButtonElement;
    this.resetBtnEl = this.hudEl.querySelector('[data-fb="reset"]') as HTMLButtonElement;
    this.tipEl = this.hudEl.querySelector('[data-fb="tip"]') as HTMLElement;

    this.resetBtnEl.addEventListener('click', () => this.resetBalls());

    this.kickBtnEl.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || this.charge) return;
      e.preventDefault();
      this.kickBtnEl.setPointerCapture(e.pointerId);
      this.beginCharge(e.pointerId);
    });
    this.kickBtnEl.addEventListener('pointerup', (e) => this.releaseCharge(e.pointerId));
    this.kickBtnEl.addEventListener('pointercancel', (e) => {
      if (this.charge?.source === e.pointerId) this.cancelCharge();
    });
    this.kickBtnEl.addEventListener('lostpointercapture', (e) => {
      if (this.charge?.source === e.pointerId) this.cancelCharge();
    });
    this.kickBtnEl.addEventListener('contextmenu', (e) => e.preventDefault());

    this.onKeyDown = (e: KeyboardEvent) => {
      if (
        e.code !== 'KeyF' ||
        e.repeat ||
        e.altKey ||
        e.ctrlKey ||
        e.metaKey ||
        e.isComposing ||
        isEditableTarget(e.target)
      ) {
        return;
      }
      if (!this.visible || !this.inPitchZone || !this.canInteractNow) return;
      e.preventDefault();
      this.beginCharge('key');
    };

    this.onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'KeyF') {
        this.releaseCharge('key');
      }
    };

    this.onWindowBlur = () => this.cancelCharge();

    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onWindowBlur);
  }

  private beginCharge(source: 'key' | number): void {
    if (this.disposed || this.charge || !this.visible || !this.inPitchZone || !this.canInteractNow) {
      return;
    }
    const ball = this.nearBall;
    if (!ball) return;
    const now = performance.now();
    this.charge = { at: now, source, ball };
    this.motion.begin(now);
    this.kickBtnEl.classList.add('is-charging');
    this.tipEl.textContent = '松开即可沿当前朝向踢出！';
  }

  private releaseCharge(source: 'key' | number): void {
    if (this.charge?.source !== source) return;
    const { at, ball } = this.charge;
    const now = performance.now();
    const power = kickPower(now - at);
    this.charge = null;
    this.kickBtnEl.classList.remove('is-charging');
    this.powerFillEl.style.transform = 'scaleX(0)';
    this.tipEl.innerHTML = '按住 <kbd>F</kbd> 或长按此按钮蓄力踢球';

    if (
      !this.visible ||
      !this.inPitchZone ||
      !this.canInteractNow ||
      ball.resetTimer > 0 ||
      now - this.lastKickMs < KICK_COOLDOWN_MS
    ) {
      this.motion.release(now, null);
      return;
    }

    const playerZ = -this.playerLocalY;
    const dist = Math.hypot(this.playerLocalX - ball.pos.x, playerZ - ball.pos.z);
    if (dist > INTERACT_REACH + 0.8) {
      this.motion.release(now, null);
      return;
    }

    const speed = KICK_MIN_SPEED + power * (KICK_MAX_SPEED - KICK_MIN_SPEED);
    const loft = KICK_MIN_LOFT + power * (KICK_MAX_LOFT - KICK_MIN_LOFT);
    ball.vel.set(
      -Math.sin(this.playerYawRad) * speed,
      loft,
      -Math.cos(this.playerYawRad) * speed,
    );
    this.lastKickMs = now;
    this.motion.release(now, power);
  }

  private cancelCharge(): void {
    if (!this.charge) return;
    this.charge = null;
    this.motion.release(performance.now(), null);
    this.kickBtnEl.classList.remove('is-charging');
    this.powerFillEl.style.transform = 'scaleX(0)';
    this.tipEl.innerHTML = '按住 <kbd>F</kbd> 或长按此按钮蓄力踢球';
  }

  private showGoalBanner(detail: string): void {
    this.goalDetailEl.textContent = detail;
    this.goalBannerEl.hidden = false;
    if (this.bannerTimer !== null) {
      window.clearTimeout(this.bannerTimer);
    }
    this.bannerTimer = window.setTimeout(() => {
      this.goalBannerEl.hidden = true;
      this.bannerTimer = null;
    }, 1800);
  }

  private handleGoal(ball: BallState, side: 'north' | 'south'): void {
    if (side === 'north') {
      this.northGoals += 1;
      this.northScoreEl.textContent = String(this.northGoals);
      this.showGoalBanner(`${ball.name} 攻入北球门！`);
    } else {
      this.southGoals += 1;
      this.southScoreEl.textContent = String(this.southGoals);
      this.showGoalBanner(`${ball.name} 攻入南球门！`);
    }
    ball.resetTimer = 1.5;
  }

  private syncBallVisuals(): void {
    const floorY = SURFACE_Y + 0.014;
    const ringY = SURFACE_Y + 0.018;
    const playerZ = -this.playerLocalY;

    for (let i = 0; i < this.balls.length; i++) {
      const ball = this.balls[i];
      const heightAboveGrass = Math.max(0, ball.pos.y - (SURFACE_Y + BALL_RADIUS));
      const dist = Math.hypot(this.playerLocalX - ball.pos.x, playerZ - ball.pos.z);
      const isNear = this.inPitchZone && ball.resetTimer <= 0 && dist < INTERACT_REACH;

      // 地面阴影圆片随高度略微缩小
      const shadeScale = Math.max(0.32, 1 / (1 + heightAboveGrass * 0.24));
      this.dummy.position.set(ball.pos.x, floorY, ball.pos.z);
      this.dummy.rotation.set(0, 0, 0);
      this.dummy.scale.setScalar(shadeScale);
      this.dummy.updateMatrix();
      this.shadowsInst.setMatrixAt(i, this.dummy.matrix);

      // 脚下高亮环（靠近时放大亮起，等待复位时隐藏）
      const ringScale = ball.resetTimer > 0 ? 0.0001 : isNear ? 1.25 : 0.96;
      this.dummy.position.set(ball.pos.x, ringY, ball.pos.z);
      this.dummy.rotation.set(0, 0, 0);
      this.dummy.scale.setScalar(ringScale);
      this.dummy.updateMatrix();
      this.ringsInst.setMatrixAt(i, this.dummy.matrix);
    }

    this.shadowsInst.instanceMatrix.needsUpdate = true;
    this.ringsInst.instanceMatrix.needsUpdate = true;
  }

  update(
    dt: number,
    playerLocalX: number,
    playerLocalY: number,
    playerHeight: number,
    playerYawRad: number,
    canInteract: boolean,
  ): void {
    if (this.disposed) return;

    const safeDt = Math.min(Math.max(dt, 0), 0.05);
    this.playerLocalX = playerLocalX;
    this.playerLocalY = playerLocalY;
    this.playerYawRad = playerYawRad;
    this.canInteractNow = canInteract;

    const playerZ = -playerLocalY;
    const withinPitchDeck =
      Math.abs(playerLocalX - this.centerX) <= 52 &&
      Math.abs(playerLocalY - this.centerY) <= 88 &&
      playerHeight >= 2.2;
    this.inPitchZone = withinPitchDeck;

    const shouldShowHud = this.visible && this.inPitchZone;
    if (this.hudEl.hidden === shouldShowHud) {
      this.hudEl.hidden = !shouldShowHud;
    }
    if (!shouldShowHud || !canInteract) {
      this.cancelCharge();
    }

    const groundY = SURFACE_Y + BALL_RADIUS;
    const minX = this.centerX - FENCE_HALF_W + BALL_RADIUS;
    const maxX = this.centerX + FENCE_HALF_W - BALL_RADIUS;
    const minZ = this.centerZ - FENCE_HALF_L + BALL_RADIUS;
    const maxZ = this.centerZ + FENCE_HALF_L - BALL_RADIUS;

    let closest: BallState | null = null;
    let closestDistSq = INTERACT_REACH * INTERACT_REACH;

    for (const ball of this.balls) {
      if (ball.resetTimer > 0) {
        ball.resetTimer -= safeDt;
        if (ball.resetTimer <= 0) {
          ball.resetTimer = 0;
          ball.pos.set(this.centerX, groundY, this.centerZ);
          ball.vel.set(0, 0, 0);
        }
      }

      // 玩家步行/奔跑轻推带球
      if (this.visible && this.inPitchZone && ball.resetTimer <= 0) {
        const dx = ball.pos.x - playerLocalX;
        const dz = ball.pos.z - playerZ;
        const dist = Math.hypot(dx, dz);
        if (dist < DRIBBLE_RADIUS && ball.pos.y - SURFACE_Y < 1.35) {
          let nx: number;
          let nz: number;
          if (dist > 1e-3) {
            nx = dx / dist;
            nz = dz / dist;
          } else {
            nx = -Math.sin(playerYawRad);
            nz = -Math.cos(playerYawRad);
          }
          const overlap = DRIBBLE_RADIUS - dist;
          ball.pos.x += nx * overlap;
          ball.pos.z += nz * overlap;
          const nudgeSpeed = 4.6;
          if (ball.vel.x * nx + ball.vel.z * nz < nudgeSpeed) {
            ball.vel.x = nx * nudgeSpeed;
            ball.vel.z = nz * nudgeSpeed;
          }
        }
      }

      // 物理积分
      const prevX = ball.pos.x;
      const prevZ = ball.pos.z;

      ball.vel.y += GRAVITY * safeDt;
      ball.pos.addScaledVector(ball.vel, safeDt);

      // 草地碰撞与弹跳
      if (ball.pos.y <= groundY) {
        ball.pos.y = groundY;
        if (ball.vel.y < -0.6) {
          ball.vel.y = -ball.vel.y * BOUNCE_RESTITUTION;
        } else {
          ball.vel.y = 0;
        }
        // 草地滚阻
        const damp = Math.exp(-1.55 * safeDt);
        ball.vel.x *= damp;
        ball.vel.z *= damp;
        if (Math.hypot(ball.vel.x, ball.vel.z) < 0.08) {
          ball.vel.x = 0;
          ball.vel.z = 0;
        }
      } else {
        const airDamp = Math.exp(-0.22 * safeDt);
        ball.vel.x *= airDamp;
        ball.vel.z *= airDamp;
      }

      // 进球判定与球网阻尼
      const relX = ball.pos.x - this.centerX;
      const relZ = ball.pos.z - this.centerZ;
      const relY = ball.pos.y - SURFACE_Y;
      const insideGoalMouthX = Math.abs(relX) < GOAL_HALF_W - BALL_RADIUS;
      const insideGoalMouthY = relY < GOAL_HEIGHT - BALL_RADIUS;

      if (ball.resetTimer <= 0 && insideGoalMouthX && insideGoalMouthY) {
        if (prevZ - this.centerZ >= -PITCH_HALF_L && relZ < -PITCH_HALF_L) {
          this.handleGoal(ball, 'north');
        } else if (prevZ - this.centerZ <= PITCH_HALF_L && relZ > PITCH_HALF_L) {
          this.handleGoal(ball, 'south');
        }
      }

      // 若球位于球门框内，球网限制其速度并防穿网
      if (insideGoalMouthX && relY < GOAL_HEIGHT) {
        const northBackZ = this.centerZ - PITCH_HALF_L - GOAL_DEPTH + BALL_RADIUS;
        const southBackZ = this.centerZ + PITCH_HALF_L + GOAL_DEPTH - BALL_RADIUS;
        if (ball.pos.z < this.centerZ - PITCH_HALF_L && ball.pos.z < northBackZ) {
          ball.pos.z = northBackZ;
          ball.vel.z = Math.abs(ball.vel.z) * 0.25;
          ball.vel.x *= 0.45;
        } else if (ball.pos.z > this.centerZ + PITCH_HALF_L && ball.pos.z > southBackZ) {
          ball.pos.z = southBackZ;
          ball.vel.z = -Math.abs(ball.vel.z) * 0.25;
          ball.vel.x *= 0.45;
        }
      }

      // 跑道外围虚拟围栏弹性反弹（防止球滚落架空操场）
      if (ball.pos.x < minX) {
        ball.pos.x = minX;
        ball.vel.x = Math.abs(ball.vel.x) * FENCE_RESTITUTION;
      } else if (ball.pos.x > maxX) {
        ball.pos.x = maxX;
        ball.vel.x = -Math.abs(ball.vel.x) * FENCE_RESTITUTION;
      }
      if (ball.pos.z < minZ) {
        ball.pos.z = minZ;
        ball.vel.z = Math.abs(ball.vel.z) * FENCE_RESTITUTION;
      } else if (ball.pos.z > maxZ) {
        ball.pos.z = maxZ;
        ball.vel.z = -Math.abs(ball.vel.z) * FENCE_RESTITUTION;
      }

      // 滚动自转
      const mx = ball.pos.x - prevX;
      const mz = ball.pos.z - prevZ;
      const moveDist = Math.hypot(mx, mz);
      if (moveDist > 1e-5) {
        this.axis.set(mz, 0, -mx).normalize();
        ball.mesh.rotateOnWorldAxis(this.axis, moveDist / BALL_RADIUS);
      }

      // 寻找最近可踢球
      if (ball.resetTimer <= 0) {
        const dx = ball.pos.x - playerLocalX;
        const dz = ball.pos.z - playerZ;
        const d2 = dx * dx + dz * dz;
        if (d2 < closestDistSq) {
          closestDistSq = d2;
          closest = ball;
        }
      }
    }

    this.nearBall = closest;
    this.syncBallVisuals();

    // 动态瞄准虚线箭头
    const aimTarget = this.charge?.ball ?? this.nearBall;
    if (shouldShowHud && aimTarget && aimTarget.resetTimer <= 0) {
      this.aimGuide.visible = true;
      this.aimGuide.position.set(aimTarget.pos.x, SURFACE_Y + 0.024, aimTarget.pos.z);
      this.aimGuide.rotation.y = playerYawRad;
      const power = this.charge ? kickPower(performance.now() - this.charge.at) : 0;
      this.aimGuide.scale.set(1, 1, this.charge ? 1 + power * 0.9 : 1);
    } else {
      this.aimGuide.visible = false;
    }

    // 更新蓄力条与按钮高亮
    this.kickBtnEl.classList.toggle('is-ready', Boolean(this.nearBall && canInteract));
    if (this.charge) {
      const p = kickPower(performance.now() - this.charge.at);
      this.powerFillEl.style.transform = `scaleX(${p.toFixed(4)})`;
    }
  }

  getKickSample(nowMs = performance.now()): FootballKickSample | null {
    return this.motion.sample(nowMs);
  }

  resetBalls(): void {
    this.cancelCharge();
    for (const ball of this.balls) {
      ball.pos.copy(ball.spawn);
      ball.vel.set(0, 0, 0);
      ball.resetTimer = 0;
      ball.mesh.rotation.set(0, 0, 0);
    }
    this.syncBallVisuals();
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    this.group.visible = visible;
    if (!visible) {
      this.hudEl.hidden = true;
      this.cancelCharge();
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.cancelCharge();
    this.motion.reset();
    if (this.bannerTimer !== null) {
      window.clearTimeout(this.bannerTimer);
      this.bannerTimer = null;
    }
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onWindowBlur);
    this.hudEl.remove();
    this.styleEl.remove();
    for (const geo of this.geometries) geo.dispose();
    for (const mat of this.materials) mat.dispose();
    for (const tex of this.textures) tex.dispose();
  }
}
