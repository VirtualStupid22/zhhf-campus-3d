import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const OSM_FILE = path.join(ROOT, 'data', 'raw', 'osm.json');
const CSV_FILE = path.join(ROOT, 'data', 'manual', 'buildings.csv');
const LANDMARKS_FILE = path.join(ROOT, 'data', 'manual', 'landmarks.json');
const OUT_JSON = path.join(ROOT, 'data', 'build', 'campus.json');
const OUT_MAP = path.join(ROOT, 'output', 'map2d.html');

// Origin: 华中师范大学珠海附属中学
const ORIGIN = {
  name: '华中师范大学珠海附属中学',
  lat: 22.163495,
  lng: 113.244693,
};
const M_PER_LAT = 111320;
const M_PER_LNG = M_PER_LAT * Math.cos((ORIGIN.lat * Math.PI) / 180);

// Road clip box in local map coords [x_east, y_north]
const ROAD_CLIP = { minX: -520, maxX: 440, minY: -380, maxY: 280 };

function toLocal(lat, lon) {
  return [
    +((lon - ORIGIN.lng) * M_PER_LNG).toFixed(3),
    +((lat - ORIGIN.lat) * M_PER_LAT).toFixed(3),
  ];
}

function cleanRing(pts) {
  const out = [];
  for (const p of pts) {
    if (!out.length || Math.hypot(p[0] - out[out.length - 1][0], p[1] - out[out.length - 1][1]) > 1e-4) {
      out.push([p[0], p[1]]);
    }
  }
  if (out.length > 1 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) <= 1e-4) {
    out.pop();
  }
  return out;
}

function signedArea(ring) {
  let a = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[(i + 1) % ring.length];
    a += x1 * y2 - x2 * y1;
  }
  return a * 0.5;
}

function ensureCCW(ring) {
  const r = cleanRing(ring);
  if (r.length >= 3 && signedArea(r) < 0) r.reverse();
  return r;
}

function polyCentroid(ring) {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[(i + 1) % ring.length];
    const cr = x1 * y2 - x2 * y1;
    a += cr;
    cx += (x1 + x2) * cr;
    cy += (y1 + y2) * cr;
  }
  a *= 0.5;
  if (Math.abs(a) < 1e-6) {
    const sx = ring.reduce((s, p) => s + p[0], 0);
    const sy = ring.reduce((s, p) => s + p[1], 0);
    return [+(sx / ring.length).toFixed(3), +(sy / ring.length).toFixed(3)];
  }
  return [+(cx / (6 * a)).toFixed(3), +(cy / (6 * a)).toFixed(3)];
}

function polyBBox(ring) {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const [x, y] of ring) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return {
    minX: +minX.toFixed(3),
    maxX: +maxX.toFixed(3),
    minY: +minY.toFixed(3),
    maxY: +maxY.toFixed(3),
    w: +(maxX - minX).toFixed(3),
    h: +(maxY - minY).toFixed(3),
  };
}

// Oriented bounding box aligned to the longest polygon edge
function computeOBB(ring) {
  let bestLen = -1;
  let yaw = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[(i + 1) % ring.length];
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy);
    if (len > bestLen) {
      bestLen = len;
      yaw = Math.atan2(dy, dx);
    }
  }
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
  for (const [x, y] of ring) {
    const u = c * x + s * y;
    const v = -s * x + c * y;
    if (u < minU) minU = u;
    if (u > maxU) maxU = u;
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }
  const cu = (minU + maxU) * 0.5;
  const cv = (minV + maxV) * 0.5;
  const cx = c * cu - s * cv;
  const cy = s * cu + c * cv;
  return {
    cx: +cx.toFixed(3),
    cy: +cy.toFixed(3),
    w: +(maxU - minU).toFixed(3),
    d: +(maxV - minV).toFixed(3),
    yaw: +yaw.toFixed(6),
    yawDeg: +((yaw * 180) / Math.PI).toFixed(2),
  };
}

function pointInPolygon(pt, ring) {
  const [px, py] = pt;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    const hit = yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-12) + xi;
    if (hit) inside = !inside;
  }
  return inside;
}

// Liang-Barsky segment clipping
function clipSegment(p0, p1, box) {
  let t0 = 0, t1 = 1;
  const dx = p1[0] - p0[0];
  const dy = p1[1] - p0[1];
  const tests = [
    [-dx, p0[0] - box.minX],
    [dx, box.maxX - p0[0]],
    [-dy, p0[1] - box.minY],
    [dy, box.maxY - p0[1]],
  ];
  for (const [p, q] of tests) {
    if (Math.abs(p) < 1e-12) {
      if (q < 0) return null;
    } else {
      const r = q / p;
      if (p < 0) {
        if (r > t1) return null;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return null;
        if (r < t1) t1 = r;
      }
    }
  }
  return [
    [+(p0[0] + t0 * dx).toFixed(3), +(p0[1] + t0 * dy).toFixed(3)],
    [+(p0[0] + t1 * dx).toFixed(3), +(p0[1] + t1 * dy).toFixed(3)],
  ];
}

function clipPolyline(pts, box) {
  const chains = [];
  let cur = null;
  for (let i = 0; i < pts.length - 1; i++) {
    const seg = clipSegment(pts[i], pts[i + 1], box);
    if (!seg) {
      if (cur && cur.length >= 2) chains.push(cur);
      cur = null;
      continue;
    }
    if (!cur) {
      cur = [seg[0], seg[1]];
    } else {
      const last = cur[cur.length - 1];
      if (Math.hypot(last[0] - seg[0][0], last[1] - seg[0][1]) < 0.05) {
        cur.push(seg[1]);
      } else {
        if (cur.length >= 2) chains.push(cur);
        cur = [seg[0], seg[1]];
      }
    }
  }
  if (cur && cur.length >= 2) chains.push(cur);
  return chains;
}

function parseCSVLine(line) {
  const cols = [];
  let cur = '';
  let inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQ && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQ = !inQ;
      }
    } else if (ch === ',' && !inQ) {
      cols.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cols.push(cur.trim());
  return cols;
}

function loadCSV(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
  const lines = raw.split(/\r?\n/);
  let headers = null;
  const rows = [];
  for (const line of lines) {
    const s = line.trim();
    if (!s || s.startsWith('#')) continue;
    const cols = parseCSVLine(s);
    if (!headers) {
      headers = cols;
      continue;
    }
    const obj = {};
    for (let i = 0; i < headers.length; i++) obj[headers[i]] = cols[i] ?? '';
    rows.push(obj);
  }
  return rows;
}

function makeRectRing(cx, cy, w, d, yawDeg = 0) {
  const a = (yawDeg * Math.PI) / 180;
  const c = Math.cos(a), s = Math.sin(a);
  const hw = w * 0.5, hd = d * 0.5;
  const corners = [
    [-hw, -hd],
    [hw, -hd],
    [hw, hd],
    [-hw, hd],
  ];
  return ensureCCW(corners.map(([u, v]) => [+(cx + c * u - s * v).toFixed(3), +(cy + s * u + c * v).toFixed(3)]));
}

function enrichPoly(polygon) {
  const ring = ensureCCW(polygon);
  const centroid = polyCentroid(ring);
  const bbox = polyBBox(ring);
  const obb = computeOBB(ring);
  const area = +Math.abs(signedArea(ring)).toFixed(2);
  return { polygon: ring, centroid, bbox, obb, area };
}

function inferCategory(tags = {}) {
  const name = tags.name || '';
  if (/教学楼/.test(name)) return 'teaching';
  if (/宿舍/.test(name)) return 'dorm';
  if (/食堂|餐厅/.test(name)) return 'dining';
  if (/图书馆/.test(name)) return 'library';
  if (/演艺|行政/.test(name)) return 'admin';
  if (/体育馆|操场/.test(name)) return 'sports';
  if (/大门|校门/.test(name)) return 'gate';
  if (/连廊/.test(name)) return 'corridor';
  if (/桥/.test(name)) return 'bridge';
  return 'other';
}

function buildMap2D(campus) {
  const catColors = {
    teaching: '#c95e4c',
    dorm: '#d98a6c',
    library: '#4a7ba7',
    admin: '#9e4738',
    sports: '#5d9e64',
    dining: '#d99e3e',
    gate: '#b83c32',
    corridor: '#8f9aa3',
    bridge: '#6f8596',
    other: '#7f8c8d',
  };
  const catNames = {
    teaching: '教学楼',
    dorm: '宿舍楼',
    library: '图书馆',
    admin: '演艺中心/行政',
    sports: '体育馆/运动场',
    dining: '食堂/餐厅',
    gate: '校门',
    corridor: '连廊',
    bridge: '桥梁',
    other: '其他',
  };

  const payload = JSON.stringify({
    origin: campus.origin,
    boundary: campus.boundary,
    waters: campus.waters,
    areas: campus.areas,
    roads: campus.roads,
    buildings: campus.buildings,
    landmarks: campus.landmarks,
    catColors,
    catNames,
  });

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>华师珠海附中 · P0 二维空间校准图</title>
<style>
  :root { --bg: #f4f6f3; --panel: #ffffff; --line: #d6ddd4; --text: #1f2933; --muted: #52606d; }
  * { box-sizing: border-box; }
  html, body { margin: 0; height: 100%; font-family: system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif; background: var(--bg); color: var(--text); overflow: hidden; }
  #app { display: grid; grid-template-columns: 1fr 290px; height: 100%; }
  #canvasWrap { position: relative; overflow: hidden; background: #e9eee7; cursor: grab; }
  #canvasWrap.dragging { cursor: grabbing; }
  svg { width: 100%; height: 100%; display: block; user-select: none; }
  #hud {
    position: absolute; left: 12px; top: 12px; background: rgba(255,255,255,0.92);
    border: 1px solid var(--line); border-radius: 10px; padding: 8px 12px;
    font-size: 12px; line-height: 1.5; backdrop-filter: blur(6px);
  }
  #hud h1 { font-size: 14px; margin: 0 0 2px; }
  #coords {
    position: absolute; left: 12px; bottom: 12px; background: rgba(31,41,51,0.84);
    color: #f8fafc; border-radius: 8px; padding: 5px 10px; font-size: 12px; font-family: ui-monospace, monospace;
  }
  #controls {
    position: absolute; right: 12px; top: 12px; display: flex; gap: 6px;
  }
  button {
    background: #fff; border: 1px solid var(--line); border-radius: 8px; padding: 6px 10px;
    font-size: 12px; cursor: pointer; color: var(--text);
  }
  button:hover { background: #f0f4ee; }
  aside { background: var(--panel); border-left: 1px solid var(--line); display: flex; flex-direction: column; overflow: hidden; }
  .sec { padding: 12px 14px; border-bottom: 1px solid var(--line); }
  .sec h2 { font-size: 13px; margin: 0 0 8px; }
  .legend { display: grid; grid-template-columns: 1fr 1fr; gap: 6px 8px; font-size: 12px; }
  .legItem { display: flex; align-items: center; gap: 6px; }
  .swatch { width: 12px; height: 12px; border-radius: 3px; flex-shrink: 0; }
  .toggles { display: flex; flex-wrap: wrap; gap: 6px 12px; font-size: 12px; }
  .toggles label { display: flex; align-items: center; gap: 4px; cursor: pointer; }
  #info { font-size: 12px; line-height: 1.55; color: var(--muted); min-height: 112px; }
  #info strong { color: var(--text); font-size: 13px; }
  #list { overflow: auto; flex: 1; padding: 6px 8px; }
  .bRow {
    display: flex; justify-content: space-between; align-items: center; padding: 5px 8px;
    border-radius: 6px; font-size: 12px; cursor: pointer;
  }
  .bRow:hover, .bRow.active { background: #edf2eb; }
  .bRow span.meta { color: var(--muted); font-size: 11px; }
  .poly-bld { stroke: rgba(25,30,36,0.65); stroke-width: 0.7; cursor: pointer; transition: opacity .15s; }
  .poly-bld:hover { stroke: #111; stroke-width: 1.6; }
  .lbl { font-size: 9px; fill: #182026; text-anchor: middle; dominant-baseline: middle; pointer-events: none; font-weight: 600; paint-order: stroke; stroke: rgba(255,255,255,0.88); stroke-width: 2.2px; }
  .grid-lbl { font-size: 10px; fill: #6b7b6e; font-family: ui-monospace, monospace; pointer-events: none; }
</style>
</head>
<body>
<div id="app">
  <div id="canvasWrap">
    <svg id="svg" viewBox="-460 -300 920 660"></svg>
    <div id="hud">
      <h1>华中师范大学珠海附属中学 · P0 校准图</h1>
      <div id="summary"></div>
    </div>
    <div id="controls">
      <button id="zoomIn">＋</button>
      <button id="zoomOut">－</button>
      <button id="reset">重置视图</button>
    </div>
    <div id="coords">map: (0.0, 0.0) m</div>
  </div>
  <aside>
    <div class="sec">
      <h2>图例</h2>
      <div class="legend" id="legend"></div>
    </div>
    <div class="sec">
      <h2>图层开关</h2>
      <div class="toggles">
        <label><input type="checkbox" id="tgGrid" checked>网格</label>
        <label><input type="checkbox" id="tgRoads" checked>道路</label>
        <label><input type="checkbox" id="tgWater" checked>水体</label>
        <label><input type="checkbox" id="tgTrack" checked>东操场</label>
        <label><input type="checkbox" id="tgLabels" checked>楼名</label>
        <label><input type="checkbox" id="tgOBB">OBB框</label>
      </div>
    </div>
    <div class="sec">
      <h2>要素详情</h2>
      <div id="info">将鼠标移到任意建筑、水体或东操场上查看校准参数（坐标/面积/层高/OBB）。</div>
    </div>
    <div id="list"></div>
  </aside>
</div>
<script>
const DATA = ${payload};
const NS = 'http://www.w3.org/2000/svg';
const svg = document.getElementById('svg');
const wrap = document.getElementById('canvasWrap');
const info = document.getElementById('info');
const coords = document.getElementById('coords');

function el(tag, attrs = {}, parent) {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (parent) parent.appendChild(n);
  return n;
}
// Map coords (x east, y north) -> SVG coords (x, -y)
const toPts = ring => ring.map(([x, y]) => x + ',' + (-y)).join(' ');

const gGrid = el('g', { id: 'layer-grid' }, svg);
const gBase = el('g', { id: 'layer-base' }, svg);
const gTrack = el('g', { id: 'layer-track' }, svg);
const gWater = el('g', { id: 'layer-water' }, svg);
const gRoads = el('g', { id: 'layer-roads' }, svg);
const gBlds = el('g', { id: 'layer-blds' }, svg);
const gOBB = el('g', { id: 'layer-obb', style: 'display:none' }, svg);
const gLbls = el('g', { id: 'layer-lbls' }, svg);

// Grid
for (let x = -500; x <= 450; x += 50) {
  el('line', { x1: x, y1: -300, x2: x, y2: 400, stroke: x === 0 ? '#9ab09e' : '#cfd8ce', 'stroke-width': x === 0 ? 1.2 : 0.6, 'stroke-dasharray': x % 100 === 0 ? '' : '3,3' }, gGrid);
  if (x % 100 === 0) { const t = el('text', { x: x + 3, y: 290, class: 'grid-lbl' }, gGrid); t.textContent = x + 'm'; }
}
for (let y = -350; y <= 280; y += 50) {
  const sy = -y;
  el('line', { x1: -520, y1: sy, x2: 450, y2: sy, stroke: y === 0 ? '#9ab09e' : '#cfd8ce', 'stroke-width': y === 0 ? 1.2 : 0.6, 'stroke-dasharray': y % 100 === 0 ? '' : '3,3' }, gGrid);
  if (y % 100 === 0) { const t = el('text', { x: -406, y: sy - 3, class: 'grid-lbl' }, gGrid); t.textContent = y + 'm'; }
}
// Origin crosshair
el('circle', { cx: 0, cy: 0, r: 4, fill: 'none', stroke: '#1f2933', 'stroke-width': 1.2 }, gGrid);

// Campus boundary
if (DATA.boundary) {
  el('polygon', { points: toPts(DATA.boundary.polygon), fill: '#dce8d5', stroke: '#4d7c4f', 'stroke-width': 2, 'stroke-dasharray': '6,4' }, gBase);
}

// East track
for (const tr of (DATA.areas.track || [])) {
  const p = el('polygon', { points: toPts(tr.polygon), fill: '#d67862', 'fill-opacity': 0.55, stroke: '#9f3b28', 'stroke-width': 1.4, cursor: 'pointer' }, gTrack);
  el('rect', { x: 254 - 29, y: -74 - 47, width: 58, height: 94, fill: '#458f4e', 'fill-opacity': 0.85, stroke: '#fff', 'stroke-width': 1, 'pointer-events': 'none' }, gTrack);
  el('circle', { cx: 254, cy: -74, r: 9.15, fill: 'none', stroke: '#fff', 'stroke-width': 0.9, 'pointer-events': 'none' }, gTrack);
  p.addEventListener('mouseenter', () => {
    info.innerHTML = '<strong>' + tr.name + ' (架空操场)</strong><br>' +
      'OSM: ' + tr.osmId + '<br>中心: (' + tr.centroid[0].toFixed(1) + ', ' + tr.centroid[1].toFixed(1) + ') m<br>' +
      '面积: ' + tr.area + ' m²<br>OBB: ' + tr.obb.w.toFixed(1) + ' × ' + tr.obb.d.toFixed(1) + ' m, yaw ' + tr.obb.yawDeg + '°<br>' +
      '顶面标高: 4.22 m (足球场中心 254, 74)';
  });
  const t = el('text', { x: 254, y: -74, class: 'lbl' }, gLbls);
  t.textContent = tr.name;
}

// Waters
for (const w of DATA.waters) {
  const p = el('polygon', { points: toPts(w.polygon), fill: '#57a8d4', 'fill-opacity': 0.85, stroke: '#2c6d94', 'stroke-width': 1.2, cursor: 'pointer' }, gWater);
  p.addEventListener('mouseenter', () => {
    info.innerHTML = '<strong>' + w.name + '</strong><br>' +
      'OSM: ' + w.osmId + '<br>类型: ' + (w.waterType || 'water') + '<br>' +
      '中心: (' + w.centroid[0].toFixed(1) + ', ' + w.centroid[1].toFixed(1) + ') m<br>' +
      '面积: ' + w.area + ' m²<br>水面高度: 0.08 m';
  });
  const t = el('text', { x: w.centroid[0], y: -w.centroid[1], class: 'lbl' }, gLbls);
  t.textContent = w.name;
}

// Roads
const roadWidth = { primary: 11, secondary: 8, tertiary: 6, residential: 5, unclassified: 4.5, service: 3.5, footway: 1.8 };
const roadColor = { primary: '#5a646e', secondary: '#6c7782', residential: '#818c96', unclassified: '#8b959e', service: '#a2acb5', footway: '#d4c8b8' };
for (const r of DATA.roads) {
  const sw = roadWidth[r.highway] || 3;
  const sc = roadColor[r.highway] || '#9aa5b1';
  el('polyline', { points: toPts(r.points), fill: 'none', stroke: sc, 'stroke-width': sw, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', opacity: 0.8 }, gRoads);
}

// Buildings
const listEl = document.getElementById('list');
function showBld(b) {
  const h = (b.baseHeight + b.floors * b.floorHeight).toFixed(1);
  info.innerHTML = '<strong>' + b.name + '</strong><br>' +
    'ID: <code>' + b.id + '</code> | OSM: ' + (b.osmId || '手工') + '<br>' +
    '分区/类型: ' + b.zone + ' / ' + (DATA.catNames[b.category] || b.category) + '<br>' +
    '层数: ' + b.floors + 'F × ' + b.floorHeight + 'm (起高 ' + b.baseHeight + 'm, 顶高 ' + h + 'm)<br>' +
    '中心: (' + b.centroid[0].toFixed(1) + ', ' + b.centroid[1].toFixed(1) + ') m | 面积: ' + b.area + ' m²<br>' +
    'OBB: ' + b.obb.w.toFixed(1) + ' × ' + b.obb.d.toFixed(1) + ' m, yaw ' + b.obb.yawDeg + '°' +
    (b.notes ? '<br>备注: ' + b.notes : '');
}

for (const b of DATA.buildings) {
  const col = DATA.catColors[b.category] || '#7f8c8d';
  const poly = el('polygon', { points: toPts(b.polygon), fill: col, 'fill-opacity': b.category === 'corridor' ? 0.55 : 0.86, class: 'poly-bld' }, gBlds);
  poly.addEventListener('mouseenter', () => showBld(b));
  poly.addEventListener('click', () => { showBld(b); focusOn(b.centroid[0], -b.centroid[1], 240); });

  // OBB outline
  const { cx, cy, w, d, yaw } = b.obb;
  const c = Math.cos(yaw), s = Math.sin(yaw), hw = w / 2, hd = d / 2;
  const obbPts = [[-hw,-hd],[hw,-hd],[hw,hd],[-hw,hd]].map(([u,v]) => [cx+c*u-s*v, cy+s*u+c*v]);
  el('polygon', { points: toPts(obbPts), fill: 'none', stroke: '#e11d48', 'stroke-width': 0.8, 'stroke-dasharray': '3,2' }, gOBB);

  const lblOffsets = {
    library_east: [16, -6],
    library_west: [-16, 8],
    teach_1_spine: [18, -28],
    teach_2_spine: [-18, -26],
    corridor_main: [0, 26],
  };
  const [ox, oy] = lblOffsets[b.id] || [0, 0];
  const lbl = el('text', { x: b.centroid[0] + ox, y: -b.centroid[1] + oy, class: 'lbl' }, gLbls);
  lbl.textContent = b.name.replace('教学楼', '教').replace('学生宿舍', '宿').replace('教工宿舍', '教宿');

  const row = document.createElement('div');
  row.className = 'bRow';
  row.innerHTML = '<span>' + b.name + '</span><span class="meta">' + b.floors + 'F · ' + Math.round(b.area) + 'm²</span>';
  row.addEventListener('click', () => { showBld(b); focusOn(b.centroid[0], -b.centroid[1], 220); });
  listEl.appendChild(row);
}

// Legend
const legend = document.getElementById('legend');
const usedCats = [...new Set(DATA.buildings.map(b => b.category))];
for (const cat of usedCats) {
  const div = document.createElement('div');
  div.className = 'legItem';
  div.innerHTML = '<span class="swatch" style="background:' + DATA.catColors[cat] + '"></span>' + (DATA.catNames[cat] || cat);
  legend.appendChild(div);
}
document.getElementById('summary').textContent =
  '建筑 ' + DATA.buildings.length + ' 栋 · 水体 ' + DATA.waters.length + ' 处 · 道路 ' + DATA.roads.length + ' 段 · 原点 (' + DATA.origin.lat + ', ' + DATA.origin.lng + ')';

// Toggles
const bindToggle = (id, g) => document.getElementById(id).addEventListener('change', e => g.style.display = e.target.checked ? '' : 'none');
bindToggle('tgGrid', gGrid); bindToggle('tgRoads', gRoads); bindToggle('tgWater', gWater);
bindToggle('tgTrack', gTrack); bindToggle('tgLabels', gLbls); bindToggle('tgOBB', gOBB);

// Pan & zoom
let vb = { x: -420, y: -270, w: 820, h: 630 };
const applyVB = () => svg.setAttribute('viewBox', vb.x + ' ' + vb.y + ' ' + vb.w + ' ' + vb.h);
applyVB();
function focusOn(sx, sy, span = 260) {
  const r = wrap.clientWidth / Math.max(1, wrap.clientHeight);
  vb = { x: sx - span * r / 2, y: sy - span / 2, w: span * r, h: span };
  applyVB();
}
document.getElementById('reset').onclick = () => { vb = { x: -420, y: -270, w: 820, h: 630 }; applyVB(); };
const zoom = factor => {
  const cx = vb.x + vb.w / 2, cy = vb.y + vb.h / 2;
  vb.w *= factor; vb.h *= factor; vb.x = cx - vb.w / 2; vb.y = cy - vb.h / 2; applyVB();
};
document.getElementById('zoomIn').onclick = () => zoom(0.75);
document.getElementById('zoomOut').onclick = () => zoom(1.33);

let drag = null;
wrap.addEventListener('pointerdown', e => {
  if (e.target.closest('button')) return;
  drag = { sx: e.clientX, sy: e.clientY, vx: vb.x, vy: vb.y };
  wrap.classList.add('dragging');
});
window.addEventListener('pointermove', e => {
  const rect = svg.getBoundingClientRect();
  const mx = vb.x + ((e.clientX - rect.left) / rect.width) * vb.w;
  const my = vb.y + ((e.clientY - rect.top) / rect.height) * vb.h;
  if (e.clientX >= rect.left && e.clientX <= rect.right && e.clientY >= rect.top && e.clientY <= rect.bottom) {
    coords.textContent = 'map: (' + mx.toFixed(1) + ', ' + (-my).toFixed(1) + ') m';
  }
  if (!drag) return;
  vb.x = drag.vx - ((e.clientX - drag.sx) / rect.width) * vb.w;
  vb.y = drag.vy - ((e.clientY - drag.sy) / rect.height) * vb.h;
  applyVB();
});
window.addEventListener('pointerup', () => { drag = null; wrap.classList.remove('dragging'); });
wrap.addEventListener('wheel', e => {
  e.preventDefault();
  const rect = svg.getBoundingClientRect();
  const fx = (e.clientX - rect.left) / rect.width;
  const fy = (e.clientY - rect.top) / rect.height;
  const px = vb.x + fx * vb.w, py = vb.y + fy * vb.h;
  const k = e.deltaY > 0 ? 1.15 : 0.87;
  vb.w *= k; vb.h *= k; vb.x = px - fx * vb.w; vb.y = py - fy * vb.h; applyVB();
}, { passive: false });
</script>
</body>
</html>`;
}

function main() {
  const osm = JSON.parse(fs.readFileSync(OSM_FILE, 'utf8'));
  const csvRows = loadCSV(CSV_FILE);
  const landmarks = fs.existsSync(LANDMARKS_FILE)
    ? JSON.parse(fs.readFileSync(LANDMARKS_FILE, 'utf8'))
    : { version: 1, landmarks: [] };

  const nodeMap = new Map();
  for (const e of osm.elements) {
    if (e.type === 'node') nodeMap.set(e.id, toLocal(e.lat, e.lon));
  }

  const ways = osm.elements.filter((e) => e.type === 'way');
  const csvByOsm = new Map();
  const manualStandalone = [];
  for (const row of csvRows) {
    if (row.osm_id) csvByOsm.set(String(row.osm_id), row);
    else manualStandalone.push(row);
  }

  // Campus boundary
  let boundary = null;
  for (const w of ways) {
    if (w.tags?.amenity === 'school' && w.id === 1160684318) {
      const pts = w.nodes.map((id) => nodeMap.get(id)).filter(Boolean);
      boundary = { osmId: String(w.id), name: w.tags.name || ORIGIN.name, ...enrichPoly(pts) };
    }
  }
  if (!boundary) {
    const sw = ways.find((w) => w.tags?.amenity === 'school');
    if (sw) {
      const pts = sw.nodes.map((id) => nodeMap.get(id)).filter(Boolean);
      boundary = { osmId: String(sw.id), name: sw.tags.name || ORIGIN.name, ...enrichPoly(pts) };
    }
  }

  const buildings = [];
  const areas = { track: [], pitch: [], green: [], water: [] };
  const waters = [];
  const roads = [];

  const waterNames = {
    '1160662301': '中心湖泊',
    '1160668477': '图书馆东池',
    '1160668491': '图书馆西池',
  };

  for (const w of ways) {
    const tags = w.tags || {};
    const oid = String(w.id);
    const pts = w.nodes.map((id) => nodeMap.get(id)).filter(Boolean);
    if (pts.length < 2) continue;

    // Highway ways
    if (tags.highway) {
      const chains = clipPolyline(pts, ROAD_CLIP);
      for (let i = 0; i < chains.length; i++) {
        roads.push({
          id: `road_${oid}_${i}`,
          osmId: oid,
          highway: tags.highway,
          name: tags.name || '',
          layer: tags.layer ? Number(tags.layer) : 0,
          points: chains[i],
        });
      }
      continue;
    }

    // Water bodies inside campus
    if (tags.natural === 'water' && pts.length >= 3) {
      const info = enrichPoly(pts);
      const inside = boundary
        ? pointInPolygon(info.centroid, boundary.polygon) ||
          (info.centroid[0] >= boundary.bbox.minX && info.centroid[0] <= boundary.bbox.maxX &&
           info.centroid[1] >= boundary.bbox.minY && info.centroid[1] <= boundary.bbox.maxY)
        : true;
      if (inside) {
        waters.push({
          id: `water_${oid}`,
          osmId: oid,
          name: waterNames[oid] || tags.name || '水体',
          waterType: tags.water || 'water',
          ...info,
        });
      }
      continue;
    }

    // Buildings (with CSV overrides)
    if (tags.building && pts.length >= 3) {
      const ov = csvByOsm.get(oid);
      const action = (ov?.action || '').trim();
      if (action === 'ignore') continue;

      // Align the front dorm with the north edge of the stepped terrace.
      // Apply before enrichment so bounds, labels, interiors and mesh agree.
      const info = enrichPoly(ov?.id === 'staff_dorm_a' ? pts.map(([x,y]) => [x,y+6]) : pts);
      if (action.startsWith('area:')) {
        const kind = action.slice(5).trim();
        const entry = {
          id: ov?.id || `area_${oid}`,
          osmId: oid,
          name: ov?.name || tags.name || oid,
          zone: ov?.zone || 'shared',
          category: ov?.category || kind,
          evidence: ov?.evidence || '',
          notes: ov?.notes || '',
          ...info,
        };
        if (areas[kind]) areas[kind].push(entry);
        else areas[kind] = [entry];
        continue;
      }

      const category = ov?.category || inferCategory(tags);
      const floors = ov?.floors ? Number(ov.floors) : category === 'dorm' ? 6 : category === 'dining' ? 2 : 4;
      const floorHeight = ov?.floor_height ? Number(ov.floor_height) : category === 'dorm' ? 3.3 : category === 'dining' ? 4.5 : 3.9;
      const baseHeight = ov?.base_height ? Number(ov.base_height) : 0;

      buildings.push({
        id: ov?.id || `b_${oid}`,
        osmId: oid,
        name: ov?.name || tags.name || `建筑_${oid}`,
        zone: ov?.zone || (info.centroid[0] > 110 ? 'east' : 'west'),
        category,
        floors,
        floorHeight,
        baseHeight,
        roof: ov?.roof || 'flat',
        evidence: ov?.evidence || '',
        notes: ov?.notes || '',
        ...info,
      });
    }
  }

  // Standalone manual rectangle buildings
  for (const row of manualStandalone) {
    if ((row.action || '').trim() === 'ignore') continue;
    const x = Number(row.x), y = Number(row.y);
    const w = Number(row.width), d = Number(row.depth);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(w) || !Number.isFinite(d)) continue;
    const yawDeg = Number(row.yaw || 0);
    const ring = makeRectRing(x, y, w, d, yawDeg);
    buildings.push({
      id: row.id || `manual_${buildings.length}`,
      osmId: '',
      name: row.name || row.id || '手工建筑',
      zone: row.zone || (x > 110 ? 'east' : 'west'),
      category: row.category || 'other',
      floors: Number(row.floors || 1),
      floorHeight: Number(row.floor_height || 3.8),
      baseHeight: Number(row.base_height || 0),
      roof: row.roof || 'flat',
      evidence: row.evidence || '',
      notes: row.notes || '',
      ...enrichPoly(ring),
    });
  }

  // Sort buildings by zone then name for determinism
  buildings.sort((a, b) => a.zone.localeCompare(b.zone) || a.id.localeCompare(b.id));

  const campus = {
    version: 1,
    generatedAt: new Date().toISOString(),
    origin: ORIGIN,
    projection: { mPerLat: M_PER_LAT, mPerLng: +M_PER_LNG.toFixed(4), coords: '[x_east, y_north]' },
    boundary,
    areas,
    waters,
    roads,
    buildings,
    landmarks,
  };

  fs.mkdirSync(path.dirname(OUT_JSON), { recursive: true });
  fs.writeFileSync(OUT_JSON, JSON.stringify(campus, null, 2), 'utf8');

  fs.mkdirSync(path.dirname(OUT_MAP), { recursive: true });
  fs.writeFileSync(OUT_MAP, buildMap2D(campus), 'utf8');

  console.log(`[build-campus-data] OK`);
  console.log(`  buildings: ${buildings.length}`);
  console.log(`  areas.track: ${areas.track.length}`);
  console.log(`  waters: ${waters.length} (${waters.map((w) => `${w.name}:${w.area}m²`).join(', ')})`);
  console.log(`  roads (clipped): ${roads.length}`);
  console.log(`  -> ${path.relative(ROOT, OUT_JSON)}`);
  console.log(`  -> ${path.relative(ROOT, OUT_MAP)}`);
}

main();
