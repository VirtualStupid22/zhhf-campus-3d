import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT_FILE = path.join(ROOT, 'data', 'raw', 'osm.json');

// 华师珠海附中 WGS-84 原点及 ±600m 范围
const ORIGIN = { lat: 22.163495, lng: 113.244693 };
const D_LAT = 600 / 111320;
const D_LNG = 600 / (111320 * Math.cos((ORIGIN.lat * Math.PI) / 180));
const BBOX = [
  (ORIGIN.lat - D_LAT).toFixed(6),
  (ORIGIN.lng - D_LNG).toFixed(6),
  (ORIGIN.lat + D_LAT).toFixed(6),
  (ORIGIN.lng + D_LNG).toFixed(6),
].join(',');

const QUERY = `[out:json][timeout:30];
(
  way["building"](${BBOX});
  relation["building"](${BBOX});
  way["highway"](${BBOX});
  way["leisure"](${BBOX});
  way["natural"](${BBOX});
  way["landuse"](${BBOX});
  way["amenity"="school"](${BBOX});
);
out body;
>;
out skel qt;`;

const ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://lz4.overpass-api.de/api/interpreter',
  'https://overpass.openstreetmap.ru/api/interpreter',
];

async function fetchFrom(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 25_000);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        'User-Agent': 'ZHHF-Campus-3D/0.1 (educational project)',
      },
      body: 'data=' + encodeURIComponent(QUERY),
      signal: ctrl.signal,
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    if (!text.trim().startsWith('{')) {
      throw new Error(`Non-JSON response: ${text.slice(0, 120).replace(/\s+/g, ' ')}`);
    }
    const json = JSON.parse(text);
    if (!Array.isArray(json.elements)) throw new Error('Missing elements array');
    return json;
  } finally {
    clearTimeout(timer);
  }
}

async function main() {
  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  console.log(`[fetch-osm] 查询范围 BBOX = ${BBOX}`);
  for (const url of ENDPOINTS) {
    process.stdout.write(`[fetch-osm] 尝试 ${url} ... `);
    try {
      const data = await fetchFrom(url);
      fs.writeFileSync(OUT_FILE, JSON.stringify(data, null, 2), 'utf8');
      const ways = data.elements.filter((e) => e.type === 'way').length;
      const nodes = data.elements.filter((e) => e.type === 'node').length;
      console.log(`成功！nodes=${nodes}, ways=${ways} -> data/raw/osm.json`);
      return;
    } catch (err) {
      console.log(`失败 (${err.message})`);
    }
  }
  console.warn('\n[fetch-osm] 所有 Overpass 镜像均未返回有效 JSON。');
  console.warn('你可以手动打开 https://overpass-turbo.eu/ 执行以下查询并导出 JSON 到 data/raw/osm.json：');
  console.warn('----------------------------------------');
  console.warn(QUERY);
  console.warn('----------------------------------------');
  console.warn('或者直接在 data/manual/buildings.csv 中补充建筑后运行 npm run data:build。');
  process.exitCode = 0; // 允许降级继续，不阻塞流程
}

main();
