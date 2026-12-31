import * as THREE from 'three';
import type { CampusBuilding, CampusData } from '../config/campus';

export interface BuildingFacadeOverride {
  wallColor?: string;
  roofColor?: string;
  textureUrl?: string;
}

export interface CampusBuildingsOptions {
  facadeOverrides?: Record<string, BuildingFacadeOverride>;
}

export interface CampusBuildingsResult {
  group: THREE.Group;
  buildingGroups: Map<string, THREE.Group>;
  pickables: THREE.Object3D[];
  setNightMode: (isNight: boolean) => void;
  setFloorFilter: (buildingId: string, maxFloor: number, showRoof: boolean) => void;
  resetAllFloors: () => void;
  highlightBuilding: (buildingId: string | null) => void;
  dispose: () => void;
}

interface FacadePalette {
  wall: string;
  band: string;
  window: string;
  windowHighlight: string;
  frame: string;
  brickTint?: string;
  style: 'teaching' | 'dorm' | 'library' | 'dining' | 'glass' | 'gate' | 'solid' | 'other';
  bayWidth: number; // 每组立面贴图对应的横向米数
  roofColor: string;
}

const CATEGORY_PALETTES: Record<CampusBuilding['category'], FacadePalette> = {
  teaching: {
    wall: '#c6654e',
    band: '#f0e6d8',
    window: '#35536e',
    windowHighlight: '#7ba7c9',
    frame: '#ebe2d5',
    brickTint: 'rgba(130, 52, 36, 0.18)',
    style: 'teaching',
    bayWidth: 4.4,
    roofColor: '#9e5347',
  },
  dorm: {
    wall: '#d88c72',
    band: '#f2e8dc',
    window: '#3c5a74',
    windowHighlight: '#85afc9',
    frame: '#f4eee6',
    brickTint: 'rgba(155, 76, 56, 0.12)',
    style: 'dorm',
    bayWidth: 4.2,
    roofColor: '#a66253',
  },
  library: {
    wall: '#e6dccb',
    band: '#f3ede2',
    window: '#466a87',
    windowHighlight: '#8cb6d6',
    frame: '#dfd3be',
    style: 'library',
    bayWidth: 4.0,
    roofColor: '#b5ada0',
  },
  dining: {
    wall: '#eee1c5',
    band: '#f7f1e3',
    window: '#4d738d',
    windowHighlight: '#90bcd6',
    frame: '#e5d6b7',
    style: 'dining',
    bayWidth: 5.0,
    roofColor: '#769c65',
  },
  sports: {
    wall: '#a84b3a',
    band: '#dcd6cc',
    window: '#2a3e50',
    windowHighlight: '#5b768e',
    frame: '#23282e',
    style: 'glass',
    bayWidth: 6.4,
    roofColor: '#69727c',
  },
  admin: {
    wall: '#a64837',
    band: '#2d333a',
    window: '#253545',
    windowHighlight: '#58748f',
    frame: '#3d454e',
    style: 'glass',
    bayWidth: 5.2,
    roofColor: '#8e4539',
  },
  gate: {
    wall: '#b85743',
    band: '#ece3d4',
    window: '#3b4e5e',
    windowHighlight: '#7a9ab2',
    frame: '#f0e7d8',
    brickTint: 'rgba(110, 42, 30, 0.2)',
    style: 'gate',
    bayWidth: 4.8,
    roofColor: '#8c4539',
  },
  corridor: {
    wall: '#e6e2d9',
    band: '#e6e2d9',
    window: '#e6e2d9',
    windowHighlight: '#e6e2d9',
    frame: '#e6e2d9',
    style: 'solid',
    bayWidth: 4.0,
    roofColor: '#cbc6bb',
  },
  bridge: {
    wall: '#e1e4e6',
    band: '#e1e4e6',
    window: '#e1e4e6',
    windowHighlight: '#e1e4e6',
    frame: '#e1e4e6',
    style: 'solid',
    bayWidth: 4.0,
    roofColor: '#bfc6cc',
  },
  other: {
    wall: '#d6dbe0',
    band: '#eaedf0',
    window: '#52687c',
    windowHighlight: '#8da8bf',
    frame: '#e0e4e8',
    style: 'other',
    bayWidth: 4.5,
    roofColor: '#a2aab2',
  },
};

const ROOF_HEIGHT = 0.35;

interface OrientedBox2D {
  cx: number;
  cy: number;
  length: number; // 沿长边方向（u 轴）
  depth: number; // 垂直长边方向（v 轴）
  yaw: number; // Three.js rotation.y，使局部 +X 对齐长边 (ux, 0, -uy)
  ux: number;
  uy: number;
  vx: number;
  vy: number;
  minU: number;
  maxU: number;
  minV: number;
  maxV: number;
}

/**
 * 清理闭合轮廓：去掉首尾重复点与相邻重合点
 */
function cleanFootprint(points: [number, number][]): [number, number][] {
  const result: [number, number][] = [];
  for (const pt of points) {
    const prev = result[result.length - 1];
    if (!prev || Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) > 1e-4) {
      result.push(pt);
    }
  }
  while (
    result.length > 2 &&
    Math.hypot(
      result[0][0] - result[result.length - 1][0],
      result[0][1] - result[result.length - 1][1],
    ) < 1e-4
  ) {
    result.pop();
  }
  return result;
}

/**
 * 基于最长边计算数据坐标系 [x东, y北] 下的定向包围盒 (OBB)
 */
function computeOrientedBox(points: [number, number][]): OrientedBox2D {
  const clean = cleanFootprint(points);
  let bestLen = -1;
  let ux = 1;
  let uy = 0;

  for (let i = 0; i < clean.length; i++) {
    const a = clean[i];
    const b = clean[(i + 1) % clean.length];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy);
    if (len > bestLen) {
      bestLen = len;
      ux = dx / len;
      uy = dy / len;
    }
  }

  // 保证主轴 u 大致朝东，这样垂直轴 v = (-uy, ux) 大致朝北（Three.js -Z）
  if (ux < 0 || (Math.abs(ux) < 1e-6 && uy < 0)) {
    ux = -ux;
    uy = -uy;
  }
  const vx = -uy;
  const vy = ux;

  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;
  for (const [px, py] of clean) {
    const u = px * ux + py * uy;
    const v = px * vx + py * vy;
    if (u < minU) minU = u;
    if (u > maxU) maxU = u;
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }

  const cu = (minU + maxU) * 0.5;
  const cv = (minV + maxV) * 0.5;
  const cx = cu * ux + cv * vx;
  const cy = cu * uy + cv * vy;

  return {
    cx,
    cy,
    length: Math.max(0.1, maxU - minU),
    depth: Math.max(0.1, maxV - minV),
    yaw: Math.atan2(uy, ux),
    ux,
    uy,
    vx,
    vy,
    minU,
    maxU,
    minV,
    maxV,
  };
}

function createShapeFromFootprint(points: [number, number][]): THREE.Shape | null {
  const clean = cleanFootprint(points);
  if (clean.length < 3) return null;
  const shape = new THREE.Shape();
  shape.moveTo(clean[0][0], clean[0][1]);
  for (let i = 1; i < clean.length; i++) {
    shape.lineTo(clean[i][0], clean[i][1]);
  }
  shape.closePath();
  return shape;
}

/**
 * 确定性伪随机数（用于夜间窗户 ~55% 随机点亮，保证刷新一致）
 */
function createSeededRandom(seedInit: number): () => number {
  let seed = seedInit >>> 0;
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * 程序化绘制单层立面 Canvas 纹理及对应夜景自发光贴图（0 额外 Draw Call）
 * U 按 bayWidth 平铺，V 精确对应 0..1 单层高
 */
function createFacadeTextures(
  palette: FacadePalette,
  seedKey: string = palette.style,
): { map: THREE.CanvasTexture; emissiveMap: THREE.CanvasTexture } {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  const emCanvas = document.createElement('canvas');
  emCanvas.width = size;
  emCanvas.height = size;
  const emCtx = emCanvas.getContext('2d')!;
  emCtx.fillStyle = '#000000';
  emCtx.fillRect(0, 0, size, size);

  const rand = createSeededRandom(hashString(`${seedKey}:${palette.wall}`));

  const paintLitPane = (x: number, y: number, w: number, h: number) => {
    if (rand() > 0.55) return;
    const warm = rand() > 0.45 ? '#ffd584' : '#ffbe66';
    emCtx.globalAlpha = 0.72 + rand() * 0.28;
    emCtx.fillStyle = warm;
    emCtx.fillRect(x + 2, y + 2, Math.max(2, w - 4), Math.max(2, h - 4));
    emCtx.globalAlpha = 1;
  };

  ctx.fillStyle = palette.wall;
  ctx.fillRect(0, 0, size, size);

  if (palette.style === 'solid') {
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const emTex = new THREE.CanvasTexture(emCanvas);
    emTex.colorSpace = THREE.SRGBColorSpace;
    return { map: tex, emissiveMap: emTex };
  }

  if (palette.brickTint) {
    ctx.fillStyle = palette.brickTint;
    for (let y = 0; y < size; y += 16) {
      ctx.fillRect(0, y, size, 2);
      const offset = (y / 16) % 2 === 0 ? 0 : 16;
      for (let x = offset; x < size; x += 32) {
        ctx.fillRect(x, y, 2, 16);
      }
    }
  }

  const bottomBandH = Math.round(size * 0.14);
  const topBandH = Math.round(size * 0.08);
  ctx.fillStyle = palette.band;
  ctx.fillRect(0, size - bottomBandH, size, bottomBandH);
  ctx.fillRect(0, 0, size, topBandH);

  ctx.fillStyle = 'rgba(30, 41, 59, 0.14)';
  ctx.fillRect(0, size - bottomBandH, size, 3);
  ctx.fillRect(0, topBandH, size, 2);

  const drawWindow = (x: number, y: number, w: number, h: number, cols = 2) => {
    ctx.fillStyle = palette.frame;
    ctx.fillRect(x - 4, y - 4, w + 8, h + 8);
    ctx.fillStyle = palette.window;
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = palette.windowHighlight;
    ctx.globalAlpha = 0.35;
    ctx.beginPath();
    ctx.moveTo(x + w * 0.15, y);
    ctx.lineTo(x + w * 0.42, y);
    ctx.lineTo(x + w * 0.12, y + h);
    ctx.lineTo(x, y + h);
    ctx.closePath();
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.fillStyle = palette.frame;
    const paneW = w / cols;
    for (let i = 0; i < cols; i++) {
      paintLitPane(x + i * paneW, y, paneW, h);
      if (i > 0) {
        ctx.fillRect(x + paneW * i - 2, y, 4, h);
      }
    }
    ctx.fillStyle = palette.band;
    ctx.fillRect(x - 6, y + h + 2, w + 12, 6);
  };

  switch (palette.style) {
    case 'teaching': {
      drawWindow(24, 58, 92, 114, 2);
      drawWindow(144, 58, 88, 114, 2);
      break;
    }
    case 'dorm': {
      const drawBalcony = (x: number, w: number) => {
        ctx.fillStyle = 'rgba(40, 32, 30, 0.16)';
        ctx.fillRect(x, 52, w, 134);
        drawWindow(x + 10, 62, w - 20, 86, 2);
        ctx.fillStyle = palette.band;
        ctx.fillRect(x - 2, 148, w + 4, 34);
        ctx.fillStyle = 'rgba(30, 41, 59, 0.22)';
        ctx.fillRect(x - 2, 146, w + 4, 4);
      };
      drawBalcony(22, 94);
      drawBalcony(140, 94);
      break;
    }
    case 'library': {
      ctx.fillStyle = palette.window;
      ctx.fillRect(16, 42, size - 32, 152);
      ctx.fillStyle = palette.windowHighlight;
      ctx.globalAlpha = 0.28;
      ctx.fillRect(28, 42, 34, 152);
      ctx.fillRect(142, 42, 26, 152);
      ctx.globalAlpha = 1;
      for (let x = 16; x < size - 16; x += 28) {
        const w = Math.min(28, size - 16 - x);
        if (w > 6) {
          paintLitPane(x + 3, 44, w - 6, 148);
        }
      }
      ctx.fillStyle = palette.frame;
      for (let x = 16; x <= size - 16; x += 28) {
        ctx.fillRect(x - 3, 38, 6, 160);
      }
      break;
    }
    case 'dining': {
      drawWindow(18, 56, size - 36, 118, 4);
      break;
    }
    case 'glass': {
      ctx.fillStyle = palette.window;
      ctx.fillRect(0, 44, size, 146);
      ctx.fillStyle = palette.windowHighlight;
      ctx.globalAlpha = 0.3;
      ctx.beginPath();
      ctx.moveTo(30, 44);
      ctx.lineTo(95, 44);
      ctx.lineTo(40, 190);
      ctx.lineTo(0, 190);
      ctx.closePath();
      ctx.fill();
      ctx.globalAlpha = 1;
      for (let x = 0; x < size; x += 64) {
        paintLitPane(x + 3, 46, 58, 66);
        paintLitPane(x + 3, 120, 58, 68);
      }
      ctx.fillStyle = palette.frame;
      for (let x = 0; x < size; x += 64) {
        ctx.fillRect(x, 42, 5, 150);
      }
      ctx.fillRect(0, 114, size, 4);
      break;
    }
    case 'gate': {
      ctx.fillStyle = palette.band;
      ctx.fillRect(0, 0, 26, size);
      ctx.fillRect(size - 26, 0, 26, size);
      drawWindow(56, 62, 144, 112, 3);
      break;
    }
    default: {
      drawWindow(36, 62, 184, 108, 3);
      break;
    }
  }

  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.ClampToEdgeWrapping;
  map.anisotropy = 4;
  map.needsUpdate = true;

  const emissiveMap = new THREE.CanvasTexture(emCanvas);
  emissiveMap.colorSpace = THREE.SRGBColorSpace;
  emissiveMap.wrapS = THREE.RepeatWrapping;
  emissiveMap.wrapT = THREE.ClampToEdgeWrapping;
  emissiveMap.anisotropy = 4;
  emissiveMap.needsUpdate = true;

  return { map, emissiveMap };
}

/**
 * 归一化砖纹工具
 */
function paintBrickWall(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  base = '#b34c3a',
  mortar = 'rgba(72, 26, 18, 0.28)',
): void {
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, w, h);

  const brickH = 16;
  const brickW = 36;
  for (let row = 0; row * brickH < h; row++) {
    const y = row * brickH;
    const offset = row % 2 === 0 ? 0 : brickW / 2;
    for (let x = -offset; x < w; x += brickW) {
      const shade = ((row * 13 + Math.round(x)) % 5) * 0.018 - 0.036;
      ctx.fillStyle =
        shade > 0 ? `rgba(255, 210, 190, ${shade})` : `rgba(40, 14, 10, ${-shade})`;
      ctx.fillRect(x + 1, y + 1, brickW - 2, brickH - 2);
    }
    ctx.fillStyle = mortar;
    ctx.fillRect(0, y, w, 2);
  }
  for (let row = 0; row * brickH < h; row++) {
    const y = row * brickH;
    const offset = row % 2 === 0 ? 0 : brickW / 2;
    ctx.fillStyle = mortar;
    for (let x = offset; x < w; x += brickW) {
      ctx.fillRect(x, y, 2, brickH);
    }
  }
}

/**
 * 南门校门：翼楼红砖 + 竖向深棕格栅纹理
 */
function createGateWingTexture(): THREE.CanvasTexture {
  const w = 512;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  paintBrickWall(ctx, w, h, '#ad4836', 'rgba(70, 26, 18, 0.26)');

  // 顶部与底部浅石材线脚
  ctx.fillStyle = '#ddd3c4';
  ctx.fillRect(0, 0, w, 12);
  ctx.fillRect(0, h - 18, w, 18);

  // 两侧退进深棕竖向格栅区
  const drawGrille = (gx: number, gy: number, gw: number, gh: number) => {
    ctx.fillStyle = '#2c2220';
    ctx.fillRect(gx, gy, gw, gh);
    ctx.fillStyle = '#5a3a30';
    for (let x = gx + 6; x < gx + gw - 4; x += 14) {
      ctx.fillRect(x, gy, 5, gh);
    }
    ctx.strokeStyle = '#993d2d';
    ctx.lineWidth = 4;
    ctx.strokeRect(gx, gy, gw, gh);
  };
  drawGrille(64, 42, 130, 178);
  drawGrille(318, 42, 130, 178);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * 南门校门：纯红砖横梁/方柱纹理
 */
function createGateBrickTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  paintBrickWall(ctx, size, size, '#b44d3b', 'rgba(72, 26, 18, 0.25)');
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 1);
  tex.anisotropy = 4;
  return tex;
}

/**
 * 南门校门：立体感校名牌高清晰 CanvasTexture
 */
function createGatePlaqueTexture(): THREE.CanvasTexture {
  const w = 1280;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  ctx.clearRect(0, 0, w, h);

  // 同色红砖底板带轻微暗边与内嵌高光，形成立体铭牌质感
  paintBrickWall(ctx, w, h, '#9f3f2f', 'rgba(60, 20, 14, 0.2)');
  ctx.fillStyle = 'rgba(0, 0, 0, 0.14)';
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = 'rgba(232, 198, 128, 0.55)';
  ctx.lineWidth = 4;
  ctx.strokeRect(10, 10, w - 20, h - 20);

  // 左侧金色行书/楷体「華中師範大學」
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'right';
  ctx.font = 'bold 84px "STKaiti", "KaiTi", "DFKai-SB", "Noto Serif SC", serif';
  ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
  ctx.fillText('華中師範大學', 626, 106);
  ctx.fillStyle = '#e7bf62';
  ctx.fillText('華中師範大學', 622, 102);

  // 中间竖分隔线
  ctx.fillStyle = 'rgba(242, 232, 214, 0.55)';
  ctx.fillRect(646, 54, 4, 92);

  // 右侧浅米白黑体「珠海附属中学」
  ctx.textAlign = 'left';
  ctx.font = 'bold 78px "Microsoft YaHei", "PingFang SC", "Noto Sans SC", sans-serif';
  ctx.fillStyle = 'rgba(0, 0, 0, 0.32)';
  ctx.fillText('珠海附属中学', 674, 106);
  ctx.fillStyle = '#f5eee0';
  ctx.fillText('珠海附属中学', 670, 102);

  // 英文副标题
  ctx.textAlign = 'center';
  ctx.font = '600 22px "Segoe UI", "Arial", sans-serif';
  ctx.fillStyle = 'rgba(245, 238, 224, 0.88)';
  ctx.fillText('ZHUHAI HIGH SCHOOL AFFILIATED TO CENTRAL CHINA NORMAL UNIVERSITY', w / 2, 192);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * 国旗红旗纹理
 */
function createFlagTexture(): THREE.CanvasTexture {
  const w = 256;
  const h = 160;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#dc2626';
  ctx.fillRect(0, 0, w, h);

  const drawStar = (cx: number, cy: number, r: number, rot = 0) => {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rot);
    ctx.beginPath();
    for (let i = 0; i < 5; i++) {
      const outer = (i * 2 * Math.PI) / 5 - Math.PI / 2;
      const inner = outer + Math.PI / 5;
      if (i === 0) ctx.moveTo(Math.cos(outer) * r, Math.sin(outer) * r);
      else ctx.lineTo(Math.cos(outer) * r, Math.sin(outer) * r);
      ctx.lineTo(Math.cos(inner) * r * 0.38, Math.sin(inner) * r * 0.38);
    }
    ctx.closePath();
    ctx.fillStyle = '#facc15';
    ctx.fill();
    ctx.restore();
  };

  drawStar(42, 42, 22, 0);
  drawStar(84, 18, 7, 0.4);
  drawStar(98, 36, 7, 0.8);
  drawStar(98, 60, 7, 0.1);
  drawStar(84, 78, 7, 0.5);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * 体育馆立面：红砖大框架 + 深炭灰竖向百叶遮阳格栅与玻璃幕墙
 */
function createGymFacadeTexture(): THREE.CanvasTexture {
  const w = 512;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  // 深炭灰玻璃幕墙底
  ctx.fillStyle = '#253340';
  ctx.fillRect(0, 0, w, h);

  // 玻璃斜向高光
  ctx.fillStyle = 'rgba(130, 175, 210, 0.16)';
  ctx.beginPath();
  ctx.moveTo(60, 0);
  ctx.lineTo(150, 0);
  ctx.lineTo(70, h);
  ctx.lineTo(0, h);
  ctx.closePath();
  ctx.fill();

  // 深炭灰竖向百叶格栅
  for (let x = 28; x < w - 28; x += 14) {
    ctx.fillStyle = '#1b2026';
    ctx.fillRect(x, 18, 6, h - 36);
    ctx.fillStyle = '#47515c';
    ctx.fillRect(x + 6, 18, 2, h - 36);
  }

  // 细水平铝框
  ctx.fillStyle = '#333b44';
  ctx.fillRect(0, Math.round(h * 0.5), w, 6);

  // 红砖大框架（左右巨柱 + 顶底横框）
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, 32, h);
  ctx.rect(w - 32, 0, 32, h);
  ctx.rect(0, 0, w, 24);
  ctx.rect(0, h - 24, w, 24);
  ctx.clip();
  paintBrickWall(ctx, w, h, '#a74939', 'rgba(65, 24, 16, 0.28)');
  ctx.restore();

  // 框架阴影边缘
  ctx.fillStyle = 'rgba(15, 23, 42, 0.22)';
  ctx.fillRect(32, 24, 4, h - 48);
  ctx.fillRect(0, 24, w, 4);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 4;
  return tex;
}

/**
 * 体育馆屋顶：四周红砖女儿墙 + 中央两道平行银白/浅灰大跨度采光金属屋面板带
 */
function createGymRoofTexture(): THREE.CanvasTexture {
  const w = 1024;
  const h = 768;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  // 外圈红砖女儿墙
  paintBrickWall(ctx, w, h, '#994335', 'rgba(60, 22, 14, 0.28)');

  // 浅灰压顶线
  ctx.fillStyle = '#c8c2b8';
  ctx.fillRect(28, 28, w - 56, h - 56);

  // 深灰金属大跨度屋面底板
  const rx = 40;
  const ry = 40;
  const rw = w - 80;
  const rh = h - 80;
  ctx.fillStyle = '#5c6670';
  ctx.fillRect(rx, ry, rw, rh);

  // 屋面板纵向折纹
  for (let x = rx; x < rx + rw; x += 24) {
    ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
    ctx.fillRect(x, ry, 4, rh);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.08)';
    ctx.fillRect(x + 4, ry, 2, rh);
  }

  // 两道平行银白/浅灰大跨度采光金属屋面板带
  const drawBand = (by: number, bh: number) => {
    const bx = rx + 36;
    const bw = rw - 72;
    ctx.fillStyle = '#39414a';
    ctx.fillRect(bx - 6, by - 6, bw + 12, bh + 12);

    const grad = ctx.createLinearGradient(0, by, 0, by + bh);
    grad.addColorStop(0, '#cfd8e3');
    grad.addColorStop(0.5, '#eef3f8');
    grad.addColorStop(1, '#c3cedb');
    ctx.fillStyle = grad;
    ctx.fillRect(bx, by, bw, bh);

    // 采光板带横向肋条与淡蓝天光条
    for (let x = bx + 20; x < bx + bw; x += 36) {
      ctx.fillStyle = 'rgba(135, 178, 212, 0.32)';
      ctx.fillRect(x, by + 12, 18, bh - 24);
      ctx.fillStyle = 'rgba(80, 96, 114, 0.35)';
      ctx.fillRect(x - 3, by, 3, bh);
    }
  };
  drawBand(180, 150);
  drawBand(438, 150);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * 演艺中心 F1 底层基座：深灰黑色水平格栅带 + 退进感深色玻璃大堂
 */
function createArtsBaseFacadeTexture(): THREE.CanvasTexture {
  const w = 512;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  // 退进感深色玻璃大堂
  ctx.fillStyle = '#1d2732';
  ctx.fillRect(0, 0, w, h);

  ctx.fillStyle = 'rgba(100, 135, 165, 0.14)';
  ctx.fillRect(40, 20, 140, h - 36);
  ctx.fillRect(300, 20, 160, h - 36);

  // 上半部深灰黑色水平格栅带
  ctx.fillStyle = '#262b31';
  ctx.fillRect(0, 0, w, 92);
  for (let y = 8; y < 88; y += 12) {
    ctx.fillStyle = '#47505a';
    ctx.fillRect(0, y, w, 4);
    ctx.fillStyle = '#161a1e';
    ctx.fillRect(0, y + 4, w, 4);
  }

  // 柱间深灰实墙分隔
  ctx.fillStyle = '#2f353d';
  ctx.fillRect(0, 0, 24, h);
  ctx.fillRect(w - 24, 0, 24, h);
  ctx.fillRect(244, 0, 24, h);

  // 地面石材压线
  ctx.fillStyle = '#555d66';
  ctx.fillRect(0, h - 18, w, 18);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 4;
  return tex;
}

/**
 * 演艺中心 F2/F3 上部大跨度演艺厅：竖向红褐色金属/陶板格栅幕墙 + 竖排金色「演藝中心」标识节奏
 */
function createArtsUpperFacadeTexture(): THREE.CanvasTexture {
  const w = 1024;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  // 深暗背板增强竖向格栅立体感
  ctx.fillStyle = '#381e19';
  ctx.fillRect(0, 0, w, h);

  // 密集竖向红褐色金属/陶板格栅
  for (let x = 0; x < w; x += 18) {
    ctx.fillStyle = x % 36 === 0 ? '#a94635' : '#8f3a2c';
    ctx.fillRect(x, 12, 10, h - 24);
    ctx.fillStyle = '#c4624c';
    ctx.fillRect(x + 1, 12, 2, h - 24);
  }

  // 顶底红砖色收边横带
  ctx.fillStyle = '#7e3326';
  ctx.fillRect(0, 0, w, 14);
  ctx.fillRect(0, h - 14, w, 14);

  // 竖排金色「演藝中心」标识节奏（每 26m 一个重复单元中突出 1 组）
  const px = 468;
  ctx.fillStyle = '#6c2a20';
  ctx.fillRect(px, 14, 88, h - 28);
  ctx.strokeStyle = 'rgba(232, 198, 120, 0.45)';
  ctx.lineWidth = 3;
  ctx.strokeRect(px + 6, 20, 76, h - 40);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = 'bold 42px "STKaiti", "KaiTi", "Microsoft YaHei", serif';
  ctx.fillStyle = '#e7be62';
  const chars = ['演', '藝', '中', '心'];
  for (let i = 0; i < chars.length; i++) {
    ctx.fillText(chars[i], px + 44, 54 + i * 50);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 4;
  return tex;
}

/**
 * 演艺中心屋顶：回字形/口字形中庭凹陷感 + 红砖外圈女儿墙
 */
function createArtsRoofTexture(): THREE.CanvasTexture {
  const w = 1024;
  const h = 768;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  // 外圈红砖女儿墙
  paintBrickWall(ctx, w, h, '#994133', 'rgba(58, 20, 14, 0.28)');

  // 浅灰屋面压顶
  ctx.fillStyle = '#c8c0b4';
  ctx.fillRect(28, 28, w - 56, h - 56);

  // 回字形外环屋顶平台
  ctx.fillStyle = '#a39b92';
  ctx.fillRect(42, 42, w - 84, h - 84);

  // 屋顶接缝与设备浅纹
  ctx.strokeStyle = 'rgba(60, 56, 52, 0.16)';
  ctx.lineWidth = 2;
  for (let x = 80; x < w - 80; x += 64) {
    ctx.beginPath();
    ctx.moveTo(x, 42);
    ctx.lineTo(x, h - 42);
    ctx.stroke();
  }
  for (let y = 80; y < h - 80; y += 64) {
    ctx.beginPath();
    ctx.moveTo(42, y);
    ctx.lineTo(w - 42, y);
    ctx.stroke();
  }

  // 中央回字形凹陷中庭
  const ix = 260;
  const iy = 185;
  const iw = w - ix * 2;
  const ih = h - iy * 2;

  // 内圈红砖压顶女儿墙
  ctx.fillStyle = '#8d3b2d';
  ctx.fillRect(ix - 18, iy - 18, iw + 36, ih + 36);
  ctx.fillStyle = '#c6bdb0';
  ctx.fillRect(ix - 6, iy - 6, iw + 12, ih + 12);

  // 中庭深色侧壁（形成强烈凹陷透视感）
  ctx.fillStyle = '#332d2a';
  ctx.fillRect(ix, iy, iw, ih);

  // 中庭底部浅色铺装 + 绿意
  ctx.fillStyle = '#7e8f77';
  ctx.fillRect(ix + 54, iy + 58, iw - 108, ih - 100);
  // 太阳光斜影
  ctx.fillStyle = 'rgba(20, 22, 26, 0.35)';
  ctx.beginPath();
  ctx.moveTo(ix, iy);
  ctx.lineTo(ix + iw, iy);
  ctx.lineTo(ix + iw - 54, iy + 58);
  ctx.lineTo(ix + 54, iy + 58);
  ctx.lineTo(ix + 54, iy + ih - 42);
  ctx.lineTo(ix, iy + ih);
  ctx.closePath();
  ctx.fill();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * 教学楼 & 宿舍共用屋顶光伏板阵列纹理（0 额外 Draw Call）
 */
function createSolarRoofTexture(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  // 浅灰混凝土屋面底色与维护走道
  ctx.fillStyle = '#b9bec3';
  ctx.fillRect(0, 0, size, size);

  // 微弱红砖/混凝土边框节奏
  ctx.strokeStyle = 'rgba(130, 74, 62, 0.25)';
  ctx.lineWidth = 6;
  ctx.strokeRect(3, 3, size - 6, size - 6);

  // 光伏板条带阵列
  const margin = 24;
  const rows = 5;
  const cols = 4;
  const gapY = 20;
  const gapX = 14;
  const panelH = (size - margin * 2 - gapY * (rows - 1)) / rows;
  const panelW = (size - margin * 2 - gapX * (cols - 1)) / cols;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const px = margin + c * (panelW + gapX);
      const py = margin + r * (panelH + gapY);

      // 投影
      ctx.fillStyle = 'rgba(30, 41, 59, 0.25)';
      ctx.fillRect(px + 3, py + 5, panelW, panelH);

      // 深蓝灰光伏板
      ctx.fillStyle = '#253f59';
      ctx.fillRect(px, py, panelW, panelH);

      // 银蓝电池片网格线
      ctx.strokeStyle = 'rgba(130, 175, 215, 0.35)';
      ctx.lineWidth = 1.5;
      for (let sx = px + panelW / 4; sx < px + panelW; sx += panelW / 4) {
        ctx.beginPath();
        ctx.moveTo(sx, py);
        ctx.lineTo(sx, py + panelH);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.moveTo(px, py + panelH / 2);
      ctx.lineTo(px + panelW, py + panelH / 2);
      ctx.stroke();

      // 铝边框
      ctx.strokeStyle = '#9aa8b8';
      ctx.lineWidth = 2;
      ctx.strokeRect(px, py, panelW, panelH);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}

/**
 * 食堂屋顶绿化柔绿色纹理（0 额外 Draw Call）
 */
function createGreenRoofTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#79a667';
  ctx.fillRect(0, 0, size, size);

  // 浅灰砾石步道十字分隔
  ctx.fillStyle = '#c8cec4';
  ctx.fillRect(0, 118, size, 20);
  ctx.fillRect(118, 0, 20, size);

  // 柔和灌木色块
  ctx.fillStyle = '#628e52';
  for (let i = 0; i < 42; i++) {
    const x = (i * 59 + 17) % size;
    const y = (i * 83 + 29) % size;
    if ((x > 112 && x < 144) || (y > 112 && y < 144)) continue;
    ctx.beginPath();
    ctx.arc(x, y, 8 + (i % 7), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = '#8fbc7a';
  for (let i = 0; i < 30; i++) {
    const x = (i * 71 + 41) % size;
    const y = (i * 47 + 13) % size;
    if ((x > 112 && x < 144) || (y > 112 && y < 144)) continue;
    ctx.beginPath();
    ctx.arc(x, y, 5 + (i % 5), 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}

/**
 * 归一化单层几何体的 UV，并合并 group，确保 1 个 floor Mesh = 1 Draw Call
 */
function normalizeFloorGeometryUVs(
  geometry: THREE.ExtrudeGeometry,
  floorHeight: number,
  bayWidth: number,
): void {
  const posAttr = geometry.getAttribute('position') as THREE.BufferAttribute;
  const uvAttr = geometry.getAttribute('uv') as THREE.BufferAttribute;
  const normAttr = geometry.getAttribute('normal') as THREE.BufferAttribute;

  const sideGroups = geometry.groups.filter((g) => g.materialIndex === 1);
  const capGroups = geometry.groups.filter((g) => g.materialIndex === 0);

  for (const grp of capGroups) {
    const end = grp.start + grp.count;
    for (let i = grp.start; i < end; i++) {
      uvAttr.setXY(i, 0.5, 0.05);
    }
  }

  const invFloorH = floorHeight > 0.001 ? 1 / floorHeight : 1;
  const invBayW = bayWidth > 0.001 ? 1 / bayWidth : 0.25;

  for (const grp of sideGroups) {
    const end = grp.start + grp.count;
    for (let i = grp.start; i < end; i += 3) {
      const nx = normAttr.getX(i);
      const nz = normAttr.getZ(i);
      const len = Math.hypot(nx, nz);
      const tx = len > 1e-4 ? -nz / len : 1;
      const tz = len > 1e-4 ? nx / len : 0;

      for (let k = 0; k < 3 && i + k < end; k++) {
        const idx = i + k;
        const vx = posAttr.getX(idx);
        const vy = posAttr.getY(idx);
        const vz = posAttr.getZ(idx);
        const u = (vx * tx + vz * tz) * invBayW;
        const v = THREE.MathUtils.clamp(vy * invFloorH, 0, 1);
        uvAttr.setXY(idx, u, v);
      }
    }
  }

  uvAttr.needsUpdate = true;
  geometry.clearGroups();
}

/**
 * 屋顶 UV 按世界米数平铺（光伏阵列、屋顶绿化）
 */
function normalizeRoofUVsWorld(geometry: THREE.ExtrudeGeometry, tileMeters: number): void {
  const posAttr = geometry.getAttribute('position') as THREE.BufferAttribute;
  const uvAttr = geometry.getAttribute('uv') as THREE.BufferAttribute;
  const inv = tileMeters > 0.01 ? 1 / tileMeters : 0.05;

  for (let i = 0; i < posAttr.count; i++) {
    const vx = posAttr.getX(i);
    const vz = posAttr.getZ(i);
    uvAttr.setXY(i, vx * inv, -vz * inv);
  }
  uvAttr.needsUpdate = true;
  geometry.clearGroups();
}

/**
 * 屋顶 UV 按定向包围盒归一化到 [0, 1]（体育馆、演艺中心定制屋顶贴图）
 */
function normalizeRoofUVsBounds(geometry: THREE.ExtrudeGeometry, obb: OrientedBox2D): void {
  const posAttr = geometry.getAttribute('position') as THREE.BufferAttribute;
  const uvAttr = geometry.getAttribute('uv') as THREE.BufferAttribute;
  const normAttr = geometry.getAttribute('normal') as THREE.BufferAttribute;
  const spanU = obb.maxU - obb.minU;
  const spanV = obb.maxV - obb.minV;

  for (let i = 0; i < posAttr.count; i++) {
    const ny = normAttr.getY(i);
    if (ny > 0.5) {
      const dataX = posAttr.getX(i);
      const dataY = -posAttr.getZ(i);
      const u = (dataX * obb.ux + dataY * obb.uy - obb.minU) / spanU;
      const v = (dataX * obb.vx + dataY * obb.vy - obb.minV) / spanV;
      uvAttr.setXY(i, THREE.MathUtils.clamp(u, 0, 1), THREE.MathUtils.clamp(v, 0, 1));
    } else {
      // 屋顶女儿墙侧面采样外圈红砖边界
      uvAttr.setXY(i, 0.01, 0.5);
    }
  }
  uvAttr.needsUpdate = true;
  geometry.clearGroups();
}

/**
 * 精细重建南门校门（modern Lingnan red brick 8-column gate，严格 ≤ 8 Draw Calls）
 */
function buildMainGate(
  b: CampusBuilding,
  geometries: Set<THREE.BufferGeometry>,
  extraMaterials: Set<THREE.Material>,
  extraTextures: Set<THREE.Texture>,
  pickables: THREE.Object3D[],
): THREE.Group {
  const obb = computeOrientedBox(b.footprint);
  const L = obb.length; // ~107.3m
  const D = obb.depth; // ~16.5m
  const H = b.floorHeight > 0 ? b.floorHeight : 14.5;

  const wingW = L * 0.24; // 左右翼楼各占 ~24%
  const centerW = L - wingW * 2; // 中央通透跨度 ~52%
  const beamBottom = 10.0;
  const beamH = Math.max(2.0, H - beamBottom);

  const bGroup = new THREE.Group();
  bGroup.name = `B_${b.id}`;
  bGroup.userData = { building: b };

  // 本地对齐坐标系：+X 朝东，+Z 朝南（珠峰大道外侧），+Y 朝上
  const f1Group = new THREE.Group();
  f1Group.name = `B_${b.id}_F1`;
  f1Group.position.set(obb.cx, b.baseHeight, -obb.cy);
  f1Group.rotation.y = obb.yaw;
  f1Group.userData = { buildingId: b.id, floor: 1 };

  // 材质与纹理
  const wingTex = createGateWingTexture();
  const brickTex = createGateBrickTexture();
  const plaqueTex = createGatePlaqueTexture();
  const flagTex = createFlagTexture();
  extraTextures.add(wingTex);
  extraTextures.add(brickTex);
  extraTextures.add(plaqueTex);
  extraTextures.add(flagTex);

  const wingMat = new THREE.MeshStandardMaterial({
    map: wingTex,
    roughness: 0.86,
    metalness: 0.04,
  });
  const brickMat = new THREE.MeshStandardMaterial({
    map: brickTex,
    roughness: 0.85,
    metalness: 0.04,
  });
  const soffitMat = new THREE.MeshStandardMaterial({
    color: '#efe7d9',
    roughness: 0.9,
    metalness: 0.02,
  });
  const plaqueMat = new THREE.MeshStandardMaterial({
    map: plaqueTex,
    roughness: 0.55,
    metalness: 0.14,
  });
  const copingMat = new THREE.MeshStandardMaterial({
    color: '#8a3e31',
    roughness: 0.88,
    metalness: 0.05,
  });
  const poleMat = new THREE.MeshStandardMaterial({
    color: '#dce3ea',
    roughness: 0.3,
    metalness: 0.85,
  });
  const flagMat = new THREE.MeshStandardMaterial({
    map: flagTex,
    side: THREE.DoubleSide,
    roughness: 0.72,
    metalness: 0.02,
  });
  extraMaterials.add(wingMat);
  extraMaterials.add(brickMat);
  extraMaterials.add(soffitMat);
  extraMaterials.add(plaqueMat);
  extraMaterials.add(copingMat);
  extraMaterials.add(poleMat);
  extraMaterials.add(flagMat);

  // 1) 左右翼楼（InstancedMesh: 2 instances, 1 Draw Call）
  const wingGeo = new THREE.BoxGeometry(wingW, H, D);
  geometries.add(wingGeo);
  const wingsInst = new THREE.InstancedMesh(wingGeo, wingMat, 2);
  wingsInst.name = `B_${b.id}_Wings`;
  wingsInst.castShadow = true;
  wingsInst.receiveShadow = true;
  wingsInst.userData = { buildingId: b.id, floor: 1, part: 'floor' };
  const dummy = new THREE.Object3D();
  dummy.position.set(-(L * 0.5 - wingW * 0.5), H * 0.5, 0);
  dummy.updateMatrix();
  wingsInst.setMatrixAt(0, dummy.matrix);
  dummy.position.set(L * 0.5 - wingW * 0.5, H * 0.5, 0);
  dummy.updateMatrix();
  wingsInst.setMatrixAt(1, dummy.matrix);
  wingsInst.instanceMatrix.needsUpdate = true;
  f1Group.add(wingsInst);
  pickables.push(wingsInst);

  // 2) 双排 8 根红砖方柱（InstancedMesh: 8 instances, 1 Draw Call）
  const colGeo = new THREE.BoxGeometry(1.8, 10.2, 1.8);
  geometries.add(colGeo);
  const colsInst = new THREE.InstancedMesh(colGeo, brickMat, 8);
  colsInst.name = `B_${b.id}_Columns`;
  colsInst.castShadow = true;
  colsInst.receiveShadow = true;
  colsInst.userData = { buildingId: b.id, floor: 1, part: 'floor' };
  const rowZ = [D * 0.34, -D * 0.34];
  let idx = 0;
  for (let r = 0; r < 2; r++) {
    for (let c = 0; c < 4; c++) {
      const cx = -centerW * 0.5 + ((c + 1) * centerW) / 5;
      dummy.position.set(cx, 5.1, rowZ[r]);
      dummy.updateMatrix();
      colsInst.setMatrixAt(idx++, dummy.matrix);
    }
  }
  colsInst.instanceMatrix.needsUpdate = true;
  f1Group.add(colsInst);
  pickables.push(colsInst);

  // 3) 厚实红砖横梁（1 Draw Call）
  const beamGeo = new THREE.BoxGeometry(centerW + 0.4, beamH, D);
  geometries.add(beamGeo);
  const beamMesh = new THREE.Mesh(beamGeo, brickMat);
  beamMesh.name = `B_${b.id}_Beam`;
  beamMesh.position.set(0, beamBottom + beamH * 0.5, 0);
  beamMesh.castShadow = true;
  beamMesh.receiveShadow = true;
  beamMesh.userData = { buildingId: b.id, floor: 1, part: 'floor' };
  f1Group.add(beamMesh);
  pickables.push(beamMesh);

  // 4) 横梁底部浅米白吊顶板（1 Draw Call）
  const soffitGeo = new THREE.BoxGeometry(centerW, 0.16, D - 0.8);
  geometries.add(soffitGeo);
  const soffitMesh = new THREE.Mesh(soffitGeo, soffitMat);
  soffitMesh.name = `B_${b.id}_Soffit`;
  soffitMesh.position.set(0, beamBottom - 0.06, 0);
  soffitMesh.receiveShadow = true;
  soffitMesh.userData = { buildingId: b.id, floor: 1, part: 'floor' };
  f1Group.add(soffitMesh);
  pickables.push(soffitMesh);

  // 5) 朝南正面立体感校名牌（1 Draw Call）
  const plaqueGeo = new THREE.PlaneGeometry(centerW * 0.62, beamH * 0.78);
  geometries.add(plaqueGeo);
  const plaqueMesh = new THREE.Mesh(plaqueGeo, plaqueMat);
  plaqueMesh.name = `B_${b.id}_Plaque`;
  plaqueMesh.position.set(0, beamBottom + beamH * 0.52, D * 0.5 + 0.12);
  plaqueMesh.userData = { buildingId: b.id, floor: 1, part: 'floor' };
  f1Group.add(plaqueMesh);
  pickables.push(plaqueMesh);

  bGroup.add(f1Group);

  // 屋顶分组 B_main_gate_Roof（含女儿墙压顶 + 银色旗杆 + 红旗，共 3 Draw Calls）
  const roofGroup = new THREE.Group();
  roofGroup.name = `B_${b.id}_Roof`;
  roofGroup.position.set(obb.cx, b.baseHeight + H, -obb.cy);
  roofGroup.rotation.y = obb.yaw;
  roofGroup.userData = { buildingId: b.id, part: 'roof' };

  // 6) 顶面女儿墙压顶（1 Draw Call）
  const copingGeo = new THREE.BoxGeometry(L + 0.8, 0.48, D + 0.8);
  geometries.add(copingGeo);
  const copingMesh = new THREE.Mesh(copingGeo, copingMat);
  copingMesh.name = `B_${b.id}_RoofCoping`;
  copingMesh.position.set(0, 0.24, 0);
  copingMesh.castShadow = true;
  copingMesh.receiveShadow = true;
  copingMesh.userData = { buildingId: b.id, part: 'roof' };
  roofGroup.add(copingMesh);
  pickables.push(copingMesh);

  // 7) 中央银色国旗杆（1 Draw Call）
  const poleH = 11.5;
  const poleGeo = new THREE.CylinderGeometry(0.08, 0.15, poleH, 8);
  geometries.add(poleGeo);
  const poleMesh = new THREE.Mesh(poleGeo, poleMat);
  poleMesh.name = `B_${b.id}_Flagpole`;
  poleMesh.position.set(0, 0.48 + poleH * 0.5, 0);
  poleMesh.castShadow = true;
  poleMesh.userData = { buildingId: b.id, part: 'roof' };
  roofGroup.add(poleMesh);
  pickables.push(poleMesh);

  // 8) 红色旗帜小面片（1 Draw Call）
  const flagGeo = new THREE.PlaneGeometry(3.4, 2.2);
  geometries.add(flagGeo);
  const flagMesh = new THREE.Mesh(flagGeo, flagMat);
  flagMesh.name = `B_${b.id}_Flag`;
  flagMesh.position.set(1.75, 0.48 + poleH - 1.35, 0);
  flagMesh.userData = { buildingId: b.id, part: 'roof' };
  roofGroup.add(flagMesh);
  pickables.push(flagMesh);

  bGroup.add(roofGroup);
  return bGroup;
}

export function buildCampusBuildings(
  data: CampusData,
  options?: CampusBuildingsOptions,
): CampusBuildingsResult {
  const group = new THREE.Group();
  group.name = 'CampusBuildings';

  const buildingGroups = new Map<string, THREE.Group>();
  const pickables: THREE.Object3D[] = [];
  const facadeOverrides = options?.facadeOverrides ?? {};
  const textureLoader = new THREE.TextureLoader();

  const textures = new Map<CampusBuilding['category'], THREE.CanvasTexture>();
  const facadeMaterials = new Map<CampusBuilding['category'], THREE.MeshStandardMaterial>();
  const roofMaterials = new Map<CampusBuilding['category'], THREE.MeshStandardMaterial>();
  const nightWindowMaterials: THREE.MeshStandardMaterial[] = [];
  const extraTextures = new Set<THREE.Texture>();
  const extraMaterials = new Set<THREE.Material>();
  const geometries = new Set<THREE.BufferGeometry>();

  // 共享轻量选中高亮边框（避免修改共享材质导致同类楼栋全部变亮）
  const highlightBoxGeo = new THREE.BoxGeometry(1, 1, 1);
  const highlightEdgesGeo = new THREE.EdgesGeometry(highlightBoxGeo);
  const highlightMat = new THREE.LineBasicMaterial({
    color: '#38bdf8',
    transparent: true,
    opacity: 0.95,
    depthTest: false,
  });
  const highlightLine = new THREE.LineSegments(highlightEdgesGeo, highlightMat);
  highlightLine.name = 'BuildingHighlightBox';
  highlightLine.visible = false;
  highlightLine.renderOrder = 20;
  group.add(highlightLine);
  geometries.add(highlightBoxGeo);
  geometries.add(highlightEdgesGeo);
  extraMaterials.add(highlightMat);

  const highlightBounds = new THREE.Box3();
  const highlightCenter = new THREE.Vector3();
  const highlightSize = new THREE.Vector3();

  // 共享全校屋顶真实感贴图（0 额外 Draw Call）
  const solarRoofTex = createSolarRoofTexture();
  const greenRoofTex = createGreenRoofTexture();
  extraTextures.add(solarRoofTex);
  extraTextures.add(greenRoofTex);

  const createWindowFacadeMaterial = (
    palette: FacadePalette,
    seedKey: string,
    trackCategory?: CampusBuilding['category'],
  ): THREE.MeshStandardMaterial => {
    const { map, emissiveMap } = createFacadeTextures(palette, seedKey);
    if (trackCategory) {
      textures.set(trackCategory, map);
    } else {
      extraTextures.add(map);
    }
    extraTextures.add(emissiveMap);

    const mat = new THREE.MeshStandardMaterial({
      map,
      emissive: new THREE.Color('#ffca78'),
      emissiveMap,
      emissiveIntensity: 0,
      roughness: 0.82,
      metalness: 0.06,
    });
    nightWindowMaterials.push(mat);
    return mat;
  };

  const getFacadeMaterial = (category: CampusBuilding['category']): THREE.MeshStandardMaterial => {
    const cached = facadeMaterials.get(category);
    if (cached) return cached;

    const palette = CATEGORY_PALETTES[category] ?? CATEGORY_PALETTES.other;
    const isSolid = palette.style === 'solid';
    let mat: THREE.MeshStandardMaterial;

    if (isSolid) {
      mat = new THREE.MeshStandardMaterial({
        color: palette.wall,
        roughness: 0.88,
        metalness: 0.02,
      });
    } else {
      mat = createWindowFacadeMaterial(palette, category, category);
    }
    facadeMaterials.set(category, mat);
    return mat;
  };

  const getRoofMaterial = (category: CampusBuilding['category']): THREE.MeshStandardMaterial => {
    const cached = roofMaterials.get(category);
    if (cached) return cached;

    const palette = CATEGORY_PALETTES[category] ?? CATEGORY_PALETTES.other;
    let mat: THREE.MeshStandardMaterial;

    if (category === 'teaching' || category === 'dorm') {
      mat = new THREE.MeshStandardMaterial({
        map: solarRoofTex,
        roughness: 0.72,
        metalness: 0.16,
      });
    } else if (category === 'dining') {
      mat = new THREE.MeshStandardMaterial({
        map: greenRoofTex,
        roughness: 0.94,
        metalness: 0.0,
      });
    } else {
      mat = new THREE.MeshStandardMaterial({
        color: palette.roofColor,
        roughness: 0.9,
        metalness: 0.04,
      });
    }

    roofMaterials.set(category, mat);
    return mat;
  };

  for (const b of data.buildings) {
    // 1. 南门校门专属精细重建
    if (b.id === 'main_gate') {
      const gateGroup = buildMainGate(b, geometries, extraMaterials, extraTextures, pickables);
      group.add(gateGroup);
      buildingGroups.set(b.id, gateGroup);
      continue;
    }

    const shape = createShapeFromFootprint(b.footprint);
    if (!shape) continue;

    const palette = CATEGORY_PALETTES[b.category] ?? CATEGORY_PALETTES.other;
    const floors = Math.max(1, Math.round(b.floors));
    const floorHeight = b.floorHeight > 0 ? b.floorHeight : 3.6;

    const bGroup = new THREE.Group();
    bGroup.name = `B_${b.id}`;
    bGroup.userData = { building: b };

    const isGym = b.id === 'gymnasium';
    const isArts = b.id === 'performing_arts';

    if (isGym) {
      // 2. 体育馆专属材质：红砖大框架 + 深炭灰竖向百叶 + 双采光带屋顶
      const gymFacadeTex = createGymFacadeTexture();
      const gymRoofTex = createGymRoofTexture();
      extraTextures.add(gymFacadeTex);
      extraTextures.add(gymRoofTex);

      const gymFacadeMat = new THREE.MeshStandardMaterial({
        map: gymFacadeTex,
        roughness: 0.76,
        metalness: 0.14,
      });
      const gymRoofMat = new THREE.MeshStandardMaterial({
        map: gymRoofTex,
        roughness: 0.72,
        metalness: 0.18,
      });
      extraMaterials.add(gymFacadeMat);
      extraMaterials.add(gymRoofMat);

      const floorGeo = new THREE.ExtrudeGeometry(shape, {
        depth: floorHeight,
        bevelEnabled: false,
        curveSegments: 1,
      });
      floorGeo.rotateX(-Math.PI / 2);
      normalizeFloorGeometryUVs(floorGeo, floorHeight, 10.5);
      geometries.add(floorGeo);

      for (let f = 1; f <= floors; f++) {
        const fGroup = new THREE.Group();
        fGroup.name = `B_${b.id}_F${f}`;
        fGroup.position.y = b.baseHeight + (f - 1) * floorHeight;
        fGroup.userData = { buildingId: b.id, floor: f };

        const floorMesh = new THREE.Mesh(floorGeo, gymFacadeMat);
        floorMesh.name = `B_${b.id}_F${f}_Mesh`;
        floorMesh.castShadow = true;
        floorMesh.receiveShadow = true;
        floorMesh.userData = { buildingId: b.id, floor: f, part: 'floor' };
        fGroup.add(floorMesh);
        bGroup.add(fGroup);
        pickables.push(floorMesh);
      }

      const roofGeo = new THREE.ExtrudeGeometry(shape, {
        depth: ROOF_HEIGHT,
        bevelEnabled: false,
        curveSegments: 1,
      });
      roofGeo.rotateX(-Math.PI / 2);
      normalizeRoofUVsBounds(roofGeo, computeOrientedBox(b.footprint));
      geometries.add(roofGeo);

      const roofMesh = new THREE.Mesh(roofGeo, gymRoofMat);
      roofMesh.name = `B_${b.id}_Roof`;
      roofMesh.position.y = b.baseHeight + floors * floorHeight;
      roofMesh.castShadow = true;
      roofMesh.receiveShadow = true;
      roofMesh.userData = { buildingId: b.id, part: 'roof' };
      bGroup.add(roofMesh);
      pickables.push(roofMesh);
    } else if (isArts) {
      // 3. 演艺中心专属材质：F1 深灰黑水平格栅基座 + F2/F3 红褐竖向陶板格栅及「演藝中心」标识 + 回字形中庭屋顶
      const artsBaseTex = createArtsBaseFacadeTexture();
      const artsUpperTex = createArtsUpperFacadeTexture();
      const artsRoofTex = createArtsRoofTexture();
      extraTextures.add(artsBaseTex);
      extraTextures.add(artsUpperTex);
      extraTextures.add(artsRoofTex);

      const artsBaseMat = new THREE.MeshStandardMaterial({
        map: artsBaseTex,
        roughness: 0.72,
        metalness: 0.2,
      });
      const artsUpperMat = new THREE.MeshStandardMaterial({
        map: artsUpperTex,
        roughness: 0.78,
        metalness: 0.14,
      });
      const artsRoofMat = new THREE.MeshStandardMaterial({
        map: artsRoofTex,
        roughness: 0.86,
        metalness: 0.05,
      });
      extraMaterials.add(artsBaseMat);
      extraMaterials.add(artsUpperMat);
      extraMaterials.add(artsRoofMat);

      const baseGeo = new THREE.ExtrudeGeometry(shape, {
        depth: floorHeight,
        bevelEnabled: false,
        curveSegments: 1,
      });
      baseGeo.rotateX(-Math.PI / 2);
      normalizeFloorGeometryUVs(baseGeo, floorHeight, 12.0);
      geometries.add(baseGeo);

      const upperGeo = new THREE.ExtrudeGeometry(shape, {
        depth: floorHeight,
        bevelEnabled: false,
        curveSegments: 1,
      });
      upperGeo.rotateX(-Math.PI / 2);
      normalizeFloorGeometryUVs(upperGeo, floorHeight, 26.0);
      geometries.add(upperGeo);

      for (let f = 1; f <= floors; f++) {
        const fGroup = new THREE.Group();
        fGroup.name = `B_${b.id}_F${f}`;
        fGroup.position.y = b.baseHeight + (f - 1) * floorHeight;
        fGroup.userData = { buildingId: b.id, floor: f };

        const isBase = f === 1;
        const floorMesh = new THREE.Mesh(
          isBase ? baseGeo : upperGeo,
          isBase ? artsBaseMat : artsUpperMat,
        );
        floorMesh.name = `B_${b.id}_F${f}_Mesh`;
        floorMesh.castShadow = true;
        floorMesh.receiveShadow = true;
        floorMesh.userData = { buildingId: b.id, floor: f, part: 'floor' };
        fGroup.add(floorMesh);
        bGroup.add(fGroup);
        pickables.push(floorMesh);
      }

      const roofGeo = new THREE.ExtrudeGeometry(shape, {
        depth: ROOF_HEIGHT,
        bevelEnabled: false,
        curveSegments: 1,
      });
      roofGeo.rotateX(-Math.PI / 2);
      normalizeRoofUVsBounds(roofGeo, computeOrientedBox(b.footprint));
      geometries.add(roofGeo);

      const roofMesh = new THREE.Mesh(roofGeo, artsRoofMat);
      roofMesh.name = `B_${b.id}_Roof`;
      roofMesh.position.y = b.baseHeight + floors * floorHeight;
      roofMesh.castShadow = true;
      roofMesh.receiveShadow = true;
      roofMesh.userData = { buildingId: b.id, part: 'roof' };
      bGroup.add(roofMesh);
      pickables.push(roofMesh);
    } else {
      // 标准建筑：单层共享几何体 + 全校真实感屋顶材质（光伏/屋顶绿化 0 额外 Draw Call）
      const override = facadeOverrides[b.id];
      let facadeMat: THREE.MeshStandardMaterial;
      let roofMat: THREE.MeshStandardMaterial;

      if (override && (override.wallColor || override.textureUrl)) {
        const customPalette: FacadePalette = {
          ...palette,
          wall: override.wallColor ?? palette.wall,
        };
        if (customPalette.style === 'solid') {
          facadeMat = new THREE.MeshStandardMaterial({
            color: customPalette.wall,
            roughness: 0.88,
            metalness: 0.02,
          });
        } else {
          facadeMat = createWindowFacadeMaterial(customPalette, `${b.id}:${customPalette.wall}`);
        }
        extraMaterials.add(facadeMat);

        if (override.textureUrl) {
          textureLoader.load(override.textureUrl, (loadedTex) => {
            loadedTex.colorSpace = THREE.SRGBColorSpace;
            loadedTex.wrapS = THREE.RepeatWrapping;
            loadedTex.wrapT = THREE.ClampToEdgeWrapping;
            loadedTex.anisotropy = 4;
            extraTextures.add(loadedTex);
            facadeMat.map = loadedTex;
            facadeMat.needsUpdate = true;
          });
        }
      } else {
        facadeMat = getFacadeMaterial(b.category);
      }

      if (override?.roofColor) {
        roofMat = new THREE.MeshStandardMaterial({
          color: override.roofColor,
          roughness: 0.9,
          metalness: 0.04,
        });
        extraMaterials.add(roofMat);
      } else {
        roofMat = getRoofMaterial(b.category);
      }

      const floorGeo = new THREE.ExtrudeGeometry(shape, {
        depth: floorHeight,
        bevelEnabled: false,
        curveSegments: 1,
      });
      floorGeo.rotateX(-Math.PI / 2);
      normalizeFloorGeometryUVs(floorGeo, floorHeight, palette.bayWidth);
      geometries.add(floorGeo);

      for (let f = 1; f <= floors; f++) {
        const fGroup = new THREE.Group();
        fGroup.name = `B_${b.id}_F${f}`;
        fGroup.position.y = b.baseHeight + (f - 1) * floorHeight;
        fGroup.userData = { buildingId: b.id, floor: f };

        const floorMesh = new THREE.Mesh(floorGeo, facadeMat);
        floorMesh.name = `B_${b.id}_F${f}_Mesh`;
        floorMesh.castShadow = true;
        floorMesh.receiveShadow = true;
        floorMesh.userData = {
          buildingId: b.id,
          floor: f,
          part: 'floor',
        };

        fGroup.add(floorMesh);
        bGroup.add(fGroup);
        pickables.push(floorMesh);
      }

      const roofGeo = new THREE.ExtrudeGeometry(shape, {
        depth: ROOF_HEIGHT,
        bevelEnabled: false,
        curveSegments: 1,
      });
      roofGeo.rotateX(-Math.PI / 2);
      if (b.category === 'teaching' || b.category === 'dorm') {
        normalizeRoofUVsWorld(roofGeo, 20);
      } else if (b.category === 'dining') {
        normalizeRoofUVsWorld(roofGeo, 14);
      } else {
        roofGeo.clearGroups();
      }
      geometries.add(roofGeo);

      const roofMesh = new THREE.Mesh(roofGeo, roofMat);
      roofMesh.name = `B_${b.id}_Roof`;
      roofMesh.position.y = b.baseHeight + floors * floorHeight;
      roofMesh.castShadow = true;
      roofMesh.receiveShadow = true;
      roofMesh.userData = {
        buildingId: b.id,
        part: 'roof',
      };
      bGroup.add(roofMesh);
      pickables.push(roofMesh);
    }

    group.add(bGroup);
    buildingGroups.set(b.id, bGroup);
  }

  let isNightMode = false;

  const setNightMode = (isNight: boolean): void => {
    if (isNightMode === isNight) return;
    isNightMode = isNight;
    for (const mat of nightWindowMaterials) {
      mat.emissive.set('#ffca78');
      mat.emissiveIntensity = isNight ? 0.95 : 0;
    }
  };

  const setFloorFilter = (buildingId: string, maxFloor: number, showRoof: boolean): void => {
    const bGroup = buildingGroups.get(buildingId);
    if (!bGroup) return;
    for (const child of bGroup.children) {
      if (child.name === `B_${buildingId}_Roof` || child.userData.part === 'roof') {
        child.visible = showRoof;
      } else if (typeof child.userData.floor === 'number') {
        child.visible = child.userData.floor <= maxFloor;
      }
    }
  };

  const resetAllFloors = (): void => {
    for (const bGroup of buildingGroups.values()) {
      for (const child of bGroup.children) {
        child.visible = true;
      }
    }
  };

  const highlightBuilding = (buildingId: string | null): void => {
    if (!buildingId) {
      highlightLine.visible = false;
      return;
    }
    const bGroup = buildingGroups.get(buildingId);
    if (!bGroup) {
      highlightLine.visible = false;
      return;
    }
    highlightBounds.setFromObject(bGroup);
    if (highlightBounds.isEmpty()) {
      highlightLine.visible = false;
      return;
    }
    highlightBounds.expandByScalar(0.6);
    highlightBounds.getCenter(highlightCenter);
    highlightBounds.getSize(highlightSize);
    highlightLine.position.copy(highlightCenter);
    highlightLine.scale.copy(highlightSize);
    highlightLine.visible = true;
  };

  return {
    group,
    buildingGroups,
    pickables,
    setNightMode,
    setFloorFilter,
    resetAllFloors,
    highlightBuilding,
    dispose: () => {
      for (const geo of geometries) geo.dispose();
      for (const mat of facadeMaterials.values()) mat.dispose();
      for (const mat of roofMaterials.values()) mat.dispose();
      for (const mat of extraMaterials) mat.dispose();
      for (const tex of textures.values()) tex.dispose();
      for (const tex of extraTextures) tex.dispose();
      geometries.clear();
      facadeMaterials.clear();
      roofMaterials.clear();
      extraMaterials.clear();
      textures.clear();
      extraTextures.clear();
      nightWindowMaterials.length = 0;
      pickables.length = 0;
      buildingGroups.clear();
    },
  };
}
