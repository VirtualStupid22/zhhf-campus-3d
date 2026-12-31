import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const THREE = require('../work/node_modules/three');

const COMPONENT_FLOAT = 5126;
const COMPONENT_UINT = 5125;
const COMPONENT_USHORT = 5123;
const COMPONENT_UBYTE = 5121;
const TARGET_ARRAY = 34962;
const TARGET_ELEMENT = 34963;

function align4(n) {
  return (n + 3) & ~3;
}

function bufferFromTypedArray(arr) {
  return Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength);
}

function checkFinite(typed, label) {
  for (let i = 0; i < typed.length; i++) {
    if (!Number.isFinite(typed[i])) {
      throw new Error(`Non-finite vertex value in ${label} at index ${i}: ${typed[i]}`);
    }
  }
}

function minMaxVec3(arr) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < arr.length; i += 3) {
    const x = arr[i], y = arr[i + 1], z = arr[i + 2];
    if (x < min[0]) min[0] = x;
    if (y < min[1]) min[1] = y;
    if (z < min[2]) min[2] = z;
    if (x > max[0]) max[0] = x;
    if (y > max[1]) max[1] = y;
    if (z > max[2]) max[2] = z;
  }
  return { min, max };
}

function hasNonIdentityTRS(obj) {
  const p = obj.position, q = obj.quaternion, s = obj.scale;
  return (
    Math.abs(p.x) > 1e-6 || Math.abs(p.y) > 1e-6 || Math.abs(p.z) > 1e-6 ||
    Math.abs(q.x) > 1e-6 || Math.abs(q.y) > 1e-6 || Math.abs(q.z) > 1e-6 || Math.abs(q.w - 1) > 1e-6 ||
    Math.abs(s.x - 1) > 1e-6 || Math.abs(s.y - 1) > 1e-6 || Math.abs(s.z - 1) > 1e-6
  );
}

function sanitizeExtras(ud) {
  if (!ud || typeof ud !== 'object') return undefined;
  const out = {};
  let count = 0;
  for (const [k, v] of Object.entries(ud)) {
    if (v === undefined || typeof v === 'function') continue;
    try {
      out[k] = JSON.parse(JSON.stringify(v));
      count++;
    } catch {
      // ignore non-serializable
    }
  }
  return count ? out : undefined;
}

/**
 * Pure-Node binary glTF 2.0 (.glb) serializer for a THREE.Scene.
 * Guarantees indexed BufferGeometry with POSITION (min/max), NORMAL, and UV on every mesh.
 */
export function exportSceneToGlb(scene) {
  scene.updateMatrixWorld(true);

  const chunks = [];
  let binByteLen = 0;

  const bufferViews = [];
  const accessors = [];
  const materials = [];
  const matMap = new Map();
  const meshes = [];
  const nodes = [];

  function pushBin(buf, target) {
    const pad = align4(binByteLen) - binByteLen;
    if (pad > 0) {
      chunks.push(Buffer.alloc(pad, 0));
      binByteLen += pad;
    }
    const byteOffset = binByteLen;
    chunks.push(buf);
    binByteLen += buf.byteLength;
    const bv = { buffer: 0, byteOffset, byteLength: buf.byteLength };
    if (target) bv.target = target;
    bufferViews.push(bv);
    return bufferViews.length - 1;
  }

  function addAccessor(typed, componentType, type, count, target, minMax = null) {
    const bvIdx = pushBin(bufferFromTypedArray(typed), target);
    const acc = { bufferView: bvIdx, componentType, count, type };
    if (minMax) {
      acc.min = minMax.min;
      acc.max = minMax.max;
    }
    accessors.push(acc);
    return accessors.length - 1;
  }

  function getMaterialIndex(mat) {
    if (matMap.has(mat)) return matMap.get(mat);
    const col = mat.color ? mat.color : new THREE.Color(0xcccccc);
    const alpha = mat.transparent ? (mat.opacity ?? 1) : 1;
    const gltfMat = {
      name: mat.name || `Material_${materials.length}`,
      pbrMetallicRoughness: {
        baseColorFactor: [+col.r.toFixed(5), +col.g.toFixed(5), +col.b.toFixed(5), +alpha.toFixed(4)],
        roughnessFactor: +(mat.roughness ?? 0.85).toFixed(4),
        metallicFactor: +(mat.metalness ?? 0.0).toFixed(4),
      },
      doubleSided: mat.side === THREE.DoubleSide || mat.side === undefined ? true : false,
    };
    if (mat.transparent) {
      gltfMat.alphaMode = 'BLEND';
    }
    const extras = sanitizeExtras(mat.userData);
    if (extras) gltfMat.extras = extras;

    const idx = materials.length;
    materials.push(gltfMat);
    matMap.set(mat, idx);
    return idx;
  }

  function exportMeshGeometry(mesh) {
    const geo = mesh.geometry;
    const posAttr = geo.getAttribute('position');
    if (!posAttr || posAttr.count === 0) return null;

    if (!geo.getAttribute('normal')) geo.computeVertexNormals();
    const normAttr = geo.getAttribute('normal');
    const uvAttr = geo.getAttribute('uv');

    const vCount = posAttr.count;
    const posArr = new Float32Array(vCount * 3);
    const normArr = new Float32Array(vCount * 3);
    const uvArr = new Float32Array(vCount * 2);

    for (let i = 0; i < vCount; i++) {
      posArr[i * 3] = posAttr.getX(i);
      posArr[i * 3 + 1] = posAttr.getY(i);
      posArr[i * 3 + 2] = posAttr.getZ(i);
      normArr[i * 3] = normAttr.getX(i);
      normArr[i * 3 + 1] = normAttr.getY(i);
      normArr[i * 3 + 2] = normAttr.getZ(i);
      if (uvAttr) {
        uvArr[i * 2] = uvAttr.getX(i);
        uvArr[i * 2 + 1] = uvAttr.getY(i);
      }
    }

    checkFinite(posArr, `${mesh.name || 'mesh'}.position`);
    checkFinite(normArr, `${mesh.name || 'mesh'}.normal`);

    let idxArr;
    let idxComp;
    if (geo.index) {
      const src = geo.index.array;
      if (vCount <= 65535) {
        idxArr = src instanceof Uint16Array ? src : Uint16Array.from(src);
        idxComp = COMPONENT_USHORT;
      } else {
        idxArr = src instanceof Uint32Array ? src : Uint32Array.from(src);
        idxComp = COMPONENT_UINT;
      }
    } else {
      if (vCount <= 65535) {
        idxArr = new Uint16Array(vCount);
        idxComp = COMPONENT_USHORT;
      } else {
        idxArr = new Uint32Array(vCount);
        idxComp = COMPONENT_UINT;
      }
      for (let i = 0; i < vCount; i++) idxArr[i] = i;
    }

    const posAcc = addAccessor(posArr, COMPONENT_FLOAT, 'VEC3', vCount, TARGET_ARRAY, minMaxVec3(posArr));
    const normAcc = addAccessor(normArr, COMPONENT_FLOAT, 'VEC3', vCount, TARGET_ARRAY);
    const uvAcc = addAccessor(uvArr, COMPONENT_FLOAT, 'VEC2', vCount, TARGET_ARRAY);
    const idxAcc = addAccessor(idxArr, idxComp, 'SCALAR', idxArr.length, TARGET_ELEMENT);

    const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    const matIdx = getMaterialIndex(mat);

    const gltfMesh = {
      name: mesh.name || `Mesh_${meshes.length}`,
      primitives: [
        {
          attributes: { POSITION: posAcc, NORMAL: normAcc, TEXCOORD_0: uvAcc },
          indices: idxAcc,
          material: matIdx,
          mode: 4, // TRIANGLES
        },
      ],
    };
    const meshIdx = meshes.length;
    meshes.push(gltfMesh);
    return meshIdx;
  }

  function visitNode(obj) {
    const node = {};
    if (obj.name) node.name = obj.name;

    if (hasNonIdentityTRS(obj)) {
      node.translation = [+obj.position.x.toFixed(5), +obj.position.y.toFixed(5), +obj.position.z.toFixed(5)];
      node.rotation = [
        +obj.quaternion.x.toFixed(6),
        +obj.quaternion.y.toFixed(6),
        +obj.quaternion.z.toFixed(6),
        +obj.quaternion.w.toFixed(6),
      ];
      node.scale = [+obj.scale.x.toFixed(5), +obj.scale.y.toFixed(5), +obj.scale.z.toFixed(5)];
    }

    if (obj.isMesh) {
      const mIdx = exportMeshGeometry(obj);
      if (mIdx !== null) node.mesh = mIdx;
    }

    const extras = sanitizeExtras(obj.userData);
    if (extras) node.extras = extras;

    const childIndices = [];
    for (const child of obj.children) {
      if (child.visible === false) continue;
      const cIdx = visitNode(child);
      if (cIdx !== null) childIndices.push(cIdx);
    }
    if (childIndices.length) node.children = childIndices;

    // Skip empty non-named nodes
    if (node.mesh === undefined && !node.children && !node.name) return null;

    const idx = nodes.length;
    nodes.push(node);
    return idx;
  }

  const rootNodes = [];
  for (const child of scene.children) {
    if (child.visible === false) continue;
    const idx = visitNode(child);
    if (idx !== null) rootNodes.push(idx);
  }

  // Pad BIN chunk to 4 bytes
  const endPad = align4(binByteLen) - binByteLen;
  if (endPad > 0) {
    chunks.push(Buffer.alloc(endPad, 0));
    binByteLen += endPad;
  }
  const binBuf = Buffer.concat(chunks, binByteLen);

  const gltf = {
    asset: { version: '2.0', generator: 'zhhf-planv2-glb-writer' },
    scene: 0,
    scenes: [{ name: scene.name || 'ZHHF_Campus', nodes: rootNodes }],
    nodes,
    meshes,
    materials,
    accessors,
    bufferViews,
    buffers: [{ byteLength: binBuf.byteLength }],
  };

  const jsonRaw = Buffer.from(JSON.stringify(gltf), 'utf8');
  const jsonPadLen = align4(jsonRaw.byteLength);
  const jsonBuf = Buffer.alloc(jsonPadLen, 0x20);
  jsonRaw.copy(jsonBuf);

  const totalLen = 12 + 8 + jsonBuf.byteLength + 8 + binBuf.byteLength;
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0); // 'glTF'
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(totalLen, 8);

  const jsonHdr = Buffer.alloc(8);
  jsonHdr.writeUInt32LE(jsonBuf.byteLength, 0);
  jsonHdr.writeUInt32LE(0x4e4f534a, 4); // 'JSON'

  const binHdr = Buffer.alloc(8);
  binHdr.writeUInt32LE(binBuf.byteLength, 0);
  binHdr.writeUInt32LE(0x004e4942, 4); // 'BIN\0'

  return Buffer.concat([header, jsonHdr, jsonBuf, binHdr, binBuf], totalLen);
}

export function writeGlb(scene, outPath) {
  const buf = exportSceneToGlb(scene);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, buf);
  return buf;
}

/**
 * Parse a standard binary .glb file and merge its geometry into the target THREE.Scene.
 * position is in map coords [x_east, y_north, z_up], converted to Three.js Y-up (x, z, -y).
 */
export function mergeExternalGlb(scene, filePath, { position = [0, 0, 0], yawDeg = 0, scale = 1, name, layer = '03_landmarks' } = {}) {
  if (!fs.existsSync(filePath)) return null;
  const buf = fs.readFileSync(filePath);
  if (buf.length < 20 || buf.readUInt32LE(0) !== 0x46546c67 || buf.readUInt32LE(4) !== 2) {
    throw new Error(`Invalid GLB file: ${filePath}`);
  }
  const jsonLen = buf.readUInt32LE(12);
  if (buf.readUInt32LE(16) !== 0x4e4f534a) throw new Error(`Missing JSON chunk: ${filePath}`);
  const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
  const binStart = 20 + jsonLen;
  if (binStart + 8 > buf.length || buf.readUInt32LE(binStart + 4) !== 0x004e4942) {
    throw new Error(`Missing BIN chunk: ${filePath}`);
  }
  const binLen = buf.readUInt32LE(binStart);
  const bin = buf.subarray(binStart + 8, binStart + 8 + binLen);

  function readAccessor(idx) {
    const acc = gltf.accessors[idx];
    const bv = gltf.bufferViews[acc.bufferView];
    const start = (bv.byteOffset || 0) + (acc.byteOffset || 0);
    const numComp = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[acc.type] || 1;
    const count = acc.count * numComp;
    if (acc.componentType === COMPONENT_FLOAT) {
      const out = new Float32Array(count);
      const stride = bv.byteStride || numComp * 4;
      for (let i = 0; i < acc.count; i++) {
        for (let c = 0; c < numComp; c++) out[i * numComp + c] = bin.readFloatLE(start + i * stride + c * 4);
      }
      return out;
    }
    if (acc.componentType === COMPONENT_USHORT) {
      const out = new Uint16Array(count);
      const stride = bv.byteStride || numComp * 2;
      for (let i = 0; i < acc.count; i++) {
        for (let c = 0; c < numComp; c++) out[i * numComp + c] = bin.readUInt16LE(start + i * stride + c * 2);
      }
      return out;
    }
    if (acc.componentType === COMPONENT_UINT) {
      const out = new Uint32Array(count);
      const stride = bv.byteStride || numComp * 4;
      for (let i = 0; i < acc.count; i++) {
        for (let c = 0; c < numComp; c++) out[i * numComp + c] = bin.readUInt32LE(start + i * stride + c * 4);
      }
      return out;
    }
    if (acc.componentType === COMPONENT_UBYTE) {
      const out = new Uint16Array(count);
      const stride = bv.byteStride || numComp;
      for (let i = 0; i < acc.count; i++) {
        for (let c = 0; c < numComp; c++) out[i * numComp + c] = bin.readUInt8(start + i * stride + c);
      }
      return out;
    }
    throw new Error(`Unsupported accessor componentType ${acc.componentType} in ${filePath}`);
  }

  const matCache = (gltf.materials || []).map((m, i) => {
    const pbr = m.pbrMetallicRoughness || {};
    const f = pbr.baseColorFactor || [0.85, 0.85, 0.85, 1];
    const col = new THREE.Color().setRGB(f[0], f[1], f[2], THREE.LinearSRGBColorSpace);
    const mat = new THREE.MeshStandardMaterial({
      name: m.name || `ExtMat_${i}`,
      color: col,
      roughness: pbr.roughnessFactor ?? 0.8,
      metalness: pbr.metallicFactor ?? 0.0,
      side: THREE.DoubleSide,
      transparent: m.alphaMode === 'BLEND' || (f[3] !== undefined && f[3] < 0.999),
      opacity: f[3] ?? 1,
    });
    return mat;
  });

  const group = new THREE.Group();
  group.name = name || path.basename(filePath, '.glb');
  group.userData = { name: group.name, layer, external: true, source: path.basename(filePath) };

  const rootMat = new THREE.Matrix4();
  const qRoot = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), (yawDeg * Math.PI) / 180);
  const tRoot = new THREE.Vector3(position[0], position[2] || 0, -(position[1] || 0));
  const sRoot = new THREE.Vector3(scale, scale, scale);
  rootMat.compose(tRoot, qRoot, sRoot);

  function addGltfNode(nodeIdx, parentMat) {
    const n = gltf.nodes[nodeIdx];
    if (!n) return;
    const local = new THREE.Matrix4();
    if (n.matrix) {
      local.fromArray(n.matrix);
    } else {
      const p = n.translation ? new THREE.Vector3(...n.translation) : new THREE.Vector3();
      const q = n.rotation ? new THREE.Quaternion(...n.rotation) : new THREE.Quaternion();
      const s = n.scale ? new THREE.Vector3(...n.scale) : new THREE.Vector3(1, 1, 1);
      local.compose(p, q, s);
    }
    const world = parentMat.clone().multiply(local);

    if (n.mesh !== undefined && gltf.meshes?.[n.mesh]) {
      const meshDef = gltf.meshes[n.mesh];
      for (const prim of meshDef.primitives || []) {
        if (prim.attributes?.POSITION === undefined) continue;
        const geo = new THREE.BufferGeometry();
        const pos = readAccessor(prim.attributes.POSITION);
        geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        if (prim.attributes.NORMAL !== undefined) {
          geo.setAttribute('normal', new THREE.BufferAttribute(readAccessor(prim.attributes.NORMAL), 3));
        }
        if (prim.attributes.TEXCOORD_0 !== undefined) {
          geo.setAttribute('uv', new THREE.BufferAttribute(readAccessor(prim.attributes.TEXCOORD_0), 2));
        } else {
          geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
        }
        if (prim.indices !== undefined) {
          geo.setIndex(new THREE.BufferAttribute(readAccessor(prim.indices), 1));
        }
        geo.applyMatrix4(world);
        if (!geo.getAttribute('normal')) geo.computeVertexNormals();
        geo.computeBoundingBox();
        const mat = prim.material !== undefined ? matCache[prim.material] : new THREE.MeshStandardMaterial({ name: 'PlasterWarm', color: 0xdddddd, roughness: 0.85, side: THREE.DoubleSide });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.name = `${group.name}_${mat.name}`;
        group.add(mesh);
      }
    }
    for (const c of n.children || []) addGltfNode(c, world);
  }

  const sc = gltf.scenes?.[gltf.scene ?? 0];
  for (const r of sc?.nodes || []) addGltfNode(r, rootMat);

  if (group.children.length) scene.add(group);
  return group;
}
