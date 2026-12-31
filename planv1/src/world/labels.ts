import * as THREE from 'three';
import type { CampusBuilding, CampusData } from '../config/campus';

interface LabelItem {
  id: string;
  name: string;
  category: CampusBuilding['category'];
  priority: number;
  anchor: THREE.Vector3;
  el: HTMLDivElement;
  estW: number;
  estH: number;
}

interface PlacedRect {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

const CATEGORY_DOT_COLORS: Record<CampusBuilding['category'], string> = {
  gate: '#d97757',
  library: '#3b82f6',
  sports: '#ef4444',
  admin: '#8b5cf6',
  teaching: '#c6654e',
  dining: '#16a34a',
  dorm: '#f59e0b',
  bridge: '#0ea5e9',
  corridor: '#94a3b8',
  other: '#64748b',
};

const CATEGORY_PRIORITY: Record<CampusBuilding['category'], number> = {
  gate: 100,
  library: 95,
  sports: 90,
  admin: 86,
  teaching: 78,
  dining: 72,
  bridge: 66,
  dorm: 60,
  other: 40,
  corridor: 0,
};

const FADE_START_DIST = 320;
const FADE_END_DIST = 520;

function estimateTextWidth(text: string): number {
  let width = 28; // padding + color dot
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    width += code > 255 ? 12 : 6.8;
  }
  return width;
}

function computeFootprintCentroid(points: [number, number][]): [number, number] {
  if (points.length === 0) return [0, 0];
  let sumX = 0;
  let sumY = 0;
  let count = points.length;

  // 若首尾点重合则排除最后一个重复点
  if (
    count > 1 &&
    Math.hypot(points[0][0] - points[count - 1][0], points[0][1] - points[count - 1][1]) < 1e-4
  ) {
    count -= 1;
  }
  for (let i = 0; i < count; i++) {
    sumX += points[i][0];
    sumY += points[i][1];
  }
  return [sumX / count, sumY / count];
}

function shouldShowLabel(b: CampusBuilding): boolean {
  if (b.category === 'corridor') return false;
  const trimmed = b.name.trim();
  if (!trimmed || trimmed.length > 24) return false;
  return true;
}

export class BuildingLabelManager {
  private readonly container: HTMLElement;
  private readonly layer: HTMLDivElement;
  private readonly items: LabelItem[] = [];
  private readonly projVec = new THREE.Vector3();
  private visible = true;
  private disposed = false;

  constructor(container: HTMLElement, data: CampusData) {
    this.container = container;

    this.layer = document.createElement('div');
    this.layer.style.position = 'absolute';
    this.layer.style.inset = '0';
    this.layer.style.overflow = 'hidden';
    this.layer.style.pointerEvents = 'none';
    this.layer.style.zIndex = '5';
    this.layer.style.userSelect = 'none';
    container.appendChild(this.layer);

    for (const b of data.buildings) {
      if (!shouldShowLabel(b)) continue;

      const [cx, cy] = computeFootprintCentroid(b.footprint);
      const floors = Math.max(1, Math.round(b.floors));
      const floorHeight = b.floorHeight > 0 ? b.floorHeight : 3.6;
      const topY = b.baseHeight + floors * floorHeight;

      const el = document.createElement('div');
      el.style.position = 'absolute';
      el.style.left = '0';
      el.style.top = '0';
      el.style.display = 'none';
      el.style.alignItems = 'center';
      el.style.gap = '5px';
      el.style.padding = '2px 8px';
      el.style.borderRadius = '999px';
      el.style.background = 'rgba(15, 23, 42, 0.72)';
      el.style.backdropFilter = 'blur(4px)';
      el.style.border = '1px solid rgba(255, 255, 255, 0.18)';
      el.style.color = '#f8fafc';
      el.style.fontSize = '11px';
      el.style.fontWeight = '600';
      el.style.lineHeight = '16px';
      el.style.letterSpacing = '0.01em';
      el.style.whiteSpace = 'nowrap';
      el.style.boxShadow = '0 2px 6px rgba(15, 23, 42, 0.25)';
      el.style.transform = 'translate3d(-9999px, -9999px, 0)';
      el.style.willChange = 'transform, opacity';

      const dot = document.createElement('span');
      dot.style.display = 'inline-block';
      dot.style.width = '6px';
      dot.style.height = '6px';
      dot.style.borderRadius = '50%';
      dot.style.flexShrink = '0';
      dot.style.background = CATEGORY_DOT_COLORS[b.category] ?? '#94a3b8';

      const text = document.createElement('span');
      text.textContent = b.name;

      el.appendChild(dot);
      el.appendChild(text);
      this.layer.appendChild(el);

      this.items.push({
        id: b.id,
        name: b.name,
        category: b.category,
        priority: CATEGORY_PRIORITY[b.category] ?? 40,
        anchor: new THREE.Vector3(cx, topY + 2.5, -cy),
        el,
        estW: estimateTextWidth(b.name),
        estH: 22,
      });
    }
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    this.layer.style.display = visible ? 'block' : 'none';
  }

  isVisible(): boolean {
    return this.visible;
  }

  update(camera: THREE.Camera): void {
    if (this.disposed || !this.visible) return;

    const width = this.container.clientWidth;
    const height = this.container.clientHeight;
    if (width <= 0 || height <= 0) return;

    const candidates: Array<{
      item: LabelItem;
      x: number;
      y: number;
      dist: number;
      opacity: number;
    }> = [];

    for (const item of this.items) {
      const dist = camera.position.distanceTo(item.anchor);
      if (dist > FADE_END_DIST) {
        item.el.style.display = 'none';
        continue;
      }

      this.projVec.copy(item.anchor).project(camera);
      if (
        this.projVec.z < -1 ||
        this.projVec.z > 1 ||
        this.projVec.x < -1.05 ||
        this.projVec.x > 1.05 ||
        this.projVec.y < -1.05 ||
        this.projVec.y > 1.05
      ) {
        item.el.style.display = 'none';
        continue;
      }

      const x = (this.projVec.x * 0.5 + 0.5) * width;
      const y = (-this.projVec.y * 0.5 + 0.5) * height;
      const opacity =
        dist <= FADE_START_DIST
          ? 1
          : THREE.MathUtils.clamp(
              1 - (dist - FADE_START_DIST) / (FADE_END_DIST - FADE_START_DIST),
              0,
              1,
            );

      candidates.push({ item, x, y, dist, opacity });
    }

    // 重要地标优先显示，其次近距离优先
    candidates.sort((a, b) => {
      if (b.item.priority !== a.item.priority) return b.item.priority - a.item.priority;
      return a.dist - b.dist;
    });

    const placed: PlacedRect[] = [];
    const padX = 6;
    const padY = 4;

    for (const cand of candidates) {
      const { item, x, y, opacity } = cand;
      const halfW = item.estW * 0.5;
      const rect: PlacedRect = {
        left: x - halfW - padX,
        right: x + halfW + padX,
        top: y - item.estH - padY,
        bottom: y + padY,
      };

      let overlapped = false;
      for (const p of placed) {
        if (
          rect.left < p.right &&
          rect.right > p.left &&
          rect.top < p.bottom &&
          rect.bottom > p.top
        ) {
          overlapped = true;
          break;
        }
      }

      if (overlapped) {
        item.el.style.display = 'none';
        continue;
      }

      placed.push(rect);
      item.el.style.display = 'flex';
      item.el.style.opacity = opacity.toFixed(2);
      item.el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -100%)`;
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.layer.parentNode === this.container) {
      this.container.removeChild(this.layer);
    }
    this.items.length = 0;
  }
}
