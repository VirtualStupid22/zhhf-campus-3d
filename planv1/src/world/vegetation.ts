import * as THREE from 'three';
import {
  type CampusArea,
  type CampusData,
  type CampusRoad,
  localToThree,
} from '../config/campus';

export interface CampusVegetationResult {
  group: THREE.Group;
  counts: { trees: number; lamps: number; benches: number };
  setNightMode: (night: boolean) => void;
  dispose: () => void;
}

interface AABB {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

interface Polygon2D {
  points: [number, number][];
  box: AABB;
}

interface Segment2D {
  ax: number;
  ay: number;
  bx: number;
  by: number;
  box: AABB;
  roadIndex: number;
  halfWidth: number;
}

interface TreePlacement {
  x: number;
  y: number;
  scale: number;
  squashY: number;
  rotY: number;
  trunkHeightScale: number;
  colorIndex: number;
}

interface LampPlacement {
  x: number;
  y: number;
}

interface BenchPlacement {
  x: number;
  y: number;
  angleRad: number; // 数据层平面朝向角，转换到 Three.js Y 轴旋转
}

const FIXED_SEED = 0x5a484846; // "ZHHF"

const CANOPY_COLORS = [
  '#4d8b55',
  '#5c9c5e',
  '#3f7a4d',
  '#6eab67',
] as const;

// 避开 ground.ts 新建的室外球场（数据层 2D 坐标）
const OUTDOOR_COURTS: AABB[] = [
  { minX: -252, maxX: -172, minY: 22, maxY: 60 },   // 演艺中心北侧篮球场群
  { minX: -232, maxX: -178, minY: -78, maxY: -56 }, // 演艺中心南侧广场球场
];

const BUILDING_MARGIN = 3.5;
const WATER_TRACK_PITCH_MARGIN = 2.0;
const ROAD_TREE_MARGIN = 1.4;
const COURT_MARGIN = 1.2;

const STREET_TREE_SPACING = 16;
const STREET_TREE_MIN_DIST = 7.5;
const CLUSTER_TREE_MIN_DIST = 10.0;
const MAX_TREES = 360;

const LAMP_SPACING = 28;
const LAMP_MIN_DIST = 18.0;
const MAX_LAMPS = 92;

const BENCH_MIN_DIST = 11.0;
const MAX_BENCHES = 26;

/** Mulberry32 确定性伪随机数生成器 */
function createRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function computeAABB(points: [number, number][]): AABB {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < points.length; i++) {
    const [x, y] = points[i];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return { minX, maxX, minY, maxY };
}

function buildPolygon2D(points: [number, number][]): Polygon2D | null {
  if (points.length < 3) return null;
  return { points, box: computeAABB(points) };
}

function inAABB(x: number, y: number, box: AABB, pad = 0): boolean {
  return (
    x >= box.minX - pad &&
    x <= box.maxX + pad &&
    y >= box.minY - pad &&
    y <= box.maxY + pad
  );
}

function pointToSegmentDistSq(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-8) {
    const ex = px - ax;
    const ey = py - ay;
    return ex * ex + ey * ey;
  }
  let t = ((px - ax) * dx + (py - ay) * dy) / lenSq;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  const ex = px - cx;
  const ey = py - cy;
  return ex * ex + ey * ey;
}

function pointInPolygon(x: number, y: number, poly: [number, number][]): boolean {
  let inside = false;
  const n = poly.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = poly[i][0];
    const yi = poly[i][1];
    const xj = poly[j][0];
    const yj = poly[j][1];
    const intersect =
      yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function isInsideOrNearPolygon(
  x: number,
  y: number,
  poly: Polygon2D,
  margin: number,
): boolean {
  if (!inAABB(x, y, poly.box, margin)) return false;
  if (pointInPolygon(x, y, poly.points)) return true;
  if (margin <= 0) return false;
  const marginSq = margin * margin;
  const pts = poly.points;
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const [ax, ay] = pts[i];
    const [bx, by] = pts[(i + 1) % n];
    if (pointToSegmentDistSq(x, y, ax, ay, bx, by) < marginSq) {
      return true;
    }
  }
  return false;
}

function isPointNearPolygonEdge(
  x: number,
  y: number,
  poly: Polygon2D,
  margin: number,
): boolean {
  if (!inAABB(x, y, poly.box, margin)) return false;
  const marginSq = margin * margin;
  const pts = poly.points;
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const [ax, ay] = pts[i];
    const [bx, by] = pts[(i + 1) % n];
    if (pointToSegmentDistSq(x, y, ax, ay, bx, by) < marginSq) {
      return true;
    }
  }
  return false;
}

/** 简单 2D 空间网格，用于高速最小间距去重 */
class SpatialGrid {
  private readonly cellSize: number;
  private readonly cells = new Map<string, [number, number][]>();

  constructor(cellSize: number) {
    this.cellSize = Math.max(1, cellSize);
  }

  private key(cx: number, cy: number): string {
    return `${cx},${cy}`;
  }

  hasWithin(x: number, y: number, minDist: number): boolean {
    const cx = Math.floor(x / this.cellSize);
    const cy = Math.floor(y / this.cellSize);
    const range = Math.ceil(minDist / this.cellSize);
    const minDistSq = minDist * minDist;

    for (let dx = -range; dx <= range; dx++) {
      for (let dy = -range; dy <= range; dy++) {
        const list = this.cells.get(this.key(cx + dx, cy + dy));
        if (!list) continue;
        for (let i = 0; i < list.length; i++) {
          const px = list[i][0] - x;
          const py = list[i][1] - y;
          if (px * px + py * py < minDistSq) return true;
        }
      }
    }
    return false;
  }

  add(x: number, y: number): void {
    const cx = Math.floor(x / this.cellSize);
    const cy = Math.floor(y / this.cellSize);
    const k = this.key(cx, cy);
    let list = this.cells.get(k);
    if (!list) {
      list = [];
      this.cells.set(k, list);
    }
    list.push([x, y]);
  }
}

interface PolylineSample {
  x: number;
  y: number;
  tx: number; // 单位切向 X
  ty: number; // 单位切向 Y
}

function samplePolyline(
  points: [number, number][],
  step: number,
  startOffset = step * 0.5,
): PolylineSample[] {
  const out: PolylineSample[] = [];
  if (points.length < 2 || step <= 0) return out;

  let nextDist = startOffset;
  let accum = 0;

  for (let i = 1; i < points.length; i++) {
    const [ax, ay] = points[i - 1];
    const [bx, by] = points[i];
    const dx = bx - ax;
    const dy = by - ay;
    const segLen = Math.hypot(dx, dy);
    if (segLen < 1e-4) continue;

    const tx = dx / segLen;
    const ty = dy / segLen;

    while (accum + segLen >= nextDist) {
      const localDist = nextDist - accum;
      out.push({
        x: ax + tx * localDist,
        y: ay + ty * localDist,
        tx,
        ty,
      });
      nextDist += step;
    }
    accum += segLen;
  }

  return out;
}

function collectRoadSegments(roads: CampusRoad[]): Segment2D[] {
  const segments: Segment2D[] = [];
  for (let rIdx = 0; rIdx < roads.length; rIdx++) {
    const road = roads[rIdx];
    const halfWidth = Math.max(1.0, (road.width || 4) / 2);
    const pts = road.points;
    for (let i = 1; i < pts.length; i++) {
      const [ax, ay] = pts[i - 1];
      const [bx, by] = pts[i];
      if (Math.hypot(bx - ax, by - ay) < 1e-4) continue;
      segments.push({
        ax,
        ay,
        bx,
        by,
        box: {
          minX: Math.min(ax, bx),
          maxX: Math.max(ax, bx),
          minY: Math.min(ay, by),
          maxY: Math.max(ay, by),
        },
        roadIndex: rIdx,
        halfWidth,
      });
    }
  }
  return segments;
}

function isNearAnyRoad(
  x: number,
  y: number,
  segments: Segment2D[],
  extraMargin: number,
  ignoreRoadIndex = -1,
): boolean {
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (seg.roadIndex === ignoreRoadIndex) continue;
    const threshold = seg.halfWidth + extraMargin;
    if (!inAABB(x, y, seg.box, threshold)) continue;
    if (
      pointToSegmentDistSq(x, y, seg.ax, seg.ay, seg.bx, seg.by) <
      threshold * threshold
    ) {
      return true;
    }
  }
  return false;
}

function isInsideCampusAreas(
  x: number,
  y: number,
  boundary: Polygon2D | null,
  extraMargin = 0,
): boolean {
  if (!boundary) {
    return x >= -480 && x <= 380 && y >= -360 && y <= 240;
  }
  return isInsideOrNearPolygon(x, y, boundary, extraMargin);
}

function intersectsOutdoorCourt(x: number, y: number, margin: number): boolean {
  for (let i = 0; i < OUTDOOR_COURTS.length; i++) {
    if (inAABB(x, y, OUTDOOR_COURTS[i], margin)) return true;
  }
  return false;
}

function pickPolygon(areas: CampusArea[], kind: CampusArea['kind']): Polygon2D[] {
  const result: Polygon2D[] = [];
  for (let i = 0; i < areas.length; i++) {
    const area = areas[i];
    if (area.kind !== kind) continue;
    const poly = buildPolygon2D(area.points);
    if (poly) result.push(poly);
  }
  return result;
}

export function buildCampusVegetation(data: CampusData): CampusVegetationResult {
  const rng = createRng(FIXED_SEED);
  const group = new THREE.Group();
  group.name = 'CampusVegetation';

  // 预处理禁区几何体
  const buildingPolys: Polygon2D[] = [];
  for (let i = 0; i < data.buildings.length; i++) {
    const poly = buildPolygon2D(data.buildings[i].footprint);
    if (poly) buildingPolys.push(poly);
  }

  const forbiddenAreaPolys: Polygon2D[] = [
    ...pickPolygon(data.areas, 'water'),
    ...pickPolygon(data.areas, 'track'),
    ...pickPolygon(data.areas, 'pitch'),
  ];

  const waterPolys = pickPolygon(data.areas, 'water');
  const greenPolys = pickPolygon(data.areas, 'green');
  const boundaryPolys = pickPolygon(data.areas, 'campus_boundary');
  const campusBoundary = boundaryPolys.length > 0 ? boundaryPolys[0] : null;
  const roadSegments = collectRoadSegments(data.roads);

  const hitsBuilding = (x: number, y: number, margin: number): boolean => {
    for (let i = 0; i < buildingPolys.length; i++) {
      if (isInsideOrNearPolygon(x, y, buildingPolys[i], margin)) return true;
    }
    return false;
  };

  const hitsForbiddenArea = (x: number, y: number, margin: number): boolean => {
    for (let i = 0; i < forbiddenAreaPolys.length; i++) {
      if (isInsideOrNearPolygon(x, y, forbiddenAreaPolys[i], margin)) return true;
    }
    return false;
  };

  const canPlaceTree = (x: number, y: number): boolean => {
    if (hitsBuilding(x, y, BUILDING_MARGIN)) return false;
    if (hitsForbiddenArea(x, y, WATER_TRACK_PITCH_MARGIN)) return false;
    if (intersectsOutdoorCourt(x, y, COURT_MARGIN)) return false;
    if (isNearAnyRoad(x, y, roadSegments, ROAD_TREE_MARGIN)) return false;
    return true;
  };

  const canPlaceLamp = (x: number, y: number, ownRoadIndex: number): boolean => {
    if (hitsBuilding(x, y, BUILDING_MARGIN)) return false;
    if (hitsForbiddenArea(x, y, WATER_TRACK_PITCH_MARGIN)) return false;
    if (intersectsOutdoorCourt(x, y, COURT_MARGIN)) return false;
    if (isNearAnyRoad(x, y, roadSegments, 0.7, ownRoadIndex)) return false;
    return true;
  };

  const canPlaceBench = (x: number, y: number, ignoreRoadIndex = -1): boolean => {
    if (hitsBuilding(x, y, 2.5)) return false;
    if (hitsForbiddenArea(x, y, 1.4)) return false;
    if (intersectsOutdoorCourt(x, y, 0.8)) return false;
    if (isNearAnyRoad(x, y, roadSegments, 0.55, ignoreRoadIndex)) return false;
    return true;
  };

  // 1) 生成行道树 + 校内绿化树
  const treeGrid = new SpatialGrid(CLUSTER_TREE_MIN_DIST);
  const trees: TreePlacement[] = [];

  const pushTree = (x: number, y: number, minDist: number): boolean => {
    if (trees.length >= MAX_TREES) return false;
    if (treeGrid.hasWithin(x, y, minDist)) return false;
    if (!canPlaceTree(x, y)) return false;

    const scale = 0.75 + rng() * 0.6; // 0.75 ~ 1.35
    const squashY = 0.74 + rng() * 0.14;
    const rotY = rng() * Math.PI * 2;
    const trunkHeightScale = 0.9 + rng() * 0.28;
    const colorIndex = Math.floor(rng() * CANOPY_COLORS.length);

    trees.push({ x, y, scale, squashY, rotY, trunkHeightScale, colorIndex });
    treeGrid.add(x, y);
    return true;
  };

  // 将道路按「校内优先，其次校界外缘（珠峰大道南门沿线）」排序
  const roadOrder = data.roads
    .map((road, index) => {
      const mid = road.points[Math.floor(road.points.length / 2)] ?? [0, 0];
      const inside = isInsideCampusAreas(mid[0], mid[1], campusBoundary, 0);
      const near = isInsideCampusAreas(mid[0], mid[1], campusBoundary, 45);
      const isPreferred =
        road.highway === 'footway'
          ? 0
          : road.highway === 'service'
            ? 1
            : road.highway === 'residential'
              ? 2
              : 3;
      const zoneRank = inside ? 0 : near ? 1 : 2;
      return { road, index, zoneRank, isPreferred };
    })
    .sort((a, b) => a.zoneRank - b.zoneRank || a.isPreferred - b.isPreferred);

  // 1a) 行道树：沿 residential / service / footway 两侧偏移 width/2 + 2.4m，每隔 16m
  const streetRoadTypes = new Set(['residential', 'service', 'footway']);
  for (let i = 0; i < roadOrder.length && trees.length < MAX_TREES; i++) {
    const { road, zoneRank } = roadOrder[i];
    if (!streetRoadTypes.has(road.highway)) continue;
    // 跳过远离校界的外部道路，避免浪费预算
    if (zoneRank > 1) continue;

    const halfWidth = Math.max(1.0, (road.width || 4) / 2);
    const offset = halfWidth + 2.4;
    const samples = samplePolyline(road.points, STREET_TREE_SPACING, 6 + rng() * 6);

    for (let s = 0; s < samples.length && trees.length < MAX_TREES; s++) {
      const sample = samples[s];
      // 法向量
      const nx = -sample.ty;
      const ny = sample.tx;
      for (const side of [1, -1]) {
        const px = sample.x + nx * offset * side;
        const py = sample.y + ny * offset * side;
        if (!isInsideCampusAreas(px, py, campusBoundary, 42)) continue;
        pushTree(px, py, STREET_TREE_MIN_DIST);
      }
    }
  }

  // 1b) 校园组团绿化树：在校界内与 green 区域内按网格加扰动撒点，间距 ≥ 10m
  const searchBox: AABB = campusBoundary
    ? {
        minX: campusBoundary.box.minX,
        maxX: campusBoundary.box.maxX,
        minY: campusBoundary.box.minY,
        maxY: campusBoundary.box.maxY,
      }
    : { minX: -460, maxX: 330, minY: -330, maxY: 210 };

  const gridStep = 11.5;
  const candidatePoints: [number, number][] = [];
  for (let gx = searchBox.minX + 4; gx <= searchBox.maxX - 4; gx += gridStep) {
    for (let gy = searchBox.minY + 4; gy <= searchBox.maxY - 4; gy += gridStep) {
      const x = gx + (rng() - 0.5) * 7.5;
      const y = gy + (rng() - 0.5) * 7.5;
      const inCampus = isInsideCampusAreas(x, y, campusBoundary, 0);
      if (!inCampus) continue;

      let inGreen = false;
      for (let g = 0; g < greenPolys.length; g++) {
        if (isInsideOrNearPolygon(x, y, greenPolys[g], 0)) {
          inGreen = true;
          break;
        }
      }
      // 绿地内优先，其余校内空地按确定性概率补足
      if (inGreen || rng() < 0.85) {
        candidatePoints.push([x, y]);
      }
    }
  }

  // 确定性 Fisher-Yates 洗牌，使补足树木分布均匀
  for (let i = candidatePoints.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = candidatePoints[i];
    candidatePoints[i] = candidatePoints[j];
    candidatePoints[j] = tmp;
  }

  for (let i = 0; i < candidatePoints.length && trees.length < MAX_TREES; i++) {
    const [x, y] = candidatePoints[i];
    pushTree(x, y, CLUSTER_TREE_MIN_DIST);
  }

  // 若校内候选不足 260 棵，放宽校界南缘珠峰大道沿线补齐（仍严格避障）
  if (trees.length < 260) {
    for (let gx = searchBox.minX - 20; gx <= searchBox.maxX + 20 && trees.length < MAX_TREES; gx += 12) {
      for (let gy = searchBox.minY - 32; gy <= searchBox.maxY + 20 && trees.length < MAX_TREES; gy += 12) {
        const x = gx + (rng() - 0.5) * 6;
        const y = gy + (rng() - 0.5) * 6;
        if (!isInsideCampusAreas(x, y, campusBoundary, 36)) continue;
        pushTree(x, y, CLUSTER_TREE_MIN_DIST);
      }
    }
  }

  // 2) 生成校园路灯：沿 residential / service 一侧偏移 width/2 + 1.0m，每隔 28m，间距 ≥ 18m
  const lampGrid = new SpatialGrid(LAMP_MIN_DIST);
  const lamps: LampPlacement[] = [];
  const lampRoadTypes = new Set(['residential', 'service']);

  for (let i = 0; i < roadOrder.length && lamps.length < MAX_LAMPS; i++) {
    const { road, index, zoneRank } = roadOrder[i];
    if (!lampRoadTypes.has(road.highway)) continue;
    if (zoneRank > 1) continue;

    const halfWidth = Math.max(1.0, (road.width || 4) / 2);
    const offset = halfWidth + 1.0;
    const samples = samplePolyline(road.points, LAMP_SPACING, 10 + (index % 3) * 4);
    const side = index % 2 === 0 ? 1 : -1;

    for (let s = 0; s < samples.length && lamps.length < MAX_LAMPS; s++) {
      const sample = samples[s];
      const nx = -sample.ty;
      const ny = sample.tx;
      const px = sample.x + nx * offset * side;
      const py = sample.y + ny * offset * side;

      if (!isInsideCampusAreas(px, py, campusBoundary, 40)) continue;
      if (lampGrid.hasWithin(px, py, LAMP_MIN_DIST)) continue;
      if (!canPlaceLamp(px, py, index)) continue;

      lamps.push({ x: px, y: py });
      lampGrid.add(px, py);
    }
  }

  // 3) 生成校园长椅：沿 footway 与校内水体/广场外缘点缀 20–30 张
  const benchGrid = new SpatialGrid(BENCH_MIN_DIST);
  const benches: BenchPlacement[] = [];

  const pushBench = (
    x: number,
    y: number,
    angleRad: number,
    ignoreRoadIndex = -1,
    minDist = BENCH_MIN_DIST,
  ): boolean => {
    if (benches.length >= MAX_BENCHES) return false;
    if (benchGrid.hasWithin(x, y, minDist)) return false;
    if (!canPlaceBench(x, y, ignoreRoadIndex)) return false;
    benches.push({ x, y, angleRad });
    benchGrid.add(x, y);
    return true;
  };

  // 3a) 沿 footway
  for (let i = 0; i < data.roads.length && benches.length < MAX_BENCHES; i++) {
    const road = data.roads[i];
    if (road.highway !== 'footway') continue;
    const halfWidth = Math.max(0.8, (road.width || 2.5) / 2);
    const offset = halfWidth + 1.35;
    const samples = samplePolyline(road.points, 14, 7);

    for (let s = 0; s < samples.length && benches.length < MAX_BENCHES; s++) {
      const sample = samples[s];
      const nx = -sample.ty;
      const ny = sample.tx;
      const side = s % 2 === 0 ? 1 : -1;
      const px = sample.x + nx * offset * side;
      const py = sample.y + ny * offset * side;
      if (!isInsideCampusAreas(px, py, campusBoundary, 8)) continue;
      // 长椅长度方向平行道路，即朝向垂直道路切向
      const angle = Math.atan2(sample.ty, sample.tx);
      pushBench(px, py, angle, i, 9.5);
    }
  }

  // 3b) 沿校内水体（水塘 / 水池）外缘，朝向水面
  for (let w = 0; w < waterPolys.length && benches.length < MAX_BENCHES; w++) {
    const poly = waterPolys[w];
    // 跳过校界外的大型水体
    const centerX = (poly.box.minX + poly.box.maxX) * 0.5;
    const centerY = (poly.box.minY + poly.box.maxY) * 0.5;
    if (!isInsideCampusAreas(centerX, centerY, campusBoundary, 5)) continue;

    const closedPts: [number, number][] = [...poly.points, poly.points[0]];
    const samples = samplePolyline(closedPts, 22, 11);
    for (let s = 0; s < samples.length && benches.length < MAX_BENCHES; s++) {
      const sample = samples[s];
      // 确定外法向方向
      const nx = -sample.ty;
      const ny = sample.tx;
      const testDist = 2.8;
      const sign = pointInPolygon(
        sample.x + nx * testDist,
        sample.y + ny * testDist,
        poly.points,
      )
        ? -1
        : 1;
      const px = sample.x + nx * sign * 3.1;
      const py = sample.y + ny * sign * 3.1;
      if (!isInsideCampusAreas(px, py, campusBoundary, 5)) continue;
      const angle = Math.atan2(sample.ty, sample.tx);
      pushBench(px, py, angle, -1, BENCH_MIN_DIST);
    }
  }

  // 3c) 若长椅仍不足 20 张，沿校内 service 广场/支路外缘补足
  if (benches.length < 22) {
    for (let i = 0; i < roadOrder.length && benches.length < MAX_BENCHES; i++) {
      const { road, index, zoneRank } = roadOrder[i];
      if (zoneRank > 0 || road.highway !== 'service') continue;
      const halfWidth = Math.max(1.0, (road.width || 4) / 2);
      const offset = halfWidth + 1.5;
      const samples = samplePolyline(road.points, 38, 16);
      for (let s = 0; s < samples.length && benches.length < MAX_BENCHES; s++) {
        const sample = samples[s];
        const nx = -sample.ty;
        const ny = sample.tx;
        const side = s % 2 === 0 ? 1 : -1;
        const px = sample.x + nx * offset * side;
        const py = sample.y + ny * offset * side;
        if (!isInsideCampusAreas(px, py, campusBoundary, 2)) continue;
        // 避免贴在树干太近或校界围墙外
        if (campusBoundary && isPointNearPolygonEdge(px, py, campusBoundary, 2.0)) {
          continue;
        }
        const angle = Math.atan2(sample.ty, sample.tx);
        pushBench(px, py, angle, index, 18.0);
      }
    }
  }

  // ==========================
  // 构建 InstancedMesh（共 5 个 Draw Call）
  // ==========================
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();

  // 树木：树干 + 树冠（2 Draw Calls）
  const trunkGeo = new THREE.CylinderGeometry(0.18, 0.28, 2.2, 6);
  const trunkMat = new THREE.MeshStandardMaterial({
    color: '#7c5a3f',
    roughness: 0.92,
    metalness: 0.0,
  });
  geometries.push(trunkGeo);
  materials.push(trunkMat);

  const canopyGeo = new THREE.IcosahedronGeometry(1.9, 1);
  // 材质 color 保持 #ffffff，以免与 instanceColor 相乘变暗
  const canopyMat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    roughness: 0.85,
    metalness: 0.0,
    flatShading: true,
  });
  geometries.push(canopyGeo);
  materials.push(canopyMat);

  if (trees.length > 0) {
    const trunkMesh = new THREE.InstancedMesh(trunkGeo, trunkMat, trees.length);
    trunkMesh.name = 'TreeTrunks';
    trunkMesh.castShadow = true;
    trunkMesh.receiveShadow = false;

    const canopyMesh = new THREE.InstancedMesh(canopyGeo, canopyMat, trees.length);
    canopyMesh.name = 'TreeCanopies';
    canopyMesh.castShadow = true;
    canopyMesh.receiveShadow = true;

    for (let i = 0; i < trees.length; i++) {
      const t = trees[i];
      const [wx, , wz] = localToThree(t.x, t.y, 0);

      // 树干
      const trunkHeight = 2.2 * t.trunkHeightScale;
      dummy.position.set(wx, trunkHeight * 0.5, wz);
      dummy.rotation.set(0, t.rotY, 0);
      dummy.scale.set(
        0.85 + (t.scale - 0.75) * 0.45,
        t.trunkHeightScale,
        0.85 + (t.scale - 0.75) * 0.45,
      );
      dummy.updateMatrix();
      trunkMesh.setMatrixAt(i, dummy.matrix);

      // 树冠（压扁的低模多面体，中心略高于树干顶端）
      const canopyRadiusY = 1.9 * t.scale * t.squashY;
      dummy.position.set(wx, trunkHeight + canopyRadiusY * 0.52, wz);
      dummy.rotation.set(0, t.rotY + 0.35, 0);
      dummy.scale.set(t.scale, t.scale * t.squashY, t.scale);
      dummy.updateMatrix();
      canopyMesh.setMatrixAt(i, dummy.matrix);

      color.set(CANOPY_COLORS[t.colorIndex]);
      canopyMesh.setColorAt(i, color);
    }

    trunkMesh.instanceMatrix.needsUpdate = true;
    trunkMesh.computeBoundingSphere();
    canopyMesh.instanceMatrix.needsUpdate = true;
    if (canopyMesh.instanceColor) canopyMesh.instanceColor.needsUpdate = true;
    canopyMesh.computeBoundingSphere();

    group.add(trunkMesh);
    group.add(canopyMesh);
  }

  // 路灯：灯杆 + 灯头（2 Draw Calls）
  const lampPostGeo = new THREE.CylinderGeometry(0.06, 0.1, 4.6, 6);
  const lampPostMat = new THREE.MeshStandardMaterial({
    color: '#475569',
    roughness: 0.65,
    metalness: 0.35,
  });
  geometries.push(lampPostGeo);
  materials.push(lampPostMat);

  const lampHeadGeo = new THREE.SphereGeometry(0.22, 8, 6);
  const lampHeadMat = new THREE.MeshStandardMaterial({
    color: '#fff6e0',
    emissive: new THREE.Color('#ffd580'),
    emissiveIntensity: 0.0,
    roughness: 0.3,
    metalness: 0.05,
  });
  geometries.push(lampHeadGeo);
  materials.push(lampHeadMat);

  if (lamps.length > 0) {
    const lampPosts = new THREE.InstancedMesh(lampPostGeo, lampPostMat, lamps.length);
    lampPosts.name = 'LampPosts';
    lampPosts.castShadow = true;
    lampPosts.receiveShadow = false;

    const lampHeads = new THREE.InstancedMesh(lampHeadGeo, lampHeadMat, lamps.length);
    lampHeads.name = 'LampHeads';
    lampHeads.castShadow = false;
    lampHeads.receiveShadow = false;

    for (let i = 0; i < lamps.length; i++) {
      const l = lamps[i];
      const [wx, , wz] = localToThree(l.x, l.y, 0);

      dummy.position.set(wx, 2.3, wz);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      lampPosts.setMatrixAt(i, dummy.matrix);

      dummy.position.set(wx, 4.65, wz);
      dummy.updateMatrix();
      lampHeads.setMatrixAt(i, dummy.matrix);
    }

    lampPosts.instanceMatrix.needsUpdate = true;
    lampPosts.computeBoundingSphere();
    lampHeads.instanceMatrix.needsUpdate = true;
    lampHeads.computeBoundingSphere();

    group.add(lampPosts);
    group.add(lampHeads);
  }

  // 长椅：暖木色低模长椅块（1 Draw Call）
  const benchGeo = new THREE.BoxGeometry(1.8, 0.48, 0.55);
  const benchMat = new THREE.MeshStandardMaterial({
    color: '#a47551',
    roughness: 0.85,
    metalness: 0.0,
  });
  geometries.push(benchGeo);
  materials.push(benchMat);

  if (benches.length > 0) {
    const benchMesh = new THREE.InstancedMesh(benchGeo, benchMat, benches.length);
    benchMesh.name = 'CampusBenches';
    benchMesh.castShadow = true;
    benchMesh.receiveShadow = true;

    for (let i = 0; i < benches.length; i++) {
      const b = benches[i];
      const [wx, , wz] = localToThree(b.x, b.y, 0);
      dummy.position.set(wx, 0.24, wz);
      // (x, y) -> (x, -y) 映射到 Three.js Y 轴旋转角为 b.angleRad
      dummy.rotation.set(0, b.angleRad, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      benchMesh.setMatrixAt(i, dummy.matrix);
    }

    benchMesh.instanceMatrix.needsUpdate = true;
    benchMesh.computeBoundingSphere();
    group.add(benchMesh);
  }

  const setNightMode = (night: boolean) => {
    if (night) {
      lampHeadMat.color.set('#ffeab3');
      lampHeadMat.emissive.set('#ffd580');
      lampHeadMat.emissiveIntensity = 1.8;
    } else {
      lampHeadMat.color.set('#fff6e0');
      lampHeadMat.emissive.set('#ffd580');
      lampHeadMat.emissiveIntensity = 0.0;
    }
    lampHeadMat.needsUpdate = true;
  };

  const dispose = () => {
    for (let i = 0; i < geometries.length; i++) {
      geometries[i].dispose();
    }
    for (let i = 0; i < materials.length; i++) {
      materials[i].dispose();
    }
  };

  return {
    group,
    counts: {
      trees: trees.length,
      lamps: lamps.length,
      benches: benches.length,
    },
    setNightMode,
    dispose,
  };
}
