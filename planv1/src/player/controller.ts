import * as THREE from 'three';
import type { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  PlayerAvatar,
  type AvatarKickState,
  type AvatarRideState,
} from './avatar';
import type { CampusCollision } from './collision';

export type CameraMode = 'third' | 'first' | 'fly' | 'orbit';

export interface PlayerSnapshot {
  x: number; // 数据层局部米制 x东
  y: number; // 数据层局部米制 y北
  z: number; // 高度米
  yawRad: number; // 朝向弧度（0 朝北 -Z，顺时针为东 +X）
  mode: CameraMode;
  speed: number;
}

export interface PlayerControllerOptions {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  domElement: HTMLElement;
  controls: OrbitControls;
  collision: CampusCollision;
  initialMode?: CameraMode;
}

const MODE_ORDER: CameraMode[] = ['third', 'first', 'fly', 'orbit'];

// 对齐 zh1z-campus 原版奶蛙 / 牛来手感参数
const PLAYER_HEIGHT = 1.34;
const CAPSULE_RADIUS = 0.28;
const EYE_HEIGHT = 1.18;
const THIRD_PIVOT_HEIGHT = 0.92;
const LANDING_TIME = 0.16;

const WALK_SPEED = 3.55;
const RUN_SPEED = 15.0;
const FLY_SPEED = 16.0;
const FLY_FAST_SPEED = 42.0;

const GRAVITY = 19.0;
const JUMP_SPEED = 7.75;
const TERMINAL_FALL_SPEED = -36.0;
const SUBSTEPS = 4;

const LOOK_SENSITIVITY = 0.0028;
const DEFAULT_THIRD_DIST = 4.4;
const MIN_THIRD_DIST = 2.6;
const MAX_THIRD_DIST = 14.0;

function normalizeYaw(rad: number): number {
  const twoPi = Math.PI * 2;
  let r = rad % twoPi;
  if (r < 0) r += twoPi;
  return r;
}

function angleDelta(current: number, target: number): number {
  let diff = (target - current) % (Math.PI * 2);
  if (diff > Math.PI) diff -= Math.PI * 2;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

function lerpAngle(current: number, target: number, alpha: number): number {
  return current + angleDelta(current, target) * alpha;
}

function isEditableElementFocused(): boolean {
  const active = document.activeElement;
  if (!active) return false;
  const tag = active.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

function isMoveOrJumpCode(code: string): boolean {
  return (
    code === 'KeyW' ||
    code === 'KeyA' ||
    code === 'KeyS' ||
    code === 'KeyD' ||
    code === 'ArrowUp' ||
    code === 'ArrowDown' ||
    code === 'ArrowLeft' ||
    code === 'ArrowRight' ||
    code === 'Space'
  );
}

export class PlayerController {
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly domElement: HTMLElement;
  private readonly controls: OrbitControls;
  private readonly collision: CampusCollision;
  private readonly avatar: PlayerAvatar;

  private mode: CameraMode;
  private readonly modeListeners = new Set<(mode: CameraMode) => void>();
  private kickProvider: ((nowMs: number) => AvatarKickState | null) | null = null;

  // 角色物理状态（Three.js 世界坐标，脚底位置）
  private readonly playerPos = new THREE.Vector3(0, 0, 0);
  private readonly flyPos = new THREE.Vector3(0, 18, 40);
  private verticalVel = 0;
  private grounded = false;
  private currentSpeed = 0;
  private landingTimer = 0;
  private landingStrength = 0;

  // 金穗扫帚骑乘飞行动画状态
  private flyElapsed = 0;
  private flyPitch = 0;
  private flyBank = 0;

  // 视角朝向：yawRad = 0 朝北(-Z)，顺时针朝东(+X)；pitchRad > 0 抬头
  private yawRad = 0;
  private avatarYawRad = 0;
  private pitchRad = -0.22;
  private thirdDistTarget = DEFAULT_THIRD_DIST;
  private thirdDistCurrent = DEFAULT_THIRD_DIST;

  // 输入状态
  private readonly keys = new Set<string>();
  private dragging = false;
  private activePointerId: number | null = null;
  private lastPointerX = 0;
  private lastPointerY = 0;

  // 复用临时向量
  private readonly segStart = new THREE.Vector3();
  private readonly segEnd = new THREE.Vector3();
  private readonly forwardVec = new THREE.Vector3();
  private readonly rightVec = new THREE.Vector3();
  private readonly moveVec = new THREE.Vector3();
  private readonly lookDir = new THREE.Vector3();
  private readonly backDir = new THREE.Vector3();
  private readonly pivotVec = new THREE.Vector3();
  private readonly camTargetPos = new THREE.Vector3();

  private disposed = false;

  // 事件处理器引用
  private readonly onKeyDownBound: (e: KeyboardEvent) => void;
  private readonly onKeyUpBound: (e: KeyboardEvent) => void;
  private readonly onBlurBound: () => void;
  private readonly onVisibilityChangeBound: () => void;
  private readonly onPointerDownBound: (e: PointerEvent) => void;
  private readonly onPointerMoveBound: (e: PointerEvent) => void;
  private readonly onPointerUpBound: (e: PointerEvent) => void;
  private readonly onMouseMoveLockBound: (e: MouseEvent) => void;
  private readonly onWheelBound: (e: WheelEvent) => void;
  private readonly onContextMenuBound: (e: MouseEvent) => void;

  constructor(options: PlayerControllerOptions) {
    this.scene = options.scene;
    this.camera = options.camera;
    this.domElement = options.domElement;
    this.controls = options.controls;
    this.collision = options.collision;
    this.mode = options.initialMode ?? 'orbit';

    this.avatar = new PlayerAvatar();
    this.scene.add(this.avatar.root);

    this.onKeyDownBound = (e) => this.handleKeyDown(e);
    this.onKeyUpBound = (e) => this.handleKeyUp(e);
    this.onBlurBound = () => {
      this.keys.clear();
      this.avatar.setLaughing(false);
    };
    this.onVisibilityChangeBound = () => {
      if (document.hidden) {
        this.keys.clear();
        this.avatar.setLaughing(false);
      }
    };
    this.onPointerDownBound = (e) => this.handlePointerDown(e);
    this.onPointerMoveBound = (e) => this.handlePointerMove(e);
    this.onPointerUpBound = (e) => this.handlePointerUp(e);
    this.onMouseMoveLockBound = (e) => this.handleMouseMoveLocked(e);
    this.onWheelBound = (e) => this.handleWheel(e);
    this.onContextMenuBound = (e) => this.handleContextMenu(e);

    window.addEventListener('keydown', this.onKeyDownBound);
    window.addEventListener('keyup', this.onKeyUpBound);
    window.addEventListener('blur', this.onBlurBound);
    document.addEventListener('visibilitychange', this.onVisibilityChangeBound);
    this.domElement.addEventListener('pointerdown', this.onPointerDownBound);
    window.addEventListener('pointermove', this.onPointerMoveBound);
    window.addEventListener('pointerup', this.onPointerUpBound);
    window.addEventListener('pointercancel', this.onPointerUpBound);
    document.addEventListener('mousemove', this.onMouseMoveLockBound);
    this.domElement.addEventListener('wheel', this.onWheelBound, { passive: false });
    this.domElement.addEventListener('contextmenu', this.onContextMenuBound);

    this.applyModeState(this.mode, true);
  }

  getMode(): CameraMode {
    return this.mode;
  }

  setMode(mode: CameraMode): void {
    if (this.mode === mode) return;
    const prev = this.mode;
    this.mode = mode;
    this.applyModeState(mode, false, prev);
    for (const cb of this.modeListeners) {
      cb(mode);
    }
  }

  onModeChange(cb: (mode: CameraMode) => void): () => void {
    this.modeListeners.add(cb);
    return () => {
      this.modeListeners.delete(cb);
    };
  }

  getAvatar(): PlayerAvatar {
    return this.avatar;
  }

  setKickProvider(fn: ((nowMs: number) => AvatarKickState | null) | null): void {
    this.kickProvider = fn;
  }

  setNightMode(night: boolean): void {
    this.avatar.setNightMode(night);
  }

  setLaughPressed(active: boolean): void {
    if (active && this.mode !== 'fly') {
      this.avatar.setLaughing(true);
    } else {
      this.avatar.setLaughing(false);
    }
  }

  getSnapshot(): PlayerSnapshot {
    const activePos = this.mode === 'fly' ? this.flyPos : this.playerPos;
    return {
      x: activePos.x,
      y: -activePos.z,
      z: activePos.y,
      yawRad: normalizeYaw(this.yawRad),
      mode: this.mode,
      speed: this.currentSpeed,
    };
  }

  /**
   * 传送至数据层局部米制坐标 (localX 东, localY 北, zHeight 高度米)。
   * 未传 zHeight 时自动贴地。
   */
  teleportTo(localX: number, localY: number, zHeight?: number, yawDeg?: number): void {
    const tx = localX;
    const tz = -localY;
    const ty = zHeight !== undefined ? zHeight : this.collision.raycastDown(tx, tz, 40);

    this.playerPos.set(tx, ty, tz);
    this.verticalVel = 0;
    this.grounded = true;
    this.currentSpeed = 0;
    this.landingTimer = 0;
    this.landingStrength = 0;

    if (yawDeg !== undefined) {
      this.yawRad = normalizeYaw(THREE.MathUtils.degToRad(yawDeg));
      this.avatarYawRad = this.yawRad;
    }

    this.flyPos.set(tx, ty + 6, tz);
    this.flyPitch = 0;
    this.flyBank = 0;
    this.pivotVec.set(tx, ty + THIRD_PIVOT_HEIGHT, tz);
    this.controls.target.copy(this.pivotVec);

    if (this.mode === 'third') {
      this.avatar.root.position.copy(this.playerPos);
      this.avatar.root.rotation.y = -this.avatarYawRad;
      this.thirdDistCurrent = this.thirdDistTarget;
      this.updateThirdPersonCamera(this.playerPos);
    } else if (this.mode === 'first') {
      this.avatar.root.position.copy(this.playerPos);
      this.avatar.root.rotation.y = -this.avatarYawRad;
      this.updateFirstPersonCamera();
    } else if (this.mode === 'fly') {
      this.avatar.root.position.copy(this.flyPos);
      this.avatar.root.rotation.y = -this.avatarYawRad;
      this.thirdDistCurrent = this.thirdDistTarget;
      this.updateThirdPersonCamera(this.flyPos);
    } else {
      this.avatar.root.position.copy(this.playerPos);
      this.avatar.root.rotation.y = -this.avatarYawRad;
      // 上帝视角：围绕传送点保持柔和俯瞰距离
      const dist = THREE.MathUtils.clamp(
        this.camera.position.distanceTo(this.controls.target),
        34,
        120,
      );
      const backX = -Math.sin(this.yawRad);
      const backZ = Math.cos(this.yawRad);
      this.camera.position.set(
        tx + backX * dist * 0.8,
        ty + dist * 0.58,
        tz + backZ * dist * 0.8,
      );
      this.controls.update();
    }
  }

  update(dt: number): void {
    if (this.disposed) return;
    const safeDt = Math.min(Math.max(dt, 0), 0.05);

    if (this.mode === 'orbit') {
      this.currentSpeed = 0;
      const landingSquash = this.stepLandingSquash(safeDt);
      const kick = this.kickProvider ? this.kickProvider(performance.now()) : null;
      this.avatar.root.position.copy(this.playerPos);
      this.avatar.root.rotation.y = -this.avatarYawRad;
      this.avatar.updatePose({
        dt: safeDt,
        horizontalSpeed: 0,
        isRunning: false,
        isGrounded: true,
        verticalVelocity: 0,
        landingSquash,
        kick,
        ride: null,
      });
      return;
    }

    if (this.mode === 'fly') {
      this.updateFly(safeDt);
      return;
    }

    this.updateCharacter(safeDt);
  }

  private stepLandingSquash(dt: number): number {
    if (this.landingTimer <= 0) return 0;
    this.landingTimer = Math.max(0, this.landingTimer - dt);
    const remain = this.landingTimer / LANDING_TIME;
    return this.landingStrength * remain * remain;
  }

  private applyModeState(mode: CameraMode, isInit: boolean, prev?: CameraMode): void {
    if (mode === 'orbit') {
      this.dragging = false;
      this.activePointerId = null;
      this.controls.enabled = true;
      this.avatar.setVisible(true);
      this.avatar.root.position.copy(this.playerPos);
      this.avatar.root.rotation.y = -this.avatarYawRad;
      if (!isInit) {
        this.pivotVec.set(this.playerPos.x, this.playerPos.y + THIRD_PIVOT_HEIGHT, this.playerPos.z);
        this.controls.target.copy(this.pivotVec);
        if (prev === 'first' || prev === 'fly') {
          const backX = -Math.sin(this.yawRad);
          const backZ = Math.cos(this.yawRad);
          this.camera.position.set(
            this.pivotVec.x + backX * 26,
            this.pivotVec.y + 18,
            this.pivotVec.z + backZ * 26,
          );
        }
        this.controls.update();
      }
      return;
    }

    // 非 orbit 模式禁用 OrbitControls
    this.controls.enabled = false;

    if (!isInit && prev === 'orbit') {
      this.syncAnglesFromCamera();
    }

    if (mode === 'fly') {
      this.avatar.setLaughing(false);
      this.avatar.setVisible(true);
      this.flyElapsed = 0;
      this.flyPitch = 0;
      this.flyBank = 0;
      if (!isInit) {
        // 从当前角色位置起飞，避免切入飞行时角色瞬移到远端相机
        this.flyPos.set(
          this.playerPos.x,
          this.playerPos.y + (prev === 'orbit' ? 4.0 : 1.4),
          this.playerPos.z,
        );
        this.thirdDistCurrent = this.thirdDistTarget;
      }
      this.avatar.root.position.copy(this.flyPos);
      this.avatar.root.rotation.y = -this.avatarYawRad;
      this.pitchRad = THREE.MathUtils.clamp(this.pitchRad, -1.2, 0.75);
      this.updateThirdPersonCamera(this.flyPos);
    } else if (mode === 'first') {
      this.avatar.setVisible(false);
      this.pitchRad = THREE.MathUtils.clamp(this.pitchRad, -1.35, 1.35);
      this.updateFirstPersonCamera();
    } else {
      // third
      this.avatar.setVisible(true);
      this.avatar.root.position.copy(this.playerPos);
      this.avatar.root.rotation.y = -this.avatarYawRad;
      this.pitchRad = THREE.MathUtils.clamp(this.pitchRad, -1.2, 0.45);
      if (!isInit) {
        this.thirdDistCurrent = this.thirdDistTarget;
      }
      this.updateThirdPersonCamera(this.playerPos);
    }
  }

  private syncAnglesFromCamera(): void {
    this.camera.getWorldDirection(this.lookDir);
    if (this.lookDir.lengthSq() < 1e-6) return;
    this.lookDir.normalize();
    this.yawRad = normalizeYaw(Math.atan2(this.lookDir.x, -this.lookDir.z));
    this.pitchRad = THREE.MathUtils.clamp(
      Math.asin(THREE.MathUtils.clamp(this.lookDir.y, -1, 1)),
      -1.4,
      1.4,
    );
  }

  private updateCharacter(dt: number): void {
    const wasGrounded = this.grounded;
    const prevVerticalVel = this.verticalVel;

    // 水平输入方向
    let forwardInput = 0;
    let rightInput = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) forwardInput += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) forwardInput -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) rightInput += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) rightInput -= 1;

    const isRunning = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
    const targetSpeed = isRunning ? RUN_SPEED : WALK_SPEED;

    this.forwardVec.set(Math.sin(this.yawRad), 0, -Math.cos(this.yawRad));
    this.rightVec.set(Math.cos(this.yawRad), 0, Math.sin(this.yawRad));
    this.moveVec
      .set(0, 0, 0)
      .addScaledVector(this.forwardVec, forwardInput)
      .addScaledVector(this.rightVec, rightInput);

    const hasInput = this.moveVec.lengthSq() > 0;
    if (hasInput) {
      this.moveVec.normalize().multiplyScalar(targetSpeed);
      if (this.mode === 'third') {
        const moveYaw = Math.atan2(this.moveVec.x, -this.moveVec.z);
        this.avatarYawRad = lerpAngle(this.avatarYawRad, moveYaw, 1 - Math.exp(-dt * 12));
      } else {
        this.avatarYawRad = this.yawRad;
      }
    } else if (this.mode === 'first') {
      this.avatarYawRad = this.yawRad;
    }

    this.currentSpeed = hasInput ? targetSpeed : 0;

    // 移动或跳跃时自动结束大笑，立刻恢复行动
    if ((hasInput || this.keys.has('Space')) && this.avatar.isLaughing()) {
      this.avatar.setLaughing(false);
    }

    // 跳跃触发
    if (this.grounded && this.keys.has('Space')) {
      this.verticalVel = JUMP_SPEED;
      this.grounded = false;
      this.landingTimer = 0;
      this.landingStrength = 0;
    }

    // 子步长物理积分 + BVH 胶囊体推离
    const subDt = dt / SUBSTEPS;
    let groundedAny = false;

    for (let s = 0; s < SUBSTEPS; s++) {
      this.verticalVel = Math.max(this.verticalVel - GRAVITY * subDt, TERMINAL_FALL_SPEED);

      this.playerPos.x += this.moveVec.x * subDt;
      this.playerPos.z += this.moveVec.z * subDt;
      this.playerPos.y += this.verticalVel * subDt;

      this.segStart.set(this.playerPos.x, this.playerPos.y + CAPSULE_RADIUS, this.playerPos.z);
      this.segEnd.set(
        this.playerPos.x,
        this.playerPos.y + PLAYER_HEIGHT - CAPSULE_RADIUS,
        this.playerPos.z,
      );

      const res = this.collision.resolveCapsule(this.segStart, this.segEnd, CAPSULE_RADIUS);
      this.playerPos.add(res.delta);

      if (res.onGround) {
        groundedAny = true;
        if (this.verticalVel < 0) {
          this.verticalVel = 0;
        }
      } else if (res.delta.y < -1e-4 && this.verticalVel > 0) {
        // 顶头停止上升
        this.verticalVel = 0;
      }
    }

    this.grounded = groundedAny;

    // 落地瞬间触发弹性 squash 并开始 0.16s 回弹计时
    if (!wasGrounded && this.grounded && prevVerticalVel < -1.2) {
      this.landingTimer = LANDING_TIME;
      this.landingStrength = THREE.MathUtils.clamp(Math.abs(prevVerticalVel) / 10.5, 0.35, 1.0);
    }

    // 跌落世界保护
    if (this.playerPos.y < -20) {
      this.playerPos.y = this.collision.raycastDown(this.playerPos.x, this.playerPos.z, 60);
      this.verticalVel = 0;
      this.grounded = true;
    }

    const landingSquash = this.stepLandingSquash(dt);
    const kick = this.kickProvider ? this.kickProvider(performance.now()) : null;

    // 同步角色模型与骨骼动画
    this.avatar.root.position.copy(this.playerPos);
    this.avatar.root.rotation.y = -this.avatarYawRad;
    this.avatar.updatePose({
      dt,
      horizontalSpeed: this.currentSpeed,
      isRunning,
      isGrounded: this.grounded,
      verticalVelocity: this.verticalVel,
      landingSquash,
      kick,
      ride: null,
    });

    if (this.mode === 'third') {
      const zoomBlend = 1 - Math.exp(-dt * 12);
      this.thirdDistCurrent = THREE.MathUtils.lerp(
        this.thirdDistCurrent,
        this.thirdDistTarget,
        zoomBlend,
      );
      this.updateThirdPersonCamera(this.playerPos);
    } else {
      this.updateFirstPersonCamera();
    }
  }

  private updateFly(dt: number): void {
    this.flyElapsed += dt;

    let forwardInput = 0;
    let rightInput = 0;
    let upInput = 0;

    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) forwardInput += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) forwardInput -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) rightInput += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) rightInput -= 1;
    if (this.keys.has('Space')) upInput += 1;
    if (
      this.keys.has('KeyC') ||
      this.keys.has('ControlLeft') ||
      this.keys.has('ControlRight') ||
      this.keys.has('KeyQ')
    ) {
      upInput -= 1;
    }

    const isFast = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
    const speed = isFast ? FLY_FAST_SPEED : FLY_SPEED;

    this.forwardVec.set(Math.sin(this.yawRad), 0, -Math.cos(this.yawRad));
    this.rightVec.set(Math.cos(this.yawRad), 0, Math.sin(this.yawRad));

    // WASD 沿水平前向/左右飞行，俯仰角轻微调节爬升/下降高度
    this.moveVec
      .set(0, 0, 0)
      .addScaledVector(this.forwardVec, forwardInput)
      .addScaledVector(this.rightVec, rightInput);
    const pitchLift = forwardInput * Math.sin(this.pitchRad) * 0.45;
    this.moveVec.y += upInput + pitchLift;

    const prevAvatarYaw = this.avatarYawRad;
    let horizontalSpeed = 0;
    let verticalVel = 0;

    if (this.moveVec.lengthSq() > 0) {
      this.moveVec.normalize().multiplyScalar(speed);
      this.flyPos.addScaledVector(this.moveVec, dt);
      horizontalSpeed = Math.hypot(this.moveVec.x, this.moveVec.z);
      verticalVel = this.moveVec.y;
      this.currentSpeed = this.moveVec.length();

      if (horizontalSpeed > 0.25) {
        const moveYaw = Math.atan2(this.moveVec.x, -this.moveVec.z);
        this.avatarYawRad = lerpAngle(this.avatarYawRad, moveYaw, 1 - Math.exp(-dt * 8.5));
      }
    } else {
      this.currentSpeed = 0;
      this.avatarYawRad = lerpAngle(this.avatarYawRad, this.yawRad, 1 - Math.exp(-dt * 3.5));
    }

    this.flyPos.y = Math.max(this.flyPos.y, -15);

    // 归一化水平速度 0..1、爬升俯仰 pitch 与转向侧倾 bank
    const normSpeed = THREE.MathUtils.clamp(horizontalSpeed / FLY_FAST_SPEED, 0, 1);
    const targetPitch = THREE.MathUtils.clamp((verticalVel / FLY_FAST_SPEED) * 0.65, -0.4, 0.4);
    const yawRate = dt > 1e-4 ? angleDelta(prevAvatarYaw, this.avatarYawRad) / dt : 0;
    const targetBank = THREE.MathUtils.clamp(-yawRate * 0.16, -0.45, 0.45);

    const attitudeBlend = 1 - Math.exp(-dt * 7.5);
    this.flyPitch = THREE.MathUtils.lerp(this.flyPitch, targetPitch, attitudeBlend);
    this.flyBank = THREE.MathUtils.lerp(this.flyBank, targetBank, attitudeBlend);

    const ride: AvatarRideState = {
      time: this.flyElapsed,
      speed: normSpeed,
      pitch: this.flyPitch,
      bank: this.flyBank,
    };

    // 显示奶蛙/牛来本体并同步骑扫帚位置与姿态
    this.avatar.root.position.copy(this.flyPos);
    this.avatar.root.rotation.y = -this.avatarYawRad;
    this.avatar.updatePose({
      dt,
      horizontalSpeed,
      isRunning: isFast,
      isGrounded: false,
      verticalVelocity: verticalVel,
      landingSquash: 0,
      kick: null,
      ride,
    });

    // 第三人称平滑相机跟在骑扫帚角色身后
    const zoomBlend = 1 - Math.exp(-dt * 12);
    this.thirdDistCurrent = THREE.MathUtils.lerp(
      this.thirdDistCurrent,
      this.thirdDistTarget,
      zoomBlend,
    );
    this.updateThirdPersonCamera(this.flyPos);
  }

  private computeLookDir(): void {
    const cosPitch = Math.cos(this.pitchRad);
    this.lookDir.set(
      Math.sin(this.yawRad) * cosPitch,
      Math.sin(this.pitchRad),
      -Math.cos(this.yawRad) * cosPitch,
    );
  }

  private updateThirdPersonCamera(anchorPos: THREE.Vector3): void {
    this.computeLookDir();
    this.pivotVec.set(anchorPos.x, anchorPos.y + THIRD_PIVOT_HEIGHT, anchorPos.z);
    this.backDir.copy(this.lookDir).negate();

    const safeDist = this.collision.raycastCamera(
      this.pivotVec,
      this.backDir,
      this.thirdDistCurrent,
    );
    this.camTargetPos.copy(this.pivotVec).addScaledVector(this.backDir, safeDist);
    this.camera.position.copy(this.camTargetPos);
    this.camera.lookAt(this.pivotVec);
  }

  private updateFirstPersonCamera(): void {
    this.computeLookDir();
    this.camera.position.set(this.playerPos.x, this.playerPos.y + EYE_HEIGHT, this.playerPos.z);
    this.camTargetPos.copy(this.camera.position).add(this.lookDir);
    this.camera.lookAt(this.camTargetPos);
  }

  private applyLookDelta(dx: number, dy: number): void {
    this.yawRad = normalizeYaw(this.yawRad + dx * LOOK_SENSITIVITY);
    this.pitchRad -= dy * LOOK_SENSITIVITY;

    if (this.mode === 'third') {
      this.pitchRad = THREE.MathUtils.clamp(this.pitchRad, -1.2, 0.45);
    } else if (this.mode === 'first') {
      this.pitchRad = THREE.MathUtils.clamp(this.pitchRad, -1.35, 1.35);
    } else {
      this.pitchRad = THREE.MathUtils.clamp(this.pitchRad, -1.2, 0.75);
    }
  }

  private handleKeyDown(e: KeyboardEvent): void {
    if (isEditableElementFocused()) return;

    if (e.code === 'KeyV' && !e.repeat) {
      const idx = MODE_ORDER.indexOf(this.mode);
      const next = MODE_ORDER[(idx + 1) % MODE_ORDER.length];
      this.setMode(next);
      return;
    }

    if (e.code === 'KeyE' && !e.repeat) {
      if (this.mode !== 'fly') {
        this.avatar.setLaughing(true);
      }
      return;
    }

    if (isMoveOrJumpCode(e.code) && this.avatar.isLaughing()) {
      this.avatar.setLaughing(false);
    }

    this.keys.add(e.code);

    if (
      this.mode !== 'orbit' &&
      (e.code === 'Space' ||
        e.code === 'ArrowUp' ||
        e.code === 'ArrowDown' ||
        e.code === 'ArrowLeft' ||
        e.code === 'ArrowRight')
    ) {
      e.preventDefault();
    }
  }

  private handleKeyUp(e: KeyboardEvent): void {
    if (e.code === 'KeyE') {
      this.avatar.setLaughing(false);
    }
    this.keys.delete(e.code);
  }

  private handlePointerDown(e: PointerEvent): void {
    if (this.mode === 'orbit') return;
    if (e.button !== 0 && e.button !== 2) return;
    this.dragging = true;
    this.activePointerId = e.pointerId;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
  }

  private handlePointerMove(e: PointerEvent): void {
    if (this.mode === 'orbit' || !this.dragging) return;
    if (this.activePointerId !== null && e.pointerId !== this.activePointerId) return;
    const dx = e.clientX - this.lastPointerX;
    const dy = e.clientY - this.lastPointerY;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
    this.applyLookDelta(dx, dy);
  }

  private handlePointerUp(e: PointerEvent): void {
    if (this.activePointerId !== null && e.pointerId !== this.activePointerId) return;
    this.dragging = false;
    this.activePointerId = null;
  }

  private handleMouseMoveLocked(e: MouseEvent): void {
    if (this.mode === 'orbit') return;
    if (document.pointerLockElement !== this.domElement) return;
    this.applyLookDelta(e.movementX, e.movementY);
  }

  private handleWheel(e: WheelEvent): void {
    if (this.mode !== 'third' && this.mode !== 'fly') return;
    e.preventDefault();
    const step = THREE.MathUtils.clamp(e.deltaY * 0.01, -2.5, 2.5);
    this.thirdDistTarget = THREE.MathUtils.clamp(
      this.thirdDistTarget + step,
      MIN_THIRD_DIST,
      MAX_THIRD_DIST,
    );
  }

  private handleContextMenu(e: MouseEvent): void {
    if (this.mode !== 'orbit') {
      e.preventDefault();
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    window.removeEventListener('keydown', this.onKeyDownBound);
    window.removeEventListener('keyup', this.onKeyUpBound);
    window.removeEventListener('blur', this.onBlurBound);
    document.removeEventListener('visibilitychange', this.onVisibilityChangeBound);
    this.domElement.removeEventListener('pointerdown', this.onPointerDownBound);
    window.removeEventListener('pointermove', this.onPointerMoveBound);
    window.removeEventListener('pointerup', this.onPointerUpBound);
    window.removeEventListener('pointercancel', this.onPointerUpBound);
    document.removeEventListener('mousemove', this.onMouseMoveLockBound);
    this.domElement.removeEventListener('wheel', this.onWheelBound);
    this.domElement.removeEventListener('contextmenu', this.onContextMenuBound);

    this.modeListeners.clear();
    this.scene.remove(this.avatar.root);
    this.avatar.dispose();
  }
}
