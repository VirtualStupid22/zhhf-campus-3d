import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OSM_PATH = path.join(ROOT, 'data', 'raw', 'osm.json');
const CSV_PATH = path.join(ROOT, 'data', 'manual', 'buildings.csv');
const LANDMARKS_SRC = path.join(ROOT, 'data', 'manual', 'landmarks.json');
const OUT_PATH = path.join(ROOT, 'public', 'data', 'campus.json');
const LANDMARKS_OUT = path.join(ROOT, 'public', 'data', 'landmarks.json');

const ORIGIN = {
  name: '华中师范大学珠海附属中学',
  lat: 22.163495,
  lng: 113.244693,
};
const M_PER_LAT = 111320;
const M_PER_LNG = M_PER_LAT * Math.cos((ORIGIN.lat * Math.PI) / 180);

function toLocal(lat, lng) {
  return [
    Number(((lng - ORIGIN.lng) * M_PER_LNG).toFixed(2)),
    Number(((lat - ORIGIN.lat) * M_PER_LAT).toFixed(2)),
  ];
}

function parseCsv(text) {
  const lines = text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));
  if (lines.length < 2) return [];
  const headers = lines[0].split(',').map((h) => h.trim());
  return lines.slice(1).map((line) => {
    const cols = line.split(',').map((c) => c.trim());
    const row = {};
    headers.forEach((h, i) => {
      row[h] = cols[i] ?? '';
    });
    return row;
  });
}

function rectFootprint(cx, cy, w, d, yawDeg) {
  const rad = (yawDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const hw = w / 2;
  const hd = d / 2;
  const corners = [
    [-hw, -hd],
    [hw, -hd],
    [hw, hd],
    [-hw, hd],
    [-hw, -hd],
  ];
  return corners.map(([lx, ly]) => [
    Number((cx + lx * cos - ly * sin).toFixed(2)),
    Number((cy + lx * sin + ly * cos).toFixed(2)),
  ]);
}

function roadWidthFor(highway) {
  const map = {
    primary: 14,
    secondary: 11,
    tertiary: 9,
    residential: 6,
    service: 4.5,
    footway: 2.5,
    path: 2,
    track: 3,
    cycleway: 2.5,
  };
  return map[highway] ?? 4;
}

function cleanClosedPolygon(pts) {
  const cleaned = [];
  for (const pt of pts) {
    const prev = cleaned[cleaned.length - 1];
    if (!prev || Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) > 0.05) {
      cleaned.push(pt);
    }
  }
  if (cleaned.length >= 2) {
    const first = cleaned[0];
    const last = cleaned[cleaned.length - 1];
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) > 0.05) {
      cleaned.push([...first]);
    } else {
      cleaned[cleaned.length - 1] = [...first];
    }
  }
  return cleaned;
}

function polygonArea(pts) {
  let a = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    a += pts[i][0] * pts[i + 1][1] - pts[i + 1][0] * pts[i][1];
  }
  return Math.abs(a) / 2;
}

function main() {
  const manualRows = fs.existsSync(CSV_PATH) ? parseCsv(fs.readFileSync(CSV_PATH, 'utf8')) : [];
  const overridesByOsmId = new Map();
  const standaloneManual = [];

  for (const r of manualRows) {
    if (!r.id) continue;
    if (r.osm_id) {
      overridesByOsmId.set(String(r.osm_id), r);
    } else {
      standaloneManual.push(r);
    }
  }

  const buildings = [];
  const roads = [];
  const areas = [];
  let osmAvailable = false;

  if (fs.existsSync(OSM_PATH)) {
    const raw = JSON.parse(fs.readFileSync(OSM_PATH, 'utf8'));
    const nodes = new Map();
    for (const el of raw.elements ?? []) {
      if (el.type === 'node') nodes.set(el.id, [el.lat, el.lon]);
    }
    osmAvailable = nodes.size > 0;

    for (const el of raw.elements ?? []) {
      if (el.type !== 'way' || !Array.isArray(el.nodes) || el.nodes.length < 2) continue;
      const tags = el.tags ?? {};
      const pts = el.nodes
        .map((id) => nodes.get(id))
        .filter(Boolean)
        .map(([lat, lon]) => toLocal(lat, lon));
      if (pts.length < 2) continue;

      if (tags.building) {
        if (pts.length < 4) continue;
        const cleanedPts = cleanClosedPolygon(pts);
        if (cleanedPts.length < 4) continue;

        const ov = overridesByOsmId.get(String(el.id));
        const action = (ov?.action || '').trim();
        if (action === 'ignore') continue;
        if (action.startsWith('area:')) {
          const kind = action.slice('area:'.length) || 'other';
          areas.push({
            id: ov?.id || `area_${el.id}`,
            name: ov?.name || tags.name || undefined,
            kind,
            points: cleanedPts,
          });
          continue;
        }

        const osmLevels = Number(tags['building:levels']);
        const floors = ov?.floors ? Number(ov.floors) : Number.isFinite(osmLevels) && osmLevels > 0 ? osmLevels : 5;
        const floorHeight = ov?.floor_height ? Number(ov.floor_height) : 3.6;
        const baseHeight = ov?.base_height ? Number(ov.base_height) : 0;

        buildings.push({
          id: ov?.id || `osm_${el.id}`,
          osmId: String(el.id),
          name: ov?.name || tags.name || `未命名建筑_${el.id}`,
          zone: ov?.zone || 'unknown',
          category: ov?.category || 'other',
          floors,
          floorHeight,
          baseHeight: Number.isFinite(baseHeight) ? baseHeight : 0,
          roof: ov?.roof || 'flat',
          footprint: cleanedPts,
          source: ov ? 'osm+manual' : 'osm',
          evidence: ov?.evidence || 'osm',
          notes: ov?.notes || undefined,
        });
      } else if (tags.highway) {
        roads.push({
          id: `road_${el.id}`,
          name: tags.name || undefined,
          highway: tags.highway,
          width: roadWidthFor(tags.highway),
          points: pts,
        });
      } else if (tags.leisure || tags.natural || tags.landuse || tags.amenity === 'school') {
        let kind = 'other';
        if (tags.amenity === 'school') kind = 'campus_boundary';
        else if (tags.leisure === 'pitch') kind = 'pitch';
        else if (tags.leisure === 'track') kind = 'track';
        else if (tags.natural === 'water' || tags.landuse === 'reservoir') kind = 'water';
        else if (['park', 'garden', 'grass', 'meadow', 'forest', 'wood'].includes(tags.leisure || tags.landuse || tags.natural)) {
          kind = 'green';
        }
        areas.push({
          id: `area_${el.id}`,
          name: tags.name || undefined,
          kind,
          points: pts,
        });
      }
    }
  }

  for (const r of standaloneManual) {
    const x = Number(r.x);
    const y = Number(r.y);
    const w = Number(r.width);
    const d = Number(r.depth);
    const yaw = Number(r.yaw || 0);
    if (![x, y, w, d, yaw].every(Number.isFinite) || w <= 0 || d <= 0) {
      console.warn(`[build-campus] 跳过无效手工建筑行: ${r.id}`);
      continue;
    }
    buildings.push({
      id: r.id,
      name: r.name || r.id,
      zone: r.zone || 'east',
      category: r.category || 'teaching',
      floors: Number(r.floors) || 5,
      floorHeight: Number(r.floor_height) || 3.6,
      baseHeight: Number(r.base_height) || 0,
      roof: r.roof || 'flat',
      footprint: rectFootprint(x, y, w, d, yaw),
      source: 'manual',
      evidence: r.evidence || 'manual',
      notes: r.notes || undefined,
    });
  }

  // 基础校验
  const seenIds = new Set();
  for (const b of buildings) {
    if (seenIds.has(b.id)) console.warn(`[校验告警] 重复建筑 ID: ${b.id}`);
    seenIds.add(b.id);
    const area = polygonArea(b.footprint);
    if (area < 10) console.warn(`[校验告警] 建筑 ${b.id} (${b.name}) 面积过小: ${area.toFixed(1)} m²`);
  }

  const out = {
    version: 1,
    generatedAt: new Date().toISOString(),
    origin: ORIGIN,
    stats: {
      buildings: buildings.length,
      roads: roads.length,
      areas: areas.length,
      osmAvailable,
    },
    buildings,
    roads,
    areas,
  };

  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  fs.writeFileSync(OUT_PATH, JSON.stringify(out, null, 2), 'utf8');
  if (fs.existsSync(LANDMARKS_SRC)) {
    fs.copyFileSync(LANDMARKS_SRC, LANDMARKS_OUT);
  }
  console.log(
    `[build-campus] 已生成 public/data/campus.json: buildings=${buildings.length}, roads=${roads.length}, areas=${areas.length}, osmAvailable=${osmAvailable}`,
  );
}

main();
