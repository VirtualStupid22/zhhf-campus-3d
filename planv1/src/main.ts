import './style.css';
import * as THREE from 'three';
import type { CampusBuilding, CampusData } from './config/campus';
import {
  TELEPORT_POINTS,
  findTeleportByHash,
  setUrlTeleportHash,
} from './config/teleports';
import { createCampusScene, type CampusScene } from './core/scene';
import { EnvironmentController } from './core/environment';
import { buildCampusBuildings, type CampusBuildingsResult } from './world/buildings';
import { buildCampusGround, type CampusGroundResult } from './world/ground';
import { buildCampusVegetation, type CampusVegetationResult } from './world/vegetation';
import { CampusFootball } from './world/football';
import { BuildingLabelManager } from './world/labels';
import {
  loadExternalLandmarks,
  type ExternalLandmarksResult,
} from './world/landmarksLoader';
import { createCampusCollision, type CampusCollision } from './player/collision';
import { PlayerController, type CameraMode } from './player/controller';
import { CampusHUD } from './ui/hud';
import { CampusMinimap } from './ui/minimap';
import { mountMap2D, type Map2DHandle } from './views/map2d';

declare global {
  interface Window {
    __ZHHF_DEBUG__?: {
      getStats: () => { fps: number; drawCalls: number; triangles: number } | null;
      getPlayer: () => ReturnType<PlayerController['getSnapshot']> | null;
      setMode: (m: CameraMode) => void;
      setHour: (h: number) => void;
      teleport: (id: string) => boolean;
      setFloorFilter: (buildingId: string, maxFloor: number, showRoof: boolean) => void;
      getBuildingCount: () => number;
    };
  }
}

const app = document.getElementById('app')!;

const viewRoot = document.createElement('div');
viewRoot.className = 'relative w-full h-full';
app.appendChild(viewRoot);

let campusData: CampusData | null = null;
let viewMode: '3d' | '2d' = '3d';

// 3D 子系统运行态
let scene3d: CampusScene | null = null;
let ground3d: CampusGroundResult | null = null;
let buildings3d: CampusBuildingsResult | null = null;
let vegetation3d: CampusVegetationResult | null = null;
let football3d: CampusFootball | null = null;
let collision3d: CampusCollision | null = null;
let player3d: PlayerController | null = null;
let env3d: EnvironmentController | null = null;
let labels3d: BuildingLabelManager | null = null;
let landmarks3d: ExternalLandmarksResult | null = null;
let minimap3d: CampusMinimap | null = null;
let hud3d: CampusHUD | null = null;
let statsTimer: number | null = null;
let cleanup3d: (() => void) | null = null;
let activeSelectedBuildingId: string | null = null;

// 2D 运行态
let map2dHandle: Map2DHandle | null = null;

function selectBuildingById(buildingId: string | null, hitNodeName?: string): void {
  if (!buildings3d || !hud3d) return;

  if (!buildingId) {
    activeSelectedBuildingId = null;
    buildings3d.highlightBuilding(null);
    hud3d.hideBuildingInspector();
    return;
  }

  const bGroup = buildings3d.buildingGroups.get(buildingId);
  if (!bGroup) return;
  const building = bGroup.userData.building as CampusBuilding | undefined;
  if (!building) return;

  activeSelectedBuildingId = building.id;
  buildings3d.highlightBuilding(building.id);
  hud3d.showBuildingInspector(building, hitNodeName ?? `B_${building.id}_F${building.floors}`);
}

function selectBuildingFromHit(hitObj: THREE.Object3D): void {
  let node: THREE.Object3D | null = hitObj;
  let layerNodeName = hitObj.name;
  let buildingGroup: THREE.Group | null = null;

  while (node) {
    if (
      typeof node.userData.floor === 'number' &&
      node.name.startsWith('B_') &&
      !node.name.endsWith('_Mesh')
    ) {
      layerNodeName = node.name;
    } else if (node.userData.part === 'roof' && node.name.endsWith('_Roof')) {
      layerNodeName = node.name;
    }
    if (node.userData.building) {
      buildingGroup = node as THREE.Group;
      break;
    }
    node = node.parent;
  }

  if (!buildingGroup) return;
  const building = buildingGroup.userData.building as CampusBuilding;
  selectBuildingById(building.id, layerNodeName);
}

function focusBuilding(buildingId: string): void {
  if (!buildings3d || !scene3d || !player3d) return;
  const bGroup = buildings3d.buildingGroups.get(buildingId);
  if (!bGroup) return;

  // 切到上帝俯瞰模式以完整观察建筑及分层效果
  if (player3d.getMode() !== 'orbit') {
    player3d.setMode('orbit');
  }
  const box = new THREE.Box3().setFromObject(bGroup);
  scene3d.focusOn(box, 2.05);
}

function unmount3D(): void {
  activeSelectedBuildingId = null;
  if (statsTimer !== null) {
    window.clearInterval(statsTimer);
    statsTimer = null;
  }
  if (cleanup3d) {
    cleanup3d();
    cleanup3d = null;
  }
  if (player3d) {
    player3d.dispose();
    player3d = null;
  }
  if (collision3d) {
    collision3d.dispose();
    collision3d = null;
  }
  if (env3d) {
    env3d.dispose();
    env3d = null;
  }
  if (labels3d) {
    labels3d.dispose();
    labels3d = null;
  }
  if (landmarks3d) {
    landmarks3d.dispose();
    landmarks3d = null;
  }
  if (minimap3d) {
    minimap3d.dispose();
    minimap3d = null;
  }
  if (hud3d) {
    hud3d.dispose();
    hud3d = null;
  }
  if (football3d) {
    football3d.dispose();
    football3d = null;
  }
  if (vegetation3d) {
    vegetation3d.dispose();
    vegetation3d = null;
  }
  if (buildings3d) {
    buildings3d.dispose();
    buildings3d = null;
  }
  if (ground3d) {
    ground3d.dispose();
    ground3d = null;
  }
  if (scene3d) {
    scene3d.dispose();
    scene3d = null;
  }
  window.__ZHHF_DEBUG__ = undefined;
}

function unmount2D(): void {
  if (map2dHandle) {
    map2dHandle.destroy();
    map2dHandle = null;
  }
}

function mount3D(data: CampusData): void {
  unmount3D();
  viewMode = '3d';

  scene3d = createCampusScene(viewRoot);
  ground3d = buildCampusGround(data);
  buildings3d = buildCampusBuildings(data);
  vegetation3d = buildCampusVegetation(data);
  football3d = new CampusFootball(app, data);

  scene3d.scene.add(ground3d.group);
  scene3d.scene.add(buildings3d.group);
  scene3d.scene.add(vegetation3d.group);
  scene3d.scene.add(football3d.group);

  // 1.4 静态 BVH 碰撞系统（涵盖地面、东操场、看台与全校 31 栋建筑含南门 8 根方柱）
  collision3d = createCampusCollision([...ground3d.collidables, buildings3d.group]);

  // 1.4 角色与四视角控制器（默认第三人称站在南门或 URL #hash 对应点）
  const initialTp = findTeleportByHash(window.location.hash) ?? TELEPORT_POINTS[0];
  player3d = new PlayerController({
    scene: scene3d.scene,
    camera: scene3d.camera,
    domElement: scene3d.renderer.domElement,
    controls: scene3d.controls,
    collision: collision3d,
    initialMode: 'third',
  });
  player3d.teleportTo(initialTp.x, initialTp.y, initialTp.z, initialTp.yawDeg);
  player3d.setKickProvider((nowMs) => football3d?.getKickSample(nowMs) ?? null);

  // P2 昼夜光照环境系统（联动建筑夜窗、路灯发光与角色夜景补光）
  env3d = new EnvironmentController(scene3d, {
    onNightModeChange: (isNight) => {
      buildings3d?.setNightMode(isNight);
      vegetation3d?.setNightMode(isNight);
      player3d?.setNightMode(isNight);
    },
  });
  env3d.setPreset('noon');

  // P2 3D 悬浮楼名标签（0 WebGL Draw Call）
  labels3d = new BuildingLabelManager(viewRoot, data);

  // P2 外部 .glb 地标与骨骼角色预留加载器
  const currentScene = scene3d.scene;
  const currentPlayer = player3d;
  void loadExternalLandmarks(currentScene).then((res) => {
    if (!scene3d || scene3d.scene !== currentScene) {
      res.dispose();
      return;
    }
    landmarks3d = res;
    if (res.avatarConfig?.enabled && res.avatarConfig.url) {
      void currentPlayer
        .getAvatar()
        .loadGlbModel(
          res.avatarConfig.url,
          res.avatarConfig.scale ?? 1,
          res.avatarConfig.yOffset ?? 0,
        );
    }
  });

  // P2 OSM 实时导航小地图（点击任意处传送）
  minimap3d = new CampusMinimap(app, data, (localX, localY) => {
    if (!player3d) return;
    player3d.teleportTo(localX, localY);
    if (player3d.getMode() === 'orbit') {
      player3d.setMode('third');
    }
  });

  // 1.5 + P2 毛玻璃悬浮 HUD
  hud3d = new CampusHUD(app, data, {
    onCameraModeChange: (nextMode) => {
      player3d?.setMode(nextMode);
    },
    onResetView: () => {
      if (!player3d || !scene3d) return;
      if (player3d.getMode() === 'orbit') {
        scene3d.resetCamera();
      } else {
        const gate = TELEPORT_POINTS[0];
        player3d.teleportTo(gate.x, gate.y, gate.z, gate.yawDeg);
      }
    },
    onToggle2D: () => {
      switchViewMode(viewMode === '3d' ? '2d' : '3d');
    },
    onDayPresetChange: (preset) => {
      if (!env3d || !hud3d) return;
      env3d.setPreset(preset);
      hud3d.setHour(env3d.getHour());
    },
    onHourChange: (hour) => {
      env3d?.setHour(hour);
    },
    onTeleport: (point) => {
      if (!player3d) return;
      player3d.teleportTo(point.x, point.y, point.z, point.yawDeg);
      setUrlTeleportHash(point.id);
      if (player3d.getMode() === 'orbit') {
        player3d.setMode('third');
      }
    },
    onToggleLabels: (visible) => {
      labels3d?.setVisible(visible);
    },
    onSelectBuilding: (buildingId) => {
      selectBuildingById(buildingId);
      if (buildingId) {
        focusBuilding(buildingId);
      }
    },
    onFloorFilterChange: (buildingId, maxFloor, showRoof) => {
      buildings3d?.setFloorFilter(buildingId, maxFloor, showRoof);
    },
    onResetAllFloors: () => {
      buildings3d?.resetAllFloors();
      if (activeSelectedBuildingId) {
        selectBuildingById(activeSelectedBuildingId);
      }
    },
    onFocusBuilding: (buildingId) => {
      focusBuilding(buildingId);
    },
    onCharacterChange: (id) => {
      if (!player3d || !hud3d) return;
      const avatar = player3d.getAvatar();
      avatar.setCharacter(id);
      hud3d.setAppearanceState(avatar.getAppearance());
    },
    onColorChange: (hex) => {
      if (!player3d || !hud3d) return;
      const avatar = player3d.getAvatar();
      avatar.setColor(hex);
      hud3d.setAppearanceState(avatar.getAppearance());
    },
    onOutfitChange: (outfit) => {
      if (!player3d || !hud3d) return;
      const avatar = player3d.getAvatar();
      avatar.setOutfit(outfit);
      hud3d.setAppearanceState(avatar.getAppearance());
    },
    onLaughChange: (active) => {
      player3d?.setLaughPressed(active);
    },
  });

  const { trees, lamps, benches } = vegetation3d.counts;
  hud3d.setCampusSummary(
    `建筑 ${data.stats.buildings} · 道路 ${data.stats.roads} · 树 ${trees} · 灯 ${lamps} · 椅 ${benches}`,
  );
  hud3d.setCameraMode(player3d.getMode());
  hud3d.setHour(env3d.getHour());
  hud3d.setLabelsVisible(labels3d.isVisible());
  hud3d.setAppearanceState(player3d.getAvatar().getAppearance());

  const offModeChange = player3d.onModeChange((m) => {
    hud3d?.setCameraMode(m);
  });

  // 主循环每帧更新：角色/碰撞/相机、足球物理、楼名标签、小地图玩家位置
  const offUpdate = scene3d.onUpdate((dt) => {
    if (!player3d || !scene3d) return;
    player3d.update(dt);
    const snap = player3d.getSnapshot();
    const canKick = snap.mode === 'third' || snap.mode === 'first';
    football3d?.update(dt, snap.x, snap.y, snap.z, snap.yawRad, canKick);
    labels3d?.update(scene3d.camera);
    minimap3d?.updatePlayer(snap.x, snap.y, snap.yawRad);
  });

  // 每 0.5 秒刷新性能与坐标读数
  const updatePerf = () => {
    if (!scene3d || !hud3d || !player3d) return;
    const stats = scene3d.getStats();
    const snap = player3d.getSnapshot();
    hud3d.setPerfStats({
      fps: stats.fps,
      drawCalls: stats.drawCalls,
      triangles: stats.triangles,
      x: snap.x,
      y: snap.y,
      z: snap.z,
    });
  };
  updatePerf();
  statsTimer = window.setInterval(updatePerf, 500);

  // 点击拾取建筑（忽略拖拽，并过滤隐藏楼层）
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  const dom = scene3d.renderer.domElement;
  let downX = 0;
  let downY = 0;

  const onPointerDown = (e: PointerEvent) => {
    downX = e.clientX;
    downY = e.clientY;
  };

  const onPointerUp = (e: PointerEvent) => {
    if (e.button !== 0 || !scene3d || !buildings3d) return;
    if (document.pointerLockElement === dom) return;
    if (Math.hypot(e.clientX - downX, e.clientY - downY) > 5) return;

    const rect = dom.getBoundingClientRect();
    pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

    raycaster.setFromCamera(pointer, scene3d.camera);
    const hits = raycaster.intersectObjects(buildings3d.pickables, false);
    const visibleHit = hits.find((hit) => {
      let cur: THREE.Object3D | null = hit.object;
      while (cur) {
        if (!cur.visible) return false;
        cur = cur.parent;
      }
      return true;
    });

    if (visibleHit) {
      selectBuildingFromHit(visibleHit.object);
    } else if (activeSelectedBuildingId) {
      selectBuildingById(null);
    }
  };

  const onHashChange = () => {
    const tp = findTeleportByHash(window.location.hash);
    if (tp && player3d) {
      player3d.teleportTo(tp.x, tp.y, tp.z, tp.yawDeg);
    }
  };

  dom.addEventListener('pointerdown', onPointerDown);
  dom.addEventListener('pointerup', onPointerUp);
  window.addEventListener('hashchange', onHashChange);

  cleanup3d = () => {
    offModeChange();
    offUpdate();
    dom.removeEventListener('pointerdown', onPointerDown);
    dom.removeEventListener('pointerup', onPointerUp);
    window.removeEventListener('hashchange', onHashChange);
  };

  // 只读/测试调试接口
  window.__ZHHF_DEBUG__ = {
    getStats: () => scene3d?.getStats() ?? null,
    getPlayer: () => player3d?.getSnapshot() ?? null,
    setMode: (m) => player3d?.setMode(m),
    setHour: (h) => {
      env3d?.setHour(h);
      if (env3d) hud3d?.setHour(env3d.getHour());
    },
    teleport: (id) => {
      const tp = TELEPORT_POINTS.find((p) => p.id === id);
      if (!tp || !player3d) return false;
      player3d.teleportTo(tp.x, tp.y, tp.z, tp.yawDeg);
      setUrlTeleportHash(tp.id);
      return true;
    },
    setFloorFilter: (buildingId, maxFloor, showRoof) => {
      buildings3d?.setFloorFilter(buildingId, maxFloor, showRoof);
    },
    getBuildingCount: () => buildings3d?.buildingGroups.size ?? 0,
  };
}

function switchViewMode(next: '3d' | '2d'): void {
  if (next === viewMode) return;
  viewMode = next;

  if (next === '2d') {
    // 隐藏 3D 画布与小地图，仅保留右上角切回 3D 按钮（不销毁整个 3D 状态或干净卸载再重建）
    unmount3D();
    map2dHandle = mountMap2D(viewRoot, campusData);

    // 在 2D 模式下提供一个独立的切回 3D 按钮
    const backBtn = document.createElement('button');
    backBtn.id = 'backTo3dBtn';
    backBtn.className =
      'fixed top-4 right-4 z-30 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white shadow-md text-xs font-medium cursor-pointer transition';
    backBtn.textContent = '切回 3D 漫游';
    backBtn.addEventListener('click', () => {
      backBtn.remove();
      switchViewMode('3d');
    });
    app.appendChild(backBtn);
  } else {
    document.getElementById('backTo3dBtn')?.remove();
    unmount2D();
    if (campusData) {
      mount3D(campusData);
    }
  }
}

// 启动加载数据并进入 3D 校园漫游
fetch('/data/campus.json')
  .then((r) => {
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  })
  .then((json: CampusData) => {
    campusData = json;
    mount3D(json);
  })
  .catch((err: Error) => {
    viewRoot.innerHTML = `
      <div class="w-full h-full flex items-center justify-center bg-slate-900 text-slate-200 text-sm">
        加载 /data/campus.json 失败：${err.message}（请先运行 npm run data:build）
      </div>
    `;
  });
