import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { writeGlb, mergeExternalGlb } from './glb-writer.mjs';

const require = createRequire(import.meta.url);
const { difference } = require('../work/node_modules/polygon-clipping');
const THREE = require('../work/node_modules/three');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const CAMPUS_JSON = path.join(ROOT, 'data', 'build', 'campus.json');
const LANDMARKS_JSON = path.join(ROOT, 'data', 'manual', 'landmarks.json');
const OUT_GLB = path.join(ROOT, 'output', 'campus.glb');
const OUT_GLB_GZ = path.join(ROOT, 'output', 'campus.glb.gz');
const SRC_DIR = path.join(ROOT, 'src');

// Deterministic PRNG
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Materials matching exact zh1z material names (for preview-mesh.js + night.js + water.js)
// Calibrated against real ZHHF campus photos (qqdoc reference set)
const MAT_SPECS = {
  BrickRed:         { color: 0x8a4e40, roughness: 0.86, metalness: 0.02 },
  BrickDorm:        { color: 0x9c5a4a, roughness: 0.86, metalness: 0.02 },
  LibraryBrick:     { color: 0xb76c55, roughness: 0.84, metalness: 0.02 },
  PlasterWarm:      { color: 0xeceae5, roughness: 0.86, metalness: 0.0 },
  TerracottaLouver: { color: 0x52312a, roughness: 0.78, metalness: 0.08 },
  DarkPlinth:       { color: 0x2e3236, roughness: 0.72, metalness: 0.25 },
  RoofGrey:         { color: 0x9fa6ad, roughness: 0.88, metalness: 0.0 },
  SolarPanel:       { color: 0x233c56, roughness: 0.35, metalness: 0.25 },
  RoofGreen:        { color: 0x5c8f4b, roughness: 0.90, metalness: 0.0 },
  SkyLight:         { color: 0xd8e4ef, roughness: 0.28, metalness: 0.15 },
  Window:           { color: 0x35536e, roughness: 0.22, metalness: 0.10 },
  Glass:            { color: 0x446c8a, roughness: 0.18, metalness: 0.12 },
  RoomStrip:        { color: 0xffc978, roughness: 0.25, metalness: 0.0 },
  Gold:             { color: 0xdfbc6c, roughness: 0.26, metalness: 0.74 },
  SealRed:          { color: 0x9e2a2b, roughness: 0.72, metalness: 0.05 },
  MottoRock:        { color: 0x9e5e32, roughness: 0.90, metalness: 0.02 },
  Lamp:             { color: 0xfff6e0, roughness: 0.20, metalness: 0.0 },
  Pond:             { color: 0x5d8b8c, roughness: 0.16, metalness: 0.12 },
  Track:            { color: 0x9b4538, roughness: 0.86, metalness: 0.0 },
  Turf:             { color: 0x386e32, roughness: 0.92, metalness: 0.0 },
  TurfLight:        { color: 0x4f8d42, roughness: 0.92, metalness: 0.0 },
  CourtGreen:       { color: 0x3d6e49, roughness: 0.88, metalness: 0.0 },
  CourtBlue:        { color: 0x3a6ea5, roughness: 0.88, metalness: 0.0 },
  CourtRed:         { color: 0xa84a3e, roughness: 0.88, metalness: 0.0 },
  Asphalt:          { color: 0x4c545d, roughness: 0.90, metalness: 0.0 },
  CampusRoad:       { color: 0x6e7275, roughness: 0.88, metalness: 0.0 },
  Walkway:          { color: 0xc9ccce, roughness: 0.86, metalness: 0.0 },
  DarkStone:        { color: 0x82898f, roughness: 0.86, metalness: 0.0 },
  WoodRail:         { color: 0x8c6248, roughness: 0.76, metalness: 0.05 },
  Grass:            { color: 0x6f9653, roughness: 0.92, metalness: 0.0 },
  BaseGround:       { color: 0xd4ddd0, roughness: 0.95, metalness: 0.0 },
  Trunk:            { color: 0x7a583d, roughness: 0.90, metalness: 0.0 },
  PalmTrunk:        { color: 0x6e695e, roughness: 0.88, metalness: 0.0 },
  PalmLeaf:         { color: 0x4d7330, roughness: 0.84, metalness: 0.0 },
  LeafA:            { color: 0x477e48, roughness: 0.88, metalness: 0.0 },
  LeafB:            { color: 0x5c9154, roughness: 0.88, metalness: 0.0 },
  Blossom:          { color: 0xde5c86, roughness: 0.82, metalness: 0.0 },
  Metal:            { color: 0xa8acb0, roughness: 0.42, metalness: 0.52 },
  WhiteCanopy:      { color: 0xe8ecef, roughness: 0.62, metalness: 0.0 },
  FlagRed:          { color: 0xdc2626, roughness: 0.75, metalness: 0.0 },
  Stone:            { color: 0xc9c4bc, roughness: 0.88, metalness: 0.0 },
};

const MATS = {};
for (const [name, spec] of Object.entries(MAT_SPECS)) {
  const m = new THREE.MeshStandardMaterial({
    name,
    color: spec.color,
    roughness: spec.roughness,
    metalness: spec.metalness,
    side: THREE.DoubleSide,
  });
  MATS[name] = m;
}

// ---------- Geometry Helpers (map coords [x_east, y_north, z_up] -> Three.js Y-up (x, z, -y)) ----------

function signedArea2D(ring) {
  let a = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[(i + 1) % ring.length];
    a += x1 * y2 - x2 * y1;
  }
  return a * 0.5;
}

function cleanCCW(ring) {
  const out = [];
  for (const p of ring) {
    if (!out.length || Math.hypot(p[0] - out[out.length - 1][0], p[1] - out[out.length - 1][1]) > 1e-3) {
      out.push([p[0], p[1]]);
    }
  }
  if (out.length > 1 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) <= 1e-3) {
    out.pop();
  }
  if (out.length >= 3 && signedArea2D(out) < 0) out.reverse();
  return out;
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

function pointToSegDist(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1;
  const l2 = dx * dx + dy * dy;
  if (l2 < 1e-9) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / l2));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function pointToPolyEdgeDist(px, py, ring) {
  let best = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const [x1, y1] = ring[i], [x2, y2] = ring[(i + 1) % ring.length];
    const d = pointToSegDist(px, py, x1, y1, x2, y2);
    if (d < best) best = d;
  }
  return best;
}

function polyInset(ring, dist) {
  const r = cleanCCW(ring);
  const n = r.length;
  if (n < 3) return r;
  const out = [];
  for (let i = 0; i < n; i++) {
    const prev = r[(i - 1 + n) % n];
    const curr = r[i];
    const next = r[(i + 1) % n];
    const e1x = curr[0] - prev[0], e1y = curr[1] - prev[1];
    const e2x = next[0] - curr[0], e2y = next[1] - curr[1];
    const l1 = Math.hypot(e1x, e1y) || 1;
    const l2 = Math.hypot(e2x, e2y) || 1;
    // Inward normals for CCW ring: (-dy, dx)
    const n1x = -e1y / l1, n1y = e1x / l1;
    const n2x = -e2y / l2, n2y = e2x / l2;
    let bx = n1x + n2x, by = n1y + n2y;
    const bl = Math.hypot(bx, by);
    if (bl < 1e-4) {
      out.push([curr[0] + n1x * dist, curr[1] + n1y * dist]);
    } else {
      bx /= bl; by /= bl;
      const denom = Math.max(0.35, bx * n1x + by * n1y);
      const step = Math.min(dist * 2.2, dist / denom);
      out.push([curr[0] + bx * step, curr[1] + by * step]);
    }
  }
  return out;
}

function simplifyRing(ring, minEdge = 0.6) {
  const r = cleanCCW(ring);
  if (r.length <= 6) return r;
  const out = [r[0]];
  for (let i = 1; i < r.length; i++) {
    const last = out[out.length - 1];
    if (Math.hypot(r[i][0] - last[0], r[i][1] - last[1]) >= minEdge) {
      out.push(r[i]);
    }
  }
  if (out.length >= 3 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) < minEdge * 0.5) {
    out.pop();
  }
  return out.length >= 3 ? cleanCCW(out) : r;
}

/**
 * Per-material indexed geometry accumulator producing ONE lean BufferGeometry per material.
 * Guarantees position, normal, uv, and index on every output mesh.
 */
class GeoBuilder {
  constructor() {
    this.buckets = new Map();
  }

  _b(matName) {
    let b = this.buckets.get(matName);
    if (!b) {
      b = { pos: [], norm: [], uv: [], idx: [] };
      this.buckets.set(matName, b);
    }
    return b;
  }

  // Raw quad in Three.js Y-up coords, winding CCW for front face (v0, v1, v2), (v0, v2, v3)
  quad3(matName, v0, v1, v2, v3, uScale = 0.25, vScale = 0.25) {
    const b = this._b(matName);
    const base = b.pos.length / 3;
    const ux = v1[0] - v0[0], uy = v1[1] - v0[1], uz = v1[2] - v0[2];
    const vx = v3[0] - v0[0], vy = v3[1] - v0[1], vz = v3[2] - v0[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const nl = Math.hypot(nx, ny, nz);
    if (nl < 1e-8) return;
    nx /= nl; ny /= nl; nz /= nl;

    const uLen = Math.hypot(ux, uy, uz) * uScale;
    const vLen = Math.hypot(vx, vy, vz) * vScale;
    const pts = [v0, v1, v2, v3];
    const uvs = [[0, 0], [uLen, 0], [uLen, vLen], [0, vLen]];
    for (let i = 0; i < 4; i++) {
      b.pos.push(pts[i][0], pts[i][1], pts[i][2]);
      b.norm.push(nx, ny, nz);
      b.uv.push(uvs[i][0], uvs[i][1]);
    }
    b.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  // Horizontal polygon at exact height Y in Three.js (x_map, z, -y_map), guaranteed +Y normal (supports optional holes)
  flatPoly(matName, ring, z, up = true, uvScale = 0.1, holes = []) {
    const r = cleanCCW(ring);
    if (r.length < 3) return;
    const contour = r.map(([x, y]) => new THREE.Vector2(x, y));
    const cleanHoles = holes
      .map((h) => cleanCCW(h).reverse()) // holes CW for Three.js ShapeUtils
      .filter((h) => h.length >= 3);
    const holeContours = cleanHoles.map((h) => h.map(([x, y]) => new THREE.Vector2(x, y)));
    let tris;
    try {
      tris = THREE.ShapeUtils.triangulateShape(contour, holeContours);
    } catch {
      return;
    }
    const allPts = [...r, ...cleanHoles.flat()];
    const b = this._b(matName);
    const base = b.pos.length / 3;
    const ny = up ? 1 : -1;
    for (const [x, y] of allPts) {
      b.pos.push(x, z, -y);
      b.norm.push(0, ny, 0);
      b.uv.push(x * uvScale, y * uvScale);
    }
    for (const [i0, i1, i2] of tris) {
      if (up) b.idx.push(base + i0, base + i1, base + i2);
      else b.idx.push(base + i0, base + i2, base + i1);
    }
  }

  // Extrude CCW polygon from z0 to z1 with optional top/bottom caps and holes
  extrude(matName, ring, z0, z1, { top = true, bottom = false, wall = true, uvScale = 0.15, holes = [] } = {}) {
    const r = cleanCCW(ring);
    if (r.length < 3 || z1 <= z0) return;
    if (wall) {
      for (let i = 0; i < r.length; i++) {
        const [x0, y0] = r[i];
        const [x1, y1] = r[(i + 1) % r.length];
        this.quad3(matName, [x0, z0, -y0], [x1, z0, -y1], [x1, z1, -y1], [x0, z1, -y0], uvScale, uvScale);
      }
      for (const h of holes) {
        const hr = cleanCCW(h);
        for (let i = 0; i < hr.length; i++) {
          const [x0, y0] = hr[i];
          const [x1, y1] = hr[(i + 1) % hr.length];
          this.quad3(matName, [x1, z0, -y1], [x0, z0, -y0], [x0, z1, -y0], [x1, z1, -y1], uvScale, uvScale);
        }
      }
    }
    if (top) this.flatPoly(matName, r, z1, true, uvScale, holes);
    if (bottom) this.flatPoly(matName, r, z0, false, uvScale, holes);
  }

  // Vertical perimeter wall strip (with outward offset along wall normal)
  wallBand(matName, ring, z0, z1, offset = 0, uvScale = 0.2) {
    const r = offset ? polyInset(ring, -offset) : cleanCCW(ring);
    for (let i = 0; i < r.length; i++) {
      const [x0, y0] = r[i];
      const [x1, y1] = r[(i + 1) % r.length];
      this.quad3(matName, [x0, z0, -y0], [x1, z0, -y1], [x1, z1, -y1], [x0, z1, -y0], uvScale, uvScale);
    }
  }

  // Hollow parapet ring between outer and inset inner ring
  parapet(matName, ring, z0, z1, thickness = 0.45, opening = null) {
    const outer = cleanCCW(ring);
    const inner = polyInset(outer, thickness);
    if (outer.length < 3 || inner.length !== outer.length) return;
    for (let i = 0; i < outer.length; i++) {
      const j = (i + 1) % outer.length;
      const [ox0, oy0] = outer[i], [ox1, oy1] = outer[j];
      const [ix0, iy0] = inner[i], [ix1, iy1] = inner[j];
      if (opening?.(outer[i], outer[j])) continue;
      this.quad3(matName, [ox0, z0, -oy0], [ox1, z0, -oy1], [ox1, z1, -oy1], [ox0, z1, -oy0]);
      this.quad3(matName, [ix1, z0, -iy1], [ix0, z0, -iy0], [ix0, z1, -iy0], [ix1, z1, -iy1]);
      this.quad3(matName, [ox0, z1, -oy0], [ox1, z1, -oy1], [ix1, z1, -iy1], [ix0, z1, -iy0]);
    }
  }

  // Oriented box in map coords centered at (cx, cy, cz) with size (w, d, h) and rotation yaw (rad CCW in map XY)
  obbBox(matName, cx, cy, z0, z1, w, d, yaw = 0) {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const hw = w * 0.5, hd = d * 0.5;
    const pts = [
      [-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd],
    ].map(([u, v]) => [cx + c * u - s * v, cy + s * u + c * v]);
    this.extrude(matName, pts, z0, z1, { top: true, bottom: true, wall: true });
  }

  // Oriented box rotated in local frame around X (pitch) for tilted solar panels / canopies
  tiltedRect(matName, cx, cy, cz, w, d, yaw, pitchRad, thickness = 0.08) {
    const g = new THREE.BoxGeometry(w, thickness, d);
    const m = new THREE.Matrix4();
    const qYaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    const qPitch = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), pitchRad);
    qYaw.multiply(qPitch);
    m.compose(new THREE.Vector3(cx, cz, -cy), qYaw, new THREE.Vector3(1, 1, 1));
    this.addGeometry(matName, g, m);
    g.dispose();
  }

  // Cylinder in map coords (cx, cy) from z0 to z1
  cylinder(matName, cx, cy, z0, z1, rBottom, rTop = rBottom, segs = 8) {
    const h = z1 - z0;
    if (h <= 0) return;
    const g = new THREE.CylinderGeometry(rTop, rBottom, h, segs);
    const m = new THREE.Matrix4().makeTranslation(cx, z0 + h * 0.5, -cy);
    this.addGeometry(matName, g, m);
    g.dispose();
  }

  // Sphere/icosahedron in map coords (cx, cy, cz)
  sphere(matName, cx, cy, cz, radius, sx = 1, sy = 1, sz = 1, detail = 0) {
    const g = new THREE.IcosahedronGeometry(radius, detail);
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(cx, cz, -cy),
      new THREE.Quaternion(),
      new THREE.Vector3(sx, sy, sz)
    );
    this.addGeometry(matName, g, m);
    g.dispose();
  }

  // Road / boardwalk ribbon along polyline in map coords at elevation z
  ribbon(matName, pts, width, z) {
    if (pts.length < 2) return;
    const hw = width * 0.5;
    for (let i = 0; i < pts.length - 1; i++) {
      const [x0, y0] = pts[i], [x1, y1] = pts[i + 1];
      const dx = x1 - x0, dy = y1 - y0;
      const len = Math.hypot(dx, dy);
      if (len < 0.05) continue;
      const nx = (-dy / len) * hw, ny = (dx / len) * hw;
      this.quad3(
        matName,
        [x0 - nx, z, -(y0 - ny)],
        [x1 - nx, z, -(y1 - ny)],
        [x1 + nx, z, -(y1 + ny)],
        [x0 + nx, z, -(y0 + ny)],
        0.15, 0.15
      );
    }
  }

  // Hollow circular ring-cylinder (or circular arc sector) in map coords (cx, cy) between rIn & rOut, z0..z1
  annulus(matName, cx, cy, rIn, rOut, z0, z1, segs = 48, {
    top = true, bottom = false, outer = true, inner = true, a0 = 0, a1 = Math.PI * 2, uvScale = 0.16,
  } = {}) {
    if (rOut <= rIn + 0.01 || z1 <= z0) return;
    const isFull = Math.abs((a1 - a0) - Math.PI * 2) < 1e-4;
    const n = Math.max(4, segs);
    for (let i = 0; i < n; i++) {
      const th0 = a0 + (i / n) * (a1 - a0);
      const th1 = a0 + ((i + 1) / n) * (a1 - a0);
      const c0 = Math.cos(th0), s0 = Math.sin(th0);
      const c1 = Math.cos(th1), s1 = Math.sin(th1);
      const ix0 = cx + c0 * rIn,  iy0 = cy + s0 * rIn;
      const ix1 = cx + c1 * rIn,  iy1 = cy + s1 * rIn;
      const ox0 = cx + c0 * rOut, oy0 = cy + s0 * rOut;
      const ox1 = cx + c1 * rOut, oy1 = cy + s1 * rOut;
      if (outer) this.quad3(matName, [ox0, z0, -oy0], [ox1, z0, -oy1], [ox1, z1, -oy1], [ox0, z1, -oy0], uvScale, uvScale);
      if (inner) this.quad3(matName, [ix1, z0, -iy1], [ix0, z0, -iy0], [ix0, z1, -iy0], [ix1, z1, -iy1], uvScale, uvScale);
      if (top) this.quad3(matName, [ix0, z1, -iy0], [ox0, z1, -oy0], [ox1, z1, -oy1], [ix1, z1, -iy1], uvScale, uvScale);
      if (bottom) this.quad3(matName, [ox0, z0, -oy0], [ix0, z0, -iy0], [ix1, z0, -iy1], [ox1, z0, -oy1], uvScale, uvScale);
    }
    if (!isFull) {
      for (const [th, flip] of [[a0, false], [a1, true]]) {
        const c = Math.cos(th), s = Math.sin(th);
        const ix = cx + c * rIn, iy = cy + s * rIn;
        const ox = cx + c * rOut, oy = cy + s * rOut;
        if (!flip) this.quad3(matName, [ox, z0, -oy], [ix, z0, -iy], [ix, z1, -iy], [ox, z1, -oy], uvScale, uvScale);
        else this.quad3(matName, [ix, z0, -iy], [ox, z0, -oy], [ox, z1, -oy], [ix, z1, -iy], uvScale, uvScale);
      }
    }
  }

  // Straight multi-step exterior staircase from (x0,y0,z0) ascending to (x1,y1,z1)
  straightStair(matName, x0, y0, z0, x1, y1, z1, width, steps = 12, {
    railMat = 'DarkPlinth', sideWallMat = null, railH = 1.0, solidUnder = true,
  } = {}) {
    const dx = x1 - x0, dy = y1 - y0, len = Math.hypot(dx, dy);
    if (len < 0.2 || steps < 1) return;
    const ux = dx / len, uy = dy / len;
    const nx = -uy, ny = ux; // left perpendicular
    const hw = width * 0.5;
    const dz = (z1 - z0) / steps;
    for (let i = 0; i < steps; i++) {
      const t0 = i / steps, t1 = (i + 1) / steps;
      const sx0 = x0 + dx * t0, sy0 = y0 + dy * t0;
      const sx1 = x0 + dx * t1, sy1 = y0 + dy * t1;
      const za = z0 + dz * i, zb = z0 + dz * (i + 1);
      // Riser (facing backward toward start)
      this.quad3(matName,
        [sx0 + nx * hw, za, -(sy0 + ny * hw)],
        [sx0 - nx * hw, za, -(sy0 - ny * hw)],
        [sx0 - nx * hw, zb, -(sy0 - ny * hw)],
        [sx0 + nx * hw, zb, -(sy0 + ny * hw)], 0.25, 0.25);
      // Tread (+Y upward)
      this.quad3(matName,
        [sx0 - nx * hw, zb, -(sy0 - ny * hw)],
        [sx1 - nx * hw, zb, -(sy1 - ny * hw)],
        [sx1 + nx * hw, zb, -(sy1 + ny * hw)],
        [sx0 + nx * hw, zb, -(sy0 + ny * hw)], 0.25, 0.25);
    }
    // Solid side stringers / under-stair walls
    if (solidUnder) {
      for (const sgn of [-1, 1]) {
        const px0 = x0 + nx * sgn * hw, py0 = y0 + ny * sgn * hw;
        const px1 = x1 + nx * sgn * hw, py1 = y1 + ny * sgn * hw;
        const m = sideWallMat || matName;
        if (sgn < 0) this.quad3(m, [px0, z0, -py0], [px1, z0, -py1], [px1, z1, -py1], [px0, z0 + dz, -py0], 0.2, 0.2);
        else this.quad3(m, [px1, z0, -py1], [px0, z0, -py0], [px0, z0 + dz, -py0], [px1, z1, -py1], 0.2, 0.2);
      }
      // Back closing wall at top
      this.quad3(sideWallMat || matName,
        [x1 - nx * hw, z0, -(y1 - ny * hw)],
        [x1 + nx * hw, z0, -(y1 + ny * hw)],
        [x1 + nx * hw, z1, -(y1 + ny * hw)],
        [x1 - nx * hw, z1, -(y1 - ny * hw)], 0.2, 0.2);
    }
    // Side handrails or solid parapet walls
    if (railMat) {
      for (const sgn of [-1, 1]) {
        const rx0 = x0 + nx * sgn * (hw - 0.12), ry0 = y0 + ny * sgn * (hw - 0.12);
        const rx1 = x1 + nx * sgn * (hw - 0.12), ry1 = y1 + ny * sgn * (hw - 0.12);
        this.quad3(railMat,
          [rx0, z0 + railH - 0.08, -ry0], [rx1, z1 + railH - 0.08, -ry1],
          [rx1, z1 + railH + 0.06, -ry1], [rx0, z0 + railH + 0.06, -ry0], 0.2, 0.2);
        const posts = Math.max(2, Math.round(len / 2.6));
        for (let p = 0; p <= posts; p++) {
          const tp = p / posts;
          const px = rx0 + (rx1 - rx0) * tp, py = ry0 + (ry1 - ry0) * tp;
          const pz = z0 + (z1 - z0) * tp;
          this.obbBox(railMat, px, py, pz, pz + railH, 0.08, 0.08, Math.atan2(dy, dx));
        }
      }
    }
  }

  // Curved exterior staircase wrapping around a circular drum from angle a0 to a1, z0..z1
  curvedStair(matName, cx, cy, rIn, rOut, a0, a1, z0, z1, steps = 20, {
    parapetMat = 'LibraryBrick', parapetH = 1.12,
  } = {}) {
    const dz = (z1 - z0) / steps;
    for (let i = 0; i < steps; i++) {
      const th0 = a0 + (i / steps) * (a1 - a0);
      const th1 = a0 + ((i + 1) / steps) * (a1 - a0);
      const za = z0 + dz * i, zb = z0 + dz * (i + 1);
      const c0 = Math.cos(th0), s0 = Math.sin(th0);
      const c1 = Math.cos(th1), s1 = Math.sin(th1);
      const ix0 = cx + c0 * rIn,  iy0 = cy + s0 * rIn;
      const ix1 = cx + c1 * rIn,  iy1 = cy + s1 * rIn;
      const ox0 = cx + c0 * rOut, oy0 = cy + s0 * rOut;
      const ox1 = cx + c1 * rOut, oy1 = cy + s1 * rOut;
      // Tread
      this.quad3(matName, [ix0, zb, -iy0], [ox0, zb, -oy0], [ox1, zb, -oy1], [ix1, zb, -iy1], 0.25, 0.25);
      // Riser
      this.quad3(matName, [ix0, za, -iy0], [ox0, za, -oy0], [ox0, zb, -oy0], [ix0, zb, -iy0], 0.25, 0.25);
      // Outer solid sloped parapet wall (terracotta red in pano_06)
      if (parapetMat) {
        this.quad3(parapetMat, [ox0, z0, -oy0], [ox1, z0, -oy1], [ox1, zb + parapetH, -oy1], [ox0, za + parapetH, -oy0], 0.2, 0.2);
        const rPar = rOut - 0.34;
        const px0 = cx + c0 * rPar, py0 = cy + s0 * rPar;
        const px1 = cx + c1 * rPar, py1 = cy + s1 * rPar;
        this.quad3(parapetMat, [px1, za, -py1], [px0, za, -py0], [px0, za + parapetH, -py0], [px1, zb + parapetH, -py1], 0.2, 0.2);
        this.quad3(parapetMat, [px0, za + parapetH, -py0], [ox0, za + parapetH, -oy0], [ox1, zb + parapetH, -oy1], [px1, zb + parapetH, -py1], 0.2, 0.2);
      }
    }
  }

  // Merge a Three.js BufferGeometry transformed by Matrix4 into bucket
  addGeometry(matName, geo, matrix = null) {
    const src = geo.index;
    const pos = geo.getAttribute('position');
    if (!geo.getAttribute('normal')) geo.computeVertexNormals();
    const norm = geo.getAttribute('normal');
    const uv = geo.getAttribute('uv');
    const b = this._b(matName);
    const base = b.pos.length / 3;
    const v = new THREE.Vector3();
    const n = new THREE.Vector3();
    const nMat = matrix ? new THREE.Matrix3().getNormalMatrix(matrix) : null;

    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      n.fromBufferAttribute(norm, i);
      if (matrix) {
        v.applyMatrix4(matrix);
        n.applyMatrix3(nMat).normalize();
      }
      b.pos.push(v.x, v.y, v.z);
      b.norm.push(n.x, n.y, n.z);
      b.uv.push(uv ? uv.getX(i) : 0, uv ? uv.getY(i) : 0);
    }
    if (src) {
      for (let i = 0; i < src.count; i++) b.idx.push(base + src.getX(i));
    } else {
      for (let i = 0; i < pos.count; i++) b.idx.push(base + i);
    }
  }

  // Build THREE.Group with ONE indexed mesh per material (identity transform for preview-mesh batching)
  toGroup(name, userData = {}) {
    const group = new THREE.Group();
    group.name = name;
    group.userData = { name, ...userData };
    for (const [matName, b] of this.buckets) {
      if (!b.idx.length) continue;
      const geo = new THREE.BufferGeometry();
      const vCount = b.pos.length / 3;
      geo.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(b.norm, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2));
      geo.setIndex(vCount > 65535 ? new THREE.Uint32BufferAttribute(b.idx, 1) : new THREE.Uint16BufferAttribute(b.idx, 1));
      geo.computeBoundingBox();
      geo.computeBoundingSphere();
      const mesh = new THREE.Mesh(geo, MATS[matName] || MATS.PlasterWarm);
      mesh.name = `${name}_${matName}`;
      group.add(mesh);
    }
    return group;
  }
}

// ---------- Stadium / Oval Helper ----------
function ovalRing(cx, cy, rx, ry, straightLen, segs = 28) {
  const pts = [];
  const hs = straightLen * 0.5;
  // North semicircle (center cx, cy+hs)
  for (let i = 0; i <= segs / 2; i++) {
    const a = (i / (segs / 2)) * Math.PI;
    pts.push([cx + Math.cos(a) * rx, cy + hs + Math.sin(a) * rx]);
  }
  // South semicircle (center cx, cy-hs)
  for (let i = 0; i <= segs / 2; i++) {
    const a = Math.PI + (i / (segs / 2)) * Math.PI;
    pts.push([cx + Math.cos(a) * rx, cy - hs + Math.sin(a) * rx]);
  }
  return cleanCCW(pts);
}

// ---------- Architectural Builders ----------

function addRoofSolar(gb, b, roofZ, rng) {
  const { cx, cy, w, d, yaw } = b.obb;
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const rows = Math.max(1, Math.min(5, Math.floor((d - 5) / 4.2)));
  const cols = Math.max(2, Math.min(8, Math.floor((w - 6) / 6.0)));
  if (w < 12 || d < 8) return;
  const isTeaching = b.category === 'teaching';
  // Elevated white/light-grey steel portal canopies on teaching roofs (pano_03, pano_04)
  const liftZ = isTeaching ? 1.85 : 0.65;
  const panelW = Math.min(5.0, (w - 6) / cols - 0.7);
  const panelD = isTeaching ? 2.6 : 2.0;
  for (let r = 0; r < rows; r++) {
    const v = -d * 0.5 + 3.2 + r * ((d - 6.4) / Math.max(1, rows - 1 || 1));
    for (let k = 0; k < cols; k++) {
      const u = -w * 0.5 + 3.5 + k * ((w - 7.0) / Math.max(1, cols - 1 || 1));
      const px = cx + c * u - s * v;
      const py = cy + s * u + c * v;
      if (!pointInPolygon([px, py], b.polygon)) continue;
      if (pointToPolyEdgeDist(px, py, b.polygon) < 1.8) continue;
      gb.tiltedRect('SolarPanel', px, py, roofZ + liftZ, panelW, panelD, yaw, -0.22, 0.08);
      if (isTeaching) {
        // White steel portal frame legs + horizontal crossbeam
        const legOff = panelW * 0.38;
        gb.obbBox('PlasterWarm', px + c * (-legOff), py + s * (-legOff), roofZ, roofZ + liftZ - 0.05, 0.16, 0.16, yaw);
        gb.obbBox('PlasterWarm', px + c * legOff, py + s * legOff, roofZ, roofZ + liftZ - 0.05, 0.16, 0.16, yaw);
        gb.obbBox('PlasterWarm', px, py, roofZ + liftZ - 0.24, roofZ + liftZ - 0.10, panelW * 0.85, 0.14, yaw);
      } else if ((r + k) % 2 === 0 || rng() < 0.35) {
        gb.obbBox('Metal', px, py, roofZ, roofZ + 0.55, 0.16, 0.16, yaw);
      }
    }
  }
}

function addFacadeMullions(gb, ring, z0, z1, spacing = 3.2, width = 0.28, offset = 0.18, matName = 'BrickRed') {
  const r = cleanCCW(ring);
  for (let i = 0; i < r.length; i++) {
    const [x0, y0] = r[i], [x1, y1] = r[(i + 1) % r.length];
    const dx = x1 - x0, dy = y1 - y0;
    const len = Math.hypot(dx, dy);
    if (len < spacing * 0.9) continue;
    const yaw = Math.atan2(dy, dx);
    // Outward normal for CCW ring
    const nx = dy / len, ny = -dx / len;
    const count = Math.floor(len / spacing);
    for (let k = 1; k < count; k++) {
      const t = k / count;
      const px = x0 + dx * t + nx * offset;
      const py = y0 + dy * t + ny * offset;
      gb.obbBox(matName, px, py, z0, z1, width, 0.24, yaw);
    }
  }
}

function buildMainGate(gb, b) {
  // Real-world elevation (3a297d, 3a4fef, 5b920d, e1a462):
  // Zhufeng Ave = South Gate Front Plaza = South Gate = Central Lawn = Teaching 2F Podium ALL sit FLUSH at z = 4.20m!
  // ZERO 4.2m cliff and ZERO fake ramp outside the South Gate!
  const { cx, cy, w, d, yaw } = b.obb;
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const toMap = (u, v) => [cx + c * u - s * v, cy + s * u + c * v];

  const baseZ = 4.20;
  const frontDirV = s < 0 ? 1 : -1;
  const span = Math.min(92, Math.max(66, w));
  const depth = Math.min(16, Math.max(11, d * 0.52));
  const beamZ0 = 12.6, beamZ1 = 15.8;

  // Flush South Gate stone entry plaza paving at z = 4.22m (u = -52..+52, ZERO overlap with flanking Grass!)
  const [plX, plY] = toMap(0, frontDirV * 14.0);
  gb.obbBox('Walkway', plX, plY, baseZ - 0.12, baseZ + 0.02, 104.0, 56.0, yaw);

  // 8 tall Lingnan red-brick square columns (double row x 4 bays, matching 3a297d, 3a4fef, 5b920d) + black steel top bearings
  const colUs = [-26.0, -10.5, 10.5, 26.0];
  const colVs = [-depth * 0.28, depth * 0.28];
  for (const u of colUs) {
    for (const v of colVs) {
      const [px, py] = toMap(u, v);
      gb.obbBox('DarkPlinth', px, py, baseZ, baseZ + 0.55, 2.15, 2.15, yaw);
      gb.obbBox('BrickRed', px, py, baseZ + 0.55, beamZ0 - 0.36, 1.85, 1.85, yaw);
      // Black steel bearing node under the white soffit beam (3a4fef, 5b920d)
      gb.obbBox('DarkPlinth', px, py, beamZ0 - 0.36, beamZ0 - 0.08, 1.98, 1.98, yaw);
    }
  }

  // Dark vertical iron security fences on left & right side bays ONLY (leave central main entrance bay OPEN for walking & broom flight!)
  for (const [gu, gw] of [[-18.2, 13.0], [18.2, 13.0]]) {
    const [gx, gy] = toMap(gu, 0);
    gb.obbBox('DarkPlinth', gx, gy, baseZ + 2.0, baseZ + 2.15, gw, 0.14, yaw);
    gb.obbBox('DarkPlinth', gx, gy, baseZ + 0.25, baseZ + 0.38, gw, 0.14, yaw);
    for (let bu = -gw * 0.45; bu <= gw * 0.45; bu += 1.55) {
      const [bx, by] = toMap(gu + bu, 0);
      gb.obbBox('DarkPlinth', bx, by, baseZ, baseZ + 2.12, 0.10, 0.12, yaw);
    }
  }

  // Thick wide top terracotta beam spanning seamlessly between teach_1_spine & teach_2_spine rooflines
  const beamW = span * 0.96;
  gb.obbBox('PlasterWarm', cx, cy, beamZ0 - 0.22, beamZ0 + 0.18, beamW, depth * 0.86, yaw);
  gb.obbBox('BrickRed', cx, cy, beamZ0 + 0.18, beamZ1, beamW, depth * 0.82, yaw);
  gb.obbBox('PlasterWarm', cx, cy, beamZ1, beamZ1 + 0.35, beamW + 0.8, depth * 0.88, yaw);
  gb.obbBox('DarkPlinth', cx, cy, beamZ1 + 0.35, beamZ1 + 0.58, beamW + 0.4, depth * 0.82, yaw);
  // Rooftop HVAC outdoor units (3 left + 3 right, verified in e1a462)
  for (const hu of [-32, -24, -16, 16, 24, 32]) {
    const [hx, hy] = toMap(hu, 0);
    gb.obbBox('PlasterWarm', hx, hy, beamZ1 + 0.58, beamZ1 + 1.55, 2.2, 1.0, yaw);
  }

  // South-facing luminous gold/white school name lettering ("华中师范大学珠海附属中学" + English subtitle, 3a297d, 5b920d)
  const [pqx, pqy] = toMap(0, frontDirV * (depth * 0.42));
  gb.obbBox('BrickRed', pqx, pqy, beamZ0 + 0.35, beamZ1 - 0.25, 28.0, 0.45, yaw);
  for (let i = 0; i < 12; i++) {
    const u = -11.0 + i * 2.0;
    const [ex, ey] = toMap(u, frontDirV * (depth * 0.42 + 0.34));
    gb.obbBox('Gold', ex, ey, beamZ0 + 1.25, beamZ0 + 2.45, 1.20, 0.22, yaw);
  }
  const [subx, suby] = toMap(0, frontDirV * (depth * 0.42 + 0.32));
  gb.obbBox('Gold', subx, suby, beamZ0 + 0.72, beamZ0 + 0.94, 23.0, 0.14, yaw);

  // Front rectangular lawn median + 8 tilted white/red stone blocks ("为党育人 / 为国育才") — cleanly spaced outside lawn (ZERO clipping!)
  const [mfx, mfy] = toMap(0, frontDirV * (depth * 0.5 + 11.5));
  gb.obbBox('RoofGreen', mfx, mfy, baseZ + 0.02, baseZ + 0.48, 10.6, 4.4, yaw);
  const blockSpecs = [
    [-14.2, 1.35], [-11.8, 1.85], [-9.5, 1.15], [-7.4, 1.55],
    [7.4, 1.25],   [9.6, 1.70],   [11.8, 1.25], [14.2, 1.80],
  ];
  for (const [bu, bh] of blockSpecs) {
    const [sbx, sby] = toMap(bu, frontDirV * (depth * 0.5 + 11.5));
    // A single pitched cap with inlaid bands: no zero-thickness boxes or stacked faces.
    const angle = yaw + 0.18, ca = Math.cos(angle), sa = Math.sin(angle);
    const corners = (w, d, top = true) => [[-w,-d],[w,-d],[w,d],[-w,d]].map(([u,v]) =>
      [sbx + ca*u - sa*v, top ? baseZ + bh + v * Math.tan(0.28) : baseZ + 0.02, -sby - sa*u - ca*v]);
    const foot = corners(0.675, 0.625, false);
    const rings = [corners(0.675,0.625), corners(0.56,0.525), corners(0.42,0.39), corners(0.24,0.24)];
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      gb.quad3('PlasterWarm', foot[i], foot[j], rings[0][j], rings[0][i]);
      for (let k = 0; k < 3; k++) {
        const outer = rings[k], inner = rings[k + 1];
        gb.quad3(k === 1 ? 'SealRed' : 'PlasterWarm', outer[i], outer[j], inner[j], inner[i]);
      }
    }
    gb.quad3('SealRed', ...rings[3]);
  }

  // Short rooftop flagpole + red flag mounted directly on TOP CENTER of the South Gate roof (e1a462, 5b920d)
  const poleBaseZ = beamZ1 + 0.58;
  gb.cylinder('Stone', cx, cy, poleBaseZ, poleBaseZ + 0.35, 0.38, 0.32, 8);
  gb.cylinder('Metal', cx, cy, poleBaseZ + 0.35, poleBaseZ + 6.4, 0.08, 0.05, 8);
  gb.sphere('Gold', cx, cy, poleBaseZ + 6.52, 0.14, 1, 1, 1, 0);
  const [flgX, flgY] = toMap(1.05, 0);
  gb.obbBox('FlagRed', flgX, flgY, poleBaseZ + 5.05, poleBaseZ + 6.25, 2.0, 0.07, yaw);
}

function buildPerformingArts(gb, b) {
  const ring = cleanCCW(b.polygon);
  const h1 = 5.6;
  const hTop = b.floors * b.floorHeight; // ~16.8
  // F1 recessed dark lobby + signature white vertical colonnade & overhanging white eaves (img_071)
  gb.extrude('DarkPlinth', polyInset(ring, 2.2), 0, h1, { top: false });
  gb.extrude('Glass', polyInset(ring, 1.9), 0.6, h1 - 0.6, { top: false });
  gb.parapet('PlasterWarm', ring, 0, 0.35, 0.6);
  gb.wallBand('PlasterWarm', ring, h1 - 0.55, h1 + 0.15, 0.95);
  // Dense slender white rectangular colonnade columns around F1
  addFacadeMullions(gb, ring, 0.25, h1 - 0.5, 2.4, 0.34, 0.42, 'PlasterWarm');
  // Continuous green shrub belt along the top edge of the white colonnade eaves
  gb.wallBand('RoofGreen', ring, h1 + 0.15, h1 + 0.85, 0.78);

  // F2-F3 deep red-brown brick upper mass + recessed dark clerestory ribbon window under eaves
  gb.extrude('BrickRed', ring, h1 + 0.15, hTop - 1.55, { top: true, bottom: true });
  gb.extrude('Glass', polyInset(ring, 0.65), hTop - 1.55, hTop - 0.35, { top: false });
  addFacadeMullions(gb, ring, hTop - 1.55, hTop - 0.35, 3.6, 0.35, -0.2, 'DarkPlinth');
  gb.extrude('BrickRed', ring, hTop - 0.35, hTop + 0.2, { top: true, bottom: true });
  gb.wallBand('TerracottaLouver', ring, hTop - 0.3, hTop + 0.25, 0.32);
  gb.parapet('BrickRed', ring, hTop + 0.2, hTop + 1.2, 0.75);
  gb.extrude('RoofGrey', polyInset(ring, 1.6), hTop + 0.05, hTop + 0.22, { top: true });

  // Vertical deep-brown louver fins on sides
  addFacadeMullions(gb, ring, h1 + 0.9, hTop - 1.6, 2.3, 0.22, 0.36, 'TerracottaLouver');

  // Inner courtyard recess hint on roof
  gb.extrude('DarkPlinth', polyInset(ring, 12.0), hTop + 0.15, hTop + 0.5, { top: true });

  // Vertical 4-character gold signage ("演藝中心") on upper-left of south facade + slender vertical English bar
  const { cx, cy, w, d, yaw } = b.obb;
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const sgn = s < 0 ? 1 : -1;
  const sideOffset = -w * 0.22;
  const outDist = d * 0.5 + 0.48;
  for (let k = 0; k < 4; k++) {
    const px = cx + c * sideOffset - s * (sgn * outDist);
    const py = cy + s * sideOffset + c * (sgn * outDist);
    const zTop = hTop - 2.3 - k * 1.95;
    gb.obbBox('Gold', px, py, zTop - 1.35, zTop, 1.35, 0.22, yaw);
  }
  const ex = cx + c * (sideOffset - 1.35) - s * (sgn * outDist);
  const ey = cy + s * (sideOffset - 1.35) + c * (sgn * outDist);
  gb.obbBox('Gold', ex, ey, hTop - 9.6, hTop - 2.4, 0.22, 0.16, yaw);
}

function buildGymnasium(gb, b) {
  // Real-world cantilevered Lingnan red-brick monolith over recessed colonnade plinth (c2415b, photo batch 2 #1)
  const ring = cleanCCW(b.polygon);
  const h1 = 4.8;
  const hTop = b.floors * b.floorHeight; // ~16.8
  // Wide paved evacuation plaza & entrance stairs around Gymnasium (c2415b — NO sitting directly on bare grass!)
  const { cx, cy, w, d, yaw } = b.obb;
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const toMap = (u, v) => [cx + c * u - s * v, cy + s * u + c * v];
  gb.obbBox('Walkway', cx, cy, 0.02, 0.08, w + 18.0, d + 16.0, yaw);
  // North & West entrance stone steps
  gb.obbBox('Stone', ...toMap(0, d * 0.5 + 3.2), 0.08, 0.36, 26.0, 4.2, yaw);
  gb.obbBox('Stone', ...toMap(-w * 0.5 - 3.0, 0), 0.08, 0.36, 4.2, 22.0, yaw);

  // Recessed dark plinth & F1 colonnade gallery
  gb.extrude('DarkPlinth', polyInset(ring, 2.4), 0.08, h1, { top: false });
  gb.extrude('Glass', polyInset(ring, 2.1), 0.5, h1 - 0.5, { top: false });
  addFacadeMullions(gb, ring, 0.08, h1, 5.4, 0.95, -0.5, 'BrickRed');

  // Heavy cantilevered BrickRed upper volume
  gb.extrude('BrickRed', ring, h1, hTop, { top: true, bottom: true });
  gb.wallBand('BrickRed', ring, h1, h1 + 1.8, 0.14);
  gb.wallBand('BrickRed', ring, hTop - 2.0, hTop, 0.22);

  // Signature front/north lakeside facade articulation from c2415b:
  // Left giant recessed dark vertical-louver bay + center 3 slender tall slit windows + right 4 large recessed louver bays
  const nV = d * 0.5 + 0.12;
  // 1) Left (east-ish) giant vertical louver recess
  gb.obbBox('DarkPlinth', ...toMap(w * 0.28, nV), h1 + 2.0, hTop - 2.2, w * 0.28, 0.65, yaw);
  for (let ku = -w * 0.13; ku <= w * 0.13; ku += 1.35) {
    gb.obbBox('TerracottaLouver', ...toMap(w * 0.28 + ku, nV + 0.22), h1 + 2.1, hTop - 2.3, 0.22, 0.28, yaw);
  }
  // 2) Center 3 slender tall vertical windows
  for (const cu of [-4.5, 0.0, 4.5]) {
    gb.obbBox('Glass', ...toMap(cu, nV + 0.06), h1 + 2.0, hTop - 2.4, 1.35, 0.35, yaw);
    gb.obbBox('DarkPlinth', ...toMap(cu, nV + 0.12), h1 + 2.0, hTop - 2.4, 0.16, 0.40, yaw);
  }
  // 3) Right (west-ish) 4 large dark louver bays
  for (let k = 0; k < 4; k++) {
    const bu = -w * 0.42 + k * 7.4;
    gb.obbBox('DarkPlinth', ...toMap(bu, nV), h1 + 2.0, hTop - 2.4, 4.6, 0.55, yaw);
    for (let f = -1.8; f <= 1.8; f += 0.9) {
      gb.obbBox('TerracottaLouver', ...toMap(bu + f, nV + 0.18), h1 + 2.1, hTop - 2.5, 0.18, 0.24, yaw);
    }
  }
  // Upper-left gold 3-character sign ("體育館") on north facade + west facade sign
  for (let k = -1; k <= 1; k++) {
    gb.obbBox('Gold', ...toMap(w * 0.36 + k * 2.2, nV + 0.32), hTop - 1.85, hTop - 0.55, 1.45, 0.22, yaw);
  }
  // Prominent recessed dark vertical-louver bay on west facade
  {
    const u = -(w * 0.5 + 0.08);
    const v = 2.0;
    gb.obbBox('DarkPlinth', ...toMap(u, v), h1 + 2.2, hTop - 2.2, 0.55, d * 0.44, yaw);
    for (let k = -8; k <= 8; k++) {
      gb.obbBox('TerracottaLouver', ...toMap(u - 0.18, v + k * 1.45), h1 + 2.3, hTop - 2.3, 0.24, 0.16, yaw);
    }
    for (let k = -1; k <= 1; k++) {
      gb.obbBox('Gold', ...toMap(u - 0.32, -d * 0.34 + k * 2.2), hTop - 1.9, hTop - 0.55, 0.22, 1.45, yaw);
    }
  }

  // Metal flat roof + parapet + rooftop equipment louver screens & two skylight strips
  gb.extrude('RoofGrey', ring, hTop - 0.4, hTop + 0.05, { top: true, bottom: true });
  gb.parapet('BrickRed', ring, hTop, hTop + 1.15, 0.85);
  for (const side of [-1, 1]) {
    const v = side * (d * 0.21);
    gb.obbBox('Metal', ...toMap(0, v), hTop, hTop + 0.55, w * 0.68, d * 0.17, yaw);
    gb.obbBox('SkyLight', ...toMap(0, v), hTop + 0.55, hTop + 1.15, w * 0.64, d * 0.14, yaw);
  }
  gb.obbBox('DarkPlinth', ...toMap(-w * 0.24, -d * 0.22), hTop + 0.1, hTop + 2.1, 14.0, 8.0, yaw);
}

function addInteriorFloorPlan(gb, b, baySpacing = 8.4) {
  if (b.floors < 2) return;
  const ring = simplifyRing(b.polygon, 1.2);
  const inner = polyInset(ring, 0.75);
  if (inner.length < 3) return;
  const { cx, cy, w, d, yaw } = b.obb;
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const toMap = (u, v) => [cx + c * u - s * v, cy + s * u + c * v];
  const inside = (u, v) => pointInPolygon(toMap(u, v), inner);

  const halfW = w * 0.5 - 1.2;
  const halfD = d * 0.5 - 1.2;
  const wallT = 0.22;

  for (let f = 0; f < b.floors; f++) {
    const fz = b.baseHeight + f * b.floorHeight;
    const hWall = Math.max(1.2, b.floorHeight - 0.35);
    // Floor slab for crisp section-cut visibility
    gb.flatPoly('RoofGrey', inner, fz + 0.04, true, 0.12);

    // Longitudinal corridor wall(s) clipped inside polygon
    const corrOffsets = d > 22 ? [-2.2, 2.2] : [d * 0.18];
    for (const cv of corrOffsets) {
      let segStart = null;
      const step = 2.0;
      for (let u = -halfW; u <= halfW + 0.1; u += step) {
        const ok = u <= halfW && inside(u, cv);
        if (ok && segStart === null) segStart = u;
        else if (!ok && segStart !== null) {
          const len = (u - step) - segStart;
          if (len > 2.2) {
            // Leave doorway gaps every bay
            const mid = (segStart + (u - step)) * 0.5;
            const [wx, wy] = toMap(mid, cv);
            gb.obbBox('PlasterWarm', wx, wy, fz + 0.04, fz + hWall, len - 0.4, wallT, yaw);
          }
          segStart = null;
        }
      }
    }

    // Transverse room-bay partitions along long axis
    const bays = Math.max(2, Math.min(12, Math.floor(w / baySpacing)));
    for (let k = 1; k < bays; k++) {
      const u = -halfW + (k / bays) * (halfW * 2);
      // Partition on each side of corridor
      const spans = d > 22
        ? [[-halfD, -2.5], [2.5, halfD]]
        : [[-halfD, corrOffsets[0] - 0.3]];
      for (const [v0, v1] of spans) {
        const vMid = (v0 + v1) * 0.5;
        const len = v1 - v0;
        if (len > 1.8 && inside(u, vMid) && inside(u, v0 + 0.8) && inside(u, v1 - 0.8)) {
          const [wx, wy] = toMap(u, vMid);
          gb.obbBox('PlasterWarm', wx, wy, fz + 0.04, fz + hWall, wallT, len - 0.3, yaw);
        }
      }
    }

    // Structural column grid + central stair core block
    const colStep = Math.max(7.5, baySpacing);
    for (let u = -halfW + 3; u <= halfW - 3; u += colStep) {
      for (const v of [-halfD + 1.5, 0, halfD - 1.5]) {
        if (inside(u, v)) {
          const [px, py] = toMap(u, v);
          gb.obbBox('Stone', px, py, fz + 0.04, fz + hWall, 0.52, 0.52, yaw);
        }
      }
    }
    if (inside(0, 0) && w > 18 && d > 10) {
      const [sx, sy] = toMap(0, 0);
      gb.obbBox('Stone', sx, sy, fz + 0.04, fz + Math.min(2.1, hWall), 4.6, 2.8, yaw);
    }
  }
}

function buildLibraryWing(gb, b) {
  // Unified TRUE 3-tier eccentric HOLLOW open-top ring-cylinder Library (pano_06, 640.jpg, 641.jpg):
  // - NO solid roof lid over the center! Open sky-lit circular atrium (radius ~12.2m, ~53.5% of Tier 3 outer diam).
  // - library_east carries the main 3-tier hollow annular structure.
  // - library_west carries the SW curved exterior grand staircase + west flared podium wing so both groups stay valid.
  const cx1 = -51.5, cy1 = 37.5;
  const cx2 = -51.0, cy2 = 39.2;
  const cx3 = -47.2, cy3 = 44.5; // Strongly shifted ENE/NNE leaving wide W/SW crescent 2F roof lawn & narrow E rim (pano_06!)
  const h1 = 4.6, h2 = 10.8, h3 = 15.6;

  if (b.id === 'library_west') {
    // Bold SW curved exterior grand staircase (pano_06, media_1798533153460):
    // Starts on ground circular plaza at SSW (left of "圖書館" sign), climbs clockwise hugging Tier 1 up to a flush 2F landing!
    gb.curvedStair('Walkway', cx1, cy1, 33.2, 38.0, Math.PI * 1.44, Math.PI * 1.10, 0.06, h1 + 0.04, 26, {
      parapetMat: 'LibraryBrick', parapetH: 1.10,
    });
    // Seamless curved 2F entry landing apron (a = 1.04PI..1.105PI) merging FLUSH into Library Tier 1 2F circular walkway!
    gb.annulus('Walkway', cx1, cy1, 33.2, 38.0, h1 - 0.24, h1 + 0.04, 12, {
      top: true, bottom: true, a0: Math.PI * 1.04, a1: Math.PI * 1.105,
    });
    // Outer terracotta curved parapet wall hugging the 2F entry landing cleanly (matches curvedStair outer parapet!)
    gb.annulus('LibraryBrick', cx1, cy1, 37.66, 38.0, 0, h1 + 1.14, 12, {
      top: true, bottom: true, a0: Math.PI * 1.04, a1: Math.PI * 1.105,
    });
    // Ground-level solid plinth support under the landing + clean cap on far-west flared flank (stopping at a=1.04PI so stair exit is 100% OPEN!)
    gb.annulus('LibraryBrick', cx1 - 1.6, cy1 + 0.6, 32.0, 35.6, 0, h1 + 0.20, 12, {
      top: true, bottom: true, a0: Math.PI * 0.85, a1: Math.PI * 1.04,
    });
    gb.annulus('BrickRed', cx1, cy1, 33.4, 37.66, 0, h1 - 0.24, 12, {
      top: false, bottom: true, a0: Math.PI * 1.04, a1: Math.PI * 1.105,
    });
    return;
  }

  // --- Tier 1 (0..4.6m): Wide hollow terracotta colonnade podium ring + white cylindrical columns + 2F paved walkway ---
  const R1_OUT = 33.8, R1_IN = 14.0;
  // Recessed dark glazing + masonry core ring (cleanly below white soffit so zero dark bleed under canopy)
  gb.annulus('DarkPlinth', cx1, cy1, 16.0, 28.4, 0, h1 - 0.34, 48, { top: false, bottom: false });
  gb.annulus('Glass', cx1, cy1, 15.8, 28.8, 0.35, h1 - 0.72, 48, { top: false, bottom: false });
  // 1F crisp vertical dark window mullions + horizontal transom bar (prevents flat glowing band at night)
  gb.annulus('DarkPlinth', cx1, cy1, 28.75, 28.95, 2.35, 2.50, 48, { top: true, bottom: true });
  for (let i = 0; i < 36; i++) {
    const a = (i / 36) * Math.PI * 2;
    gb.obbBox('DarkPlinth', cx1 + Math.cos(a) * 28.88, cy1 + Math.sin(a) * 28.88, 0.35, h1 - 0.70, 0.16, 0.24, a);
  }
  // Crisp pure-white colonnade ceiling soffit ring
  gb.annulus('PlasterWarm', cx1, cy1, R1_IN, R1_OUT - 0.2, h1 - 0.32, h1 - 0.22, 48, { top: false, bottom: true, outer: false, inner: false });
  // Outer perimeter white cylindrical columns (32 columns, pano_06 & 640.jpg)
  for (let i = 0; i < 32; i++) {
    const a = (i / 32) * Math.PI * 2;
    gb.cylinder('PlasterWarm', cx1 + Math.cos(a) * 32.4, cy1 + Math.sin(a) * 32.4, 0, h1 - 0.9, 0.44, 0.44, 8);
  }
  // Inner atrium white cylindrical columns (18 columns, 641.jpg)
  for (let i = 0; i < 18; i++) {
    const a = (i / 18) * Math.PI * 2;
    gb.cylinder('PlasterWarm', cx1 + Math.cos(a) * 14.8, cy1 + Math.sin(a) * 14.8, 0, h1 - 0.45, 0.36, 0.36, 8);
  }
  // Solid terracotta crown fascia & 2F HOLLOW circular paved walkway terrace (NO center lid!)
  // Keep crown fascia lip flush with walkway (h1+0.04) across stair landing opening (1.03PI..1.15PI) so entry is step-free!
  gb.annulus('LibraryBrick', cx1, cy1, 31.8, R1_OUT + 0.15, h1 - 1.15, h1 + 0.03, 48, { top: true, bottom: true });
  gb.annulus('LibraryBrick', cx1, cy1, R1_OUT - 0.18, R1_OUT + 0.15, h1 + 0.03, h1 + 0.12, 42, {
    top: true, a0: Math.PI * 1.15, a1: Math.PI * 3.03,
  });
  gb.annulus('Walkway', cx1, cy1, R1_IN, R1_OUT, h1 - 0.22, h1 + 0.04, 48, { top: true, bottom: true });
  // 2F outer terrace dark metal railing — OPEN across SW stair exit landing (1.03PI..1.15PI)!
  gb.annulus('DarkPlinth', cx1, cy1, R1_OUT - 0.14, R1_OUT, h1 + 0.92, h1 + 1.04, 44, {
    top: true, a0: Math.PI * 1.15, a1: Math.PI * 3.03,
  });
  for (let i = 0; i < 48; i++) {
    const a = (i / 48) * Math.PI * 2;
    if (a > Math.PI * 1.03 && a < Math.PI * 1.15) continue;
    gb.obbBox('DarkPlinth', cx1 + Math.cos(a) * (R1_OUT - 0.08), cy1 + Math.sin(a) * (R1_OUT - 0.08), h1 + 0.04, h1 + 0.96, 0.08, 0.08, a);
  }
  gb.annulus('RoofGreen', cx2, cy2, 28.9, 30.4, h1 + 0.04, h1 + 0.42, 24, {
    top: true, a0: Math.PI * 1.15, a1: Math.PI * 1.85,
  });

  // --- Tier 2 (4.6..10.8m): Hollow perforated terracotta brick lattice drum + inner white curved corridors ---
  const R2_OUT = 28.8, R2_IN = 13.6;
  // Recessed glass ring + warm RoomStrip glow bands (night glow!)
  gb.annulus('Glass', cx2, cy2, R2_IN + 1.4, R2_OUT - 0.75, h1 + 0.04, h2 - 0.1, 48, { top: false, bottom: false });
  gb.annulus('RoomStrip', cx2, cy2, R2_OUT - 0.62, R2_OUT - 0.50, h1 + 0.20, h1 + 0.55, 48, { top: false, inner: false });
  gb.annulus('RoomStrip', cx2, cy2, R2_OUT - 0.62, R2_OUT - 0.50, h2 - 1.25, h2 - 0.92, 48, { top: false, inner: false });
  // Perforated terracotta outer lattice screen (upper/lower crown bands + 4 horizontal ribs + 64 vertical fins)
  gb.annulus('LibraryBrick', cx2, cy2, R2_OUT - 0.45, R2_OUT + 0.12, h1 + 0.04, h1 + 0.85, 48, { top: true, bottom: true });
  gb.annulus('LibraryBrick', cx2, cy2, R2_OUT - 0.45, R2_OUT + 0.15, h2 - 0.95, h2 + 0.12, 48, { top: true, bottom: true });
  for (let z = h1 + 1.45; z < h2 - 1.1; z += 1.10) {
    gb.annulus('LibraryBrick', cx2, cy2, R2_OUT - 0.22, R2_OUT + 0.08, z, z + 0.24, 48, { top: true, bottom: true });
  }
  for (let i = 0; i < 64; i++) {
    const a = (i / 64) * Math.PI * 2;
    gb.obbBox('LibraryBrick', cx2 + Math.cos(a) * R2_OUT, cy2 + Math.sin(a) * R2_OUT, h1 + 0.80, h2 - 0.90, 0.36, 0.42, a);
  }
  // Inner atrium: red-brown curved inner wall + pure-white 2F/3F overhanging corridor slabs + dark railings (641.jpg)
  gb.annulus('BrickRed', cx2, cy2, R2_IN + 1.4, R2_IN + 1.8, h1 + 0.04, h2, 40, { top: false, outer: false });
  for (const fz of [h1, 7.8]) {
    gb.annulus('PlasterWarm', cx2, cy2, R2_IN - 0.2, R2_IN + 1.6, fz - 0.40, fz + 0.06, 40, { top: true, bottom: true });
    gb.annulus('DarkPlinth', cx2, cy2, R2_IN - 0.12, R2_IN, fz + 0.94, fz + 1.05, 40, { top: true });
    for (let i = 0; i < 36; i++) {
      const a = (i / 36) * Math.PI * 2;
      gb.obbBox('DarkPlinth', cx2 + Math.cos(a) * (R2_IN - 0.06), cy2 + Math.sin(a) * (R2_IN - 0.06), fz + 0.06, fz + 0.96, 0.06, 0.06, a);
    }
  }
  // Tier 2 HOLLOW roof deck (NO center lid!) + wide W/SW crescent grass lawn wrapping around eccentric Tier 3 (pano_06!)
  gb.annulus('Walkway', cx2, cy2, R2_IN, R2_OUT, h2 - 0.18, h2 + 0.06, 48, { top: true, bottom: true });
  gb.annulus('Grass', cx2 - 1.8, cy2 - 2.2, 18.2, 25.8, h2 + 0.06, h2 + 0.22, 30, {
    top: true, a0: Math.PI * 0.92, a1: Math.PI * 1.86,
  });
  gb.annulus('DarkPlinth', cx2, cy2, R2_OUT - 0.14, R2_OUT, h2 + 0.90, h2 + 1.02, 48, { top: true });
  for (let i = 0; i < 48; i++) {
    const a = (i / 48) * Math.PI * 2;
    gb.obbBox('DarkPlinth', cx2 + Math.cos(a) * (R2_OUT - 0.08), cy2 + Math.sin(a) * (R2_OUT - 0.08), h2 + 0.06, h2 + 0.94, 0.07, 0.07, a);
  }
  // South-facing centered Gold "圖書館" + "LIBRARY" signage on Tier 2 drum
  for (let k = -1; k <= 1; k++) {
    gb.obbBox('Gold', cx2 + k * 2.15, cy2 - R2_OUT - 0.22, 7.6, 9.1, 1.42, 0.24, 0);
  }
  gb.obbBox('Gold', cx2, cy2 - R2_OUT - 0.20, 6.95, 7.30, 5.2, 0.14, 0);

  // --- Tier 3 (10.8..15.6m): Eccentric UPPER HOLLOW RING — COMPLETELY OPEN TOP, NO LID! (pano_06) ---
  const R3_OUT = 22.8, R3_IN = 12.2; // Inner oculus diam = 24.4m vs outer 45.6m (~53.5%)
  // Recessed dark glazing drum + shadow-gap base window + inner atrium upper wall
  gb.annulus('Glass', cx3, cy3, R3_IN + 0.5, R3_OUT - 0.75, h2 + 0.06, h3 - 0.12, 48, { top: false, bottom: false });
  gb.annulus('Window', cx3, cy3, R3_OUT - 0.68, R3_OUT - 0.58, h2 + 0.75, h3 - 0.70, 48, { top: false, inner: false });
  gb.annulus('BrickRed', cx3, cy3, R3_IN, R3_IN + 0.55, h2 + 0.06, h3, 40, { top: true, outer: false });
  // Lower & upper terracotta crown rings + 72 dense vertical terracotta louver fins
  gb.annulus('LibraryBrick', cx3, cy3, R3_OUT - 0.55, R3_OUT + 0.18, h2 + 0.06, h2 + 0.72, 48, { top: true, bottom: true });
  gb.annulus('LibraryBrick', cx3, cy3, R3_OUT - 0.55, R3_OUT + 0.22, h3 - 0.62, h3 + 0.20, 48, { top: true, bottom: true });
  for (let i = 0; i < 72; i++) {
    const a = (i / 72) * Math.PI * 2;
    gb.obbBox('LibraryBrick', cx3 + Math.cos(a) * (R3_OUT + 0.08), cy3 + Math.sin(a) * (R3_OUT + 0.08), h2 + 0.68, h3 - 0.58, 0.24, 0.56, a);
  }
  // Flat TERRACOTTA-RED annular waterproof roof (STRICTLY HOLLOW between R3_IN and R3_OUT — ZERO CENTER LID!)
  gb.annulus('LibraryBrick', cx3, cy3, R3_IN, R3_OUT, h3 - 0.18, h3 + 0.12, 48, { top: true, bottom: true });
  // Concentric light-grey roof maintenance ring line + outer terracotta parapet + inner oculus safety railing
  gb.annulus('Walkway', cx3, cy3, 17.2, 17.7, h3 + 0.12, h3 + 0.15, 48, { top: true, outer: false, inner: false });
  gb.annulus('LibraryBrick', cx3, cy3, R3_OUT - 0.45, R3_OUT + 0.12, h3 + 0.12, h3 + 0.78, 48, { top: true });
  gb.annulus('DarkPlinth', cx3, cy3, R3_IN + 0.05, R3_IN + 0.18, h3 + 0.96, h3 + 1.08, 40, { top: true });
  for (let i = 0; i < 40; i++) {
    const a = (i / 40) * Math.PI * 2;
    gb.obbBox('DarkPlinth', cx3 + Math.cos(a) * (R3_IN + 0.12), cy3 + Math.sin(a) * (R3_IN + 0.12), h3 + 0.12, h3 + 1.02, 0.07, 0.07, a);
  }
  // Red roof-access stair bulkhead on SW inner edge of Tier 3 annular roof (pano_06)
  gb.obbBox('LibraryBrick', cx3 - 11.2, cy3 - 11.6, h3 + 0.12, h3 + 2.85, 4.4, 3.2, -0.78);
  gb.obbBox('PlasterWarm', cx3 - 10.6, cy3 - 11.0, h3 + 0.25, h3 + 2.35, 1.35, 0.14, -0.78);
}

function buildTeachingBuilding(gb, b, rng) {
  // Dedicated real-world geometry for teach_1_spine (verified pixel-for-pixel via Google Maps pano_03, pano_04, pano_05 & OSM):
  //   - South & Main Spine (s = 0.2 .. 198.2, u = -49.0 .. -32.1): 3-level red-brick gallery spine (h = 13.8m, lower than 4F solar classroom wings),
  //     terracotta flat roof with recessed slatted skylight wells, east-facing vertical terracotta louvers, and the iconic Motto Wall on its NE gable!
  //   - North Extension (s = 198.2 .. 228.8, u = -49.0 .. -32.1): 2F Cantilevered Terracotta-Louver Wing (z = 4.2..9.4m) + light-grey flat roof terrace
  //     + Tall Black Horizontal-Louvered Tower (z = 9.65..22.0m) on its NW corner overlooking West Pool & meeting the 2F Aerial Corridor (空中连廊)!
  if (b.id === 'teach_1_spine') {
    const axisYaw = 0.22;
    const axPt = (u, s) => [16.8 + 0.976 * u - 0.218 * s, -271.5 + 0.218 * u + 0.976 * s];
    const hSpine = 13.8;

    // 1) Main Red-Brick Gallery Spine (s = 0.2 .. 198.2, u = -49.0 .. -32.1)
    const mainRing = [axPt(-49.0, 0.2), axPt(-32.1, 0.2), axPt(-32.1, 198.2), axPt(-49.0, 198.2)];
    gb.extrude('BrickRed', mainRing, 0, hSpine, { top: true, bottom: true });
    gb.wallBand('DarkPlinth', mainRing, 0, 0.65, 0.12);
    // 3 gallery levels along main spine (recessed windows + horizontal slab trim)
    for (const [fz, fh] of [[0, 4.2], [4.2, 4.8], [9.0, 4.8]]) {
      gb.wallBand('Window', mainRing, fz + 1.05, fz + fh - 0.85, 0.08);
      gb.wallBand('RoomStrip', mainRing, fz + fh - 0.68, fz + fh - 0.44, 0.30);
      gb.wallBand('PlasterWarm', mainRing, fz + fh - 0.44, fz + fh + 0.04, 0.32);
    }
    addFacadeMullions(gb, mainRing, 0.65, hSpine - 0.4, 4.2, 0.38, 0.18, 'BrickRed');
    // East-facing 2F/3F vertical terracotta louver gallery along Grand Staircase & central axis (pano_03, pano_04)
    for (let ls = 148.0; ls <= 185.0; ls += 1.35) {
      const [lx, ly] = axPt(-31.9, ls);
      gb.obbBox('TerracottaLouver', lx, ly, 4.2, 13.2, 0.48, 0.24, axisYaw);
    }
    // Terracotta flat roof + low red-brick parapet + recessed slatted skylight wells along spine roof (pano_04!)
    gb.extrude('BrickRed', polyInset(mainRing, 0.5), hSpine - 0.04, hSpine + 0.12, { top: true });
    gb.parapet('BrickRed', mainRing, hSpine, hSpine + 0.85, 0.52);
    for (const ws of [38, 80, 122, 162, 190]) {
      const [bx, by] = axPt(-40.5, ws);
      const wellLen = ws === 190 ? 11.0 : 18.0;
      gb.obbBox('DarkPlinth', bx, by, hSpine + 0.08, hSpine + 0.36, 9.6, wellLen, axisYaw);
      for (let sl = -wellLen * 0.42; sl <= wellLen * 0.42; sl += 1.35) {
        const [sx, sy] = axPt(-40.5, ws + sl);
        gb.obbBox('TerracottaLouver', sx, sy, hSpine + 0.36, hSpine + 0.72, 9.6, 0.24, axisYaw);
      }
    }

    // 2) Iconic Solid Red-Brick Motto Wall ("每一个学生都值得期待 / 每一个生命都闪闪发光") on NE gable facing Octagram Plaza (u = -32.0, s = 186..198.2, pano_03 & pano_04)
    {
      const [wx, wy] = axPt(-32.0, 192.2);
      const wallYaw = axisYaw + Math.PI * 0.5; // face normal points EAST (+U) toward Octagram Plaza
      gb.obbBox('BrickRed', wx, wy, 0.06, 14.6, 13.6, 1.1, wallYaw);
      const wc = Math.cos(wallYaw), ws = Math.sin(wallYaw);
      const cols = [[3.6, 8.2, 13.4], [1.2, 5.8, 10.4], [-1.2, 8.2, 13.4], [-3.6, 5.8, 10.4]];
      for (const [cu, z0, z1] of cols) {
        const lx = wx + wc * cu - ws * (-0.62);
        const ly = wy + ws * cu + wc * (-0.62);
        gb.obbBox('Gold', lx, ly, z0, z1, 0.40, 0.12, wallYaw);
      }
      const sx = wx + wc * (-5.1) - ws * (-0.64);
      const sy = wy + ws * (-5.1) + wc * (-0.64);
      gb.obbBox('SealRed', sx, sy, 5.8, 7.1, 1.15, 0.14, wallYaw);
    }

    // 3) North Extension: 2F Cantilevered Terracotta-Louver Wing (u = -49.0 .. -32.1, s = 198.2 .. 228.8 — exact OSM north wing of teach_1_spine, pano_04 & pano_05!)
    {
      const [extX, extY] = axPt(-40.55, 213.5);
      // Recessed 1F dark glazed lobby + solid brick north & south piers (open ground walkway pass-through)
      gb.obbBox('DarkPlinth', extX, extY, 0.06, 4.20, 11.2, 24.0, axisYaw);
      const [npX, npY] = axPt(-40.55, 224.8);
      gb.obbBox('BrickRed', npX, npY, 0.06, 4.30, 16.0, 5.6, axisYaw);
      // Cantilevered 2F red-brick volume (z = 4.20..9.40m) + paved light-grey flat roof terrace (z = 9.40..9.68m)
      gb.obbBox('BrickRed', extX, extY, 4.20, 9.40, 17.2, 30.8, axisYaw);
      gb.obbBox('Walkway', extX, extY, 9.40, 9.68, 16.2, 29.8, axisYaw);
      // Low red-brick roof parapet around 2F terrace
      const [pEX, pEY] = axPt(-32.15, 213.5);
      const [pNX, pNY] = axPt(-40.55, 228.6);
      const [pWX, pWY] = axPt(-48.95, 213.5);
      gb.obbBox('BrickRed', pEX, pEY, 9.40, 10.15, 0.45, 30.8, axisYaw);
      gb.obbBox('BrickRed', pNX, pNY, 9.40, 10.15, 17.2, 0.45, axisYaw);
      gb.obbBox('BrickRed', pWX, pWY, 9.40, 10.15, 0.45, 30.8, axisYaw);
      // Dense vertical terracotta louvers along EAST facade (facing Octagram Plaza, s = 199..228.6) & NORTH facade (facing West Pool, u = -49..-32.2)
      for (let ls = 199.0; ls <= 228.6; ls += 1.20) {
        const [lx, ly] = axPt(-31.85, ls);
        gb.obbBox('TerracottaLouver', lx, ly, 4.15, 9.90, 0.52, 0.24, axisYaw);
      }
      for (let lu = -48.9; lu <= -32.2; lu += 1.20) {
        const [lx, ly] = axPt(lu, 229.0);
        gb.obbBox('TerracottaLouver', lx, ly, 4.15, 9.90, 0.24, 0.52, axisYaw);
      }
      // Small white HVAC units on NW corner of 2F roof terrace (pano_04 & pano_05)
      for (const au of [-46.5, -43.5]) {
        const [ax2, ay2] = axPt(au, 226.4);
        gb.obbBox('PlasterWarm', ax2, ay2, 9.68, 10.85, 1.4, 0.9, axisYaw);
      }

      // 4) Iconic Tall Black Horizontal-Louvered Tower (黑色百叶高塔) rising on the NW side of the 2F roof terrace directly overlooking West Pool & meeting the 2F Aerial Corridor (pano_04, pano_05!)
      const [tx, ty] = axPt(-44.0, 219.0);
      const tBot = 9.68, tTop = 22.0;
      gb.obbBox('DarkPlinth', tx, ty, tBot, tTop, 8.2, 10.8, axisYaw);
      for (let lz = tBot + 0.5; lz < tTop - 0.3; lz += 0.62) {
        gb.obbBox('DarkStone', tx, ty, lz, lz + 0.20, 8.7, 11.3, axisYaw);
      }
      // Grey vertical concrete structural ribs + south-east stair core shaft + white double-door entrance on terrace (pano_04)
      for (const ru of [-4.2, 4.2]) {
        for (const rv of [-4.4, 0, 4.4]) {
          const [rx, ry] = axPt(-44.0 + ru, 219.0 + rv);
          gb.obbBox('Stone', rx, ry, tBot, tTop + 0.2, 0.42, 0.48, axisYaw);
        }
      }
      const [dx, dy] = axPt(-39.7, 219.0);
      gb.obbBox('PlasterWarm', dx, dy, tBot, tBot + 2.6, 0.26, 2.8, axisYaw);
    }
    return;
  }

  const ring = simplifyRing(b.polygon, 0.9);
  const hTop = b.floors * b.floorHeight; // 4 * 3.9 = 15.6

  // Main deep red-brown brick core
  gb.extrude('BrickRed', ring, 0, hTop, { top: true, bottom: true });
  gb.wallBand('DarkPlinth', ring, 0, 0.65, 0.12);

  // Horizontal light-grey floor slab bands, recessed Window ribbons, dark corridor railings & warm RoomStrip eaves (img_104)
  for (let f = 0; f < b.floors; f++) {
    const fz = f * b.floorHeight;
    const wz0 = fz + 1.12;
    const wz1 = fz + b.floorHeight - 0.82;
    gb.wallBand('Window', ring, wz0, wz1, 0.08);
    // Warm yellow corridor ceiling light strip for dual-tone night glow (warm outside, cool inside)
    gb.wallBand('RoomStrip', ring, fz + b.floorHeight - 0.66, fz + b.floorHeight - 0.42, 0.34);
    gb.wallBand('PlasterWarm', ring, fz + b.floorHeight - 0.42, fz + b.floorHeight + 0.06, 0.36);
    if (f > 0) {
      gb.wallBand('DarkPlinth', ring, fz + 0.96, fz + 1.08, 0.38);
      // Bougainvillea planter accent strip along teaching building corridors (photo batch 2 #8)
      if (f === 1 || f === 2) gb.wallBand('Blossom', ring, fz + 0.72, fz + 0.94, 0.30);
    }
  }

  // Slender dark-grey vertical corridor bars + brick structural piers
  addFacadeMullions(gb, ring, 0.65, hTop - 0.4, 4.2, 0.38, 0.18, 'BrickRed');
  addInteriorFloorPlan(gb, b, 8.2);

  // Roof recessed shadow band + tight cantilevered dark-trimmed eaves & parapet (NO detached floating black line!)
  gb.extrude('RoofGrey', polyInset(ring, 0.6), hTop - 0.05, hTop + 0.08, { top: true });
  gb.parapet('PlasterWarm', ring, hTop, hTop + 0.82, 0.46);
  gb.wallBand('DarkPlinth', ring, hTop + 0.78, hTop + 1.08, 0.36);
  if (b.category === 'teaching' && !b.id.includes('spine')) {
    addRoofSolar(gb, b, hTop + 0.08, rng);
  } else if (b.id.includes('spine')) {
    // Recessed slatted pergola / trellis roof cutouts on teaching connecting spines (pano_03, pano_04)
    const { cx, cy, w, d, yaw } = b.obb;
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const numBays = Math.max(2, Math.floor(w / 32));
    for (let k = 0; k < numBays; k++) {
      const u = -w * 0.36 + (k / Math.max(1, numBays - 1)) * (w * 0.72);
      const bx = cx + c * u, by = cy + s * u;
      gb.obbBox('DarkPlinth', bx, by, hTop + 0.08, hTop + 0.32, 14.0, Math.min(8.5, d - 3.6), yaw);
      for (let sl = -6.0; sl <= 6.0; sl += 1.2) {
        const sx = bx + c * sl, sy = by + s * sl;
        gb.obbBox('TerracottaLouver', sx, sy, hTop + 0.32, hTop + 0.62, 0.24, Math.min(8.5, d - 3.6), yaw);
      }
    }
  }

  // Motto wall moved to teach_1_spine north-east gable facing Octagram Plaza (verified via Google Maps pano_03/04)
}

function buildDormBuilding(gb, b, rng) {
  // Real-world student dorms (6916ad, pano_01): clean flat roof with cantilevered dark cornice (NO scattered dark-blue roof blocks
  // & NO detached floating black wireframe!), red-brick outer frame + crisp white cross-grid balcony bays (5 std floors + top louver eaves)
  const ring = simplifyRing(b.polygon, 1.8);
  const hTop = b.floors * b.floorHeight;

  gb.extrude('BrickDorm', ring, 0, hTop, { top: true, bottom: true });
  gb.wallBand('DarkPlinth', ring, 0, 0.7, 0.14);

  for (let f = 0; f < b.floors; f++) {
    const fz = f * b.floorHeight;
    gb.wallBand('Window', ring, fz + 0.98, fz + b.floorHeight - 0.72, 0.07);
    // Crisp white floor slab band + white balcony rail crossbar (6916ad white cross-grid rhythm)
    gb.wallBand('PlasterWarm', ring, fz + b.floorHeight - 0.36, fz + b.floorHeight + 0.06, 0.32);
    if (f > 0) gb.wallBand('PlasterWarm', ring, fz + 0.88, fz + 1.06, 0.30);
  }
  // White vertical cross-grid mullions & AC louver bays (6916ad)
  addFacadeMullions(gb, ring, 0.7, hTop - 0.35, 4.0, 1.35, 0.22, 'PlasterWarm');
  addInteriorFloorPlan(gb, b, 6.2);

  // Clean flat roof + tight solid parapet + integrated cantilevered top eaves (ZERO floating wireframe / ZERO random blue blocks!)
  gb.extrude('RoofGrey', polyInset(ring, 0.5), hTop - 0.04, hTop + 0.08, { top: true });
  gb.parapet('PlasterWarm', ring, hTop, hTop + 0.72, 0.45);
  gb.wallBand('DarkPlinth', ring, hTop + 0.70, hTop + 1.02, 0.32);
}

function buildDiningBuilding(gb, b) {
  const ring = simplifyRing(b.polygon, 1.1);
  const hTop = b.floors * b.floorHeight; // 9.0

  // Real-world lakeside 教工餐厅 (staff_canteen, pano_01 & zoom_lake_north & user photo #3):
  // Red-brick colonnaded hall + white 1F colonnade + landscaped green roof + lakeside white exterior staircase + wide dark-grey lakeside asphalt apron!
  if (b.id === 'staff_canteen') {
    const h1 = 4.55;
    // Recessed 1F dark glazed core + sturdy red-brick/white lakeside colonnade
    gb.extrude('DarkPlinth', polyInset(ring, 1.8), 0, h1, { top: false });
    gb.extrude('Glass', polyInset(ring, 1.5), 0.5, h1 - 0.5, { top: false });
    addFacadeMullions(gb, ring, 0, h1, 4.4, 0.72, 0.08, 'BrickRed');
    gb.wallBand('PlasterWarm', ring, h1 - 0.35, h1 + 0.12, 0.45);
    // 2F Lingnan red-brick colonnaded facade (zoom_lake_north.jpg!)
    gb.extrude('BrickRed', ring, h1 + 0.12, hTop, { top: true, bottom: true });
    gb.wallBand('Glass', ring, h1 + 0.75, hTop - 0.95, 0.08);
    addFacadeMullions(gb, ring, h1 + 0.12, hTop - 0.2, 3.6, 0.65, 0.28, 'BrickRed');
    gb.wallBand('PlasterWarm', ring, hTop - 0.25, hTop + 0.18, 0.48);
    addInteriorFloorPlan(gb, b, 10.0);
    // Landscaped green roof deck + crisp parapet
    gb.extrude('RoofGreen', polyInset(ring, 1.2), hTop + 0.10, hTop + 0.32, { top: true });
    gb.parapet('BrickRed', ring, hTop + 0.18, hTop + 1.05, 0.55);

    // Wide dark-grey lakeside asphalt apron & rectangular stone embankment along Central Lake north shore (zoom_lake_north & user photo #3!)
    gb.obbBox('Asphalt', 118.0, 31.0, 0.02, 0.08, 44.0, 21.0, 0);
    gb.obbBox('Walkway', 118.0, 20.4, 0.04, 0.24, 46.0, 2.8, 0);
    gb.obbBox('Walkway', 95.8, 31.0, 0.04, 0.24, 2.8, 22.0, 0);
    // Lakeside planters along the asphalt apron edge
    for (const px of [104, 114, 124]) {
      gb.obbBox('Stone', px, 21.8, 0.12, 0.48, 3.6, 1.4, 0);
      gb.obbBox('RoofGreen', px, 21.8, 0.48, 0.85, 3.0, 1.0, 0);
    }
    // Separate entrance from the apron, with a mid-flight landing.
    const options = { railMat: 'DarkPlinth', sideWallMat: 'PlasterWarm' };
    gb.straightStair('PlasterWarm', 135, 13, 0.06, 135, 19.5, 2.93, 5, 16, options);
    gb.obbBox('Walkway', 135, 20.5, 2.53, 2.93, 5, 2, 0);
    gb.straightStair('PlasterWarm', 135, 21.5, 2.93, 135, 28, 5.8, 5, 16, options);
    return;
  }

  gb.extrude('PlasterWarm', ring, 0, hTop, { top: true, bottom: true });
  gb.wallBand('DarkPlinth', ring, 0, 0.6, 0.12);
  for (let f = 0; f < b.floors; f++) {
    const fz = f * b.floorHeight;
    gb.wallBand('Glass', ring, fz + 0.85, fz + b.floorHeight - 0.85, 0.09);
    gb.wallBand('PlasterWarm', ring, fz + b.floorHeight - 0.55, fz + b.floorHeight + 0.08, 0.35);
  }
  addFacadeMullions(gb, ring, 0.6, hTop - 0.5, 4.8, 0.45, 0.18, 'PlasterWarm');
  addInteriorFloorPlan(gb, b, 10.0);

  // Green landscaped roof deck + parapet (raised cleanly above interior floor slab to eliminate z-fighting seam!)
  gb.extrude('RoofGreen', polyInset(ring, 0.9), hTop + 0.06, hTop + 0.28, { top: true });
  gb.parapet('PlasterWarm', ring, hTop, hTop + 1.1, 0.55);
}

function getLibraryCorridorHole() {
  const cx = -51.5, cy = 37.5, N = 48;
  const hole = [];
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2;
    let r = 34.4;
    if (a > 1.00 * Math.PI && a < 1.56 * Math.PI) {
      const t = (a - 1.00 * Math.PI) / (0.56 * Math.PI);
      r = 34.4 + 3.6 * Math.sin(t * Math.PI);
    }
    hole.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
  }
  return hole;
}

function addOpenEdgeRail(gb, ring, zDeck, { spacing = 4.0, height = 0.98, inward = false } = {}) {
  const r = cleanCCW(ring);
  const n = r.length;
  for (let i = 0; i < n; i++) {
    const [x0, y0] = r[i];
    const [x1, y1] = r[(i + 1) % n];
    const dx = x1 - x0, dy = y1 - y0;
    const len = Math.hypot(dx, dy);
    if (len < 0.3) continue;
    const ux = dx / len, uy = dy / len;
    // CCW outer ring left-normal points inward; for hole ring flip outward (=into slab)
    const sign = inward ? -1 : 1;
    const nx = -uy * sign, ny = ux * sign;
    const off = 0.14;
    const ax = x0 + nx * off, ay = y0 + ny * off;
    const bx = x1 + nx * off, by = y1 + ny * off;
    const yaw = Math.atan2(dy, dx);
    const mx = (ax + bx) * 0.5, my = (ay + by) * 0.5;
    gb.obbBox('DarkPlinth', mx, my, zDeck + height - 0.06, zDeck + height, len, 0.07, yaw);
    gb.obbBox('DarkPlinth', mx, my, zDeck + height * 0.50, zDeck + height * 0.50 + 0.04, len, 0.05, yaw);
    const posts = Math.max(1, Math.floor(len / spacing));
    for (let k = 0; k < posts; k++) {
      const t = k / posts;
      gb.obbBox('DarkPlinth', ax + (bx - ax) * t, ay + (by - ay) * t, zDeck, zDeck + height, 0.07, 0.07, yaw);
    }
  }
}

// North-shore junction: a planted square, two shallow flights, then the hall landing.
// Plan coordinates in metres; the open bays underneath remain pedestrian space.
function buildLakesideTerrace(gb) {
  const deck = [[80,28],[106,28],[106,59],[90,59],[90,53],[80,53]];
  gb.extrude('PlasterWarm', deck, 3.98, 4.54, { bottom: true });
  gb.extrude('Walkway', deck, 4.54, 4.6);
  const rail = (x,y,u,v,z) => {
    const len = Math.hypot(u-x,v-y), yaw = Math.atan2(v-y,u-x);
    for (const h of [0.5,1]) gb.obbBox('DarkPlinth',(x+u)/2,(y+v)/2,z+h-.055,z+h,len,.065,yaw);
    const n = Math.ceil(len/2.6);
    for (let i=0;i<=n;i++) gb.obbBox('DarkPlinth',x+(u-x)*i/n,y+(v-y)*i/n,z,z+1,.07,.07,yaw);
  };
  for (const edge of [[80,28,106,28],[80,28,80,42.5],[80,51.5,80,53],[80,53,90,53],
    [90,53,90,59],[90,59,106,59],[106,59,106,41]]) rail(...edge,4.6);
  for (const [x,y,w,d] of [[95,48,8,8],[91,30,16,2.5],[82,36,2,8]]) {
    gb.obbBox('Stone',x,y,4.6,5,w,d,0);
    gb.obbBox('RoofGreen',x,y,5,5.55,w-.55,d-.55,0);
  }
  // Continuous soffit beneath the low risers; no wall across the path below.
  for (const [x0,x1,h0,h1] of [[106,115,4.6,5.2],[115,120,5.2,5.2],[120,129,5.2,5.8],[129,138.3,5.8,5.8]]) {
    const mid=(x0+x1)/2;
    if (h1===h0) {
      gb.obbBox('Walkway',mid,34.5,h0-.62,h0,x1-x0,13,0);
      for (const y of x0 === 129 ? [28.12] : [28.12,40.88]) {
        if (y<30 && x0===129) {
          rail(x0,y,132.5,y,h0); rail(137.5,y,x1,y,h0);
        } else rail(x0,y,x1,y,h0);
      }
    } else {
      gb.straightStair('Walkway',x0,34.5,h0,x1,34.5,h1,13,6,{solidUnder:false,railMat:'DarkPlinth'});
      gb.quad3('PlasterWarm',[x0,h0-.62,-28],[x0,h0-.62,-41],[x1,h1-.62,-41],[x1,h1-.62,-28]);
      for(let i=0;i<6;i++){
        const x=x0+i*1.5,h=h0+i*.1;
        for(const y of [28,41]) gb.quad3('PlasterWarm',[x,h-.62,-y],[x+1.5,h-.52,-y],[x+1.5,h+.1,-y],[x,h+.1,-y]);
        gb.obbBox('Stone',x+.09,34.5,h+.101,h+.114,.16,12.7,0);
      }
    }
  }
  // Return around the L-shaped dining hall, stopping short of the dorm facade.
  const returnDeck = [[138.3,35.8],[161.3,35.8],[161.3,42.8],[129,42.8],[129,41],[138.3,41]];
  // Only the level landing extends north: keep the shallow flights unobstructed.
  gb.extrude('Walkway',returnDeck,5.18,5.8,{bottom:true});
  rail(129,42.8,161.3,42.8,5.8);
  rail(129,41,129,42.8,5.8);
  for (const x of [145,157]) gb.obbBox('PlasterWarm',x,41,0,5.18,1,1,0);
  // A low planted square and clipped hedges, leaving the west entry free.
  for (const [x,y] of [[92.8,46.4],[96,46.2],[93.6,49.4],[97.2,49.5],[95,48]])
    gb.sphere('LeafA',x,y,5.68,1.55,1,.92,.52,0);
  for (let x=84;x<99;x+=1.5) gb.sphere('LeafB',x,30,5.52,1.04,1,.8,.62,0);
  for(const [x,y,h] of [[81,29,3.98],[81,41,3.98],[92,29,3.98],[92,41,3.98],[104,29,3.98],[104,40,3.98],
    [116,29,4.58],[116,40,4.58],[130,29,5.18],[130,40,5.18],[137,40,5.18],[94,56,3.98],[104,56,3.98]])
    gb.obbBox('PlasterWarm',x,y,0,h,1,1,0);
}

function buildCorridorOrBridge(gb, b) {
  // Replace raw 355m OSM corridor_main blob (which caused the giant floating white overpass & library floating ring!)
  // with grounded, real-world concrete colonnades matching pano_01, pano_05, pano_06:
  //   1) Grounded West-Pool Vertical Concrete Louver Colonnade tightly hugging West Pool's west shore (x=-113.5)
  //   2) Grounded North-Shore Continuous 2F White Colonnade (Library NE -> dorm_s1 south front -> staff_canteen 2F)
  //   3) Grounded NW Green-Roofed Colonnade (Library NW -> Canteen 1/2)
  if (b.id === 'corridor_main') {
    // Grounded 2F architectural colonnade matching pano_05 & pano_01:
    // - TOP SURFACE is LIGHT-GREY GRANITE PAVING (Walkway), NOT green grass!
    // - Narrow ~0.95m green shrub hedge strip (RoofGreen) ONLY along one outer edge (hedgeSide: -1, +1, or 0)
    // - Recessed outer railings (trimmed -0.4m at ends so 90-deg corners NEVER cross or poke out!)
    // - Continuous vertical light-grey concrete louver ribs on facades + clean rectangular underpass portals
    const addGroundedColonnade = (x0, y0, x1, y1, w, zTop, { hedgeSide = 0, louvers = true, portals = 0, trimStart = 0.6, trimEnd = 0.6 } = {}) => {
      const dx = x1 - x0, dy = y1 - y0, len = Math.hypot(dx, dy);
      if (len < 1) return;
      const yaw = Math.atan2(dy, dx);
      const cx = (x0 + x1) * 0.5, cy = (y0 + y1) * 0.5;
      const ux = dx / len, uy = dy / len;
      const nx = -uy, ny = ux;
      const deckBot = zTop - 0.62;

      // 1) Crisp white concrete slab + LIGHT-GREY STONE walkable road deck (Walkway) on top!
      gb.obbBox('PlasterWarm', cx, cy, deckBot, zTop, len, w, yaw);
      gb.obbBox('Walkway', cx, cy, zTop, zTop + 0.05, len - 0.12, w - 0.24, yaw);

      // 2) Optional narrow green shrub border ONLY along one outer edge (~0.95m wide, pano_05!)
      if (hedgeSide !== 0) {
        const hw = 0.95;
        const hOff = hedgeSide * (w * 0.5 - hw * 0.5 - 0.16);
        gb.obbBox('Stone', cx + nx * hOff, cy + ny * hOff, zTop + 0.05, zTop + 0.34, len - trimStart - trimEnd, hw + 0.12, yaw);
        gb.obbBox('RoofGreen', cx + nx * hOff, cy + ny * hOff, zTop + 0.34, zTop + 0.68, len - trimStart - trimEnd - 0.2, hw - 0.08, yaw);
      }

      // 3) Clean trimmed dark metal railings on both outer edges (recessed from ends -> ZERO corner cross-overs!)
      const railLen = Math.max(0.5, len - trimStart - trimEnd);
      const railShift = (trimStart - trimEnd) * 0.5;
      for (const sgn of [-1, 1]) {
        const rOff = sgn * (w * 0.5 - 0.10);
        const rx = cx + nx * rOff + ux * railShift, ry = cy + ny * rOff + uy * railShift;
        gb.obbBox('DarkPlinth', rx, ry, zTop + 0.90, zTop + 0.98, railLen, 0.06, yaw);
        gb.obbBox('DarkPlinth', rx, ry, zTop + 0.48, zTop + 0.53, railLen, 0.04, yaw);
        const posts = Math.max(2, Math.floor(railLen / 4.2));
        for (let k = 0; k <= posts; k++) {
          const t = (k / posts) - 0.5;
          gb.obbBox('DarkPlinth', rx + ux * (t * railLen), ry + uy * (t * railLen), zTop + 0.05, zTop + 0.96, 0.06, 0.06, yaw);
        }
      }

      // 4) Grounded recessed dark interior wall + vertical light-grey concrete louver ribs (skipping portal openings!)
      const inPortal = (tNorm) => {
        if (portals === 1) return Math.abs(tNorm - 0.5) < 0.14;
        if (portals === 2) return Math.abs(tNorm - 0.32) < 0.08 || Math.abs(tNorm - 0.78) < 0.07;
        return false;
      };
      // Interior dark core (split cleanly around portals)
      if (portals === 0) {
        gb.obbBox('DarkPlinth', cx, cy, 0.04, deckBot, len - 0.8, Math.max(1.2, w - 2.2), yaw);
      } else {
        const segs = portals === 1
          ? [[0.02, 0.35], [0.65, 0.98]]
          : [[0.02, 0.23], [0.41, 0.70], [0.86, 0.98]];
        for (const [a, bEnd] of segs) {
          const midT = ((a + bEnd) * 0.5) - 0.5;
          const segL = (bEnd - a) * len;
          gb.obbBox('DarkPlinth', cx + ux * (midT * len), cy + uy * (midT * len), 0.04, deckBot, segL, Math.max(1.2, w - 2.2), yaw);
        }
      }
      if (louvers) {
        const steps = Math.max(2, Math.floor(len / 1.15));
        for (let i = 0; i <= steps; i++) {
          const tNorm = i / steps;
          if (inPortal(tNorm)) continue;
          const t = tNorm - 0.5;
          const px = cx + ux * (t * (len - 0.6)), py = cy + uy * (t * (len - 0.6));
          gb.obbBox('Stone', px + nx * (w * 0.44), py + ny * (w * 0.44), 0.04, deckBot, 0.24, 0.48, yaw);
          gb.obbBox('Stone', px - nx * (w * 0.44), py - ny * (w * 0.44), 0.04, deckBot, 0.24, 0.48, yaw);
        }
      }
      // Sturdy square white colonnade piers every 6.5m
      const colN = Math.max(2, Math.floor(len / 6.5));
      for (let i = 0; i <= colN; i++) {
        const tNorm = i / colN;
        if (inPortal(tNorm)) continue;
        const t = tNorm - 0.5;
        const px = cx + ux * (t * (len - 1.2)), py = cy + uy * (t * (len - 1.2));
        for (const sgn of [-1, 1]) {
          gb.obbBox('PlasterWarm', px + nx * (sgn * (w * 0.43)), py + ny * (sgn * (w * 0.43)), 0.04, deckBot, 0.56, 0.56, yaw);
        }
      }
    };

    // 1) EXACT pano_04 & pano_05 West-Pool & Performing-Arts Colonnade + Aerial Corridor System (空中连廊):
    //    (a) 2F Aerial Corridor (空中连廊) running EAST-WEST directly out of the west side of Black Tower / teach_1_spine (u=-49, s=219 -> [-78.77,-68.44])
    //        westward across the open courtyard to West Pool SW corner (u=-74.5, s=219 -> [-103.65,-74.0]) — leaving the lawn north of teach_1e (s=198..215) OPEN!
    addGroundedColonnade(-78.77, -68.44, -103.65, -74.0, 7.2, 4.45, { hedgeSide: +1, louvers: true, portals: 1, trimStart: 0.6, trimEnd: 3.7 });
    //    (b) Clean 90-degree corner landing slab at West Pool SW bend ([-103.65, -74.0], u=-74.5, s=219)
    gb.obbBox('PlasterWarm', -103.65, -74.0, 3.83, 4.45, 7.4, 7.4, 0.22);
    gb.obbBox('Walkway', -103.65, -74.0, 4.45, 4.50, 7.1, 7.1, 0.22);
    //    (c) ONE dead-straight diagonal colonnade along West Pool's true west shore ([-103.65,-74.0] -> [-118.26,-8.61] at West Pool NW corner)
    //        ZERO kink, LIGHT-GREY stone skybridge walkway on top, narrow green hedge ONLY on west outer edge (+1), 2 clean portals!
    addGroundedColonnade(-103.65, -74.0, -118.26, -8.61, 7.2, 4.45, { hedgeSide: +1, louvers: true, portals: 2, trimStart: 3.7, trimEnd: 3.7 });
    //    (d) Crisp 90-degree turn WEST from West Pool NW corner straight into Performing Arts ([-118.26,-8.61] -> [-178.0,-21.5])
    addGroundedColonnade(-118.26, -8.61, -178.0, -21.5, 7.0, 4.45, { hedgeSide: -1, louvers: true, portals: 0, trimStart: 3.7, trimEnd: 0.6 });
    //    (e) Parallel NORTH wing across the WIDE OPEN PLAZA: connects Library NW rearDeck ([-114.0, 48.0]) straight west to the N-S connecting colonnade ([-182.5, 32.5], 1 wide portal!)
    addGroundedColonnade(-114.0, 48.0, -182.5, 32.5, 7.2, 4.55, { hedgeSide: +1, louvers: true, portals: 1, trimStart: 1.5, trimEnd: 3.7 });
    //    (f) Continuous 2F N-S Connecting Colonnade along Performing Arts NE / East edge (closes the broken gap in Screenshot 1!):
    //        Runs flush from Performing Arts east wall ([-179.5, 14.5]) straight north past north-wing T-junction ([-182.5, 32.5])
    //        and plugs flush into rearDeck NW terrace ([-189.0, 56.5])!
    addGroundedColonnade(-179.5, 14.5, -189.0, 56.5, 7.2, 4.55, { hedgeSide: +1, louvers: true, portals: 0, trimStart: 0.6, trimEnd: 1.8 });
    gb.obbBox('PlasterWarm', -182.5, 32.5, 3.93, 4.55, 7.4, 7.4, 0.22);
    gb.obbBox('Walkway', -182.5, 32.5, 4.55, 4.60, 7.1, 7.1, 0.22);

    //    (d) West-Pool Waterside Stepped Promenade + 6 evenly spaced square tree planters along West Pool's diagonal west bank (pano_05!)
    {
      const wx0 = -96.3, wy0 = -65.9, wx1 = -109.3, wy1 = -6.1;
      const dx = wx1 - wx0, dy = wy1 - wy0, len = Math.hypot(dx, dy);
      const yaw = Math.atan2(dy, dx);
      const nx = -dy / len, ny = dx / len; // points WSW away from pool
      gb.obbBox('Walkway', (wx0 + wx1) * 0.5 + nx * 2.4, (wy0 + wy1) * 0.5 + ny * 2.4, 0.04, 0.20, len + 2.0, 4.8, yaw);
      for (let k = 0; k < 6; k++) {
        const t = (k + 0.5) / 6;
        const px = wx0 + dx * t + nx * 1.15, py = wy0 + dy * t + ny * 1.15;
        gb.obbBox('Stone', px, py, 0.16, 0.52, 2.2, 1.8, yaw);
        gb.obbBox('RoofGreen', px, py, 0.52, 0.72, 1.7, 1.3, yaw);
        gb.cylinder('Trunk', px, py, 0.70, 3.0, 0.14, 0.10, 6);
        gb.sphere('LeafA', px, py, 4.0, 1.55, 1.0, 0.85, 1.0, 0);
      }
      // Wide open light-grey granite entrance plaza between West Pool NW & Library NW leading straight west to Performing Arts + iconic square lawn island (pano_05!)
      gb.flatPoly('Walkway', [[-114, -6], [-178, -20], [-178, 12], [-114, 24]], 0.056, true, 0.12);
      gb.obbBox('Stone', -125.0, 7.5, 0.056, 0.28, 7.2, 7.2, 0.22);
      gb.obbBox('RoofGreen', -125.0, 7.5, 0.28, 0.54, 6.2, 6.2, 0.22);
    }

    // 2) Continuous North-Shore 2F White Colonnade (Library NE -> dorm_s1 south front -> staff_canteen 2F, pano_01 & zoom_lake_north)
    //    LIGHT-GREY stone skybridge walkway on top, narrow green hedge ONLY on south lakeside edge (-1)!
    addGroundedColonnade(-18.0, 54.0, 24.0, 49.0, 8.8, 4.55, { hedgeSide: -1, louvers: true, portals: 0 });
    addGroundedColonnade(22, 49, 80, 47, 9, 4.55, { hedgeSide: -1 });
    buildLakesideTerrace(gb);

    // 3) RESTORED Continuous Rear 2F Elevated Skybridge & Terrace Platform behind Library (pano_06_nw_ya340_pi45.jpg):
    //    Plugs 100% FLUSH into Library's northern 2F circular terrace (z=4.60m, R=33.8m) and spans continuously north into
    //    canteen_1 (x=-141..-80, y=97.5), canteen_2 (x=-37..+14, y=97.7), NE dorm colonnade, and NW terrace wing!
    //    (Leaves Library's southern circular front plaza & SW curved stair 100% open with ZERO floating front ring!)
    {
      const z0 = 3.95, z1 = 4.60;
      const libCx = -51.5, libCy = 37.5, libR = 33.85;
      // Build single clean polygon hugging Library's north semicircle (a = 0.08*PI -> 0.92*PI) on the south
      // and connecting flush to canteen_1, canteen_2, NE terrace & NW wing on the north!
      const rearDeck = [
        [22.0, 51.0],
        [21.6, 92.5],
        [13.6, 97.8],
        [-116.5, 97.8],
        [-116.0, 82.0],
        [-192.5, 65.0],
        [-190.0, 54.0],
        [-116.0, 70.5],
        [-114.0, 48.0],
      ];
      // Insert Library north semicircle from NW (a=0.92*PI) clockwise to NE (a=0.08*PI)
      const arcSteps = 22;
      for (let i = 0; i <= arcSteps; i++) {
        const a = Math.PI * (0.92 - (0.84 * i) / arcSteps);
        rearDeck.push([libCx + Math.cos(a) * libR, libCy + Math.sin(a) * libR]);
      }
      // Architectural NE stairwell cutout hole so the NE staircase descends cleanly WITHOUT punching through the concrete slab!
      const neStairHole = [[13.8, 52.8], [19.2, 52.8], [19.2, 68.2], [13.8, 68.2]];
      gb.extrude('PlasterWarm', rearDeck, z0, z1, { top: false, bottom: true, wall: true, uvScale: 0.14, holes: [neStairHole] });
      gb.flatPoly('Walkway', rearDeck, z1 + 0.01, true, 0.12, [neStairHole]);

      // Perimeter safety railing along exposed outer edges (leaving Library seam, canteen walls, N-S colonnade & north-wing openings CLEAR!)
      const railEdges = [
        [[22.0, 51.0], [21.6, 92.5]],
        [[-37.5, 97.6], [-80.0, 97.6]],
        [[-116.5, 97.8], [-116.0, 82.0], [-192.5, 65.0]],
        [[-185.0, 55.1], [-116.0, 70.5], [-114.4, 52.0]],
      ];
      for (const poly of railEdges) {
        for (let i = 0; i < poly.length - 1; i++) {
          const [x0, y0] = poly[i], [x1, y1] = poly[i + 1];
          const dx = x1 - x0, dy = y1 - y0, len = Math.hypot(dx, dy);
          const yaw = Math.atan2(dy, dx);
          const mx = (x0 + x1) * 0.5, my = (y0 + y1) * 0.5;
          gb.obbBox('DarkPlinth', mx, my, z1 + 0.90, z1 + 0.98, len, 0.08, yaw);
          gb.obbBox('DarkPlinth', mx, my, z1 + 0.48, z1 + 0.53, len, 0.05, yaw);
          const posts = Math.max(2, Math.floor(len / 4.2));
          for (let k = 0; k <= posts; k++) {
            const t = k / posts;
            gb.obbBox('DarkPlinth', x0 + dx * t, y0 + dy * t, z1, z1 + 0.96, 0.07, 0.07, yaw);
          }
        }
      }

      // Grounded structural square columns beneath the rear 2F deck (aligned on clean 12m grid, strictly outside Library core)
      for (let gx = -184; gx <= 18; gx += 12) {
        for (let gy = 52; gy <= 94; gy += 12) {
          if (Math.hypot(gx - libCx, gy - libCy) < libR + 1.4) continue;
          if (!pointInPolygon([gx, gy], rearDeck)) continue;
          gb.obbBox('PlasterWarm', gx, gy, 0.04, z0, 0.62, 0.62, 0);
        }
      }

      // Architectural details on the rear 2F terrace verified from pano_06_nw_ya340_pi45.jpg:
      // (a) NE landscaped lawn patch + wide exterior straight staircase inside true cutout stairwell hole (zero slab clipping!)
      gb.flatPoly('RoofGreen', [[-12, 54], [11, 54], [11, 74], [-18, 74]], z1 + 0.04, true, 0.12);
      gb.straightStair('Stone', 16.5, 53.0, 0.06, 16.5, 68.0, z1, 4.4, 18, {
        railMat: 'DarkPlinth', sideWallMat: 'PlasterWarm', railH: 0.96,
      });
      // Safety railings wrapping the west & east rims of the NE stairwell hole (south ground entry & north top landing stay OPEN!)
      for (const rx of [13.8, 19.2]) {
        gb.obbBox('DarkPlinth', rx, 60.5, z1 + 0.90, z1 + 0.98, 0.08, 15.4, 0);
        gb.obbBox('DarkPlinth', rx, 60.5, z1 + 0.48, z1 + 0.53, 0.05, 15.4, 0);
        for (let py = 53.0; py <= 68.0; py += 3.75) gb.obbBox('DarkPlinth', rx, py, z1, z1 + 0.96, 0.07, 0.07, 0);
      }
      // (b) North central landscaped green planter islands framing the Library -> Canteen 1/2 walkway
      gb.obbBox('Stone', -58.5, 84.5, z1 + 0.02, z1 + 0.42, 24.0, 9.5, 0);
      gb.obbBox('RoofGreen', -58.5, 84.5, z1 + 0.42, z1 + 0.72, 22.8, 8.3, 0);
      // (c) NW green planter strip aligned parallel to the NW terrace wing (slope +0.222 -> ZERO V-overlap or rail slicing!)
      gb.flatPoly('RoofGreen', [[-187.5, 56.4], [-119.5, 71.5], [-121.0, 79.0], [-189.0, 63.8]], z1 + 0.04, true, 0.12);
      gb.straightStair('Stone', -100.0, 34.5, 0.06, -100.0, 47.4, z1, 4.2, 18, {
        railMat: 'DarkPlinth', sideWallMat: 'PlasterWarm', railH: 0.96,
      });
      gb.obbBox('PlasterWarm', -100.0, 47.6, z0, z1, 4.8, 2.2, 0);
      gb.obbBox('Walkway', -100.0, 47.6, z1, z1 + 0.02, 4.6, 2.0, 0);
    }
    return;
  }

  // Rebuild east_west_bridge as a clean SINGLE-LINE 90-degree zig-zag stone bridge (ZERO dead-end T-spur!)
  // Verified from zoom_lake_north.jpg, zoom_lake_east.jpg & user real photo media_1798534392966_a0f84b35.jpg
  if (b.id === 'east_west_bridge') {
    const z0 = -1.45, z1 = -1.10; // Low water-hugging stone deck (+0.55m above sunken lake -1.65m)
    const bridgeW = 4.2;
    const pts = [
      [170.5, -45.5], // East shore end
      [152.5, -49.5], // Zig corner 1
      [149.8, -58.2], // Zag corner 2
      [133.0, -61.8], // Zig corner 3
      [130.4, -71.5], // Zag corner 4
      [118.2, -74.5], // SW shore end
    ];
    for (let i = 0; i < pts.length - 1; i++) {
      const [x0, y0] = pts[i], [x1, y1] = pts[i + 1];
      const dx = x1 - x0, dy = y1 - y0, len = Math.hypot(dx, dy);
      const yaw = Math.atan2(dy, dx);
      const mx = (x0 + x1) * 0.5, my = (y0 + y1) * 0.5;
      // Stone cantilevered deck slab (overlapping corners cleanly by +bridgeW)
      gb.obbBox('Stone', mx, my, z0, z1, len + bridgeW, bridgeW, yaw);
      // Recessed hidden dark structural pier beneath deck
      gb.obbBox('DarkPlinth', mx, my, -1.95, z0, len, bridgeW - 1.6, yaw);
    }
    // Mitered left & right outer railing polylines — ZERO corner railings ever cross into the walking deck!
    const buildOffsetPolyline = (src, dOff) => {
      const segs = [];
      for (let i = 0; i < src.length - 1; i++) {
        const dx = src[i + 1][0] - src[i][0], dy = src[i + 1][1] - src[i][1];
        const l = Math.hypot(dx, dy);
        const nx = (-dy / l) * dOff, ny = (dx / l) * dOff;
        segs.push({ a: [src[i][0] + nx, src[i][1] + ny], b: [src[i + 1][0] + nx, src[i + 1][1] + ny] });
      }
      const out = [segs[0].a];
      for (let i = 0; i < segs.length - 1; i++) {
        const p1 = segs[i].a, p2 = segs[i].b, p3 = segs[i + 1].a, p4 = segs[i + 1].b;
        const d1x = p2[0] - p1[0], d1y = p2[1] - p1[1];
        const d2x = p4[0] - p3[0], d2y = p4[1] - p3[1];
        const denom = d1x * d2y - d1y * d2x;
        if (Math.abs(denom) > 1e-4) {
          const t = ((p3[0] - p1[0]) * d2y - (p3[1] - p1[1]) * d2x) / denom;
          out.push([p1[0] + t * d1x, p1[1] + t * d1y]);
        } else {
          out.push(p2);
        }
      }
      out.push(segs[segs.length - 1].b);
      return out;
    };
    for (const sgn of [-1, 1]) {
      const railPts = buildOffsetPolyline(pts, sgn * (bridgeW * 0.5 - 0.14));
      for (let i = 0; i < railPts.length - 1; i++) {
        const [x0, y0] = railPts[i], [x1, y1] = railPts[i + 1];
        const dx = x1 - x0, dy = y1 - y0, len = Math.hypot(dx, dy);
        if (len < 0.2) continue;
        const yaw = Math.atan2(dy, dx);
        const ux = dx / len, uy = dy / len;
        const rx = (x0 + x1) * 0.5, ry = (y0 + y1) * 0.5;
        gb.obbBox('Stone', rx, ry, z1, z1 + 0.16, len, 0.18, yaw);
        gb.obbBox('DarkPlinth', rx, ry, z1 + 0.22, z1 + 0.27, len, 0.05, yaw);
        gb.obbBox('DarkPlinth', rx, ry, z1 + 0.96, z1 + 1.02, len, 0.05, yaw);
        gb.obbBox('WoodRail', rx, ry, z1 + 1.02, z1 + 1.10, len, 0.11, yaw);
        const nPosts = Math.max(2, Math.floor(len / 0.95));
        for (let k = 0; k <= nPosts; k++) {
          const t = (k / nPosts) - 0.5;
          gb.obbBox('DarkPlinth', rx + ux * (t * len), ry + uy * (t * len), z1 + 0.16, z1 + 1.00, 0.05, 0.05, yaw);
        }
      }
    }
    // Smooth granite end ramps + paved bridgehead landing aprons connecting directly into BOTH shore road networks!
    const addEndRamp = (a0, a1, b0, b1) => {
      gb.quad3('Stone', [a0[0], z1, -a0[1]], [a1[0], z1, -a1[1]], [b1[0], 0.05, -b1[1]], [b0[0], 0.05, -b0[1]], 0.25, 0.25);
      gb.quad3('Stone', [a0[0], z0, -a0[1]], [b0[0], -0.4, -b0[1]], [b0[0], 0.05, -b0[1]], [a0[0], z1, -a0[1]], 0.2, 0.2);
      gb.quad3('Stone', [a1[0], z1, -a1[1]], [b1[0], 0.05, -b1[1]], [b1[0], -0.4, -b1[1]], [a1[0], z0, -a1[1]], 0.2, 0.2);
      gb.quad3('WoodRail', [a0[0], z1 + 1.02, -a0[1]], [b0[0], 1.07, -b0[1]], [b0[0], 1.15, -b0[1]], [a0[0], z1 + 1.10, -a0[1]], 0.2, 0.2);
      gb.quad3('WoodRail', [a1[0], z1 + 1.02, -a1[1]], [b1[0], 1.07, -b1[1]], [b1[0], 1.15, -b1[1]], [a1[0], z1 + 1.10, -a1[1]], 0.2, 0.2);
    };
    // East shore ramp [170.5,-45.5] -> east shore paved bridgehead plaza [179,-44]
    addEndRamp([170.0, -43.4], [171.0, -47.6], [177.2, -41.8], [178.2, -46.0]);
    gb.obbBox('Walkway', 180.5, -43.6, 0.02, 0.06, 8.0, 9.5, -0.22);
    // SW shore ramp [118.2,-74.5] -> SW lakeside paved bridgehead plaza [110,-77]
    addEndRamp([118.7, -72.4], [117.7, -76.6], [111.8, -74.0], [110.8, -78.2]);
    gb.obbBox('Walkway', 108.5, -76.5, 0.02, 0.06, 8.5, 9.5, -0.24);
    return;
  }

  const ring = simplifyRing(b.polygon, 1.5);
  const z0 = b.baseHeight;
  const z1 = b.baseHeight + b.floorHeight;
  gb.extrude('PlasterWarm', ring, z0, z1, { top: true, bottom: true });
  // Elevated sky-corridor: dark charcoal edge beam + horizontal dark-brown metal louvers + silver-grey vertical steel posts (img_040)
  gb.wallBand('DarkPlinth', ring, z0 - 0.18, z0 + 0.12, 0.18);
  gb.wallBand('RoomStrip', ring, z0 - 0.22, z0 - 0.16, -0.4);
  gb.wallBand('TerracottaLouver', ring, z1, z1 + 0.45, 0.08);
  gb.wallBand('TerracottaLouver', ring, z1 + 0.65, z1 + 0.80, 0.08);
  gb.wallBand('TerracottaLouver', ring, z1 + 1.00, z1 + 1.14, 0.08);
  gb.wallBand('TerracottaLouver', ring, z1 + 1.34, z1 + 1.48, 0.08);
  addFacadeMullions(gb, ring, z0, z1 + 1.52, 2.6, 0.10, 0.12, 'Metal');
  const stride = Math.max(1, Math.floor(ring.length / 24));
  for (let i = 0; i < ring.length; i += stride) {
    const [x, y] = ring[i];
    if (z0 > 0.1) gb.obbBox('PlasterWarm', x, y, 0, z0, 0.62, 0.62, 0);
  }
}

// ---------- Ground, Roads, Water, Sports Courts ----------

function buildGroundAndRoads(scene, campus) {
  const gb = new GeoBuilder();
  // Build ONE single unified non-overlapping hole combining 中心湖泊 + the descending granite lake staircase notch
  // (Prevents two-hole overlap earcut glitch that produced a green triangle over the stairs!)
  const lake = campus.waters.find((w) => w.osmId === '1160662301');
  const lakeHoles = [];
  if (lake?.polygon?.length >= 3) {
    const lr = cleanCCW(lake.polygon);
    const merged = [];
    let inserted = false;
    for (let i = 0; i < lr.length; i++) {
      const p = lr[i];
      const q = lr[(i + 1) % lr.length];
      merged.push(p);
      // West straight edge of lake runs between (52.5, -2.9) and (52.3, -25.2)
      if (!inserted && p[0] < 54 && q[0] < 54 && Math.abs(p[1] - q[1]) > 15) {
        merged.push([35.4, p[1]], [35.4, q[1]]);
        inserted = true;
      }
    }
    lakeHoles.push(merged);
  }

  // Base ground outside campus at z = -0.05 with campus.boundary punched as a clean hole -> ZERO overlap with Grass (eliminates distance z-fighting flicker!)
  const baseHoles = campus.boundary?.polygon?.length >= 3 ? [cleanCCW(campus.boundary.polygon)] : lakeHoles;
  gb.flatPoly('BaseGround', [[-700, -600], [700, -600], [700, 600], [-700, 600]], -0.05, true, 0.02, baseHoles);

  // Campus inner green lawn at z = 0.00 (with single unified sunken lake + stair-channel hole)
  if (campus.boundary?.polygon?.length >= 3) {
    gb.flatPoly('Grass', campus.boundary.polygon, 0.00, true, 0.04, lakeHoles);
  }

  // South Highland Natural Terrain (z = +4.20m) flush with Zhufeng Ave, South Gate & Teaching 2F Podium (3a297d, 5b920d, e1a462)!
  // Partitioned cleanly with ZERO overlapping BaseGround/Grass quads on highlands or slopes (eliminates turning/distance z-fighting flicker!)
  {
    const axPt = (u, s) => [16.8 + 0.976 * u - 0.218 * s, -271.5 + 0.218 * u + 0.976 * s];
    // South Highland outer BaseGround: south of Zhufeng Ave (s = -260..-40) + far E/W flanks outside campus (|u| = 220..460, s = -40..14)
    gb.flatPoly('BaseGround', [axPt(-460, -260), axPt(460, -260), axPt(460, -40), axPt(-460, -40)], 4.16, true, 0.02);
    gb.flatPoly('BaseGround', [axPt(-460, -40), axPt(-220, -40), axPt(-220, 14), axPt(-460, 14)], 4.16, true, 0.02);
    gb.flatPoly('BaseGround', [axPt(220, -40), axPt(460, -40), axPt(460, 14), axPt(220, 14)], 4.16, true, 0.02);
    // Campus green lawn on South Highland flanking the South Gate plaza (s = -40..14, u = -220..-52 and +52..+220 — ZERO overlap with BaseGround or Plaza!)
    gb.flatPoly('Grass', [axPt(-220, -40), axPt(-52, -40), axPt(-52, 14), axPt(-220, 14)], 4.20, true, 0.04);
    gb.flatPoly('Grass', [axPt(52, -40), axPt(220, -40), axPt(220, 14), axPt(52, 14)], 4.20, true, 0.04);
    // Non-overlapping gentle descending slopes (s = 14..84): BaseGround ONLY on outer flanks (|u| = 220..460), Grass ONLY on campus flanks (|u| = 34..220)!
    for (const [u0, u1] of [[-460, -220], [220, 460]]) {
      const a0 = axPt(u0, 14), a1 = axPt(u1, 14), b1 = axPt(u1, 84), b0 = axPt(u0, 84);
      gb.quad3('BaseGround', [a0[0], 4.16, -a0[1]], [a1[0], 4.16, -a1[1]], [b1[0], -0.05, -b1[1]], [b0[0], -0.05, -b0[1]], 0.02, 0.02);
    }
    for (const [u0, u1] of [[-220, -34], [34, 220]]) {
      const a0 = axPt(u0, 14), a1 = axPt(u1, 14), b1 = axPt(u1, 84), b0 = axPt(u0, 84);
      gb.quad3('Grass', [a0[0], 4.20, -a0[1]], [a1[0], 4.20, -a1[1]], [b1[0], 0.03, -b1[1]], [b0[0], 0.03, -b0[1]], 0.04, 0.04);
    }
    // Zhufeng Ave elevated cleanly onto South Highland (generous 5cm vertical steps to eliminate road z-fighting!)
    gb.ribbon('CourtRed', [axPt(-420, -47), axPt(420, -47)], 15.2, 4.26);
    gb.ribbon('Asphalt', [axPt(-420, -47), axPt(420, -47)], 12.2, 4.31);
    gb.ribbon('PlasterWarm', [axPt(-420, -47), axPt(420, -47)], 0.22, 4.36);
  }

  // Graceful curved light-grey park footpath network across the Southeast Lakeside Palm Lawn (zoom_lake_north & zoom_lake_east)
  gb.ribbon('Walkway', [[-2, -66], [14, -56], [28, -42], [34.5, -25.5]], 2.4, 0.14);
  gb.ribbon('Walkway', [[34.5, -25.5], [46, -32], [60, -39], [76, -47], [92, -59], [108.5, -76.5]], 2.4, 0.14);
  gb.ribbon('Walkway', [[60, -39], [68, -56], [80, -76], [96, -94]], 2.2, 0.14);
  gb.ribbon('Walkway', [[34.5, -2.0], [32, 16], [20, 32], [4, 46]], 2.2, 0.14);
  // East-shore curved 2-lane asphalt campus ring road linking east_west_bridge east bridgehead -> Gymnasium -> East Track (c2415b!)
  {
    const eastLoop = [[180.5, -43.6], [186, -58], [192, -74], [202, -92], [205, -118], [260, -124], [308, -116], [312, -56], [256, -46], [196, -42], [180.5, -43.6]];
    gb.ribbon('Asphalt', eastLoop, 7.6, 0.10);
    gb.ribbon('PlasterWarm', eastLoop, 0.16, 0.145);
    gb.ribbon('Walkway', [[180.5, -43.6], [184, -26], [184, -14]], 3.2, 0.15);
  }

  // Clipped roads + red bike/pedestrian shoulders on main asphalt roads (generous 4-5cm layer spacing to prevent distance z-fighting!)
  const roadStyles = {
    primary:      { mat: 'Asphalt',    w: 11.0, z: 0.100, redBorder: 13.8 },
    secondary:    { mat: 'Asphalt',    w: 8.5,  z: 0.105, redBorder: 11.0 },
    residential:  { mat: 'CampusRoad', w: 6.0,  z: 0.112, redBorder: 8.0  },
    unclassified: { mat: 'CampusRoad', w: 5.0,  z: 0.118 },
    service:      { mat: 'CampusRoad', w: 4.4,  z: 0.124 },
    footway:      { mat: 'Walkway',    w: 2.2,  z: 0.140 },
  };
  for (const r of campus.roads) {
    const st = roadStyles[r.highway] || roadStyles.service;
    if (st.redBorder) gb.ribbon('CourtRed', r.points, st.redBorder, 0.055);
    gb.ribbon(st.mat, r.points, st.w, st.z);
  }
  // White zebra crosswalks ONLY at real road crossings (DELETED fake crosswalk in front of Library!)
  // South Gate crosswalk sits flush on Zhufeng Ave (z = 4.35m); gym road crosswalk sits at z = 0.14m
  for (const [zx, zy, zYaw, zz] of [[28.5, -317.5, 0.22, 4.35], [186, -86, 1.57, 0.14]]) {
    const c = Math.cos(zYaw), s = Math.sin(zYaw);
    for (let k = -4; k <= 4; k++) {
      const u = k * 0.95;
      gb.obbBox('PlasterWarm', zx + c * u, zy + s * u, zz, zz + 0.025, 0.44, 4.2, zYaw);
    }
  }

  // Library circular plaza paving + concentric curved granite accent bands (z = 0.175, clean separation from axisBridge!)
  // Pools cross the paving boundary, so they are not valid interior holes.
  const pools = campus.waters.filter(w => w !== lake).map(w => [cleanCCW(w.polygon)]);
  const pave = (outline, height) => {
    for (const [outer, ...holes] of difference([outline], ...pools)) {
      gb.flatPoly('Walkway', outer, height, true, 0.12, holes);
    }
  };
  pave([[-102, -32], [4, -32], [4, 42], [-102, 42]], 0.175);
  gb.annulus('DarkStone', -51.5, 37.5, 38.6, 39.8, 0.175, 0.210, 40, { top: true, outer: false, inner: false, a0: Math.PI * 0.95, a1: Math.PI * 2.05 });
  gb.annulus('DarkStone', -51.5, 37.5, 44.5, 45.4, 0.175, 0.210, 40, { top: true, outer: false, inner: false, a0: Math.PI * 1.05, a1: Math.PI * 1.95 });

  // Central Ceremonial Octagram Plaza (八角星回纹广场) + non-overlapping stone axis channel directly connecting Grand Staircase -> Library Plaza!
  // Centered strictly on the Library-to-Staircase axis (aligned to Library center (-51.5, 37.5) -> u_center = -1.2)
  {
    const axPt = (u, s) => [16.8 + 0.976 * u - 0.218 * s, -271.5 + 0.218 * u + 0.976 * s];
    // Non-overlapping stone plaza segments (plazaRect s=182..232, axisBridge s=232..276) -> ZERO coplanar overlap!
    const plazaRect = [axPt(-35, 182), axPt(33, 182), axPt(33, 232), axPt(-35, 232)];
    gb.flatPoly('Walkway', plazaRect, 0.155, true, 0.12);
    const axisBridge = [axPt(-22, 232), axPt(19, 232), axPt(19, 276), axPt(-22, 276)];
    pave(axisBridge, 0.155);
    // Symmetric narrow planter strips flanking the central stone walkway between West Pool & East Pool (pano_05, pano_06)
    for (const sideU of [-20.5, 17.5]) {
      const [px, py] = axPt(sideU, 254);
      gb.obbBox('Stone', px, py, 0.155, 0.42, 2.2, 28.0, 0.22);
      gb.obbBox('RoofGreen', px, py, 0.42, 0.70, 1.7, 26.8, 0.22);
    }
    const u0 = -1.2, s0 = 206.0, rO = 15.5, rM = 11.0, rI = 7.6;
    const outerDia = [axPt(u0, s0 - rO), axPt(u0 + rO, s0), axPt(u0, s0 + rO), axPt(u0 - rO, s0), axPt(u0, s0 - rO)];
    const midSq = [axPt(u0 - rM, s0 - rM), axPt(u0 + rM, s0 - rM), axPt(u0 + rM, s0 + rM), axPt(u0 - rM, s0 + rM), axPt(u0 - rM, s0 - rM)];
    const inDia = [axPt(u0, s0 - rI), axPt(u0 + rI, s0), axPt(u0, s0 + rI), axPt(u0 - rI, s0), axPt(u0, s0 - rI)];
    gb.ribbon('DarkStone', outerDia, 1.05, 0.200);
    gb.ribbon('DarkStone', midSq, 0.95, 0.205);
    gb.ribbon('DarkStone', inDia, 0.85, 0.210);
    gb.ribbon('PlasterWarm', [axPt(-33, 184), axPt(31, 184)], 0.65, 0.200);
    gb.ribbon('PlasterWarm', [axPt(-33, 228), axPt(31, 228)], 0.65, 0.200);
    for (const bu of [-22, -12, 10, 20]) {
      const [bx, by] = axPt(bu, 225);
      gb.obbBox('Stone', bx, by, 0.16, 0.56, 2.8, 0.65, 0.22);
    }
  }
  // Canteen plaza paving
  gb.flatPoly('Walkway', [[-100, 102], [-20, 102], [-20, 158], [-100, 158]], 0.155, true, 0.12);

  // Outdoor sports courts (shifted 16m west to clear the N-S Performing Arts colonnade; clean 4cm vertical separation!)
  const courtX0 = -255, courtStep = 18.0;
  for (let i = 0; i < 4; i++) {
    const cx = courtX0 + i * courtStep;
    const cy = 41;
    const w = 16.6, d = 29.0;
    gb.flatPoly('CourtRed', [[cx - w/2, cy - d/2], [cx + w/2, cy - d/2], [cx + w/2, cy + d/2], [cx - w/2, cy + d/2]], 0.170, true, 0.1);
    gb.flatPoly('CourtGreen', [[cx - 7.5, cy - 13.8], [cx + 7.5, cy - 13.8], [cx + 7.5, cy + 13.8], [cx - 7.5, cy + 13.8]], 0.210, true, 0.1);
    // White boundary & center line
    gb.ribbon('PlasterWarm', [[cx - 7.5, cy - 13.8], [cx + 7.5, cy - 13.8], [cx + 7.5, cy + 13.8], [cx - 7.5, cy + 13.8], [cx - 7.5, cy - 13.8]], 0.16, 0.245);
    gb.flatPoly('PlasterWarm', [[cx - 7.5, cy - 0.1], [cx + 7.5, cy - 0.1], [cx + 7.5, cy + 0.1], [cx - 7.5, cy + 0.1]], 0.245, true, 0.2);
    // Basketball hoops at both ends
    for (const endSgn of [-1, 1]) {
      const hy = cy + endSgn * 14.3;
      gb.obbBox('DarkPlinth', cx, hy, 0.17, 3.1, 0.22, 0.22, 0);
      gb.obbBox('WhiteCanopy', cx, hy - endSgn * 0.55, 2.75, 3.80, 1.8, 0.08, 0);
      gb.obbBox('FlagRed', cx, hy - endSgn * 0.82, 3.00, 3.06, 0.50, 0.45, 0);
    }
  }
  // 4.2m high black fence frame around the 4-court cluster (x: -264..-192, y: 25.5..56.5)
  const fx0 = -264, fx1 = -192, fy0 = 25.5, fy1 = 56.5;
  for (const x of [fx0, fx1]) {
    for (let y = fy0; y <= fy1 + 0.1; y += 3.8) gb.cylinder('DarkPlinth', x, y, 0.16, 4.2, 0.05, 0.05, 6);
    for (const z of [0.35, 2.1, 4.15]) gb.obbBox('DarkPlinth', x, (fy0 + fy1) * 0.5, z - 0.04, z + 0.04, 0.08, fy1 - fy0, 0);
  }
  for (const y of [fy0, fy1]) {
    for (let x = fx0; x <= fx1 + 0.1; x += 4.5) gb.cylinder('DarkPlinth', x, y, 0.16, 4.2, 0.05, 0.05, 6);
    for (const z of [0.35, 2.1, 4.15]) gb.obbBox('DarkPlinth', (fx0 + fx1) * 0.5, y, z - 0.04, z + 0.04, fx1 - fx0, 0.08, 0);
  }
  // 6x 10m T-head dual-lamp court floodlights along north & south edges
  for (const lx of [-255, -228, -201]) {
    for (const ly of [24.6, 57.4]) {
      gb.cylinder('Metal', lx, ly, 0.16, 10.0, 0.14, 0.08, 6);
      gb.obbBox('Metal', lx, ly, 9.9, 10.05, 1.4, 0.10, 0);
      for (const s of [-0.48, 0.48]) {
        gb.obbBox('DarkPlinth', lx + s, ly, 9.68, 9.96, 0.44, 0.28, 0);
        gb.obbBox('Lamp', lx + s, ly, 9.60, 9.70, 0.38, 0.22, 0);
      }
    }
  }

  // South plaza tennis court (-215, -67) & blue basketball (-194, -67)
  gb.flatPoly('CourtGreen', [[-223.5, -80], [-206.5, -80], [-206.5, -54], [-223.5, -54]], 0.170, true, 0.1);
  gb.flatPoly('CourtBlue', [[-220.5, -77], [-209.5, -77], [-209.5, -57], [-220.5, -57]], 0.210, true, 0.1);
  gb.flatPoly('CourtRed', [[-202, -81], [-186, -81], [-186, -53], [-202, -53]], 0.170, true, 0.1);
  gb.flatPoly('CourtBlue', [[-200.5, -79], [-187.5, -79], [-187.5, -55], [-200.5, -55]], 0.210, true, 0.1);

  // Build flat polygon inside build-glb with non-overlapping layers:
  // South Gate plaza already covers u = -52..+52 at z=4.22m
  // Base ground z=-0.05m, Grass z=0.00m, Walkway z=0.14..0.175m, Asphalt z=0.10..0.105m
  const groundGroup = gb.toGroup('地面与道路', { layer: '07_ground' });
  groundGroup.traverse((o) => { if (o.isMesh) { o.userData.layer = '07_ground'; } });
  scene.add(groundGroup);
}

function buildWaterBodies(scene, campus) {
  const waterStats = [];
  for (const w of campus.waters) {
    const gb = new GeoBuilder();
    const ring = cleanCCW(w.polygon);
    // Real-world two-level water elevation (media_1798533081710_1a8d70ed.jpg):
    // - Twin Library Reflecting Pools (东池/西池) are HIGH-elevation shallow pools at z = +0.08m
    // - Central Artificial Lake (中心湖泊) sits in a LOWER-elevation sunken basin at z = -1.65m!
    const isLake = w.osmId === '1160662301';
    const waterZ = isLake ? -1.65 : 0.08;

    gb.flatPoly('Pond', ring, waterZ, true, 0.08);
    if (isLake) {
      // Sunken stone embankment walls rising from lakebed (-1.85m) up to campus ground (+0.26m),
      // leaving the west staircase entrance (x < 55, y = -24.5..-3.5) completely open!
      const emb = polyInset(ring, -0.8);
      for (let i = 0; i < emb.length; i++) {
        const [x0, y0] = emb[i], [x1, y1] = emb[(i + 1) % emb.length];
        const mx = (x0 + x1) * 0.5, my = (y0 + y1) * 0.5;
        if (mx < 56.0 && my > -25.0 && my < -3.0) continue; // Open mouth for descending lake staircase!
        gb.quad3('Stone', [x0, -1.85, -y0], [x1, -1.85, -y1], [x1, 0.26, -y1], [x0, 0.26, -y0], 0.2, 0.2);
      }
    } else {
      // Low stone coping curb around high-level reflecting pools
      gb.parapet('Stone', polyInset(ring, -0.8), 0.0, 0.26, 0.9);
    }

    // Sunken Central Lake: wide-open western basin + natural elongated oval landscaped island (zoom_lake_north.jpg)
    if (isLake) {
      // Natural elongated elliptical grassy island centered at (82, -7) with scattered shoreline boulders & shrubs (NO circular white ring!)
      const ix = 82.0, iy = -7.0, iYaw = 0.16;
      const ic = Math.cos(iYaw), is = Math.sin(iYaw);
      const oval = (rx, ry, n = 22) => {
        const pts = [];
        for (let i = 0; i < n; i++) {
          const a = (i / n) * Math.PI * 2;
          const lu = Math.cos(a) * rx, lv = Math.sin(a) * ry;
          pts.push([ix + ic * lu - is * lv, iy + is * lu + ic * lv]);
        }
        return pts;
      };
      gb.extrude('Grass', oval(13.8, 7.6), waterZ - 0.15, waterZ + 0.42, { top: true, bottom: false });
      gb.extrude('Grass', oval(11.4, 6.0), waterZ + 0.42, waterZ + 0.88, { top: true, bottom: false });
      gb.extrude('RoofGreen', oval(8.6, 4.2), waterZ + 0.88, waterZ + 1.18, { top: true, bottom: false });
      // Scattered natural shoreline boulders around island bank
      for (const [bu, bv, bs] of [[-12.6, 1.8, 1.4], [-9.2, -5.8, 1.2], [4.5, -6.8, 1.5], [12.4, -1.6, 1.3], [8.8, 5.2, 1.1], [-2.0, 6.8, 1.4]]) {
        gb.obbBox('MottoRock', ix + ic * bu - is * bv, iy + is * bu + ic * bv, waterZ - 0.1, waterZ + bs * 0.55, bs * 1.4, bs, iYaw + bu);
      }
      // Two natural asymmetric island trees
      gb.cylinder('Trunk', ix - 1.8, iy + 0.8, waterZ + 1.1, waterZ + 5.2, 0.34, 0.22, 6);
      gb.sphere('LeafA', ix - 1.8, iy + 0.8, waterZ + 6.4, 3.6, 1.20, 0.85, 1.0, 0);
      gb.cylinder('Trunk', ix + 4.4, iy - 1.2, waterZ + 1.0, waterZ + 3.8, 0.20, 0.13, 6);
      gb.sphere('LeafB', ix + 4.4, iy - 1.2, waterZ + 4.7, 2.2, 1.05, 0.82, 1.0, 0);
    }

    // High-level 图书馆东池 (CLEAN mirror water — NO floating stepping stones!)
    // -> 24-block Segmented Stone Bridge + Wide 14-Step Descending Grand Staircase + Curved Retaining Wing Walls (zoom_lake_north)
    if (w.osmId === '1160668477') {
      // 1) Segmented stone block bridge (24 individual rectangular granite blocks) along eastern rim of East Pool (x=34.5, y=-25.2..-2.8)
      for (let k = 0; k < 24; k++) {
        const by = -24.8 + k * 0.94;
        gb.obbBox('Stone', 34.5, by, -0.10, 0.22, 2.3, 0.78, 0);
      }
      // 2) Wide 14-step granite descending grand staircase stepping DOWN from stone bridge (z=+0.16m) to lower artificial lake (z=-1.65m)
      gb.straightStair('Stone', 52.4, -14.0, -1.65, 35.6, -14.0, 0.16, 22.0, 14, {
        railMat: null, sideWallMat: 'Stone', solidUnder: true,
      });
      // Crisp dark-stone riser shadow accents across each step so treads read sharply from aerial views
      for (let st = 1; st < 14; st++) {
        const sx = 35.6 + (52.4 - 35.6) * (st / 14);
        const sz = 0.16 - (0.16 - (-1.65)) * (st / 14);
        gb.obbBox('DarkStone', sx, -14.0, sz - 0.04, sz + 0.03, 0.18, 21.8, 0);
      }
      // 3) Straight flanking cheek walls + bold sweeping CURVED retaining wing walls flaring into Central Lake (zoom_lake_north.jpg!)
      gb.obbBox('Stone', 43.4, -25.3, -1.75, 0.52, 16.4, 1.15, 0);
      gb.obbBox('Stone', 43.4, -2.7, -1.75, 0.52, 16.4, 1.15, 0);
      // Curved flared wing walls clearly jutting into lake mouth (north flares NNE, south flares SSE with stepped coping)
      gb.annulus('Stone', 52.0, 4.2, 5.6, 7.2, -1.75, 0.54, 14, { top: true, a0: Math.PI * 1.48, a1: Math.PI * 2.02 });
      gb.annulus('Stone', 52.0, -32.2, 5.6, 7.2, -1.75, 0.54, 14, { top: true, a0: Math.PI * -0.02, a1: Math.PI * 0.52 });
    }

    const grp = gb.toGroup(w.name, { layer: '07_water', osm: w.osmId, height: waterZ, area: w.area });
    scene.add(grp);
    waterStats.push({ name: w.name, osmId: w.osmId, height: waterZ, area: w.area, centroid: w.centroid });
  }
  return waterStats;
}

function buildEastTrack(scene, track) {
  const gb = new GeoBuilder();
  const ring = cleanCCW(track.polygon);
  const DECK_BOT = 3.70;
  const DECK_TOP = 4.20;
  const TRACK_Z = 4.22;
  const CX = 254.0, CY = 74.0;

  // Concrete elevated deck slab
  gb.extrude('PlasterWarm', ring, DECK_BOT, DECK_TOP, { top: true, bottom: true, wall: true });
  // Leave the surveyed notch open; retain the inset parapet on the rest of the oval.
  gb.parapet('Stone', ring, DECK_TOP, DECK_TOP + 1.05, 0.55,
    ([x,y],[u,v]) => Math.abs(y-14.55)<.3 && Math.abs(v-14.55)<.3 && Math.min(x,u)>194 && Math.max(x,u)<205);

  // Piloti columns grid + recessed inner DarkPlinth service core
  gb.extrude('DarkPlinth', polyInset(ring, 10.0), 0.0, DECK_BOT, { top: false });
  const bb = track.bbox;
  for (let x = Math.ceil(bb.minX / 14) * 14; x <= bb.maxX; x += 14) {
    for (let y = Math.ceil(bb.minY / 14) * 14; y <= bb.maxY; y += 14) {
      if (!pointInPolygon([x, y], ring)) continue;
      if (pointToPolyEdgeDist(x, y, ring) < 1.2) continue;
      gb.obbBox('PlasterWarm', x, y, 0, DECK_BOT, 0.85, 0.85, 0);
    }
  }

  // Walkable access ramp on west edge (map x = 160..191, y = 74, width 9m)
  const rX0 = 160, rX1 = 191, rY = CY, hw = 4.5;
  gb.quad3('Stone', [rX0, 0.02, -(rY - hw)], [rX1, TRACK_Z, -(rY - hw)], [rX1, TRACK_Z, -(rY + hw)], [rX0, 0.02, -(rY + hw)], 0.2, 0.2);
  // Side curbs & railings on ramp
  for (const sgn of [-1, 1]) {
    const ry = rY + sgn * (hw - 0.12);
    gb.quad3('Metal', [rX0, 0.02, -ry], [rX1, TRACK_Z, -ry], [rX1, TRACK_Z + 1.05, -ry], [rX0, 1.05, -ry], 0.2, 0.2);
  }
  // Support wall underneath ramp
  gb.quad3('PlasterWarm', [rX0, 0, -(rY - hw)], [rX1, 0, -(rY - hw)], [rX1, TRACK_Z, -(rY - hw)], [rX0, 0.02, -(rY - hw)]);
  gb.quad3('PlasterWarm', [rX1, 0, -(rY + hw)], [rX0, 0, -(rY + hw)], [rX0, 0.02, -(rY + hw)], [rX1, TRACK_Z, -(rY + hw)]);
  // Rise north from the south service road, between the hall and the track return.
  gb.obbBox('Walkway',199.5,-1.7,-.15,.14,10,3.4,0);
  const stairs = {railMat:'Metal', sideWallMat:'PlasterWarm',railH:1.05};
  gb.straightStair('Stone',199.5,0,.14,199.5,5.8,2.17,9,12,stairs);
  gb.obbBox('PlasterWarm',199.5,6.8,0,2.17,9,2,0);
  gb.straightStair('Stone',199.5,7.8,2.17,199.5,13.6,DECK_TOP,9,12,stairs);
  gb.obbBox('Walkway',199.5,14.2,DECK_BOT,4.215,9,1.2,0);
  for (const x of [195.12,203.88]) {
    gb.obbBox('Metal',x,6.8,3.14,3.28,.09,2,0);
    gb.obbBox('Metal',x,14.2,5.17,5.31,.09,1.2,0);
  }

  // 8-lane red oval running track (outer 106 x 182 m)
  const outerOval = ovalRing(CX, CY, 53.0, 91.0, 76.0, 32);
  gb.flatPoly('Track', outerOval, TRACK_Z, true, 0.08);
  // White lane lines (3 concentric rings for visual clarity)
  for (const r of [51.8, 46.8, 41.8, 37.2]) {
    const ln = ovalRing(CX, CY, r, r + 38, 76.0, 32);
    gb.ribbon('PlasterWarm', [...ln, ln[0]], 0.18, TRACK_Z + 0.01);
  }

  // Football turf (58 x 94 m, centered at map (254, 74) -> Three.js (254, 4.24, -74))
  const fw = 58.0, fl = 94.0;
  const numStripes = 10;
  const stripeLen = fl / numStripes;
  for (let i = 0; i < numStripes; i++) {
    const y0 = CY - fl * 0.5 + i * stripeLen;
    const y1 = y0 + stripeLen;
    const mat = i % 2 === 0 ? 'Turf' : 'TurfLight';
    gb.flatPoly(mat, [[CX - fw/2, y0], [CX + fw/2, y0], [CX + fw/2, y1], [CX - fw/2, y1]], 4.26, true, 0.08);
  }
  // White touchlines, halfway line, penalty boxes & center circle at y = 4.28
  const lz = 4.28;
  const pitchRect = [[CX - fw/2, CY - fl/2], [CX + fw/2, CY - fl/2], [CX + fw/2, CY + fl/2], [CX - fw/2, CY + fl/2], [CX - fw/2, CY - fl/2]];
  gb.ribbon('PlasterWarm', pitchRect, 0.28, lz);
  gb.ribbon('PlasterWarm', [[CX - fw/2, CY], [CX + fw/2, CY]], 0.24, lz);
  const cc = [];
  for (let i = 0; i <= 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    cc.push([CX + Math.cos(a) * 9.15, CY + Math.sin(a) * 9.15]);
  }
  gb.ribbon('PlasterWarm', cc, 0.22, lz);
  // Penalty boxes
  for (const sgn of [-1, 1]) {
    const gy = CY + sgn * (fl * 0.5);
    const py = gy - sgn * 16.5;
    gb.ribbon('PlasterWarm', [[CX - 20.15, gy], [CX - 20.15, py], [CX + 20.15, py], [CX + 20.15, gy]], 0.22, lz);
  }

  // Two 3D white football goals with depth frames (7.32 x 2.44 x 2.0 m at z = -74 ± 47)
  for (const sgn of [-1, 1]) {
    const gy = CY + sgn * 47.0;
    const backY = gy + sgn * 2.1;
    const gw = 7.32, gh = 2.44;
    gb.cylinder('Metal', CX - gw / 2, gy, 4.24, 4.24 + gh, 0.08, 0.08, 6);
    gb.cylinder('Metal', CX + gw / 2, gy, 4.24, 4.24 + gh, 0.08, 0.08, 6);
    gb.cylinder('Metal', CX - gw / 2, backY, 4.24, 4.24 + gh * 0.88, 0.05, 0.05, 6);
    gb.cylinder('Metal', CX + gw / 2, backY, 4.24, 4.24 + gh * 0.88, 0.05, 0.05, 6);
    gb.obbBox('Metal', CX, gy, 4.24 + gh - 0.07, 4.24 + gh + 0.07, gw + 0.16, 0.16, 0);
    gb.obbBox('Metal', CX, backY, 4.24 + gh * 0.84, 4.24 + gh * 0.92, gw + 0.12, 0.10, 0);
    gb.obbBox('Metal', CX - gw / 2, (gy + backY) * 0.5, 4.24 + gh * 0.88, 4.24 + gh * 0.96, 0.10, 2.15, 0);
    gb.obbBox('Metal', CX + gw / 2, (gy + backY) * 0.5, 4.24 + gh * 0.88, 4.24 + gh * 0.96, 0.10, 2.15, 0);
  }

  // West grandstand: 7 stepped concrete tiers (Stone, 90m long along x = 196) + tilted WhiteCanopy + 8 steel columns
  const gx0 = 196.0;
  for (let t = 0; t < 7; t++) {
    const tx = gx0 - t * 1.15;
    const tz = DECK_TOP + (t + 1) * 0.48;
    gb.obbBox('Stone', tx, CY, DECK_TOP, tz, 1.2, 90.0, 0);
  }
  gb.tiltedRect('WhiteCanopy', gx0 - 2.2, CY, DECK_TOP + 9.2, 11.5, 92.0, 0, 0, 0.25);
  for (let i = 0; i < 8; i++) {
    const cy = CY - 42 + i * 12;
    gb.cylinder('Metal', gx0 - 7.0, cy, DECK_TOP, DECK_TOP + 9.2, 0.22, 0.20, 8);
  }
  // Central red-brick + glazed elevator/observation tower behind west grandstand (clear of canopy overhang)
  gb.obbBox('BrickRed', gx0 - 11.4, CY, 0, DECK_TOP + 13.5, 4.4, 4.4, 0);
  gb.obbBox('Glass', gx0 - 11.4, CY, DECK_TOP + 1.0, DECK_TOP + 12.6, 4.6, 3.0, 0);
  gb.obbBox('Glass', gx0 - 11.4, CY, DECK_TOP + 1.0, DECK_TOP + 12.6, 3.0, 4.6, 0);

  scene.add(gb.toGroup('东操场', {
    layer: '02_sports',
    osm: track.osmId,
    name: '东操场',
    elev: 4.22,
    center: [CX, CY],
  }));
}

// ---------- P2 Landmarks, Trees & Street Lamps ----------

function buildLandmarks(scene, landmarksCfg, campus) {
  const extList = landmarksCfg?.landmarks || [];
  const enabledIds = new Set();

  // Attempt to load any enabled external .glb landmarks
  for (const lm of extList) {
    if (!lm.enabled || !lm.url) continue;
    const rel = lm.url.replace(/^\/+/, '');
    const candidates = [
      path.join(ROOT, rel),
      path.join(ROOT, 'assets', 'landmarks', path.basename(rel)),
      path.join(ROOT, 'public', rel),
    ];
    const found = candidates.find((p) => fs.existsSync(p));
    if (found) {
      mergeExternalGlb(scene, found, {
        position: lm.position || [0, 0, 0],
        yawDeg: lm.yawDeg || 0,
        scale: lm.scale ?? 1,
        name: lm.name || lm.id,
        layer: '03_landmarks',
      });
      enabledIds.add(lm.id);
      console.log(`  [external-glb] merged ${lm.id} <- ${path.relative(ROOT, found)}`);
    }
  }

  // 南门内中轴（坐落在 2F 中央大平台 z=4.20m 南端草坪前！）：巨型黄蜡石校训碑 ("求實求是 自立自強") + 北侧花岗岩日晷与红花坛 (media_1798532746058, photo batch 2 #6 & #7)
  {
    const gb = new GeoBuilder();
    const baseZ = 4.20;
    const axPt = (u, s) => [16.8 + 0.976 * u - 0.218 * s, -271.5 + 0.218 * u + 0.976 * s];
    const [x, y] = axPt(0, 27.5);
    // Giant natural yellow-brown motto rock at the south end of the 2F central green lawn facing South Gate
    gb.obbBox('DarkStone', x, y, baseZ + 0.04, baseZ + 0.26, 10.6, 3.2, 0.22);
    gb.obbBox('MottoRock', x, y, baseZ + 0.26, baseZ + 2.75, 9.4, 1.9, 0.22);
    gb.obbBox('MottoRock', x, y, baseZ + 2.75, baseZ + 3.35, 7.6, 1.45, 0.22);
    const c = Math.cos(0.22), s = Math.sin(0.22);
    for (let k = 0; k < 8; k++) {
      const u = -3.5 + k * 1.0 + (k >= 4 ? 0.35 : -0.35);
      const cx = x + c * u - s * (-0.98), cy = y + s * u + c * (-0.98);
      gb.obbBox('SealRed', cx, cy, baseZ + 1.25, baseZ + 2.15, 0.56, 0.12, 0.22);
    }

    // Granite sundial (日晷) directly north of the motto rock on the 2F lawn axis, surrounded by red-flower hedge bed
    const [sx, sy] = axPt(0, 38.5);
    gb.obbBox('RoofGreen', sx, sy, baseZ + 0.04, baseZ + 0.45, 5.2, 4.2, 0.22);
    gb.obbBox('FlagRed', sx - 1.9, sy, baseZ + 0.45, baseZ + 0.65, 1.2, 3.6, 0.22);
    gb.obbBox('FlagRed', sx + 1.9, sy, baseZ + 0.45, baseZ + 0.65, 1.2, 3.6, 0.22);
    gb.obbBox('Stone', sx, sy, baseZ + 0.05, baseZ + 0.42, 2.4, 2.2, 0.22);
    gb.obbBox('Stone', sx, sy, baseZ + 0.42, baseZ + 1.25, 1.8, 0.55, 0.22);
    gb.tiltedRect('Stone', sx, sy, baseZ + 1.85, 2.05, 2.05, 0.22, 0.52, 0);
    gb.tiltedRect('DarkStone', sx, sy, baseZ + 1.92, 1.72, 1.72, 0.22, 0.52, 0);
    gb.tiltedRect('Stone', sx, sy, baseZ + 1.95, 1.56, 1.56, 0.22, 0.52, 0);
    gb.cylinder('DarkPlinth', sx, sy, baseZ + 1.95, baseZ + 2.55, 0.04, 0.03, 6);

    scene.add(gb.toGroup('南门校训碑与日晷', { layer: '03_landmarks' }));
  }

  // 图书馆广场雕塑 at (-52, 8, 0) — skipped if external library_sculpture .glb is enabled
  if (!enabledIds.has('library_sculpture')) {
    const gb = new GeoBuilder();
    const x = -52, y = 8;
    gb.cylinder('Stone', x, y, 0, 0.55, 3.8, 3.5, 16);
    gb.cylinder('DarkPlinth', x, y, 0.55, 0.85, 2.9, 2.7, 16);
    // Architectural twin-arc Gold & Stone sculpture
    for (let i = 0; i < 12; i++) {
      const t = i / 11;
      const a = t * Math.PI * 0.85;
      const rx = x - 1.6 + Math.cos(a) * 1.6;
      const ry = y + (t - 0.5) * 0.4;
      const rz = 0.85 + Math.sin(a) * 5.2;
      gb.obbBox(i % 2 === 0 ? 'Gold' : 'Stone', rx, ry, rz, rz + 0.65, 0.45, 0.45, a * 0.4);
      const rx2 = x + 1.6 - Math.cos(a) * 1.6;
      gb.obbBox(i % 2 === 0 ? 'Stone' : 'Gold', rx2, ry, rz, rz + 0.55, 0.42, 0.42, -a * 0.4);
    }
    scene.add(gb.toGroup('图书馆雕塑', { layer: '03_landmarks' }));
  }

  // 图书馆环形中庭（露天无盖中心）+ 弧形亲水大台阶 + 6座方形黄杨树池 (640.jpg, 641.jpg, pano_06)
  {
    const gb = new GeoBuilder();
    const cx = -51.5, cy = 37.5;
    // Open sky-lit atrium ground: stone ring plaza + circular green lawn disc
    gb.cylinder('Walkway', cx, cy, 0.0, 0.06, 14.0, 14.0, 28);
    gb.cylinder('Grass', cx, cy, 0.06, 0.14, 10.2, 10.0, 28);
    // White folded exterior staircase climbing cleanly along inner east arc (1F -> 2F curved corridor, 641.jpg)
    gb.straightStair('PlasterWarm', cx + 11.2, cy - 5.2, 0.10, cx + 11.6, cy + 0.2, 2.35, 2.1, 10, {
      railMat: 'DarkPlinth', sideWallMat: 'PlasterWarm', railH: 0.95,
    });
    gb.obbBox('PlasterWarm', cx + 11.6, cy + 1.5, 2.15, 2.45, 2.6, 2.6, 0);
    gb.straightStair('PlasterWarm', cx + 11.6, cy + 2.8, 2.40, cx + 10.8, cy + 7.8, 4.65, 2.1, 10, {
      railMat: 'DarkPlinth', sideWallMat: 'PlasterWarm', railH: 0.95,
    });
    // Curved 4-step granite waterside steps wrapping SE & SW plaza arcs down toward twin pools (pano_06, pano_08)
    for (let st = 0; st < 4; st++) {
      const r0 = 35.6 + st * 0.72, r1 = r0 + 0.76;
      const zTop = 0.42 - st * 0.09;
      gb.annulus('Stone', cx, cy, r0, r1, 0.04, zTop, 18, { top: true, a0: Math.PI * 1.12, a1: Math.PI * 1.44 });
      gb.annulus('Stone', cx, cy, r0, r1, 0.04, zTop, 18, { top: true, a0: Math.PI * 1.56, a1: Math.PI * 1.88 });
    }
    // 6 square boxwood hedge planters (3 on west arc, 3 on east arc) with accent shrubs (pano_06, 640.jpg)
    for (const ang of [1.18, 1.30, 1.42, 1.58, 1.70, 1.82]) {
      const a = Math.PI * ang;
      const px = cx + Math.cos(a) * 37.8, py = cy + Math.sin(a) * 37.8;
      gb.obbBox('Stone', px, py, 0.05, 0.56, 3.6, 2.2, a + Math.PI * 0.5);
      gb.obbBox('RoofGreen', px, py, 0.56, 1.18, 3.1, 1.75, a + Math.PI * 0.5);
      gb.cylinder('LeafA', px, py, 1.18, 3.4, 0.78, 0.14, 8);
    }
    scene.add(gb.toGroup('图书馆中庭与亲水台阶', { layer: '03_landmarks' }));
  }

  // 教学楼 2F 架空大平台（板厚 3.8..4.2m）+ 中央矩形“天窗”天井 + 底层 1F 穿行马路 + 北低南高 3 段式通宽纪念大台阶 + 校训墙 + 黑色百叶高塔 (Google Maps pano_02..04)
  {
    const gb = new GeoBuilder();
    const axisYaw = 0.22;
    const axPt = (u, s) => [16.8 + 0.976 * u - 0.218 * s, -271.5 + 0.218 * u + 0.976 * s];

    // 1) 3-Flight Monumental Grand Granite Staircase climbing NORTH -> SOUTH (from Library/Octagram Plaza z=0.06 UP to Teaching 2F Podium z=4.20m!)
    const stairW = 42.0;
    // Flight 1 (lowest, North/Plaza side: s=184 -> 177.5, z=0.06 -> 1.44)
    {
      const [x0, y0] = axPt(0, 184.0), [x1, y1] = axPt(0, 177.5);
      gb.straightStair('Stone', x0, y0, 0.06, x1, y1, 1.44, stairW, 9, { railMat: 'DarkPlinth', sideWallMat: 'Stone', railH: 0.95 });
      const [lx, ly] = axPt(0, 175.8);
      gb.obbBox('Walkway', lx, ly, 0.04, 1.44, stairW, 3.5, axisYaw);
    }
    // Flight 2 (middle: s=174.1 -> 167.6, z=1.44 -> 2.82)
    {
      const [x0, y0] = axPt(0, 174.1), [x1, y1] = axPt(0, 167.6);
      gb.straightStair('Stone', x0, y0, 1.44, x1, y1, 2.82, stairW, 9, { railMat: 'DarkPlinth', sideWallMat: 'Stone', railH: 0.95 });
      const [lx, ly] = axPt(0, 165.9);
      gb.obbBox('Walkway', lx, ly, 0.04, 2.82, stairW, 3.5, axisYaw);
    }
    // Flight 3 (top, directly flush onto Teaching 2F Podium at s=158.0, z=4.20m!)
    {
      const [x0, y0] = axPt(0, 164.2), [x1, y1] = axPt(0, 158.0);
      gb.straightStair('Stone', x0, y0, 2.82, x1, y1, 4.20, stairW, 9, { railMat: 'DarkPlinth', sideWallMat: 'Stone', railH: 0.95 });
    }
    // Symmetrical flanking 1F red-brick podium planters + light-grey vertical concrete ribbed retaining walls & terraced shrubs (50ad5e, bab4ea, pano_03)
    for (const sgn of [-1, 1]) {
      const [px, py] = axPt(sgn * 26.5, 171.0);
      gb.obbBox('BrickRed', px, py, 0.04, 4.05, 10.5, 26.5, axisYaw);
      gb.obbBox('RoofGreen', px, py, 4.05, 4.65, 8.6, 23.5, axisYaw);
      // Signature light-grey vertical concrete ribs along the north face of the flanking planters (clear of stair handrails!)
      for (let ru = -4.2; ru <= 4.2; ru += 1.05) {
        const [fx, fy] = axPt(sgn * 26.5 + ru, 184.45);
        gb.obbBox('Stone', fx, fy, 0.06, 4.05, 0.28, 0.30, axisYaw);
      }
      const [rx, ry] = axPt(sgn * 21.3, 171.0);
      gb.obbBox('DarkPlinth', rx, ry, 4.88, 5.02, 0.10, 26.5, axisYaw);
      gb.obbBox('DarkPlinth', rx, ry, 4.46, 4.54, 0.08, 26.5, axisYaw);
      // Accent shrubs & small trees along both grand staircase terrace planters (pano_03)
      for (const ts of [162, 171, 180]) {
        const [tx, ty] = axPt(sgn * 26.5, ts);
        gb.cylinder('Trunk', tx, ty, 4.55, 6.4, 0.14, 0.10, 6);
        gb.sphere('LeafA', tx, ty, 7.1, 1.35, 1.0, 0.85, 1.0, 0);
      }
    }

    // 2) ELEVATED 2F TEACHING PODIUM PLATFORM (z = 3.80..4.20m) — starts at s = -12.0 (right through South Gate!) to s = 158.0 -> ZERO GAP behind South Gate!
    // Punched with a TRUE rectangular open-air skylight cutout ("天窗"/天井) at u=-10..+10, s=132..148 looking down to the 1F roadway!
    const deckOuter = [axPt(-34.0, -12.0), axPt(34.0, -12.0), axPt(34.0, 158.0), axPt(-34.0, 158.0)];
    const skylightHole = [axPt(-10.0, 132.0), axPt(10.0, 132.0), axPt(10.0, 148.0), axPt(-10.0, 148.0)];
    gb.extrude('Walkway', deckOuter, 3.80, 4.20, { top: true, bottom: true, wall: true, holes: [skylightHole] });

    // Thickened stone + brick skylight well parapet walls around the 2F skylight opening ("天窗") + dark metal top rail (pano_03 — removed awkward 4 protruding blocks!)
    const [pnX, pnY] = axPt(0, 148.45);
    const [psX, psY] = axPt(0, 131.55);
    const [pwX, pwY] = axPt(-10.45, 140.0);
    const [peX, peY] = axPt(10.45, 140.0);
    gb.obbBox('Stone', pnX, pnY, 3.80, 5.05, 21.8, 0.90, axisYaw);
    gb.obbBox('Stone', psX, psY, 3.80, 5.05, 21.8, 0.90, axisYaw);
    gb.obbBox('Stone', pwX, pwY, 3.80, 5.05, 0.90, 17.0, axisYaw);
    gb.obbBox('Stone', peX, peY, 3.80, 5.05, 0.90, 17.0, axisYaw);
    gb.obbBox('DarkPlinth', pnX, pnY, 5.05, 5.22, 21.6, 0.14, axisYaw);
    gb.obbBox('DarkPlinth', psX, psY, 5.05, 5.22, 21.6, 0.14, axisYaw);
    gb.obbBox('DarkPlinth', pwX, pwY, 5.05, 5.22, 0.14, 16.8, axisYaw);
    gb.obbBox('DarkPlinth', peX, peY, 5.05, 5.22, 0.14, 16.8, axisYaw);
    // Clean recessed low granite planter strip along the skylight's north rim
    const [plN_x, plN_y] = axPt(0, 149.45);
    gb.obbBox('Stone', plN_x, plN_y, 4.20, 4.62, 16.0, 1.05, axisYaw);
    gb.obbBox('RoofGreen', plN_x, plN_y, 4.62, 4.92, 15.2, 0.72, axisYaw);

    // 2F Central Green Lawn split into South & North lawn panels by transverse stone path + symmetric dual rows of square tree planters (media_1798533198518)
    const [lwSX, lwSY] = axPt(0, 48.0);
    const [lwNX, lwNY] = axPt(0, 96.0);
    gb.obbBox('Grass', lwSX, lwSY, 4.20, 4.34, 22.0, 36.0, axisYaw);
    gb.obbBox('Grass', lwNX, lwNY, 4.20, 4.34, 22.0, 52.0, axisYaw);
    for (const sgn of [-1, 1]) {
      for (const ts of [34, 50, 66, 82, 98, 114]) {
        // Inner row hugging the central lawn edge + outer row along the walkway
        for (const tu of [13.5, 26.5]) {
          const [tx, ty] = axPt(sgn * tu, ts);
          gb.obbBox('Stone', tx, ty, 4.20, 4.58, 2.4, 2.4, axisYaw);
          gb.obbBox('RoofGreen', tx, ty, 4.58, 4.92, 1.9, 1.9, axisYaw);
          gb.cylinder('Trunk', tx, ty, 4.90, 7.6, 0.16, 0.11, 6);
          gb.sphere(ts % 32 === 0 ? 'LeafB' : 'LeafA', tx, ty, 8.6, 1.65, 1.0, 0.85, 1.0, 0);
        }
      }
    }

    // 3) UNDERNEATH 2F PODIUM (z = 0..3.80m):
    //    (a) Rectangular 1F Underground Parking Garage (s = 8..131, u = -31..+31) stopping cleanly at the south edge of the Skylight ("天窗")!
    //    (b) East-West 1F Campus Roadway (s = 132..149, u = -34..+34) running RIGHT ALONGSIDE the north edge of the parking garage under the Skylight!
    {
      const [pgX, pgY] = axPt(0, 69.5);
      // Dark asphalt parking garage slab (62m x 123m) + perimeter basement walls on E, W, S
      gb.obbBox('Asphalt', pgX, pgY, 0.04, 0.09, 62.0, 123.0, axisYaw);
      const [pwlX, pwlY] = axPt(-31.2, 69.5);
      const [pwrX, pwrY] = axPt(31.2, 69.5);
      const [pwsX, pwsY] = axPt(0, 8.0);
      gb.obbBox('DarkPlinth', pwlX, pwlY, 0.04, 3.80, 0.6, 123.0, axisYaw);
      gb.obbBox('DarkPlinth', pwrX, pwrY, 0.04, 3.80, 0.6, 123.0, axisYaw);
      gb.obbBox('DarkPlinth', pwsX, pwsY, 0.04, 3.80, 62.8, 0.6, axisYaw);
      // North wall of parking garage at s=131 with wide central vehicle entrance portal opening onto the 1F roadway!
      const [pwnLX, pwnLY] = axPt(-20.0, 131.0);
      const [pwnRX, pwnRY] = axPt(20.0, 131.0);
      gb.obbBox('PlasterWarm', pwnLX, pwnLY, 0.04, 3.80, 22.0, 0.55, axisYaw);
      gb.obbBox('PlasterWarm', pwnRX, pwnRY, 0.04, 3.80, 22.0, 0.55, axisYaw);
      // White parking bay lines on both sides + central driving lane + structural piloti columns
      for (let ps = 18; ps <= 122; ps += 6.0) {
        gb.ribbon('PlasterWarm', [axPt(-29, ps), axPt(-12, ps)], 0.14, 0.105);
        gb.ribbon('PlasterWarm', [axPt(12, ps), axPt(29, ps)], 0.14, 0.105);
      }
      for (let s = 22; s <= 126; s += 16) {
        for (const u of [-24, -11, 11, 24]) {
          const [cx, cy] = axPt(u, s);
          gb.obbBox('PlasterWarm', cx, cy, 0.04, 3.80, 0.80, 0.80, axisYaw);
        }
      }
    }
    // East-West 1F Asphalt Roadway hugging the north edge of the parking garage (s=132..149) right under the 2F Skylight ("天窗")!
    const [rwX, rwY] = axPt(0, 140.5);
    gb.obbBox('Asphalt', rwX, rwY, 0.04, 0.09, 68.0, 16.5, axisYaw);
    gb.ribbon('PlasterWarm', [axPt(-32, 140.5), axPt(-7, 140.5)], 0.18, 0.105);
    gb.ribbon('PlasterWarm', [axPt(7, 140.5), axPt(32, 140.5)], 0.18, 0.105);
    // Central square tree planter island at 1F right below the skylight opening (z = 0.09)
    gb.obbBox('Stone', rwX, rwY, 0.08, 0.48, 5.4, 5.4, axisYaw);
    gb.obbBox('Grass', rwX, rwY, 0.48, 0.62, 4.6, 4.6, axisYaw);
    gb.cylinder('Trunk', rwX, rwY, 0.62, 3.6, 0.22, 0.16, 6);
    gb.sphere('LeafA', rwX, rwY, 4.7, 2.3, 1.0, 0.85, 1.0, 0);

    // (4) Motto Wall + 2F Terracotta-Louver Wing + Tall Black Louvered Tower are now built directly on teach_1_spine's true north footprint (u=-49..-32, s=198..228.8),
    //     leaving the space north of teach_1e (u=-78..-49, s=198..215) open with the real 2F Aerial Corridor (空中连廊) connecting Black Tower -> West-Pool Colonnade!

    scene.add(gb.toGroup('教学楼二层平台与大台阶', { layer: '03_landmarks' }));
  }

  // 教学楼 4 层叠合纯白跨院天桥 (2F/3F/4F + 顶层连桥，完全开放式无雨棚，白色混凝土实心栏板 + 深灰顶护栏 + 井字梁底板 + 校训印章)
  // Verified from references/03-教学楼与连廊天桥/ (420c967c, S_L183, A_L566, A_L678) & Google Maps pano_04
  {
    const gb = new GeoBuilder();
    const byId = new Map(campus.buildings.map((b) => [b.id, b]));
    const axisYaw = 0.22;
    const Ux = Math.cos(axisYaw), Uy = Math.sin(axisYaw);   // along teaching wing (ENE)
    const Vx = -Math.sin(axisYaw), Vy = Math.cos(axisYaw);  // across courtyard (NNW)
    const bridgeYaw = axisYaw + Math.PI / 2;                // bridge length runs along V (N<->S)

    // 4 courtyards in Teach 1 (west outer side, uOffset = -14m) + 3 courtyards in Teach 2 (east outer side, uOffset = +16m)
    const skybridgeSpecs = [
      { a: 'teach_1a', b: 'teach_1b', uOff: -14.0, levels: [3.9, 7.8, 11.7, 15.6] },
      { a: 'teach_1b', b: 'teach_1c', uOff: -14.0, levels: [3.9, 7.8, 11.7, 15.6] },
      { a: 'teach_1c', b: 'teach_1d', uOff: -14.0, levels: [3.9, 7.8, 11.7, 15.6] },
      { a: 'teach_1d', b: 'teach_1e', uOff: -14.0, levels: [3.9, 7.8, 11.7, 15.6] },
      { a: 'teach_2a', b: 'teach_2b', uOff: +16.0, levels: [3.9, 7.8, 11.7, 15.6] },
      { a: 'teach_2b', b: 'teach_2c', uOff: +16.0, levels: [3.9, 7.8, 11.7, 15.6] },
      { a: 'teach_2c', b: 'teach_2d', uOff: +16.0, levels: [3.9, 7.8, 11.7, 15.6] },
    ];

    for (const sp of skybridgeSpecs) {
      const ba = byId.get(sp.a), bb = byId.get(sp.b);
      if (!ba || !bb) continue;
      // Project both wing centers along V to get exact clear courtyard span, then embed +1.4m into each brick facade
      const mx = (ba.obb.cx + bb.obb.cx) * 0.5 + Ux * sp.uOff;
      const my = (ba.obb.cy + bb.obb.cy) * 0.5 + Uy * sp.uOff;
      const centerDist = Math.abs((bb.obb.cx - ba.obb.cx) * Vx + (bb.obb.cy - ba.obb.cy) * Vy);
      const clearSpan = centerDist - 0.5 * (ba.obb.d + bb.obb.d);
      const spanLen = Math.max(14.0, clearSpan + 2.8);
      const bridgeW = 3.6;
      const halfW = bridgeW * 0.5;
      const sideOff = halfW - 0.14;

      for (let li = 0; li < sp.levels.length; li++) {
        const lz = sp.levels[li];
        const slabBot = lz - 0.38;
        const parapetTop = lz + 1.08;
        // 1) Deck slab + coffered concrete underside ribs (S_L183)
        gb.obbBox('PlasterWarm', mx, my, slabBot, lz, spanLen, bridgeW, bridgeYaw);
        gb.obbBox('PlasterWarm', mx, my, slabBot - 0.18, slabBot, spanLen - 1.2, 0.24, bridgeYaw);
        for (let r = -spanLen * 0.42; r <= spanLen * 0.42; r += 3.2) {
          gb.obbBox('PlasterWarm', mx + Vx * r, my + Vy * r, slabBot - 0.18, slabBot, 0.24, bridgeW - 0.3, bridgeYaw);
        }
        // 2) Matte white concrete solid parapet walls on both sides + dark charcoal top metal guardrail (+0.30m)
        for (const sgn of [-1, 1]) {
          const sx = mx + Ux * (sgn * sideOff), sy = my + Uy * (sgn * sideOff);
          gb.obbBox('PlasterWarm', sx, sy, slabBot, parapetTop, spanLen, 0.24, bridgeYaw);
          gb.obbBox('DarkPlinth', sx, sy, parapetTop + 0.24, parapetTop + 0.32, spanLen, 0.08, bridgeYaw);
          gb.obbBox('DarkPlinth', sx, sy, parapetTop + 0.10, parapetTop + 0.15, spanLen, 0.05, bridgeYaw);
          for (let p = -spanLen * 0.44; p <= spanLen * 0.44; p += 2.4) {
            gb.obbBox('DarkPlinth', sx + Vx * p, sy + Vy * p, parapetTop, parapetTop + 0.30, 0.07, 0.07, bridgeYaw);
          }
        }
        // 3) Red & blue school-motto seal accents on outer white parapet faces (2F/3F/4F)
        if (li < 3) {
          const faceSgn = sp.uOff < 0 ? -1 : 1;
          const fx = mx + Ux * (faceSgn * (halfW + 0.02)), fy = my + Uy * (faceSgn * (halfW + 0.02));
          gb.obbBox('SealRed', fx - Vx * 4.5, fy - Vy * 4.5, lz + 0.22, lz + 0.86, 1.30, 0.06, bridgeYaw);
          gb.obbBox('CourtBlue', fx + Vx * 2.5, fy + Vy * 2.5, lz + 0.36, lz + 0.74, 4.80, 0.05, bridgeYaw);
        }
      }
    }
    scene.add(gb.toGroup('教学楼高空天桥', { layer: '03_landmarks' }));
  }

  // “I ♥ 珠海华附”现代打卡景墙 — placed on south lakeside palm lawn at (56, -46) facing SE so Library & East Pool sit right behind it (media_1798534065807)
  {
    const gb = new GeoBuilder();
    const wx = 56.0, wy = -46.0, wyaw = 0.90;
    const wc = Math.cos(wyaw), ws = Math.sin(wyaw);
    const pt = (u, v = 0) => [wx + wc * u - ws * v, wy + ws * u + wc * v];
    gb.obbBox('PlasterWarm', ...pt(0), 0.04, 0.42, 10.8, 1.1, wyaw);
    gb.obbBox('PlasterWarm', ...pt(-2.8), 0.42, 3.45, 4.4, 0.36, wyaw);
    gb.obbBox('PlasterWarm', ...pt(2.2), 3.35, 3.85, 6.2, 0.42, wyaw);
    gb.obbBox('PlasterWarm', ...pt(-0.2), 0.42, 3.85, 0.55, 0.42, wyaw);
    gb.obbBox('PlasterWarm', ...pt(5.0), 0.42, 3.85, 0.55, 0.42, wyaw);
    gb.obbBox('PlasterWarm', ...pt(0.65), 0.42, 2.15, 0.42, 0.32, wyaw);
    gb.obbBox('FlagRed', ...pt(1.65), 0.55, 1.95, 1.05, 0.34, wyaw);
    gb.obbBox('CourtBlue', ...pt(2.95), 0.42, 2.15, 1.25, 0.34, wyaw);
    for (let s = 0; s < 6; s++) {
      gb.obbBox('WoodRail', ...pt(3.85 + s * 0.18), 0.42, 3.35, 0.08, 0.22, wyaw);
    }
    gb.cylinder('CourtBlue', ...pt(4.3, -0.22), 2.0, 2.6, 0.42, 0.42, 12);
    scene.add(gb.toGroup('打卡景墙', { layer: '03_landmarks' }));
  }

  // 西北门（黑色铁艺栅栏门 + 右侧白底黑字「西北门」校名墙 + 石球挡车墩，新图 aed7a2）+ 西侧门红褐平顶门卫岗亭（新图 66dd03）
  {
    const gb = new GeoBuilder();
    // 1) 西北门 at (-232, 174, yaw = -0.18) beside dorm_s4/dorm_s6
    const gx = -232.0, gy = 174.0, gyaw = -0.18;
    const gc = Math.cos(gyaw), gs = Math.sin(gyaw);
    const gpt = (u, v = 0) => [gx + gc * u - gs * v, gy + gs * u + gc * v];
    // Black iron gate piers + sliding fence + gold accents
    gb.obbBox('DarkPlinth', ...gpt(-6.0), 0.04, 2.6, 0.9, 0.9, gyaw);
    gb.obbBox('DarkPlinth', ...gpt(6.0), 0.04, 2.6, 0.9, 0.9, gyaw);
    gb.obbBox('DarkPlinth', ...gpt(0), 0.25, 0.36, 11.4, 0.14, gyaw);
    gb.obbBox('DarkPlinth', ...gpt(0), 2.05, 2.18, 11.4, 0.14, gyaw);
    for (let u = -5.0; u <= 5.0; u += 1.0) {
      gb.obbBox('DarkPlinth', ...gpt(u), 0.25, 2.15, 0.08, 0.10, gyaw);
      gb.obbBox('Gold', ...gpt(u), 1.05, 1.32, 0.18, 0.12, gyaw);
    }
    // White campus name wall on right of NW gate ("华中师范大学珠海附属中学（西北门）") + trimmed hedge
    gb.obbBox('PlasterWarm', ...gpt(13.5), 0.04, 2.85, 12.6, 0.65, gyaw);
    gb.obbBox('DarkPlinth', ...gpt(13.5, 0.38), 1.25, 2.15, 9.4, 0.08, gyaw);
    gb.obbBox('RoofGreen', ...gpt(24.5), 0.04, 1.35, 9.0, 1.2, gyaw);
    // Stone bollard spheres along sidewalk edge
    for (let u = -10; u <= 22; u += 3.2) {
      gb.sphere('Stone', ...gpt(u, 2.4), 0.42, 0.36, 1, 1, 1, 0);
    }

    // 2) 红褐色平顶侧门门卫岗亭 at (-186, -124, yaw = 0.22) (new photo 66dd03)
    const sx = -186.0, sy = -124.0, syaw = 0.22;
    const sc = Math.cos(syaw), ss = Math.sin(syaw);
    const spt = (u, v = 0) => [sx + sc * u - ss * v, sy + ss * u + sc * v];
    gb.obbBox('BrickRed', ...spt(0), 0.04, 3.65, 7.2, 4.4, syaw);
    gb.obbBox('Glass', ...spt(-0.8, 2.24), 0.75, 2.85, 4.2, 0.16, syaw);
    for (let lu = 1.6; lu <= 3.3; lu += 0.34) {
      gb.obbBox('TerracottaLouver', ...spt(lu, 2.26), 0.40, 3.35, 0.10, 0.22, syaw);
    }
    // Boom barrier gate arm + striped curb
    gb.obbBox('DarkPlinth', ...spt(-4.6, 0.5), 0.04, 1.15, 0.45, 0.45, syaw);
    gb.obbBox('FlagRed', ...spt(-8.2, 0.5), 0.88, 1.00, 6.8, 0.10, syaw);
    scene.add(gb.toGroup('西北门与侧门岗亭', { layer: '03_landmarks' }));
  }
}

function buildTreesAndLamps(scene, campus) {
  const rng = mulberry32(20260405);
  const treeGB = new GeoBuilder();
  const lampGB = new GeoBuilder();

  const bldRings = campus.buildings.map((b) => polyInset(b.polygon, -1.8));
  const waterRings = campus.waters.map((w) => polyInset(w.polygon, -2.5));
  const trackRing = campus.areas.track[0] ? polyInset(campus.areas.track[0].polygon, -4.0) : null;
  const boundary = campus.boundary?.polygon || null;

  function isBlocked(x, y, checkRoads = true) {
    if (boundary && !pointInPolygon([x, y], boundary)) return true;
    if (trackRing && pointInPolygon([x, y], trackRing)) return true;
    for (const r of bldRings) if (pointInPolygon([x, y], r)) return true;
    for (const w of waterRings) if (pointInPolygon([x, y], w)) return true;
    if (x>78 && x<141 && y>11 && y<60) return true;
    if (x>192 && x<207 && y>-6 && y<17) return true;
    // Keep basketball / tennis courts clear
    if (x > -249 && x < -176 && y > 24 && y < 58) return true;
    if (x > -226 && x < -184 && y > -83 && y < -52) return true;
    // Keep gate plaza, library hollow ring/plaza, teaching 2F podium/stairs/octagram plaza, rear 2F terrace & West Colonnade clear of random trees
    if (x > -10 && x < 62 && y > -312 && y < -262) return true;
    if (x > -96 && x < -6 && y > -30 && y < 22) return true;
    if (Math.hypot(x - (-51.5), y - 37.5) < 40.5) return true;
    // Block trees from clipping into West-Pool Colonnade, Performing Arts links, & open West Entrance Plaza
    if (x > -182 && x < -96 && y > -96 && y < 56) {
      if (pointToSegDist(x, y, -98.5, -94.0, -117.3, -7.9) < 6.5) return true;
      if (pointToSegDist(x, y, -117.3, -7.9, -178.0, -21.5) < 6.2) return true;
      if (pointToSegDist(x, y, -116.0, 46.0, -176.0, 32.5) < 6.2) return true;
      if (x > -178 && x < -112 && y > -16 && y < 14) return true;
    }
    // Teaching Axis local coords (u, s) for podium + grand stairs + octagram plaza
    {
      const dx = x - 16.8, dy = y - (-271.5);
      const u = dx * 0.976 + dy * 0.218;
      const s = -dx * 0.218 + dy * 0.976;
      if (Math.abs(u) < 35 && s > 10 && s < 236) return true;
    }
    // Keep trees clear of the rebuilt OSM corridor_main deck (while letting east/south lawn grow naturally)
    if (checkRoads) {
      for (const rd of campus.roads) {
        const minW = rd.highway === 'primary' ? 8.5 : rd.highway === 'footway' ? 2.4 : 4.2;
        for (let i = 0; i < rd.points.length - 1; i++) {
          const [x1, y1] = rd.points[i], [x2, y2] = rd.points[i + 1];
          if (pointToSegDist(x, y, x1, y1, x2, y2) < minW) return true;
        }
      }
    }
    return false;
  }

  // Helper: terrain elevation at (x, y) matching South Highland (z=4.20m) & gentle outer slope (4.20->0.0m)
  function groundZAt(x, y) {
    const dx = x - 16.8, dy = y - (-271.5);
    const u = dx * 0.976 + dy * 0.218;
    const s = -dx * 0.218 + dy * 0.976;
    if (s <= 14.0) return 4.20;
    if (Math.abs(u) > 34.0 && s > 14.0 && s <= 84.0) return 4.20 * ((84.0 - s) / 70.0);
    return 0.0;
  }

  function addTree(x, y, blossom = false) {
    const z0 = groundZAt(x, y);
    const h = 5.0 + rng() * 3.8;
    const tr = 0.22 + rng() * 0.12;
    const cr = 2.0 + rng() * 1.4;
    treeGB.cylinder('Trunk', x, y, z0, z0 + h * 0.48, tr, tr * 0.72, 6);
    const leafMat = blossom ? 'Blossom' : rng() < 0.5 ? 'LeafA' : 'LeafB';
    treeGB.sphere(leafMat, x, y, z0 + h * 0.68, cr, 1.0, 0.78 + rng() * 0.25, 1.0, 0);
    treeGB.sphere(blossom ? 'Blossom' : (leafMat === 'LeafA' ? 'LeafB' : 'LeafA'),
      x + (rng() - 0.5) * cr * 0.6, y + (rng() - 0.5) * cr * 0.6, z0 + h * 0.90, cr * 0.68, 1.0, 0.72, 1.0, 0);
  }

  function addPalmTree(x, y) {
    const z0 = groundZAt(x, y);
    const h = 5.8 + rng() * 2.4;
    // Tapered ringed grey-brown trunk + green crownshaft neck (img_006, img_098)
    treeGB.cylinder('PalmTrunk', x, y, z0, z0 + h * 0.84, 0.26, 0.16, 6);
    treeGB.cylinder('PalmLeaf', x, y, z0 + h * 0.84, z0 + h, 0.17, 0.19, 6);
    // 7 radial arched low-poly palm fronds
    const fronds = 7;
    const baseYaw = rng() * Math.PI * 2;
    for (let i = 0; i < fronds; i++) {
      const a = baseYaw + (i / fronds) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      const r1 = 1.45, r2 = 2.95;
      treeGB.tiltedRect('PalmLeaf', x + ca * (r1 * 0.55), y + sa * (r1 * 0.55), z0 + h + 0.35, 1.65, 0.58, a, 0.18, 0);
      treeGB.tiltedRect('PalmLeaf', x + ca * (r1 + (r2 - r1) * 0.5), y + sa * (r1 + (r2 - r1) * 0.5), z0 + h - 0.12, 1.55, 0.44, a, -0.42, 0);
    }
  }

  const placedTrees = [];
  const tryPlaceTree = (x, y, blossom = false, palm = false) => {
    if (isBlocked(x, y, true)) return false;
    for (const [px, py] of placedTrees) if (Math.hypot(px - x, py - y) < 6.4) return false;
    if (palm) addPalmTree(x, y);
    else addTree(x, y, blossom);
    placedTrees.push([x, y]);
    return true;
  };

  // Ring palm trees & occasional blossoms around lake & library ponds (img_006, img_048)
  for (const w of campus.waters) {
    const r = polyInset(w.polygon, -4.5);
    for (let i = 0; i < r.length; i += Math.max(1, Math.floor(r.length / 22))) {
      const isPalm = rng() < 0.72;
      tryPlaceTree(r[i][0], r[i][1], !isPalm && rng() < 0.28, isPalm);
    }
  }
  // Palm accents around library & south gate plazas (img_098)
  for (const [px, py] of [
    [-82, -16], [-66, -18], [-34, -18], [-18, -16],
    [-86, 12], [-14, 12], [-4, -270], [54, -270],
  ]) {
    tryPlaceTree(px, py, false, true);
  }

  // Fill courtyards and avenues up to ~230 trees
  let attempts = 0;
  while (placedTrees.length < 230 && attempts < 5500) {
    attempts++;
    const x = -340 + rng() * 680;
    const y = -305 + rng() * 490;
    const nearTeach = (x > -130 && x < 100 && y > -265 && y < -90);
    tryPlaceTree(x, y, nearTeach && rng() < 0.16, rng() < 0.12);
  }

  scene.add(treeGB.toGroup('校园树木', { layer: '08_trees', count: placedTrees.length }));

  // Street lamps (~68) with real-world dark-grey pole + inverted frustum lantern + flat cap (img_007, img_098)
  const lamps = [];
  const addLampMesh = (x, y, z0, h) => {
    lampGB.cylinder('DarkPlinth', x, y, z0, z0 + h - 0.32, 0.08, 0.06, 6);
    lampGB.cylinder('Lamp', x, y, z0 + h - 0.34, z0 + h - 0.02, 0.13, 0.22, 8);
    lampGB.cylinder('DarkPlinth', x, y, z0 + h - 0.02, z0 + h + 0.09, 0.28, 0.08, 8);
  };
  const tryPlaceLamp = (x, y) => {
    if (lamps.length >= 68) return;
    if (boundary && !pointInPolygon([x, y], boundary)) return;
    if (trackRing && pointInPolygon([x, y], trackRing)) return;
    for (const r of bldRings) if (pointInPolygon([x, y], r)) return;
    for (const w of waterRings) if (pointInPolygon([x, y], w)) return;
    for (const [lx, ly] of lamps) if (Math.hypot(lx - x, ly - y) < 22) return;
    const z0 = groundZAt(x, y);
    addLampMesh(x, y, z0, 4.1);
    lamps.push([+x.toFixed(2), +y.toFixed(2), +(z0 + 4.0).toFixed(2), 2]);
  };

  for (const rd of campus.roads) {
    if (rd.highway === 'primary') continue;
    for (let i = 0; i < rd.points.length - 1; i++) {
      const [x0, y0] = rd.points[i], [x1, y1] = rd.points[i + 1];
      const len = Math.hypot(x1 - x0, y1 - y0);
      if (len < 16) continue;
      const steps = Math.max(1, Math.floor(len / 28));
      const nx = -(y1 - y0) / len, ny = (x1 - x0) / len;
      for (let k = 0; k < steps; k++) {
        const t = (k + 0.5) / steps;
        tryPlaceLamp(x0 + (x1 - x0) * t + nx * 3.2, y0 + (y1 - y0) * t + ny * 3.2);
      }
    }
  }
  // Key plaza & bridge lamps
  const plazaSpots = [
    [10, -296], [40, -296], [10, -264], [40, -264],
    [-68, -16], [-36, -16], [-52, 22], [-78, 130], [-46, 130],
    [-212, -56], [-194, -56], [96, -96], [156, -54], [242, -50],
  ];
  for (const [px, py] of plazaSpots) tryPlaceLamp(px, py);

  // Bridge edge courtyard lamps mounted on the outer railing corners of 东西区连桥 (z0 = -1.10m, h = 3.2m) — NEVER blocking center deck!
  for (const [bx, by] of [[168.5, -43.7], [154.0, -47.6], [148.0, -59.8], [134.8, -59.9], [128.6, -73.0], [119.5, -72.6]]) {
    addLampMesh(bx, by, -1.10, 3.2);
    lamps.push([bx, by, 2.05, 3]);
  }

  scene.add(lampGB.toGroup('校园路灯', { layer: '03_furniture', count: lamps.length }));

  return { treeCount: placedTrees.length, lamps };
}

// ---------- Synchronized Runtime JSON Generators ----------

function buildSiteJson(campus) {
  const ways = {};
  if (campus.boundary) {
    ways['boundary'] = {
      osm: campus.boundary.osmId,
      tags: { amenity: 'school', name: campus.boundary.name },
      points: campus.boundary.polygon,
    };
  }
  campus.buildings.forEach((b, i) => {
    ways[`b_${i}`] = {
      osm: b.osmId || b.id,
      tags: { building: 'yes', name: b.name },
      points: b.polygon,
    };
  });
  campus.roads.forEach((r, i) => {
    ways[`r_${i}`] = {
      osm: r.osmId,
      tags: { highway: r.highway, ...(r.name ? { name: r.name } : {}) },
      points: r.points,
    };
  });
  campus.waters.forEach((w, i) => {
    ways[`w_${i}`] = {
      osm: w.osmId,
      tags: { natural: 'water', name: w.name },
      points: w.polygon,
    };
  });
  return {
    attribution: '© OpenStreetMap contributors · ODbL 1.0 · ZHHF planv2',
    snapshot: campus.generatedAt,
    ways,
  };
}

function buildGroundJson(campus) {
  const X = -440, Y = -340, W = 800, H = 580, STEP = 1.0;
  const grid = new Uint16Array(W * H);
  const trackPoly = campus.areas.track[0]?.polygon || null;
  const bridge = campus.buildings.find((b) => b.id === 'east_west_bridge');
  const bridgePoly = bridge?.polygon || null;
  const waterPolys = campus.waters.map((w) => w.polygon);

  const trackVal = (1 << 8) | Math.round(4.22 * 20); // 340
  const bridgeVal = (1 << 8) | 0; // 256 (walkable low-deck bridge)

  // Default flat ground = 256 (1<<8 | 0)
  grid.fill(256);

  function fillPoly(poly, val, pad = 0) {
    if (!poly) return;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const [x, y] of poly) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    const i0 = Math.max(0, Math.floor((minX - pad - X) / STEP));
    const i1 = Math.min(W - 1, Math.ceil((maxX + pad - X) / STEP));
    const j0 = Math.max(0, Math.floor((minY - pad - Y) / STEP));
    const j1 = Math.min(H - 1, Math.ceil((maxY + pad - Y) / STEP));
    for (let j = j0; j <= j1; j++) {
      const wy = Y + j * STEP;
      for (let i = i0; i <= i1; i++) {
        const wx = X + i * STEP;
        if (pointInPolygon([wx, wy], poly)) grid[j * W + i] = val;
      }
    }
  }

  // Water bodies are non-walkable (0)
  for (const wp of waterPolys) fillPoly(wp, 0);
  // Single-line zig-zag east_west_bridge walkable deck corridor (matches rebuilt bridge centerline!)
  {
    const bPts = [[178, -44], [170.5, -45.5], [152.5, -49.5], [149.8, -58.2], [133.0, -61.8], [130.4, -71.5], [118.2, -74.5], [111, -76.5]];
    for (let j = 0; j < H; j++) {
      const wy = Y + j * STEP;
      if (wy < -84 || wy > -38) continue;
      for (let i = 0; i < W; i++) {
        const wx = X + i * STEP;
        if (wx < 106 || wx > 184) continue;
        for (let k = 0; k < bPts.length - 1; k++) {
          if (pointToSegDist(wx, wy, bPts[k][0], bPts[k][1], bPts[k + 1][0], bPts[k + 1][1]) <= 2.4) {
            grid[j * W + i] = bridgeVal;
            break;
          }
        }
      }
    }
  }
  // Elevated east track at z=4.22m
  if (trackPoly) fillPoly(trackPoly, trackVal);

  // Smooth walkable ramp cells for east_track west edge (x = 160..191, y = 70..78)
  for (let i = 160 - X; i <= 191 - X; i++) {
    const t = (i - (160 - X)) / 31;
    const val = (1 << 8) | Math.round(t * 4.22 * 20);
    for (let j = 70 - Y; j <= 78 - Y; j++) {
      if (i >= 0 && i < W && j >= 0 && j < H) grid[j * W + i] = val;
    }
  }

  // South Highland Terrain (s <= 14: ENTIRE south edge & Zhufeng Ave flush at z = 4.20m!)
  // + Outer gentle slope (|u| > 34, s = 14..84: z = 4.20 -> 0.0m)
  // + Teaching 2F Podium (|u| <= 34, s = 14..158: z = 4.20m, with Skylight cutout at z = 0!)
  // + N->S Grand Staircase (|u| <= 21, s = 158..184: z = 0.0 -> 4.20m)
  {
    const podiumVal = (1 << 8) | Math.round(4.20 * 20);
    for (let j = 0; j < H; j++) {
      const wy = Y + j * STEP;
      if (wy > -70) continue;
      for (let i = 0; i < W; i++) {
        const wx = X + i * STEP;
        const dx = wx - 16.8, dy = wy - (-271.5);
        const u = dx * 0.976 + dy * 0.218;
        const s = -dx * 0.218 + dy * 0.976;
        if (s <= 14.0) {
          grid[j * W + i] = podiumVal; // Entire South Highland & South Gate FLUSH at 4.20m!
        } else if (Math.abs(u) <= 34.0 && s <= 158.0) {
          if (Math.abs(u) <= 10.2 && s >= 131.8 && s <= 148.2) continue; // Skylight cutout -> 1F z=0!
          grid[j * W + i] = podiumVal;
        } else if (Math.abs(u) <= 21.0 && s > 158.0 && s <= 184.0) {
          const t = (184.0 - s) / 26.0; // North s=184 is z=0, South s=158 is z=4.20m
          grid[j * W + i] = (1 << 8) | Math.round(t * 4.20 * 20);
        } else if (Math.abs(u) > 34.0 && s > 14.0 && s <= 84.0) {
          const t = (84.0 - s) / 70.0; // Gentle natural hillside slope 4.20m -> 0.0m!
          grid[j * W + i] = (1 << 8) | Math.round(t * 4.20 * 20);
        }
      }
    }
  }

  // Mirror the two flights, level landing and track entrance in the routing grid.
  for (let y=0;y<=15;y++) {
    const t = Math.min(1,y/5.8) + Math.max(0,Math.min(1,(y-7.8)/5.8));
    for (let x=196;x<=203;x++) grid[(y-Y)*W+x-X] = 256 + Math.round((.14+2.03*t)*20);
  }

  // RLE encode
  const runs = [];
  let cur = grid[0], count = 1;
  for (let i = 1; i < grid.length; i++) {
    if (grid[i] === cur) count++;
    else {
      runs.push(count, cur);
      cur = grid[i];
      count = 1;
    }
  }
  runs.push(count, cur);

  const places = [
    ['南门校门', 23, -306],
    ['图书馆广场', -52, -26],
    ['教学楼1区', -28, -72],
    ['教学楼2区', 46, -172],
    ['演艺中心', -206, -64],
    ['东操场', 254, 74],
    ['体育馆', 256, -38],
    ['食堂广场', -62, 130],
    ['学生宿舍区', -130, 108],
    ['东西区连桥', 142, -60],
    ['中心湖畔', 98, -96],
  ];

  return { x: X, y: Y, w: W, h: H, step: STEP, runs, places };
}

function buildCampusSpec(campus) {
  const outdoor = [
    { id: 'gate',    label: '南门校门',   spawnHeight: 4.22, look: [15.45, -271, 10.5],  target: { place: '图书馆广场' } },
    { id: 'library', label: '图书馆广场', look: [-50, 38, 6.2],    target: { place: '食堂广场' } },
    { id: 'teach1',  label: '教学楼1区',  look: [-16, -124, 6.2],  target: { place: '图书馆广场' } },
    { id: 'teach2',  label: '教学楼2区',  look: [74, -148, 5.5],   target: { place: '中心湖畔' } },
    { id: 'arts',    label: '演艺中心',   look: [-215, -15, 6.2],  target: { place: '图书馆广场' } },
    { id: 'track',   label: '东操场',     look: [200, 92, 6.8],    target: { place: '体育馆' } },
    { id: 'gym',     label: '体育馆',     look: [258, -88, 6.2],   target: { place: '东操场' } },
    { id: 'canteen', label: '食堂广场',   look: [-108, 130, 4.2],  target: { place: '图书馆广场' } },
    { id: 'dorm',    label: '学生宿舍区', look: [-182, 118, 7.5],  target: { place: '食堂广场' } },
    { id: 'bridge',  label: '东西区连桥', spawnHeight: -1.10, look: [133, -61.8, 0.25],    target: { place: '中心湖畔' } },
    { id: 'lake',    label: '中心湖畔',   look: [138, -50, 3.2],   target: { place: '东西区连桥' } },
  ];

  const buildings = campus.buildings.map((b) => ({
    id: b.id,
    name: b.name,
    zone: b.zone,
    category: b.category,
    floors: b.floors,
    floorHeight: b.floorHeight,
    baseHeight: b.baseHeight,
    center: [b.obb.cx, b.obb.cy],
    size: [b.obb.w, b.obb.d],
    yaw: b.obb.yaw,
  }));

  return {
    version: 1,
    id: 'zhhf-planv2',
    geometry: 'campus.glb',
    killY: -6,
    defaultSpawn: 'gate',
    quick: ['gate', 'library', 'teach1', 'teach2', 'arts', 'track', 'gym', 'canteen', 'dorm', 'bridge'],
    outdoor,
    stairs: {},
    rooms: [],
    football: {
      cx: 254,
      cz: -74,
      floor: 4.24,
      width: 29,
      length: 47,
      practice: [[254, -74], [242, -52], [266, -96]],
    },
    buildings,
  };
}

function buildLabelsJson(campus) {
  const majorIds = new Set([
    'main_gate', 'performing_arts', 'gymnasium', 'library_east',
    'canteen_1', 'canteen_2', 'staff_canteen', 'east_west_bridge',
    'teach_1c', 'teach_2b', 'dorm_s3', 'staff_dorm_b',
  ]);
  const labels = campus.buildings
    .filter((b) => b.category !== 'corridor')
    .map((b) => ({
      name: b.name,
      x: b.centroid[0],
      y: b.centroid[1],
      z: +(b.baseHeight + b.floors * b.floorHeight + 3.0).toFixed(2),
      view: majorIds.has(b.id) ? 0 : 1,
      scene: null,
    }));
  labels.push({ name: '东操场', x: 254, y: 74, z: 9.5, view: 0, scene: null });
  for (const w of campus.waters) {
    labels.push({ name: w.name, x: w.centroid[0], y: w.centroid[1], z: 2.2, view: 0, scene: null });
  }
  return labels;
}

function buildNightJson(lamps) {
  const accent = [
    // South gate warm uplights
    [25, -286, 4.0, 14, 10, 0.42, 0, 1.8],
    [10, -286, 3.0, 10, 8, 0.34, 1, 1.2],
    [40, -286, 3.0, 10, 8, 0.34, 1, 1.2],
    // Library plaza & sculpture accent
    [-52, 8, 3.5, 12, 8, 0.38, 1, 1.4],
    [-43, 39, 7.0, 16, 12, 0.28, 2, 1.5],
    // Performing arts center accent
    [-215, -48, 5.0, 14, 10, 0.36, 0, 1.6],
    // East track floodlights
    [212, 34, 16, 26, 18, 0.45, 2, 2.2],
    [296, 114, 16, 26, 18, 0.45, 2, 2.2],
  ];
  const markers = [
    [25, -304], [25, -290], [-52, -4], [-52, 8], [-62, 130], [146, -62], [98, -96],
  ];
  return { state: {}, lamps, accent, markers };
}

// ---------- Main Compiler ----------

function main() {
  const t0 = Date.now();
  const campus = JSON.parse(fs.readFileSync(CAMPUS_JSON, 'utf8'));
  const landmarksCfg = fs.existsSync(LANDMARKS_JSON)
    ? JSON.parse(fs.readFileSync(LANDMARKS_JSON, 'utf8'))
    : { version: 1, landmarks: [] };

  const rng = mulberry32(133742);
  const scene = new THREE.Scene();
  scene.name = 'ZHHF_Campus';

  // 1. Ground, roads, courts
  buildGroundAndRoads(scene, campus);

  // 2. Water bodies
  const waterStats = buildWaterBodies(scene, campus);

  // 3. Elevated east track
  if (campus.areas.track[0]) {
    buildEastTrack(scene, campus.areas.track[0]);
  }

  // 4. All 31 buildings
  for (const b of campus.buildings) {
    const gb = new GeoBuilder();
    if (b.id === 'main_gate') buildMainGate(gb, b);
    else if (b.id === 'performing_arts') buildPerformingArts(gb, b);
    else if (b.id === 'gymnasium') buildGymnasium(gb, b);
    else if (b.category === 'library') buildLibraryWing(gb, b);
    else if (b.category === 'teaching') buildTeachingBuilding(gb, b, rng);
    else if (b.category === 'dorm') buildDormBuilding(gb, b, rng);
    else if (b.category === 'dining') buildDiningBuilding(gb, b);
    else if (b.category === 'corridor' || b.category === 'bridge') buildCorridorOrBridge(gb, b);
    else buildTeachingBuilding(gb, b, rng);

    scene.add(gb.toGroup(b.name, {
      name: b.name,
      wing: b.name,
      id: b.id,
      zone: b.zone,
      category: b.category,
      levels: b.floors,
      floorHeight: b.floorHeight,
      baseHeight: b.baseHeight,
      osm: b.osmId || '',
      evidence: b.evidence || '',
      notes: b.notes || '',
      layer: '01_buildings',
    }));
  }

  // (Removed non-existent 教学区高架连桥 — verified absent on Google Maps 360 drone panorama)

  // 5. Landmarks, trees & lamps
  buildLandmarks(scene, landmarksCfg, campus);
  const { treeCount, lamps } = buildTreesAndLamps(scene, campus);

  // 6. Export campus.glb & campus.glb.gz
  const glbBuf = writeGlb(scene, OUT_GLB);
  const gzBuf = zlib.gzipSync(glbBuf, { level: 9 });
  fs.writeFileSync(OUT_GLB_GZ, gzBuf);

  // 7. Write synchronized runtime JSON files
  const writeJson = (p, data) => {
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, JSON.stringify(data), 'utf8');
  };
  writeJson(path.join(SRC_DIR, 'site.json'), buildSiteJson(campus));
  const groundData = buildGroundJson(campus);
  writeJson(path.join(SRC_DIR, 'ground.json'), groundData);
  writeJson(path.join(SRC_DIR, 'campus-spec.json'), buildCampusSpec(campus));
  writeJson(path.join(SRC_DIR, 'labels.json'), buildLabelsJson(campus));
  writeJson(path.join(SRC_DIR, 'night.json'), buildNightJson(lamps));
  writeJson(path.join(SRC_DIR, 'rooms.json'), []);
  writeJson(path.join(SRC_DIR, 'scenes.json'), []);
  writeJson(path.join(SRC_DIR, 'routes.json'), {
    gym_runs: [], walkways: [], cores: [], washes: [], aisles: [],
    lanes: {}, entrances: {}, palmStair: [], westApproach: [], towers: {},
  });
  writeJson(path.join(ROOT, 'assets', 'tabby', 'cat_routes.json'), {});

  // Stats
  let triCount = 0;
  let meshCount = 0;
  scene.traverse((o) => {
    if (o.isMesh && o.geometry?.index) {
      triCount += o.geometry.index.count / 3;
      meshCount++;
    }
  });
  const rleSum = groundData.runs.reduce((s, v, i) => (i % 2 === 0 ? s + v : s), 0);

  console.log(`[build-glb] OK in ${Date.now() - t0} ms`);
  console.log(`  output/campus.glb: ${(glbBuf.length / 1024 / 1024).toFixed(2)} MB (${glbBuf.length} bytes)`);
  console.log(`  output/campus.glb.gz: ${(gzBuf.length / 1024 / 1024).toFixed(2)} MB`);
  console.log(`  meshes: ${meshCount}, triangles: ${triCount}, topNodes: ${scene.children.length}`);
  console.log(`  trees: ${treeCount}, lamps: ${lamps.length}`);
  console.log(`  ground RLE sum: ${rleSum} (expected ${groundData.w * groundData.h})`);
  console.log(`  water sites:`);
  for (const w of waterStats) {
    console.log(`    - ${w.name} (osm=${w.osmId}): height=${w.height}m, area=${w.area}m², centroid=[${w.centroid}]`);
  }
}

main();
