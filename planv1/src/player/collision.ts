import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export interface CapsuleCollisionResult {
  delta: THREE.Vector3;
  onGround: boolean;
  hitWall: boolean;
}

const SKIP_SUBSTRINGS = [
  'Flag',
  'Boundary',
  'RoadsSkeleton',
  'Plaque',
  'TreeCanopies',
  'LampHeads',
];

function shouldSkipMesh(mesh: THREE.Mesh): boolean {
  const name = mesh.name;
  if (!name) return false;
  if (name === 'EastTrack_Canopy') return true;
  for (let i = 0; i < SKIP_SUBSTRINGS.length; i++) {
    if (name.includes(SKIP_SUBSTRINGS[i])) return true;
  }
  return false;
}

function isInstancedMesh(mesh: THREE.Mesh): mesh is THREE.InstancedMesh {
  return (mesh as THREE.InstancedMesh).isInstancedMesh === true;
}

/**
 * 提取非索引、仅含 position 属性的纯世界空间三角面几何体。
 * 忽略 uv / normal / color 等不一致属性，避免 mergeGeometries 失败。
 */
function clonePositionOnlyTransformed(
  source: THREE.BufferGeometry,
  worldMatrix: THREE.Matrix4,
): THREE.BufferGeometry | null {
  const posAttr = source.getAttribute('position');
  if (!posAttr || posAttr.count < 3) return null;

  const index = source.getIndex();
  const vertexCount = index ? index.count : posAttr.count;
  if (vertexCount < 3) return null;

  const outPositions = new Float32Array(vertexCount * 3);
  const v = new THREE.Vector3();

  if (index) {
    for (let i = 0; i < vertexCount; i++) {
      const idx = index.getX(i);
      v.fromBufferAttribute(posAttr, idx).applyMatrix4(worldMatrix);
      const o = i * 3;
      outPositions[o] = v.x;
      outPositions[o + 1] = v.y;
      outPositions[o + 2] = v.z;
    }
  } else {
    for (let i = 0; i < vertexCount; i++) {
      v.fromBufferAttribute(posAttr, i).applyMatrix4(worldMatrix);
      const o = i * 3;
      outPositions[o] = v.x;
      outPositions[o + 1] = v.y;
      outPositions[o + 2] = v.z;
    }
  }

  const clean = new THREE.BufferGeometry();
  clean.setAttribute('position', new THREE.BufferAttribute(outPositions, 3));
  return clean;
}

export class CampusCollision {
  private mergedGeo: THREE.BufferGeometry | null = null;
  private bvh: MeshBVH | null = null;

  // 复用的临时计算对象，避免逐帧 GC
  private readonly tempSegment = new THREE.Line3();
  private readonly capsuleBox = new THREE.Box3();
  private readonly triPoint = new THREE.Vector3();
  private readonly segPoint = new THREE.Vector3();
  private readonly pushVec = new THREE.Vector3();
  private readonly ray = new THREE.Ray();
  private readonly rayDir = new THREE.Vector3();

  constructor(roots: THREE.Object3D[]) {
    this.build(roots);
  }

  private build(roots: THREE.Object3D[]): void {
    const parts: THREE.BufferGeometry[] = [];
    const instanceMatrix = new THREE.Matrix4();
    const combinedMatrix = new THREE.Matrix4();
    const visited = new Set<THREE.Object3D>();

    for (const root of roots) {
      root.updateMatrixWorld(true);
      root.traverse((obj) => {
        if (visited.has(obj)) return;
        visited.add(obj);

        if (!(obj as THREE.Mesh).isMesh) return;
        const mesh = obj as THREE.Mesh;
        if (shouldSkipMesh(mesh)) return;

        const geo = mesh.geometry;
        if (!geo || !geo.getAttribute('position')) return;

        if (isInstancedMesh(mesh)) {
          const count = mesh.count;
          for (let i = 0; i < count; i++) {
            mesh.getMatrixAt(i, instanceMatrix);
            combinedMatrix.multiplyMatrices(mesh.matrixWorld, instanceMatrix);
            const part = clonePositionOnlyTransformed(geo, combinedMatrix);
            if (part) parts.push(part);
          }
        } else {
          const part = clonePositionOnlyTransformed(geo, mesh.matrixWorld);
          if (part) parts.push(part);
        }
      });
    }

    if (parts.length === 0) {
      this.mergedGeo = null;
      this.bvh = null;
      return;
    }

    const merged = mergeGeometries(parts, false);
    for (let i = 0; i < parts.length; i++) {
      parts[i].dispose();
    }

    if (!merged) {
      this.mergedGeo = null;
      this.bvh = null;
      return;
    }

    merged.computeBoundingBox();
    merged.computeBoundingSphere();

    this.mergedGeo = merged;
    this.bvh = new MeshBVH(merged);
  }

  /**
   * 胶囊体与静态世界 BVH 碰撞推离。
   * segmentStart 为底部球心，segmentEnd 为顶部球心。
   */
  resolveCapsule(
    segmentStart: THREE.Vector3,
    segmentEnd: THREE.Vector3,
    radius: number,
  ): CapsuleCollisionResult {
    const delta = new THREE.Vector3();
    let onGround = false;
    let hitWall = false;

    if (!this.bvh) {
      return { delta, onGround, hitWall };
    }

    this.tempSegment.start.copy(segmentStart);
    this.tempSegment.end.copy(segmentEnd);
    this.updateCapsuleBox(radius);

    this.bvh.shapecast({
      intersectsBounds: (box) => box.intersectsBox(this.capsuleBox),
      intersectsTriangle: (tri) => {
        const dist = tri.closestPointToSegment(
          this.tempSegment,
          this.triPoint,
          this.segPoint,
        );
        if (dist < radius) {
          const depth = radius - dist;
          this.pushVec.subVectors(this.segPoint, this.triPoint);
          const len = this.pushVec.length();

          if (len > 1e-6) {
            this.pushVec.multiplyScalar(depth / len);
          } else {
            // 线段与三角形完全重合时回退至面法向
            tri.getNormal(this.pushVec);
            if (this.pushVec.lengthSq() < 1e-8) {
              this.pushVec.set(0, 1, 0);
            } else {
              this.pushVec.normalize();
            }
            if (this.pushVec.y < 0 && this.tempSegment.start.y >= this.triPoint.y) {
              this.pushVec.negate();
            }
            this.pushVec.multiplyScalar(depth);
          }

          const pushDirY = depth > 1e-6 ? this.pushVec.y / depth : 0;
          if (pushDirY > 0.45) {
            onGround = true;
          } else if (Math.abs(pushDirY) <= 0.45) {
            hitWall = true;
          }

          this.tempSegment.start.add(this.pushVec);
          this.tempSegment.end.add(this.pushVec);
          this.updateCapsuleBox(radius);
        }
      },
    });

    delta.subVectors(this.tempSegment.start, segmentStart);
    return { delta, onGround, hitWall };
  }

  private updateCapsuleBox(radius: number): void {
    this.capsuleBox.makeEmpty();
    this.capsuleBox.expandByPoint(this.tempSegment.start);
    this.capsuleBox.expandByPoint(this.tempSegment.end);
    this.capsuleBox.expandByScalar(radius);
  }

  /**
   * 向下发射射线求地面/操场顶面/看台高度，未命中返回 0。
   */
  raycastDown(x: number, z: number, fromY = 60): number {
    if (!this.bvh) return 0;
    this.ray.origin.set(x, fromY, z);
    this.ray.direction.set(0, -1, 0);
    const maxDist = Math.max(fromY + 60, 120);
    const hit = this.bvh.raycastFirst(this.ray, THREE.DoubleSide, 0, maxDist);
    return hit ? hit.point.y : 0;
  }

  /**
   * 第三人称相机防穿墙回拉射线检测。
   */
  raycastCamera(origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number): number {
    if (!this.bvh || maxDist <= 0) return maxDist;
    this.rayDir.copy(dir);
    if (this.rayDir.lengthSq() < 1e-8) return maxDist;
    this.rayDir.normalize();
    this.ray.origin.copy(origin);
    this.ray.direction.copy(this.rayDir);
    const hit = this.bvh.raycastFirst(this.ray, THREE.DoubleSide, 0.05, maxDist);
    if (!hit) return maxDist;
    return Math.max(0.4, hit.distance - 0.35);
  }

  dispose(): void {
    if (this.mergedGeo) {
      this.mergedGeo.dispose();
      this.mergedGeo = null;
    }
    this.bvh = null;
  }
}

export function createCampusCollision(roots: THREE.Object3D[]): CampusCollision {
  return new CampusCollision(roots);
}
