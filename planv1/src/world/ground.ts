import * as THREE from 'three';
import type { CampusArea, CampusData, CampusRoad } from '../config/campus';

export interface CampusGroundResult {
  group: THREE.Group;
  collidables: THREE.Object3D[];
  dispose: () => void;
}

type RoadTier = 'arterial' | 'campusRoad' | 'footway';

const ROAD_ELEVATION: Record<RoadTier, number> = {
  arterial: 0.052,
  campusRoad: 0.06,
  footway: 0.068,
};

const MITER_LIMIT = 1.8;
const UV_REPEAT_METERS = 12;

function cleanPolygon(points: [number, number][]): [number, number][] {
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

function cleanPolyline(points: [number, number][]): [number, number][] {
  const result: [number, number][] = [];
  for (const pt of points) {
    const prev = result[result.length - 1];
    if (!prev || Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) > 1e-3) {
      result.push(pt);
    }
  }
  return result;
}

function classifyRoad(highway: string): RoadTier {
  switch (highway) {
    case 'primary':
    case 'secondary':
    case 'tertiary':
    case 'primary_link':
    case 'secondary_link':
    case 'tertiary_link':
      return 'arterial';
    case 'footway':
    case 'path':
    case 'cycleway':
    case 'track':
    case 'pedestrian':
    case 'steps':
      return 'footway';
    default:
      return 'campusRoad';
  }
}

function getAreaStyle(kind: CampusArea['kind']): { color: string; y: number } {
  switch (kind) {
    case 'track':
      return { color: '#c86b56', y: 0.04 };
    case 'pitch':
      return { color: '#78b16f', y: 0.03 };
    case 'water':
      return { color: '#5eb4e0', y: 0.025 };
    case 'green':
      return { color: '#95be84', y: 0.01 };
    default:
      return { color: '#cfd8cc', y: 0.005 };
  }
}

/**
 * 确定性伪随机函数，用于沥青/砖面微噪点生成
 */
function seededRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0xffffffff;
  };
}

/**
 * 程序化道路贴图（u: 横跨路面 [0,1]，v: 沿长度每 12m 重复）
 */
function createRoadTexture(tier: RoadTier): THREE.CanvasTexture {
  const isFootway = tier === 'footway';
  const w = isFootway ? 128 : 256;
  const h = isFootway ? 256 : 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const rand = seededRandom(tier === 'arterial' ? 101 : tier === 'campusRoad' ? 202 : 303);

  if (tier === 'arterial') {
    // 深灰沥青路面
    ctx.fillStyle = '#484f57';
    ctx.fillRect(0, 0, w, h);

    // 轻微沥青颗粒感
    for (let i = 0; i < 4500; i++) {
      const x = Math.floor(rand() * w);
      const y = Math.floor(rand() * h);
      const v = 58 + Math.floor(rand() * 34);
      ctx.fillStyle = `rgba(${v}, ${v + 4}, ${v + 9}, 0.32)`;
      ctx.fillRect(x, y, 2, 2);
    }

    // 两侧路缘石与边缘白线
    ctx.fillStyle = '#7e8792';
    ctx.fillRect(0, 0, 10, h);
    ctx.fillRect(w - 10, 0, 10, h);

    ctx.fillStyle = 'rgba(232, 236, 240, 0.78)';
    ctx.fillRect(14, 0, 5, h);
    ctx.fillRect(w - 19, 0, 5, h);

    // 中心虚线标线（12m 周期内 2 段虚线）
    ctx.fillStyle = 'rgba(241, 245, 249, 0.88)';
    ctx.fillRect(w / 2 - 4, 24, 8, 176);
    ctx.fillRect(w / 2 - 4, 280, 8, 176);
  } else if (tier === 'campusRoad') {
    // 中灰校内车行道
    ctx.fillStyle = '#67707a';
    ctx.fillRect(0, 0, w, h);

    // 细腻沥青肌理
    for (let i = 0; i < 3200; i++) {
      const x = Math.floor(rand() * w);
      const y = Math.floor(rand() * h);
      const v = 90 + Math.floor(rand() * 30);
      ctx.fillStyle = `rgba(${v}, ${v + 5}, ${v + 10}, 0.25)`;
      ctx.fillRect(x, y, 2, 2);
    }

    // 两侧浅灰路缘边线
    ctx.fillStyle = '#b4bcc6';
    ctx.fillRect(0, 0, 12, h);
    ctx.fillRect(w - 12, 0, 12, h);
    ctx.fillStyle = 'rgba(226, 232, 240, 0.55)';
    ctx.fillRect(12, 0, 4, h);
    ctx.fillRect(w - 16, 0, 4, h);
  } else {
    // 淡暖灰/浅砖色人行步道
    ctx.fillStyle = '#d3cbc0';
    ctx.fillRect(0, 0, w, h);

    const rows = 16;
    const cols = 4;
    const rh = h / rows;
    const cw = w / cols;

    for (let r = 0; r < rows; r++) {
      const offset = r % 2 === 0 ? 0 : cw * 0.5;
      for (let c = -1; c <= cols; c++) {
        const shade = Math.floor((rand() - 0.5) * 14);
        ctx.fillStyle = `rgb(${210 + shade}, ${202 + shade}, ${191 + shade})`;
        ctx.fillRect(c * cw + offset + 1, r * rh + 1, cw - 2, rh - 2);
      }
    }

    // 两侧浅石收边
    ctx.fillStyle = '#b8afa3';
    ctx.fillRect(0, 0, 6, h);
    ctx.fillRect(w - 6, 0, 6, h);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = isFootway ? 4 : 8;
  return tex;
}

interface RibbonAccumulator {
  positions: number[];
  normals: number[];
  uvs: number[];
  indices: number[];
}

function createRibbonAccumulator(): RibbonAccumulator {
  return { positions: [], normals: [], uvs: [], indices: [] };
}

function pushVertex(
  acc: RibbonAccumulator,
  x: number,
  y: number,
  z: number,
  u: number,
  v: number,
): number {
  const idx = acc.positions.length / 3;
  acc.positions.push(x, y, z);
  acc.normals.push(0, 1, 0);
  acc.uvs.push(u, v);
  return idx;
}

/**
 * 写入一个保证法线朝上的三角形（CCW 绕序，+Y）
 */
function pushUpwardTri(
  acc: RibbonAccumulator,
  ax: number,
  az: number,
  au: number,
  av: number,
  bx: number,
  bz: number,
  bu: number,
  bv: number,
  cx: number,
  cz: number,
  cu: number,
  cv: number,
  y: number,
): void {
  const abx = bx - ax;
  const abz = bz - az;
  const acx = cx - ax;
  const acz = cz - az;
  // (b - a) x (c - a) 的 Y 分量 = abz * acx - abx * acz
  const crossY = abz * acx - abx * acz;
  const ia = pushVertex(acc, ax, y, az, au, av);
  const ib = pushVertex(acc, bx, y, bz, bu, bv);
  const ic = pushVertex(acc, cx, y, cz, cu, cv);
  if (crossY >= 0) {
    acc.indices.push(ia, ib, ic);
  } else {
    acc.indices.push(ia, ic, ib);
  }
}

/**
 * 将单条折线道路以限制斜接（miter limit ≤ 1.8×半宽）+ 外侧圆角扇形写入带状网格缓冲
 */
function appendRoadRibbon(acc: RibbonAccumulator, road: CampusRoad, y: number): void {
  const rawPts = cleanPolyline(road.points);
  if (rawPts.length < 2) return;

  // 数据坐标 (x, y) -> Three.js 平面 (x, z = -y)
  const pts: [number, number][] = rawPts.map(([x, ry]) => [x, -ry]);
  const segCount = pts.length - 1;
  const hw = Math.max(road.width, 1.0) * 0.5;

  const dirs: [number, number][] = [];
  const norms: [number, number][] = []; // 左侧单位法向量 (dz, -dx)
  const cumLen: number[] = [0];

  for (let i = 0; i < segCount; i++) {
    const dx = pts[i + 1][0] - pts[i][0];
    const dz = pts[i + 1][1] - pts[i][1];
    const len = Math.hypot(dx, dz);
    const ux = dx / len;
    const uz = dz / len;
    dirs.push([ux, uz]);
    norms.push([uz, -ux]);
    cumLen.push(cumLen[i] + len);
  }

  // 每个拐角计算是否可安全斜接
  const segStartLeft: [number, number][] = new Array(segCount);
  const segStartRight: [number, number][] = new Array(segCount);
  const segEndLeft: [number, number][] = new Array(segCount);
  const segEndRight: [number, number][] = new Array(segCount);

  // 起点
  segStartLeft[0] = [pts[0][0] + norms[0][0] * hw, pts[0][1] + norms[0][1] * hw];
  segStartRight[0] = [pts[0][0] - norms[0][0] * hw, pts[0][1] - norms[0][1] * hw];

  // 终点
  const last = segCount - 1;
  segEndLeft[last] = [pts[segCount][0] + norms[last][0] * hw, pts[segCount][1] + norms[last][1] * hw];
  segEndRight[last] = [pts[segCount][0] - norms[last][0] * hw, pts[segCount][1] - norms[last][1] * hw];

  // 中间拐角
  for (let i = 1; i < segCount; i++) {
    const [px, pz] = pts[i];
    const nPrev = norms[i - 1];
    const nCurr = norms[i];
    const dPrev = dirs[i - 1];
    const dCurr = dirs[i];
    const vCoord = cumLen[i] / UV_REPEAT_METERS;

    const bx = nPrev[0] + nCurr[0];
    const bz = nPrev[1] + nCurr[1];
    const bLen = Math.hypot(bx, bz);

    let usedMiter = false;
    if (bLen > 1e-4) {
      const mx = bx / bLen;
      const mz = bz / bLen;
      const dot = mx * nCurr[0] + mz * nCurr[1];
      if (dot > 1e-4 && 1 / dot <= MITER_LIMIT) {
        const scale = hw / dot;
        const lx = px + mx * scale;
        const lz = pz + mz * scale;
        const rx = px - mx * scale;
        const rz = pz - mz * scale;
        segEndLeft[i - 1] = [lx, lz];
        segEndRight[i - 1] = [rx, rz];
        segStartLeft[i] = [lx, lz];
        segStartRight[i] = [rx, rz];
        usedMiter = true;
      }
    }

    if (!usedMiter) {
      // 超过斜接上限或近乎掉头：平切两端并补外侧小扇形，消除缝隙与尖刺
      segEndLeft[i - 1] = [px + nPrev[0] * hw, pz + nPrev[1] * hw];
      segEndRight[i - 1] = [px - nPrev[0] * hw, pz - nPrev[1] * hw];
      segStartLeft[i] = [px + nCurr[0] * hw, pz + nCurr[1] * hw];
      segStartRight[i] = [px - nCurr[0] * hw, pz - nCurr[1] * hw];

      // 判定外侧转角方向
      const turnCross = dPrev[0] * dCurr[1] - dPrev[1] * dCurr[0];
      const sideSign = turnCross >= 0 ? 1 : -1;
      const edgeU = sideSign > 0 ? 0 : 1;

      const a0 = Math.atan2(nPrev[1] * sideSign, nPrev[0] * sideSign);
      const a1 = Math.atan2(nCurr[1] * sideSign, nCurr[0] * sideSign);
      let delta = a1 - a0;
      while (delta > Math.PI) delta -= Math.PI * 2;
      while (delta < -Math.PI) delta += Math.PI * 2;

      const steps = Math.max(2, Math.min(6, Math.ceil(Math.abs(delta) / (Math.PI / 6))));
      for (let s = 0; s < steps; s++) {
        const t0 = a0 + (delta * s) / steps;
        const t1 = a0 + (delta * (s + 1)) / steps;
        pushUpwardTri(
          acc,
          px,
          pz,
          0.5,
          vCoord,
          px + Math.cos(t0) * hw,
          pz + Math.sin(t0) * hw,
          edgeU,
          vCoord,
          px + Math.cos(t1) * hw,
          pz + Math.sin(t1) * hw,
          edgeU,
          vCoord,
          y,
        );
      }
    }
  }

  // 生成每段四边形带
  for (let i = 0; i < segCount; i++) {
    const v0 = cumLen[i] / UV_REPEAT_METERS;
    const v1 = cumLen[i + 1] / UV_REPEAT_METERS;
    const [l0x, l0z] = segStartLeft[i];
    const [r0x, r0z] = segStartRight[i];
    const [l1x, l1z] = segEndLeft[i];
    const [r1x, r1z] = segEndRight[i];

    const iL0 = pushVertex(acc, l0x, y, l0z, 0, v0);
    const iR0 = pushVertex(acc, r0x, y, r0z, 1, v0);
    const iL1 = pushVertex(acc, l1x, y, l1z, 0, v1);
    const iR1 = pushVertex(acc, r1x, y, r1z, 1, v1);

    // 校验绕序确保法线朝上 (+Y)
    const abx = r0x - l0x;
    const abz = r0z - l0z;
    const acx = l1x - l0x;
    const acz = l1z - l0z;
    const crossY = abz * acx - abx * acz;
    if (crossY >= 0) {
      acc.indices.push(iL0, iR0, iL1, iR0, iR1, iL1);
    } else {
      acc.indices.push(iL0, iL1, iR0, iR0, iL1, iR1);
    }
  }
}

function buildMergedRoads(
  roads: CampusRoad[],
  group: THREE.Group,
  geometries: THREE.BufferGeometry[],
  materials: THREE.Material[],
  textures: THREE.Texture[],
): void {
  const buckets: Record<RoadTier, RibbonAccumulator> = {
    arterial: createRibbonAccumulator(),
    campusRoad: createRibbonAccumulator(),
    footway: createRibbonAccumulator(),
  };

  for (const road of roads) {
    const tier = classifyRoad(road.highway);
    appendRoadRibbon(buckets[tier], road, ROAD_ELEVATION[tier]);
  }

  const tierMeta: { tier: RoadTier; name: string; roughness: number }[] = [
    { tier: 'arterial', name: 'Roads_Arterial', roughness: 0.88 },
    { tier: 'campusRoad', name: 'Roads_Campus', roughness: 0.9 },
    { tier: 'footway', name: 'Roads_Footway', roughness: 0.94 },
  ];

  for (const { tier, name, roughness } of tierMeta) {
    const acc = buckets[tier];
    if (acc.positions.length === 0) continue;

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(acc.positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(acc.normals, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(acc.uvs, 2));
    geo.setIndex(acc.indices);
    geo.computeBoundingSphere();

    const tex = createRoadTexture(tier);
    const mat = new THREE.MeshStandardMaterial({
      map: tex,
      roughness,
      metalness: 0.02,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });

    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = name;
    mesh.receiveShadow = true;
    group.add(mesh);

    geometries.push(geo);
    materials.push(mat);
    textures.push(tex);
  }
}

/**
 * 东操场底层架空柱廊侧面纹理（1 Mesh = 1 Draw Call 表现整层架空）
 */
function createPilotiFacadeTexture(): THREE.CanvasTexture {
  const w = 256;
  const h = 128;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#dde1e5';
  ctx.fillRect(0, 0, w, 30);
  ctx.fillRect(0, h - 10, w, 10);

  ctx.fillStyle = '#333b42';
  ctx.fillRect(0, 30, w, h - 40);

  const grad = ctx.createLinearGradient(0, 30, 0, h - 10);
  grad.addColorStop(0, 'rgba(12, 16, 20, 0.55)');
  grad.addColorStop(1, 'rgba(40, 48, 56, 0.15)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 30, w, h - 40);

  ctx.fillStyle = '#cfd4da';
  ctx.fillRect(0, 30, 26, h - 30);
  ctx.fillRect(116, 30, 24, h - 30);
  ctx.fillRect(230, 30, 26, h - 30);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 4;
  return tex;
}

/**
 * 标准 400m 田径场高清程序化贴图（1024×1536）
 */
function createTrackFieldTexture(): THREE.CanvasTexture {
  const w = 1024;
  const h = 1536;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#cfd4d8';
  ctx.fillRect(0, 0, w, h);

  const cx = w / 2;
  const cy = h / 2;
  const outerR = 445;
  const innerR = 335;
  const straightHalf = 278;

  const stadiumPath = (r: number) => {
    ctx.beginPath();
    ctx.arc(cx, cy - straightHalf, r, Math.PI, 0, false);
    ctx.lineTo(cx + r, cy + straightHalf);
    ctx.arc(cx, cy + straightHalf, r, 0, Math.PI, false);
    ctx.closePath();
  };

  stadiumPath(outerR + 8);
  ctx.fillStyle = '#e6e8ea';
  ctx.fill();

  stadiumPath(outerR);
  ctx.fillStyle = '#b94f3c';
  ctx.fill();

  const lanes = 8;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
  ctx.lineWidth = 3;
  for (let i = 0; i <= lanes; i++) {
    const r = innerR + ((outerR - innerR) * i) / lanes;
    stadiumPath(r);
    ctx.stroke();
  }

  stadiumPath(innerR);
  ctx.fillStyle = '#488d50';
  ctx.fill();

  const pitchW = 560;
  const pitchH = 880;
  const px = cx - pitchW / 2;
  const py = cy - pitchH / 2;

  ctx.save();
  ctx.beginPath();
  ctx.rect(px, py, pitchW, pitchH);
  ctx.clip();
  const stripes = 12;
  const sh = pitchH / stripes;
  for (let i = 0; i < stripes; i++) {
    ctx.fillStyle = i % 2 === 0 ? '#3f8a4c' : '#4a9857';
    ctx.fillRect(px, py + i * sh, pitchW, sh + 1);
  }
  ctx.restore();

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
  ctx.lineWidth = 5;
  ctx.strokeRect(px, py, pitchW, pitchH);

  ctx.beginPath();
  ctx.moveTo(px, cy);
  ctx.lineTo(px + pitchW, cy);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy, 76, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(cx, cy, 6, 0, Math.PI * 2);
  ctx.fill();

  const drawPenalty = (isTop: boolean) => {
    const boxW = 320;
    const boxH = 132;
    const smallW = 152;
    const smallH = 48;
    const y0 = isTop ? py : py + pitchH - boxH;
    const sy0 = isTop ? py : py + pitchH - smallH;
    ctx.strokeRect(cx - boxW / 2, y0, boxW, boxH);
    ctx.strokeRect(cx - smallW / 2, sy0, smallW, smallH);

    const spotY = isTop ? py + 92 : py + pitchH - 92;
    ctx.beginPath();
    ctx.arc(cx, spotY, 5, 0, Math.PI * 2);
    ctx.fill();

    ctx.beginPath();
    if (isTop) {
      ctx.arc(cx, spotY, 72, 0.62, Math.PI - 0.62);
    } else {
      ctx.arc(cx, spotY, 72, Math.PI + 0.62, -0.62);
    }
    ctx.stroke();
  };
  drawPenalty(true);
  drawPenalty(false);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/**
 * 室外球场程序化共享贴图（篮球红绿 / 篮球蓝 / 网球绿）
 */
function createCourtTexture(
  variant: 'basketball_rg' | 'basketball_blue' | 'tennis_green',
): THREE.CanvasTexture {
  const w = 512;
  const h = 768;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  const isTennis = variant === 'tennis_green';
  const apronColor = variant === 'basketball_blue' ? '#b86250' : '#b85644';
  const courtColor =
    variant === 'basketball_blue'
      ? '#3a6ea5'
      : variant === 'tennis_green'
        ? '#397b55'
        : '#498b5b';

  ctx.fillStyle = apronColor;
  ctx.fillRect(0, 0, w, h);

  const padX = 56;
  const padY = 64;
  const cw = w - padX * 2;
  const ch = h - padY * 2;
  const cx = w / 2;
  const cy = h / 2;

  ctx.fillStyle = courtColor;
  ctx.fillRect(padX, padY, cw, ch);

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
  ctx.lineWidth = 6;
  ctx.strokeRect(padX, padY, cw, ch);

  if (isTennis) {
    const singlesOffset = 46;
    ctx.beginPath();
    ctx.moveTo(padX + singlesOffset, padY);
    ctx.lineTo(padX + singlesOffset, padY + ch);
    ctx.moveTo(padX + cw - singlesOffset, padY);
    ctx.lineTo(padX + cw - singlesOffset, padY + ch);
    ctx.stroke();

    const srvOffset = Math.round(ch * 0.22);
    ctx.beginPath();
    ctx.moveTo(padX + singlesOffset, cy - srvOffset);
    ctx.lineTo(padX + cw - singlesOffset, cy - srvOffset);
    ctx.moveTo(padX + singlesOffset, cy + srvOffset);
    ctx.lineTo(padX + cw - singlesOffset, cy + srvOffset);
    ctx.moveTo(cx, cy - srvOffset);
    ctx.lineTo(cx, cy + srvOffset);
    ctx.stroke();

    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 9;
    ctx.beginPath();
    ctx.moveTo(padX - 14, cy);
    ctx.lineTo(padX + cw + 14, cy);
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.moveTo(padX, cy);
    ctx.lineTo(padX + cw, cy);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, 52, 0, Math.PI * 2);
    ctx.stroke();

    const drawEnd = (isTop: boolean) => {
      const keyW = 136;
      const keyH = 148;
      const ky = isTop ? padY : padY + ch - keyH;
      ctx.fillStyle = '#a84737';
      ctx.fillRect(cx - keyW / 2, ky, keyW, keyH);
      ctx.strokeRect(cx - keyW / 2, ky, keyW, keyH);

      const ftY = isTop ? padY + keyH : padY + ch - keyH;
      ctx.beginPath();
      ctx.arc(cx, ftY, 50, isTop ? 0 : Math.PI, isTop ? Math.PI : Math.PI * 2);
      ctx.stroke();

      ctx.beginPath();
      const arcCenterY = isTop ? padY + 42 : padY + ch - 42;
      ctx.arc(cx, arcCenterY, 168, isTop ? 0.14 : Math.PI + 0.14, isTop ? Math.PI - 0.14 : -0.14);
      ctx.stroke();
    };
    drawEnd(true);
    drawEnd(false);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * 重建架空东操场（底层架空基座 + 顶面 400m 标准田径场 + 西侧 7 级阶梯看台与白色雨棚，5 Draw Calls）
 */
function buildElevatedEastTrack(
  pts: [number, number][],
  group: THREE.Group,
  collidables: THREE.Object3D[],
  geometries: THREE.BufferGeometry[],
  materials: THREE.Material[],
  textures: THREE.Texture[],
): void {
  const ELEV = 4.2;

  const shape = new THREE.Shape();
  shape.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) {
    shape.lineTo(pts[i][0], pts[i][1]);
  }
  shape.closePath();

  // 1) 底层架空基座（1 Draw Call）
  const plinthGeo = new THREE.ExtrudeGeometry(shape, {
    depth: ELEV,
    bevelEnabled: false,
    curveSegments: 1,
  });
  plinthGeo.rotateX(-Math.PI / 2);

  const posAttr = plinthGeo.getAttribute('position') as THREE.BufferAttribute;
  const uvAttr = plinthGeo.getAttribute('uv') as THREE.BufferAttribute;
  const normAttr = plinthGeo.getAttribute('normal') as THREE.BufferAttribute;
  const sideGroups = plinthGeo.groups.filter((g) => g.materialIndex === 1);
  const capGroups = plinthGeo.groups.filter((g) => g.materialIndex === 0);

  for (const grp of capGroups) {
    const end = grp.start + grp.count;
    for (let i = grp.start; i < end; i++) {
      uvAttr.setXY(i, 0.5, 0.08);
    }
  }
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
        uvAttr.setXY(idx, (vx * tx + vz * tz) / 10.5, THREE.MathUtils.clamp(vy / ELEV, 0, 1));
      }
    }
  }
  uvAttr.needsUpdate = true;
  plinthGeo.clearGroups();

  const pilotiTex = createPilotiFacadeTexture();
  const pilotiMat = new THREE.MeshStandardMaterial({
    map: pilotiTex,
    roughness: 0.88,
    metalness: 0.04,
  });
  const plinthMesh = new THREE.Mesh(plinthGeo, pilotiMat);
  plinthMesh.name = 'EastTrack_Plinth';
  plinthMesh.castShadow = true;
  plinthMesh.receiveShadow = true;
  group.add(plinthMesh);
  collidables.push(plinthMesh);
  geometries.push(plinthGeo);
  materials.push(pilotiMat);
  textures.push(pilotiTex);

  // 2) 顶面标准 400m 田径场（1 Draw Call）
  const trackTex = createTrackFieldTexture();
  const trackGeo = new THREE.PlaneGeometry(108, 184);
  trackGeo.rotateX(-Math.PI / 2);
  const trackMat = new THREE.MeshStandardMaterial({
    map: trackTex,
    roughness: 0.86,
    metalness: 0.02,
  });
  const trackMesh = new THREE.Mesh(trackGeo, trackMat);
  trackMesh.name = 'EastTrack_Surface';
  trackMesh.position.set(257.0, ELEV + 0.06, -73.86);
  trackMesh.receiveShadow = true;
  group.add(trackMesh);
  collidables.push(trackMesh);
  geometries.push(trackGeo);
  materials.push(trackMat);
  textures.push(trackTex);

  // 3) 西侧 7 级阶梯看台体块（1 Draw Call）
  const standShape = new THREE.Shape();
  standShape.moveTo(0, 0);
  standShape.lineTo(12.2, 0);
  const steps = 7;
  for (let i = 0; i < steps; i++) {
    const xRight = 12.2 - i * 1.45;
    const yTop = (i + 1) * 0.72;
    standShape.lineTo(xRight, yTop);
    if (i < steps - 1) {
      standShape.lineTo(xRight - 1.45, yTop);
    }
  }
  standShape.lineTo(0, steps * 0.72);
  standShape.closePath();

  const standGeo = new THREE.ExtrudeGeometry(standShape, {
    depth: 90,
    bevelEnabled: false,
    curveSegments: 1,
  });
  standGeo.clearGroups();
  const standMat = new THREE.MeshStandardMaterial({
    color: '#c9c4bc',
    roughness: 0.88,
    metalness: 0.03,
  });
  const standMesh = new THREE.Mesh(standGeo, standMat);
  standMesh.name = 'EastTrack_Grandstand';
  standMesh.position.set(194.2, ELEV + 0.05, -119.0);
  standMesh.castShadow = true;
  standMesh.receiveShadow = true;
  group.add(standMesh);
  collidables.push(standMesh);
  geometries.push(standGeo);
  materials.push(standMat);

  // 4) 标志性白色悬挑钢架雨棚（1 Draw Call）
  const canopyGeo = new THREE.BoxGeometry(15.6, 0.55, 92);
  const canopyMat = new THREE.MeshStandardMaterial({
    color: '#f2f5f8',
    roughness: 0.45,
    metalness: 0.16,
  });
  const canopyMesh = new THREE.Mesh(canopyGeo, canopyMat);
  canopyMesh.name = 'EastTrack_Canopy';
  canopyMesh.position.set(201.4, ELEV + 8.9, -74.0);
  canopyMesh.rotation.z = -0.065;
  canopyMesh.castShadow = true;
  canopyMesh.receiveShadow = true;
  group.add(canopyMesh);
  geometries.push(canopyGeo);
  materials.push(canopyMat);

  // 5) 钢架支撑立柱（InstancedMesh: 8 根, 1 Draw Call）
  const colGeo = new THREE.CylinderGeometry(0.24, 0.28, 9.2, 8);
  const colMat = new THREE.MeshStandardMaterial({
    color: '#cbd5e1',
    roughness: 0.42,
    metalness: 0.55,
  });
  const colsInst = new THREE.InstancedMesh(colGeo, colMat, 8);
  colsInst.name = 'EastTrack_CanopyColumns';
  colsInst.castShadow = true;
  const dummy = new THREE.Object3D();
  for (let i = 0; i < 8; i++) {
    const z = -115 + (i * 82) / 7;
    dummy.position.set(195.8, ELEV + 4.6, z);
    dummy.updateMatrix();
    colsInst.setMatrixAt(i, dummy.matrix);
  }
  colsInst.instanceMatrix.needsUpdate = true;
  group.add(colsInst);
  geometries.push(colGeo);
  materials.push(colMat);
}

/**
 * 室外球场群（西侧宿舍 4 片红绿篮球场 InstancedMesh + 南侧广场网球场/蓝篮球场，3 Draw Calls）
 */
function buildOutdoorCourts(
  group: THREE.Group,
  geometries: THREE.BufferGeometry[],
  materials: THREE.Material[],
  textures: THREE.Texture[],
): void {
  const courtY = 0.062;

  const rgTex = createCourtTexture('basketball_rg');
  const rgGeo = new THREE.PlaneGeometry(16.6, 29.0);
  rgGeo.rotateX(-Math.PI / 2);
  const rgMat = new THREE.MeshStandardMaterial({
    map: rgTex,
    roughness: 0.88,
    metalness: 0.0,
  });
  const rgInst = new THREE.InstancedMesh(rgGeo, rgMat, 4);
  rgInst.name = 'WestDorm_BasketballCourts';
  rgInst.receiveShadow = true;
  const dummy = new THREE.Object3D();
  const startX = -239.0;
  const stepX = 18.0;
  for (let i = 0; i < 4; i++) {
    dummy.position.set(startX + i * stepX, courtY, -41.0);
    dummy.updateMatrix();
    rgInst.setMatrixAt(i, dummy.matrix);
  }
  rgInst.instanceMatrix.needsUpdate = true;
  group.add(rgInst);
  geometries.push(rgGeo);
  materials.push(rgMat);
  textures.push(rgTex);

  const tennisTex = createCourtTexture('tennis_green');
  const tennisGeo = new THREE.PlaneGeometry(18.0, 26.0);
  tennisGeo.rotateX(-Math.PI / 2);
  const tennisMat = new THREE.MeshStandardMaterial({
    map: tennisTex,
    roughness: 0.88,
    metalness: 0.0,
  });
  const tennisMesh = new THREE.Mesh(tennisGeo, tennisMat);
  tennisMesh.name = 'SouthPlaza_TennisCourt';
  tennisMesh.position.set(-215.0, courtY, 67.0);
  tennisMesh.receiveShadow = true;
  group.add(tennisMesh);
  geometries.push(tennisGeo);
  materials.push(tennisMat);
  textures.push(tennisTex);

  const blueTex = createCourtTexture('basketball_blue');
  const blueGeo = new THREE.PlaneGeometry(18.0, 26.0);
  blueGeo.rotateX(-Math.PI / 2);
  const blueMat = new THREE.MeshStandardMaterial({
    map: blueTex,
    roughness: 0.88,
    metalness: 0.0,
  });
  const blueMesh = new THREE.Mesh(blueGeo, blueMat);
  blueMesh.name = 'SouthPlaza_BlueBasketballCourt';
  blueMesh.position.set(-194.0, courtY, 67.0);
  blueMesh.receiveShadow = true;
  group.add(blueMesh);
  geometries.push(blueGeo);
  materials.push(blueMat);
  textures.push(blueTex);
}

export function buildCampusGround(data: CampusData): CampusGroundResult {
  const group = new THREE.Group();
  group.name = 'CampusGround';

  const collidables: THREE.Object3D[] = [];
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const textures: THREE.Texture[] = [];

  // 1. 大地面底板 (1600m × 1600m, 1 Draw Call)
  const baseGeo = new THREE.PlaneGeometry(1600, 1600);
  baseGeo.rotateX(-Math.PI / 2);
  const baseMat = new THREE.MeshStandardMaterial({
    color: '#dce5d8',
    roughness: 0.96,
    metalness: 0.0,
  });
  const baseMesh = new THREE.Mesh(baseGeo, baseMat);
  baseMesh.name = 'GroundBase';
  baseMesh.position.y = -0.05;
  baseMesh.receiveShadow = true;
  group.add(baseMesh);
  collidables.push(baseMesh);
  geometries.push(baseGeo);
  materials.push(baseMat);

  // 2. 区域网格（按类型复用材质；东操场专属架空重建；水体清透柔和光泽）
  const areaMatCache = new Map<string, THREE.MeshStandardMaterial>();
  const getAreaMaterial = (kind: CampusArea['kind'], color: string): THREE.MeshStandardMaterial => {
    const key = `${kind}:${color}`;
    const cached = areaMatCache.get(key);
    if (cached) return cached;
    const mat =
      kind === 'water'
        ? new THREE.MeshStandardMaterial({
            color: '#5eb4e0',
            roughness: 0.18,
            metalness: 0.08,
          })
        : new THREE.MeshStandardMaterial({
            color,
            roughness: 0.92,
            metalness: 0.0,
          });
    areaMatCache.set(key, mat);
    materials.push(mat);
    return mat;
  };

  for (const area of data.areas) {
    const pts = cleanPolygon(area.points);
    if (pts.length < 3) continue;

    if (area.id === 'east_track') {
      buildElevatedEastTrack(pts, group, collidables, geometries, materials, textures);
      continue;
    }

    if (area.kind === 'campus_boundary') {
      const linePts = pts.map(([x, y]) => new THREE.Vector3(x, 0.16, -y));
      const lineGeo = new THREE.BufferGeometry().setFromPoints(linePts);
      const lineMat = new THREE.LineDashedMaterial({
        color: '#d97706',
        dashSize: 12,
        gapSize: 6,
      });
      const loop = new THREE.LineLoop(lineGeo, lineMat);
      loop.name = `Area_${area.id}_Boundary`;
      loop.computeLineDistances();
      group.add(loop);
      geometries.push(lineGeo);
      materials.push(lineMat);
      continue;
    }

    const shape = new THREE.Shape();
    shape.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) {
      shape.lineTo(pts[i][0], pts[i][1]);
    }
    shape.closePath();

    const { color, y } = getAreaStyle(area.kind);
    const geo = new THREE.ShapeGeometry(shape);
    geo.rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(geo, getAreaMaterial(area.kind, color));
    mesh.name = `Area_${area.id}`;
    mesh.position.y = y;
    mesh.receiveShadow = true;
    group.add(mesh);
    geometries.push(geo);
  }

  // 3. 室外球场群（3 Draw Calls）
  buildOutdoorCourts(group, geometries, materials, textures);

  // 4. 分级合并道路带状网格（3 Draw Calls）
  buildMergedRoads(data.roads, group, geometries, materials, textures);

  return {
    group,
    collidables,
    dispose: () => {
      for (const geo of geometries) geo.dispose();
      for (const mat of materials) mat.dispose();
      for (const tex of textures) tex.dispose();
      areaMatCache.clear();
    },
  };
}
