import * as THREE from 'three';
import type { CampusScene } from './scene';

export type DayTimePreset = 'morning' | 'noon' | 'sunset' | 'night';

export interface EnvironmentOptions {
  onNightModeChange?: (isNight: boolean) => void;
}

const PRESET_HOURS: Record<DayTimePreset, number> = {
  morning: 7.2,
  noon: 12.5,
  sunset: 17.8,
  night: 21.5,
};

interface SkyKeyframe {
  hour: number;
  skyTop: string;
  skyMid: string;
  skyLow: string;
  skyHorizon: string;
  fogColor: string;
  fogDensity: number;
  exposure: number;
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
  sunColor: string;
  sunIntensity: number;
  fillColor: string;
  fillIntensity: number;
  starAlpha: number;
}

const SKY_KEYFRAMES: SkyKeyframe[] = [
  {
    hour: 0.0,
    skyTop: '#071226',
    skyMid: '#0e1f3d',
    skyLow: '#183058',
    skyHorizon: '#203a62',
    fogColor: '#132440',
    fogDensity: 0.00095,
    exposure: 0.88,
    hemiSky: '#3b5885',
    hemiGround: '#1f2933',
    hemiIntensity: 0.62,
    sunColor: '#a8c6f2',
    sunIntensity: 0.65,
    fillColor: '#486898',
    fillIntensity: 0.34,
    starAlpha: 0.92,
  },
  {
    hour: 5.2,
    skyTop: '#0d1a36',
    skyMid: '#1d2d52',
    skyLow: '#3b3c64',
    skyHorizon: '#68506c',
    fogColor: '#363b5c',
    fogDensity: 0.0009,
    exposure: 0.9,
    hemiSky: '#586d98',
    hemiGround: '#2f323a',
    hemiIntensity: 0.68,
    sunColor: '#c4b8d8',
    sunIntensity: 0.55,
    fillColor: '#6676a0',
    fillIntensity: 0.32,
    starAlpha: 0.65,
  },
  {
    hour: 6.2,
    skyTop: '#3e6298',
    skyMid: '#7d8db8',
    skyLow: '#e0a99d',
    skyHorizon: '#ffd2b2',
    fogColor: '#e2c5be',
    fogDensity: 0.00084,
    exposure: 0.98,
    hemiSky: '#ffd9cc',
    hemiGround: '#7a7568',
    hemiIntensity: 0.86,
    sunColor: '#ffbe8d',
    sunIntensity: 1.05,
    fillColor: '#9db7e0',
    fillIntensity: 0.38,
    starAlpha: 0.12,
  },
  {
    hour: 7.2,
    skyTop: '#5fa0e3',
    skyMid: '#9fcaf2',
    skyLow: '#f2ccb8',
    skyHorizon: '#ffe4cf',
    fogColor: '#e8dcd4',
    fogDensity: 0.00078,
    exposure: 1.02,
    hemiSky: '#f4e6de',
    hemiGround: '#9c9e8a',
    hemiIntensity: 1.02,
    sunColor: '#ffd4a6',
    sunIntensity: 1.55,
    fillColor: '#b8d4f4',
    fillIntensity: 0.42,
    starAlpha: 0.0,
  },
  {
    hour: 9.8,
    skyTop: '#6cb2f2',
    skyMid: '#abd4fb',
    skyLow: '#d7ebff',
    skyHorizon: '#edf6fc',
    fogColor: '#d0e7fd',
    fogDensity: 0.00072,
    exposure: 1.04,
    hemiSky: '#e4f2ff',
    hemiGround: '#a8ba9b',
    hemiIntensity: 1.12,
    sunColor: '#fff6e6',
    sunIntensity: 1.85,
    fillColor: '#bddfff',
    fillIntensity: 0.45,
    starAlpha: 0.0,
  },
  {
    hour: 12.5,
    skyTop: '#7cbdf7',
    skyMid: '#b8ddff',
    skyLow: '#dceeff',
    skyHorizon: '#eef6fb',
    fogColor: '#cfe8ff',
    fogDensity: 0.00072,
    exposure: 1.05,
    hemiSky: '#e6f3ff',
    hemiGround: '#a8ba9b',
    hemiIntensity: 1.15,
    sunColor: '#fff8eb',
    sunIntensity: 1.9,
    fillColor: '#bddfff',
    fillIntensity: 0.45,
    starAlpha: 0.0,
  },
  {
    hour: 15.8,
    skyTop: '#68acec',
    skyMid: '#a7d0f6',
    skyLow: '#e3ecfa',
    skyHorizon: '#f5efe6',
    fogColor: '#dce6ef',
    fogDensity: 0.00075,
    exposure: 1.03,
    hemiSky: '#e9eff8',
    hemiGround: '#a3a890',
    hemiIntensity: 1.08,
    sunColor: '#ffe9cb',
    sunIntensity: 1.72,
    fillColor: '#b9d4ee',
    fillIntensity: 0.42,
    starAlpha: 0.0,
  },
  {
    hour: 17.8,
    skyTop: '#3e5e96',
    skyMid: '#947aa2',
    skyLow: '#e68c64',
    skyHorizon: '#ffc076',
    fogColor: '#dba58a',
    fogDensity: 0.00084,
    exposure: 0.99,
    hemiSky: '#ffd0b0',
    hemiGround: '#7a685c',
    hemiIntensity: 0.92,
    sunColor: '#ff9b5c',
    sunIntensity: 1.48,
    fillColor: '#98a6d4',
    fillIntensity: 0.4,
    starAlpha: 0.0,
  },
  {
    hour: 18.8,
    skyTop: '#1c2d57',
    skyMid: '#434674',
    skyLow: '#8e5768',
    skyHorizon: '#c97e68',
    fogColor: '#4c4662',
    fogDensity: 0.0009,
    exposure: 0.91,
    hemiSky: '#68719c',
    hemiGround: '#32303b',
    hemiIntensity: 0.72,
    sunColor: '#d9a49c',
    sunIntensity: 0.68,
    fillColor: '#566898',
    fillIntensity: 0.36,
    starAlpha: 0.28,
  },
  {
    hour: 20.0,
    skyTop: '#0a162e',
    skyMid: '#122446',
    skyLow: '#1c345c',
    skyHorizon: '#24406a',
    fogColor: '#162846',
    fogDensity: 0.00095,
    exposure: 0.88,
    hemiSky: '#3d5b8a',
    hemiGround: '#202b36',
    hemiIntensity: 0.62,
    sunColor: '#a8c6f2',
    sunIntensity: 0.65,
    fillColor: '#486898',
    fillIntensity: 0.34,
    starAlpha: 0.88,
  },
  {
    hour: 24.0,
    skyTop: '#071226',
    skyMid: '#0e1f3d',
    skyLow: '#183058',
    skyHorizon: '#203a62',
    fogColor: '#132440',
    fogDensity: 0.00095,
    exposure: 0.88,
    hemiSky: '#3b5885',
    hemiGround: '#1f2933',
    hemiIntensity: 0.62,
    sunColor: '#a8c6f2',
    sunIntensity: 0.65,
    fillColor: '#486898',
    fillIntensity: 0.34,
    starAlpha: 0.92,
  },
];

interface StarPoint {
  x: number;
  y: number;
  r: number;
  alpha: number;
}

function createStarField(width: number, height: number, count: number): StarPoint[] {
  const stars: StarPoint[] = [];
  let seed = 133791;
  const rand = (): number => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < count; i++) {
    const yNorm = Math.pow(rand(), 1.35) * 0.62;
    stars.push({
      x: rand() * width,
      y: yNorm * height,
      r: 0.55 + rand() * 1.15,
      alpha: 0.35 + rand() * 0.65,
    });
  }
  return stars;
}

function normalizeHour(hour: number): number {
  if (!Number.isFinite(hour)) return 12.5;
  const mod = hour % 24;
  return mod < 0 ? mod + 24 : mod;
}

function isNightHour(hour: number): boolean {
  return hour < 6.2 || hour >= 18.6;
}

export class EnvironmentController {
  private readonly campusScene: CampusScene;
  private readonly onNightModeChange?: (isNight: boolean) => void;

  private readonly sunLight: THREE.DirectionalLight | null;
  private readonly fillLight: THREE.DirectionalLight | null;
  private readonly hemiLight: THREE.HemisphereLight | null;
  private readonly sunTarget = new THREE.Vector3(-10, 0, 45);

  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly skyTexture: THREE.CanvasTexture;
  private readonly stars: StarPoint[];

  private readonly colorA = new THREE.Color();
  private readonly colorB = new THREE.Color();
  private readonly colorOut = new THREE.Color();

  private currentHour = 12.5;
  private nightState = false;
  private disposed = false;

  constructor(campusScene: CampusScene, options: EnvironmentOptions = {}) {
    this.campusScene = campusScene;
    this.onNightModeChange = options.onNightModeChange;

    let sun: THREE.DirectionalLight | null = null;
    let fill: THREE.DirectionalLight | null = null;
    let hemi: THREE.HemisphereLight | null = null;

    for (const child of campusScene.scene.children) {
      if (child instanceof THREE.DirectionalLight) {
        if (child.castShadow) {
          sun = child;
        } else if (!fill) {
          fill = child;
        }
      } else if (child instanceof THREE.HemisphereLight && !hemi) {
        hemi = child;
      }
    }

    this.sunLight = sun;
    this.fillLight = fill;
    this.hemiLight = hemi;
    if (this.sunLight) {
      this.sunTarget.copy(this.sunLight.target.position);
    }

    this.canvas = document.createElement('canvas');
    this.canvas.width = 64;
    this.canvas.height = 512;
    this.ctx = this.canvas.getContext('2d')!;
    this.stars = createStarField(this.canvas.width, this.canvas.height, 96);

    this.skyTexture = new THREE.CanvasTexture(this.canvas);
    this.skyTexture.colorSpace = THREE.SRGBColorSpace;
    this.campusScene.scene.background = this.skyTexture;

    this.setHour(12.5);
  }

  getHour(): number {
    return this.currentHour;
  }

  isNight(): boolean {
    return this.nightState;
  }

  setPreset(preset: DayTimePreset): void {
    this.setHour(PRESET_HOURS[preset]);
  }

  setHour(hour: number): void {
    if (this.disposed) return;

    const h = normalizeHour(hour);
    this.currentHour = h;

    // 查找插值关键帧
    let prev = SKY_KEYFRAMES[0];
    let next = SKY_KEYFRAMES[SKY_KEYFRAMES.length - 1];
    for (let i = 0; i < SKY_KEYFRAMES.length - 1; i++) {
      const a = SKY_KEYFRAMES[i];
      const b = SKY_KEYFRAMES[i + 1];
      if (h >= a.hour && h <= b.hour) {
        prev = a;
        next = b;
        break;
      }
    }
    const span = next.hour - prev.hour;
    const t = span > 1e-5 ? THREE.MathUtils.clamp((h - prev.hour) / span, 0, 1) : 0;

    // 1) 天空渐变纹理（夜晚带柔和星点）
    const skyTop = this.lerpHex(prev.skyTop, next.skyTop, t);
    const skyMid = this.lerpHex(prev.skyMid, next.skyMid, t);
    const skyLow = this.lerpHex(prev.skyLow, next.skyLow, t);
    const skyHorizon = this.lerpHex(prev.skyHorizon, next.skyHorizon, t);
    const starAlpha = THREE.MathUtils.lerp(prev.starAlpha, next.starAlpha, t);

    this.paintSky(skyTop, skyMid, skyLow, skyHorizon, starAlpha);

    // 2) 雾效与曝光
    const fogColor = this.lerpColor(prev.fogColor, next.fogColor, t);
    const fogDensity = THREE.MathUtils.lerp(prev.fogDensity, next.fogDensity, t);
    const fog = this.campusScene.scene.fog;
    if (fog instanceof THREE.FogExp2) {
      fog.color.copy(fogColor);
      fog.density = fogDensity;
    } else if (fog instanceof THREE.Fog) {
      fog.color.copy(fogColor);
    } else {
      this.campusScene.scene.fog = new THREE.FogExp2(fogColor.getHex(), fogDensity);
    }

    this.campusScene.renderer.toneMappingExposure = THREE.MathUtils.lerp(
      prev.exposure,
      next.exposure,
      t,
    );

    // 3) 太阳 / 月光方位与仰角
    this.updateSunPosition(h);

    if (this.hemiLight) {
      this.hemiLight.color.copy(this.lerpColor(prev.hemiSky, next.hemiSky, t));
      this.hemiLight.groundColor.copy(this.lerpColor(prev.hemiGround, next.hemiGround, t));
      this.hemiLight.intensity = THREE.MathUtils.lerp(
        prev.hemiIntensity,
        next.hemiIntensity,
        t,
      );
    }

    if (this.sunLight) {
      this.sunLight.color.copy(this.lerpColor(prev.sunColor, next.sunColor, t));
      this.sunLight.intensity = THREE.MathUtils.lerp(prev.sunIntensity, next.sunIntensity, t);
    }

    if (this.fillLight) {
      this.fillLight.color.copy(this.lerpColor(prev.fillColor, next.fillColor, t));
      this.fillLight.intensity = THREE.MathUtils.lerp(
        prev.fillIntensity,
        next.fillIntensity,
        t,
      );
    }

    // 4) 仅在昼夜状态切换时触发回调
    const nextNight = isNightHour(h);
    if (nextNight !== this.nightState) {
      this.nightState = nextNight;
      this.onNightModeChange?.(nextNight);
    }
  }

  private updateSunPosition(hour: number): void {
    if (!this.sunLight) return;

    const radius = 500;
    let dx = 0;
    let dy = 340;
    let dz = 270;

    if (hour >= 5.8 && hour <= 18.8) {
      // 白天：沿东南 (+X,+Z) → 正南 (+Z) → 西南 (-X,+Z) 弧线移动
      const p = THREE.MathUtils.clamp((hour - 5.8) / 13.0, 0, 1);
      const angle = THREE.MathUtils.lerp(-Math.PI * 0.42, Math.PI * 0.42, p);
      const elev = Math.sin(p * Math.PI) * 1.02 + 0.14;
      const horiz = Math.cos(elev) * radius;

      dx = -Math.sin(angle) * horiz;
      dz = Math.cos(angle) * horiz * 0.85;
      dy = Math.sin(elev) * radius;
    } else {
      // 夜晚：柔和月光从高空斜照，阴影对比度温和
      const nightProgress = hour > 18.8 ? (hour - 18.8) / 11.0 : (hour + 5.2) / 11.0;
      const angle = THREE.MathUtils.lerp(-0.55, 0.55, THREE.MathUtils.clamp(nightProgress, 0, 1));
      const elev = 1.08;
      const horiz = Math.cos(elev) * radius;

      dx = Math.sin(angle) * horiz;
      dz = Math.cos(angle) * horiz * 0.72;
      dy = Math.sin(elev) * radius;
    }

    this.sunLight.position.set(
      this.sunTarget.x + dx,
      this.sunTarget.y + dy,
      this.sunTarget.z + dz,
    );
    this.sunLight.target.position.copy(this.sunTarget);
    this.sunLight.target.updateMatrixWorld();

    if (this.fillLight) {
      this.fillLight.position.set(
        this.sunTarget.x - dx * 0.55,
        160,
        this.sunTarget.z - dz * 0.55,
      );
    }
  }

  private paintSky(
    top: string,
    mid: string,
    low: string,
    horizon: string,
    starAlpha: number,
  ): void {
    const { width, height } = this.canvas;
    const grad = this.ctx.createLinearGradient(0, 0, 0, height);
    grad.addColorStop(0.0, top);
    grad.addColorStop(0.45, mid);
    grad.addColorStop(0.75, low);
    grad.addColorStop(1.0, horizon);
    this.ctx.fillStyle = grad;
    this.ctx.fillRect(0, 0, width, height);

    if (starAlpha > 0.01) {
      for (const s of this.stars) {
        this.ctx.fillStyle = `rgba(235, 244, 255, ${(s.alpha * starAlpha).toFixed(3)})`;
        this.ctx.beginPath();
        this.ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
        this.ctx.fill();
      }
    }

    this.skyTexture.needsUpdate = true;
  }

  private lerpColor(hexA: string, hexB: string, t: number): THREE.Color {
    this.colorA.set(hexA);
    this.colorB.set(hexB);
    this.colorOut.lerpColors(this.colorA, this.colorB, t);
    return this.colorOut;
  }

  private lerpHex(hexA: string, hexB: string, t: number): string {
    return `#${this.lerpColor(hexA, hexB, t).getHexString()}`;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.skyTexture.dispose();
  }
}
