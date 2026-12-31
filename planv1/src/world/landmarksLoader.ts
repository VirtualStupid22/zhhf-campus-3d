import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { localToThree } from '../config/campus';

export interface ExternalAvatarConfig {
  url: string;
  enabled: boolean;
  scale?: number;
  yOffset?: number;
}

export interface ExternalLandmarkItem {
  id: string;
  name?: string;
  url: string;
  enabled: boolean;
  position: [number, number, number];
  yawDeg?: number;
  scale?: number;
}

export interface ExternalLandmarksConfig {
  version: number;
  description?: string;
  avatar?: ExternalAvatarConfig;
  landmarks?: ExternalLandmarkItem[];
}

export interface ExternalLandmarksResult {
  group: THREE.Group;
  loadedCount: number;
  avatarConfig?: ExternalAvatarConfig;
  dispose: () => void;
}

function disposeObjectTree(root: THREE.Object3D): void {
  const textures = new Set<THREE.Texture>();
  const materials = new Set<THREE.Material>();
  const geometries = new Set<THREE.BufferGeometry>();

  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      geometries.add(obj.geometry);
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) {
        if (!mat) continue;
        materials.add(mat);
        for (const value of Object.values(mat)) {
          if (value instanceof THREE.Texture) {
            textures.add(value);
          }
        }
      }
    }
  });

  for (const geo of geometries) geo.dispose();
  for (const mat of materials) mat.dispose();
  for (const tex of textures) tex.dispose();
}

export async function loadExternalLandmarks(
  scene: THREE.Scene,
  configUrl = '/data/landmarks.json',
): Promise<ExternalLandmarksResult> {
  const group = new THREE.Group();
  group.name = 'ExternalLandmarks';
  scene.add(group);

  let config: ExternalLandmarksConfig | null = null;
  try {
    const resp = await fetch(configUrl, { cache: 'no-cache' });
    if (resp.ok) {
      config = (await resp.json()) as ExternalLandmarksConfig;
    }
  } catch {
    config = null;
  }

  const avatarConfig = config?.avatar;
  const enabledItems = (config?.landmarks ?? []).filter(
    (item) => item && item.enabled === true && Boolean(item.url),
  );

  let loadedCount = 0;

  if (enabledItems.length > 0) {
    const loader = new GLTFLoader();

    const tasks = enabledItems.map(async (item) => {
      try {
        const gltf = await loader.loadAsync(item.url);
        const root = gltf.scene;
        root.name = `L_${item.id}`;

        const [tx, ty, tz] = localToThree(
          item.position?.[0] ?? 0,
          item.position?.[1] ?? 0,
          item.position?.[2] ?? 0,
        );
        root.position.set(tx, ty, tz);
        root.rotation.y = THREE.MathUtils.degToRad(item.yawDeg ?? 0);
        const s = item.scale ?? 1;
        root.scale.setScalar(s);

        root.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            obj.castShadow = true;
            obj.receiveShadow = true;
          }
        });

        root.userData = {
          landmarkId: item.id,
          name: item.name ?? item.id,
        };

        group.add(root);
        loadedCount += 1;
      } catch (err) {
        console.warn(`[landmarks] Failed to load "${item.id}" from ${item.url}:`, err);
      }
    });

    await Promise.all(tasks);
  }

  return {
    group,
    loadedCount,
    avatarConfig,
    dispose: () => {
      if (group.parent === scene) {
        scene.remove(group);
      }
      disposeObjectTree(group);
      group.clear();
    },
  };
}
