import type { CampusArea, CampusBuilding, CampusData } from '../config/campus';

interface Bounds2D {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

const COMPACT_SIZE = { width: 216, height: 172 };
const EXPANDED_SIZE = { width: 340, height: 270 };

const BUILDING_COLORS: Record<CampusBuilding['category'], { fill: string; stroke: string }> = {
  teaching: { fill: '#60a5fa', stroke: '#2563eb' },
  library: { fill: '#38bdf8', stroke: '#0284c7' },
  admin: { fill: '#94a3b8', stroke: '#475569' },
  dorm: { fill: '#fbbf24', stroke: '#d97706' },
  dining: { fill: '#fb7185', stroke: '#e11d48' },
  sports: { fill: '#34d399', stroke: '#059669' },
  gate: { fill: '#a78bfa', stroke: '#7c3aed' },
  bridge: { fill: '#d6d3d1', stroke: '#78716c' },
  corridor: { fill: '#e2e8f0', stroke: '#94a3b8' },
  other: { fill: '#cbd5e1', stroke: '#64748b' },
};

/**
 * 右下角 OSM 实时小地图
 * - 离线预渲染静态底图（水体、绿地、东操场跑道、道路、31 栋分色建筑、北向 N 标）
 * - 每帧仅在叠加层绘制玩家蓝点 + 半透明视野扇形锥
 * - 支持悬停局部坐标提示、左键点击传送、展开/收起切换
 */
export class CampusMinimap {
  private readonly container: HTMLElement;
  private readonly data: CampusData;
  private readonly onTeleport: (localX: number, localY: number) => void;

  private readonly rootEl: HTMLDivElement;
  private readonly mapWrapEl: HTMLDivElement;
  private readonly baseCanvas: HTMLCanvasElement;
  private readonly overlayCanvas: HTMLCanvasElement;
  private readonly tooltipEl: HTMLDivElement;
  private readonly toggleBtn: HTMLButtonElement;
  private readonly coordsBadgeEl: HTMLSpanElement;

  private expanded = false;
  private visible = true;
  private bounds: Bounds2D;
  private scale = 1;
  private offsetX = 0;
  private offsetY = 0;
  private cssWidth = COMPACT_SIZE.width;
  private cssHeight = COMPACT_SIZE.height;

  private lastPlayer: { x: number; y: number; yawRad: number } | null = null;
  private disposed = false;

  constructor(
    container: HTMLElement,
    data: CampusData,
    onTeleport: (localX: number, localY: number) => void,
  ) {
    this.container = container;
    this.data = data;
    this.onTeleport = onTeleport;
    this.bounds = this.computeBounds();

    // 根卡片容器（毛玻璃风格）
    this.rootEl = document.createElement('div');
    this.rootEl.className = [
      'fixed bottom-4 right-4 z-30 select-none overflow-hidden rounded-2xl',
      'border border-white/60 bg-white/80 shadow-lg backdrop-blur-md',
      'transition-[width,height] duration-200 ease-out text-slate-800',
    ].join(' ');
    this.rootEl.setAttribute('aria-label', '校园小地图');

    // 顶部栏
    const header = document.createElement('div');
    header.className =
      'flex items-center justify-between border-b border-slate-200/70 px-2.5 py-1.5 text-[11px] font-medium';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'flex items-center gap-1.5 text-slate-700';
    titleWrap.innerHTML =
      '<span class="inline-block h-1.5 w-1.5 rounded-full bg-blue-500"></span><span>校园小地图</span>';

    const rightControls = document.createElement('div');
    rightControls.className = 'flex items-center gap-1.5';

    this.coordsBadgeEl = document.createElement('span');
    this.coordsBadgeEl.className =
      'hidden rounded bg-slate-100/90 px-1.5 py-0.5 font-mono text-[10px] text-slate-500';

    this.toggleBtn = document.createElement('button');
    this.toggleBtn.type = 'button';
    this.toggleBtn.className = [
      'cursor-pointer rounded-md border border-slate-200/80 bg-white/75 px-1.5 py-0.5',
      'text-[10px] font-medium text-slate-600 transition hover:bg-white hover:text-slate-900',
    ].join(' ');
    this.toggleBtn.textContent = '展开';
    this.toggleBtn.title = '展开 / 收起小地图';
    this.toggleBtn.addEventListener('click', this.handleToggleExpand);

    rightControls.append(this.coordsBadgeEl, this.toggleBtn);
    header.append(titleWrap, rightControls);

    // 地图画布区域
    this.mapWrapEl = document.createElement('div');
    this.mapWrapEl.className = 'relative cursor-crosshair bg-slate-100/70';

    this.baseCanvas = document.createElement('canvas');
    this.baseCanvas.className = 'block h-full w-full';

    this.overlayCanvas = document.createElement('canvas');
    this.overlayCanvas.className = 'pointer-events-none absolute inset-0 block h-full w-full';

    // 悬停坐标提示浮签
    this.tooltipEl = document.createElement('div');
    this.tooltipEl.className = [
      'pointer-events-none absolute z-10 hidden -translate-x-1/2 -translate-y-full',
      'rounded-md border border-white/60 bg-slate-900/80 px-1.5 py-0.5',
      'font-mono text-[10px] whitespace-nowrap text-white shadow-sm backdrop-blur-sm',
    ].join(' ');

    // 底部操作提示
    const hintBadge = document.createElement('div');
    hintBadge.className =
      'pointer-events-none absolute right-1.5 bottom-1 rounded bg-white/75 px-1.5 py-0.5 text-[9px] text-slate-500 backdrop-blur-sm';
    hintBadge.textContent = '点击传送';

    this.mapWrapEl.append(this.baseCanvas, this.overlayCanvas, this.tooltipEl, hintBadge);
    this.mapWrapEl.addEventListener('click', this.handleMapClick);
    this.mapWrapEl.addEventListener('mousemove', this.handleMapMove);
    this.mapWrapEl.addEventListener('mouseleave', this.handleMapLeave);

    this.rootEl.append(header, this.mapWrapEl);
    this.container.appendChild(this.rootEl);

    this.applySize();
  }

  /**
   * 更新玩家当前位置与朝向（弧度，0 朝北，π/2 朝东）
   */
  public updatePlayer(localX: number, localY: number, yawRad: number): void {
    if (this.disposed) return;
    this.lastPlayer = { x: localX, y: localY, yawRad };
    this.drawPlayerOverlay();
  }

  public setVisible(visible: boolean): void {
    this.visible = visible;
    this.rootEl.classList.toggle('hidden', !visible);
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.toggleBtn.removeEventListener('click', this.handleToggleExpand);
    this.mapWrapEl.removeEventListener('click', this.handleMapClick);
    this.mapWrapEl.removeEventListener('mousemove', this.handleMapMove);
    this.mapWrapEl.removeEventListener('mouseleave', this.handleMapLeave);
    this.rootEl.remove();
  }

  private readonly handleToggleExpand = (ev: MouseEvent): void => {
    ev.stopPropagation();
    this.expanded = !this.expanded;
    this.toggleBtn.textContent = this.expanded ? '收起' : '展开';
    this.coordsBadgeEl.classList.toggle('hidden', !this.expanded);
    this.applySize();
  };

  private readonly handleMapClick = (ev: MouseEvent): void => {
    if (!this.visible) return;
    const { localX, localY } = this.clientEventToLocal(ev);
    this.onTeleport(Number(localX.toFixed(2)), Number(localY.toFixed(2)));
  };

  private readonly handleMapMove = (ev: MouseEvent): void => {
    const rect = this.mapWrapEl.getBoundingClientRect();
    const px = ev.clientX - rect.left;
    const py = ev.clientY - rect.top;
    const { localX, localY } = this.canvasToLocal(px, py);

    const xStr = localX.toFixed(0);
    const yStr = localY.toFixed(0);
    this.tooltipEl.textContent = `X ${xStr}m, Y ${yStr}m`;
    this.tooltipEl.style.left = `${Math.max(42, Math.min(this.cssWidth - 42, px))}px`;
    this.tooltipEl.style.top = `${Math.max(24, py - 8)}px`;
    this.tooltipEl.classList.remove('hidden');

    if (this.expanded) {
      this.coordsBadgeEl.textContent = `${xStr}, ${yStr}`;
    }
  };

  private readonly handleMapLeave = (): void => {
    this.tooltipEl.classList.add('hidden');
  };

  private applySize(): void {
    const size = this.expanded ? EXPANDED_SIZE : COMPACT_SIZE;
    this.cssWidth = size.width;
    this.cssHeight = size.height;

    this.mapWrapEl.style.width = `${this.cssWidth}px`;
    this.mapWrapEl.style.height = `${this.cssHeight}px`;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    for (const canvas of [this.baseCanvas, this.overlayCanvas]) {
      canvas.width = Math.round(this.cssWidth * dpr);
      canvas.height = Math.round(this.cssHeight * dpr);
      canvas.style.width = `${this.cssWidth}px`;
      canvas.style.height = `${this.cssHeight}px`;
    }

    this.updateTransform();
    this.renderBaseMap();
    this.drawPlayerOverlay();
  }

  private computeBounds(): Bounds2D {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;

    const expand = (x: number, y: number): void => {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    };

    for (const b of this.data.buildings) {
      for (const [x, y] of b.footprint) {
        expand(x, y);
      }
    }

    for (const area of this.data.areas) {
      if (area.kind === 'track' || area.kind === 'pitch' || area.kind === 'campus_boundary') {
        for (const [x, y] of area.points) {
          expand(x, y);
        }
      }
    }

    if (!Number.isFinite(minX)) {
      return { minX: -320, maxX: 360, minY: -340, maxY: 220 };
    }

    // 四周留适当边距，保证东操场与南门都舒适居中
    const padX = Math.max(24, (maxX - minX) * 0.08);
    const padY = Math.max(24, (maxY - minY) * 0.08);
    return {
      minX: minX - padX,
      maxX: maxX + padX,
      minY: minY - padY,
      maxY: maxY + padY,
    };
  }

  private updateTransform(): void {
    const worldW = Math.max(1, this.bounds.maxX - this.bounds.minX);
    const worldH = Math.max(1, this.bounds.maxY - this.bounds.minY);
    const sx = this.cssWidth / worldW;
    const sy = this.cssHeight / worldH;
    this.scale = Math.min(sx, sy);

    const drawW = worldW * this.scale;
    const drawH = worldH * this.scale;
    this.offsetX = (this.cssWidth - drawW) / 2;
    this.offsetY = (this.cssHeight - drawH) / 2;
  }

  private localToCanvas(localX: number, localY: number): [number, number] {
    const px = this.offsetX + (localX - this.bounds.minX) * this.scale;
    const py = this.offsetY + (this.bounds.maxY - localY) * this.scale;
    return [px, py];
  }

  private canvasToLocal(px: number, py: number): { localX: number; localY: number } {
    const localX = this.bounds.minX + (px - this.offsetX) / this.scale;
    const localY = this.bounds.maxY - (py - this.offsetY) / this.scale;
    return { localX, localY };
  }

  private clientEventToLocal(ev: MouseEvent): { localX: number; localY: number } {
    const rect = this.mapWrapEl.getBoundingClientRect();
    return this.canvasToLocal(ev.clientX - rect.left, ev.clientY - rect.top);
  }

  /**
   * 离线预渲染高清晰静态底图
   */
  private renderBaseMap(): void {
    const ctx = this.baseCanvas.getContext('2d');
    if (!ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // 底色
    ctx.fillStyle = '#eef2f6';
    ctx.fillRect(0, 0, this.cssWidth, this.cssHeight);

    // 校园微弱网格纹理
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
    ctx.lineWidth = 0.75;
    const gridStep = 100;
    const startX = Math.floor(this.bounds.minX / gridStep) * gridStep;
    const startY = Math.floor(this.bounds.minY / gridStep) * gridStep;
    for (let x = startX; x <= this.bounds.maxX; x += gridStep) {
      const [px] = this.localToCanvas(x, 0);
      ctx.beginPath();
      ctx.moveTo(px, 0);
      ctx.lineTo(px, this.cssHeight);
      ctx.stroke();
    }
    for (let y = startY; y <= this.bounds.maxY; y += gridStep) {
      const [, py] = this.localToCanvas(0, y);
      ctx.beginPath();
      ctx.moveTo(0, py);
      ctx.lineTo(this.cssWidth, py);
      ctx.stroke();
    }

    // 区域分层绘制：边界 -> 绿地 -> 水体 -> 跑道 -> 球场
    const drawAreas = (
      kind: CampusArea['kind'],
      fill: string | null,
      stroke: string | null,
      lineWidth = 1,
      dash: number[] = [],
    ): void => {
      for (const area of this.data.areas) {
        if (area.kind !== kind || area.points.length < 3) continue;
        this.tracePolygon(ctx, area.points);
        if (fill) {
          ctx.fillStyle = fill;
          ctx.fill();
        }
        if (stroke) {
          ctx.save();
          ctx.setLineDash(dash);
          ctx.strokeStyle = stroke;
          ctx.lineWidth = lineWidth;
          ctx.stroke();
          ctx.restore();
        }
      }
    };

    drawAreas('campus_boundary', 'rgba(255, 255, 255, 0.55)', 'rgba(100, 116, 139, 0.45)', 1, [4, 3]);
    drawAreas('green', '#cfe9cf', 'rgba(74, 163, 98, 0.35)', 0.6);
    drawAreas('water', '#bae6fd', '#38bdf8', 0.8);
    drawAreas('track', '#e07a5f', '#c2410c', 0.8);
    drawAreas('pitch', '#86efac', '#22c55e', 0.7);

    // 道路
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const road of this.data.roads) {
      if (road.points.length < 2) continue;
      ctx.beginPath();
      const [sx, sy] = this.localToCanvas(road.points[0][0], road.points[0][1]);
      ctx.moveTo(sx, sy);
      for (let i = 1; i < road.points.length; i += 1) {
        const [px, py] = this.localToCanvas(road.points[i][0], road.points[i][1]);
        ctx.lineTo(px, py);
      }
      ctx.strokeStyle = road.width >= 10 ? '#cbd5e1' : '#d8dee6';
      ctx.lineWidth = Math.max(1.2, Math.min(5, road.width * this.scale * 1.15));
      ctx.stroke();
    }

    // 建筑分色多边形
    for (const building of this.data.buildings) {
      if (building.footprint.length < 3) continue;
      const palette = BUILDING_COLORS[building.category] ?? BUILDING_COLORS.other;
      this.tracePolygon(ctx, building.footprint);
      ctx.fillStyle = palette.fill;
      ctx.fill();
      ctx.strokeStyle = palette.stroke;
      ctx.lineWidth = 0.75;
      ctx.stroke();
    }

    // 北向指南标 N
    this.drawNorthArrow(ctx);
    // 比例尺
    this.drawScaleBar(ctx);

    ctx.restore();
  }

  private tracePolygon(ctx: CanvasRenderingContext2D, points: [number, number][]): void {
    ctx.beginPath();
    const [sx, sy] = this.localToCanvas(points[0][0], points[0][1]);
    ctx.moveTo(sx, sy);
    for (let i = 1; i < points.length; i += 1) {
      const [px, py] = this.localToCanvas(points[i][0], points[i][1]);
      ctx.lineTo(px, py);
    }
    ctx.closePath();
  }

  private drawNorthArrow(ctx: CanvasRenderingContext2D): void {
    const cx = this.cssWidth - 18;
    const cy = 20;

    ctx.save();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.arc(cx, cy, 11, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // 红色北向箭头
    ctx.fillStyle = '#ef4444';
    ctx.beginPath();
    ctx.moveTo(cx, cy - 8);
    ctx.lineTo(cx - 3.2, cy - 0.5);
    ctx.lineTo(cx + 3.2, cy - 0.5);
    ctx.closePath();
    ctx.fill();

    // N 字样
    ctx.fillStyle = '#1e293b';
    ctx.font = 'bold 8px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText('N', cx, cy + 0.5);
    ctx.restore();
  }

  private drawScaleBar(ctx: CanvasRenderingContext2D): void {
    const barMeters = this.expanded ? 100 : 100;
    const barPx = barMeters * this.scale;
    if (barPx < 16 || barPx > this.cssWidth * 0.45) return;

    const x = 8;
    const y = this.cssHeight - 8;

    ctx.save();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.78)';
    ctx.fillRect(x - 3, y - 12, barPx + 6, 15);

    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x, y - 3);
    ctx.lineTo(x, y);
    ctx.lineTo(x + barPx, y);
    ctx.lineTo(x + barPx, y - 3);
    ctx.stroke();

    ctx.fillStyle = '#334155';
    ctx.font = '9px ui-monospace, SFMono-Regular, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(`${barMeters}m`, x + barPx / 2, y - 2);
    ctx.restore();
  }

  /**
   * 叠加层绘制玩家蓝点 + 半透明视野扇形锥
   */
  private drawPlayerOverlay(): void {
    const ctx = this.overlayCanvas.getContext('2d');
    if (!ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, this.cssWidth, this.cssHeight);

    if (this.lastPlayer) {
      const { x, y, yawRad } = this.lastPlayer;
      const [px, py] = this.localToCanvas(x, y);

      // 朝向：0 朝北 (canvas 负 Y)，π/2 朝东 (canvas 正 X)
      const headingCanvasRad = Math.atan2(-Math.cos(yawRad), Math.sin(yawRad));
      const coneLen = this.expanded ? 34 : 26;
      const halfFov = Math.PI / 6; // 60° 视野锥

      // 扇形视野锥
      const grad = ctx.createRadialGradient(px, py, 2, px, py, coneLen);
      grad.addColorStop(0, 'rgba(37, 99, 235, 0.42)');
      grad.addColorStop(1, 'rgba(59, 130, 246, 0.04)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.arc(px, py, coneLen, headingCanvasRad - halfFov, headingCanvasRad + halfFov);
      ctx.closePath();
      ctx.fill();

      // 蓝点光晕 + 白边
      ctx.fillStyle = 'rgba(37, 99, 235, 0.22)';
      ctx.beginPath();
      ctx.arc(px, py, 8.5, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#2563eb';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(px, py, 4.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    ctx.restore();
  }
}
