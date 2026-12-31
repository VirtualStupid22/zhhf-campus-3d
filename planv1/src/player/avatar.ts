import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { createAvatar, disposeAppearance } from './zh1z/characters.js';
import { laughLoop, prepareLaugh } from './zh1z/laugh-audio.js';

export type CharacterId = 'frog' | 'niulai';
export type OutfitStyle = '' | 'jacket' | 'polo';

export interface AvatarRideState {
  time: number;
  speed: number; // 0..1 归一化飞行速度
  pitch?: number;
  bank?: number;
}

export interface AvatarKickState {
  load: number;
  swing: number;
  brace: number;
}

export interface AvatarPoseInput {
  dt: number;
  horizontalSpeed: number;
  isRunning: boolean;
  isGrounded: boolean;
  verticalVelocity: number;
  landingSquash: number; // 0..1
  kick?: AvatarKickState | null;
  ride?: AvatarRideState | null;
}

export const AVATAR_COLORS: { name: string; hex: number; css: string }[] = [
  { name: '柠檬黄', hex: 0xffcf26, css: '#ffcf26' },
  { name: '奶牛橙', hex: 0xff813b, css: '#ff813b' },
  { name: '天青蓝', hex: 0x5cc8ff, css: '#5cc8ff' },
  { name: '抹茶绿', hex: 0x68c97a, css: '#68c97a' },
  { name: '樱花粉', hex: 0xff94b8, css: '#ff94b8' },
  { name: '紫罗兰', hex: 0xa78bfa, css: '#a78bfa' },
  { name: '云朵白', hex: 0xf1f5f9, css: '#f1f5f9' },
];

type Zh1zKit = '' | 'track' | 'polo';

function toZh1zKit(outfit: OutfitStyle): Zh1zKit {
  if (outfit === 'jacket') return 'track';
  return outfit;
}

/**
 * 玩家角色封装（奶蛙 / 牛来原版骨骼模型 + 华师附中定制校服 + 金穗扫帚 + 捧腹大笑/喊妈妈音效）。
 * 外部容器 `group`（以及兼容别名 `root`）正面朝 -Z，脚底精确落地 y = 0。
 */
export class PlayerAvatar {
  readonly group: THREE.Group;
  /** 兼容旧版 controller.ts 的容器引用（指向同一 group）。 */
  readonly root: THREE.Group;

  private readonly facingHolder: THREE.Group;
  private readonly zh1z: ReturnType<typeof createAvatar>;

  private characterId: CharacterId = 'frog';
  private colorHex = 0xffcf26;
  private hasCustomColor = false;
  private outfit: OutfitStyle = '';
  private night = false;

  private phase = 0;
  private pace = 0;
  private blinkTimer = 2.8;
  private blinkProgress = -1;

  private laughActive = false;
  private laughElapsed = 0;
  private laughTicket = 0;
  private laughSource: AudioBufferSourceNode | null = null;

  private broomShadowed = false;
  private laughShadowed = false;
  private disposed = false;

  // 可选外部 GLB 骨骼模型
  private glbRoot: THREE.Object3D | null = null;
  private mixer: THREE.AnimationMixer | null = null;
  private glbActions: {
    idle?: THREE.AnimationAction;
    walk?: THREE.AnimationAction;
    run?: THREE.AnimationAction;
  } = {};
  private activeAction: THREE.AnimationAction | null = null;

  constructor() {
    this.group = new THREE.Group();
    this.group.name = 'PlayerAvatar';
    this.root = this.group;

    // 原版奶蛙与牛来静止面向 +Z，旋转 180° 对齐本项目 -Z 前进方向
    this.facingHolder = new THREE.Group();
    this.facingHolder.name = 'PlayerAvatar_Facing';
    this.facingHolder.rotation.y = Math.PI;
    this.group.add(this.facingHolder);

    this.zh1z = createAvatar(false, 'frog');
    this.facingHolder.add(this.zh1z.root);

    this.applyAppearance();
    this.zh1z.light(this.night);
    this.enableShadows();
  }

  private enableShadows(): void {
    this.facingHolder.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
      }
    });
  }

  private applyAppearance(): void {
    this.zh1z.setAppearance(this.characterId, this.colorHex, toZh1zKit(this.outfit));
    this.enableShadows();
  }

  private stopLaughAudio(): void {
    const source = this.laughSource;
    this.laughSource = null;
    if (!source) return;
    source.onended = null;
    try {
      source.stop();
    } catch {
      // ignore if already stopped
    }
    try {
      source.disconnect();
    } catch {
      // ignore
    }
  }

  private startLaughAudio(): void {
    this.stopLaughAudio();
    const ticket = ++this.laughTicket;
    const character = this.characterId;
    void prepareLaugh()
      .then((bundle) => {
        if (this.disposed || !this.laughActive || ticket !== this.laughTicket) {
          return;
        }
        const source = laughLoop(bundle, character);
        source.loop = true;
        source.onended = () => {
          if (this.laughSource === source) {
            this.laughSource = null;
          }
          try {
            source.disconnect();
          } catch {
            // ignore
          }
        };
        source.connect(bundle.context.destination);
        source.start();
        this.laughSource = source;
      })
      .catch((err) => {
        if (ticket === this.laughTicket) {
          console.warn('角色音效未能播放', err instanceof Error ? err.message : err);
        }
      });
  }

  setCharacter(id: CharacterId): void {
    if (this.characterId === id) return;
    this.characterId = id;
    if (!this.hasCustomColor) {
      this.colorHex = id === 'niulai' ? 0xff813b : 0xffcf26;
    }
    this.broomShadowed = false;
    this.laughShadowed = false;
    this.applyAppearance();
    this.zh1z.light(this.night);
    if (this.laughActive) {
      this.laughElapsed = 0;
      this.startLaughAudio();
    }
  }

  setColor(hex: number): void {
    this.colorHex = hex;
    this.hasCustomColor = true;
    this.applyAppearance();
  }

  setOutfit(outfit: OutfitStyle): void {
    if (this.outfit === outfit) return;
    this.outfit = outfit;
    this.applyAppearance();
  }

  getAppearance(): { character: CharacterId; color: number; outfit: OutfitStyle } {
    return {
      character: this.characterId,
      color: this.colorHex,
      outfit: this.outfit,
    };
  }

  setNightMode(night: boolean): void {
    if (this.night === night) return;
    this.night = night;
    this.zh1z.light(night);
  }

  setLaughing(active: boolean): void {
    if (this.laughActive === active) return;
    this.laughActive = active;
    this.laughElapsed = 0;
    if (active) {
      this.startLaughAudio();
    } else {
      this.laughTicket++;
      this.stopLaughAudio();
    }
  }

  isLaughing(): boolean {
    return this.laughActive;
  }

  setVisible(visible: boolean): void {
    this.group.visible = visible;
  }

  updatePose(input: AvatarPoseInput): void {
    const safeDt = Math.min(Math.max(input.dt, 0), 0.1);
    const { horizontalSpeed, isRunning, isGrounded, verticalVelocity, landingSquash } = input;
    const kick = input.kick ?? null;
    const ride = input.ride ?? null;

    // 外部 GLB 骨骼动画优先
    if (this.mixer) {
      this.mixer.update(safeDt);
      const target =
        horizontalSpeed < 0.25
          ? this.glbActions.idle
          : isRunning && this.glbActions.run
            ? this.glbActions.run
            : this.glbActions.walk ?? this.glbActions.idle;
      if (target && target !== this.activeAction) {
        target.reset().fadeIn(0.18).play();
        if (this.activeAction) {
          this.activeAction.fadeOut(0.18);
        }
        this.activeAction = target;
      }
      return;
    }

    const moving = horizontalSpeed > 0.08 && !ride;
    this.phase += Math.min(horizontalSpeed * safeDt * 5.85, safeDt * 19);
    const paceLerp = 1 - Math.exp(-safeDt * 22);
    this.pace = THREE.MathUtils.lerp(this.pace, moving ? 1 : 0, paceLerp);
    if (!moving && this.pace < 0.03) {
      this.pace = 0;
    }

    const run = isRunning
      ? THREE.MathUtils.clamp(Math.max(0.65, (horizontalSpeed - 3) / 4), 0, 1)
      : THREE.MathUtils.clamp((horizontalSpeed - 3) / 4, 0, 1);

    // 自然眨眼
    let blink = 0;
    if (this.blinkProgress >= 0) {
      this.blinkProgress += safeDt / 0.16;
      if (this.blinkProgress >= 1) {
        this.blinkProgress = -1;
        this.blinkTimer = 3.1 + Math.random() * 2.2;
      } else {
        blink = Math.sin(this.blinkProgress * Math.PI);
      }
    } else {
      this.blinkTimer -= safeDt;
      if (this.blinkTimer <= 0) {
        this.blinkProgress = 0;
      }
    }

    if (this.laughActive && !ride) {
      this.laughElapsed += safeDt;
    }
    const laughTime = this.laughActive && !ride ? this.laughElapsed : -1;

    const rideArg = ride
      ? {
          time: ride.time,
          speed: THREE.MathUtils.clamp(ride.speed, 0, 1),
          pitch: ride.pitch ?? 0,
          bank: ride.bank ?? 0,
        }
      : null;

    this.zh1z.pose(
      this.phase,
      laughTime >= 0 ? 0 : this.pace,
      run,
      !isGrounded && !ride,
      verticalVelocity,
      THREE.MathUtils.clamp(landingSquash, 0, 1),
      blink,
      laughTime,
      kick,
      rideArg,
    );

    if (rideArg && !this.broomShadowed) {
      this.broomShadowed = true;
      this.enableShadows();
    }
    if (laughTime >= 0 && !this.laughShadowed) {
      this.laughShadowed = true;
      this.enableShadows();
    }
  }

  /**
   * 兼容旧版调用接口，内部转发给 updatePose。
   */
  updateAnimation(
    dt: number,
    horizontalSpeed: number,
    isGrounded: boolean,
    isRunning: boolean,
  ): void {
    this.updatePose({
      dt,
      horizontalSpeed,
      isRunning,
      isGrounded,
      verticalVelocity: 0,
      landingSquash: 0,
    });
  }

  /**
   * 预留外部 .glb 骨骼模型替换接口；加载失败时静默保留原版程序化角色。
   */
  async loadGlbModel(url: string, scale = 1, yOffset = 0): Promise<boolean> {
    const loader = new GLTFLoader();
    try {
      const gltf = await loader.loadAsync(url);
      if (this.disposed) {
        return false;
      }

      this.clearGlbModel();

      const model = gltf.scene;
      model.scale.setScalar(scale);
      model.position.set(0, yOffset, 0);
      model.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const mesh = obj as THREE.Mesh;
          mesh.castShadow = true;
          mesh.receiveShadow = true;
        }
      });

      this.glbRoot = model;
      this.group.add(model);
      this.facingHolder.visible = false;

      if (gltf.animations && gltf.animations.length > 0) {
        const mixer = new THREE.AnimationMixer(model);
        this.mixer = mixer;
        this.glbActions = {};

        for (const clip of gltf.animations) {
          const lower = clip.name.toLowerCase();
          const action = mixer.clipAction(clip);
          if (!this.glbActions.idle && lower.includes('idle')) {
            this.glbActions.idle = action;
          } else if (
            !this.glbActions.run &&
            (lower.includes('run') || lower.includes('sprint'))
          ) {
            this.glbActions.run = action;
          } else if (!this.glbActions.walk && lower.includes('walk')) {
            this.glbActions.walk = action;
          }
        }

        if (!this.glbActions.idle) {
          this.glbActions.idle = mixer.clipAction(gltf.animations[0]);
        }
        this.activeAction = this.glbActions.idle;
        this.activeAction.play();
      }

      return true;
    } catch {
      return false;
    }
  }

  private clearGlbModel(): void {
    if (this.mixer) {
      this.mixer.stopAllAction();
      this.mixer = null;
    }
    this.glbActions = {};
    this.activeAction = null;

    if (this.glbRoot) {
      this.group.remove(this.glbRoot);
      this.glbRoot.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const mesh = obj as THREE.Mesh;
          mesh.geometry?.dispose();
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          for (const mat of mats) {
            mat?.dispose();
          }
        }
      });
      this.glbRoot = null;
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.laughActive = false;
    this.laughTicket++;
    this.stopLaughAudio();
    this.clearGlbModel();
    this.facingHolder.remove(this.zh1z.root);
    disposeAppearance(this.zh1z.root);
  }
}
