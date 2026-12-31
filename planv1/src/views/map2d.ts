import type { CampusData } from '../config/campus';

export interface Map2DHandle {
  destroy: () => void;
}

/**
 * 阶段 0：2D 平面校验视图（含卫星底图叠加对照与坐标拾取）
 */
export function mountMap2D(
  container: HTMLElement,
  initialData?: CampusData | null,
): Map2DHandle {
  const root = document.createElement('div');
  root.className = 'relative w-full h-full bg-slate-950 text-slate-100 select-none overflow-hidden';
  root.innerHTML = `
    <canvas data-role="canvas" class="block w-full h-full cursor-grab active:cursor-grabbing"></canvas>
    <div class="fixed top-4 left-4 pointer-events-auto bg-slate-900/80 backdrop-blur-md border border-slate-700/60 rounded-xl px-4 py-3 shadow-lg max-w-md">
      <h1 class="text-sm font-semibold text-white">华中师范大学珠海附属中学 · 阶段 0 平面校验</h1>
      <p data-role="stats" class="text-xs text-slate-300 mt-1">正在加载 campus.json...</p>
      <p class="text-[11px] text-slate-400 mt-1">
        拖拽平移 · 滚轮缩放 · 点击任意位置读取局部米制坐标 (x东, y北)
      </p>
    </div>

    <div class="fixed top-16 right-4 pointer-events-auto bg-slate-900/80 backdrop-blur-md border border-slate-700/60 rounded-xl px-4 py-3 shadow-lg text-xs space-y-2 w-72">
      <div class="flex items-center justify-between">
        <span class="font-medium text-slate-200">卫星底图叠加对照</span>
        <label class="cursor-pointer px-2 py-1 rounded bg-sky-600 hover:bg-sky-500 text-white text-[11px]">
          导入截图
          <input data-role="satInput" type="file" accept="image/*" class="hidden" />
        </label>
      </div>
      <div data-role="satControls" class="hidden space-y-1.5 pt-1 border-t border-slate-700/60">
        <label class="flex items-center justify-between gap-2">
          <span class="text-slate-400">透明度</span>
          <input data-role="satOpacity" type="range" min="0" max="1" step="0.05" value="0.5" class="w-40" />
        </label>
        <label class="flex items-center justify-between gap-2">
          <span class="text-slate-400">比例(m/px)</span>
          <input data-role="satScale" type="number" step="0.02" value="0.5" class="w-24 bg-slate-800 border border-slate-700 rounded px-1.5 py-0.5 text-right" />
        </label>
        <div class="grid grid-cols-2 gap-2">
          <label class="flex items-center justify-between gap-1">
            <span class="text-slate-400">偏移X</span>
            <input data-role="satOffX" type="number" step="1" value="0" class="w-16 bg-slate-800 border border-slate-700 rounded px-1 py-0.5 text-right" />
          </label>
          <label class="flex items-center justify-between gap-1">
            <span class="text-slate-400">偏移Y</span>
            <input data-role="satOffY" type="number" step="1" value="0" class="w-16 bg-slate-800 border border-slate-700 rounded px-1 py-0.5 text-right" />
          </label>
        </div>
      </div>
      <div data-role="cursorCoord" class="pt-1 border-t border-slate-700/60 font-mono text-[11px] text-emerald-300">
        点击画布拾取坐标...
      </div>
    </div>

    <div class="fixed bottom-4 left-4 bg-slate-900/80 backdrop-blur-md border border-slate-700/60 rounded-xl px-3.5 py-2 text-xs flex items-center gap-4">
      <span class="flex items-center gap-1.5"><i class="inline-block w-3 h-3 rounded-sm bg-sky-400/70 border border-sky-300"></i>OSM 建筑</span>
      <span class="flex items-center gap-1.5"><i class="inline-block w-3 h-3 rounded-sm bg-amber-400/70 border border-amber-300"></i>手工补充/覆盖</span>
      <span class="flex items-center gap-1.5"><i class="inline-block w-3 h-1 bg-slate-400"></i>道路</span>
      <span class="flex items-center gap-1.5"><i class="inline-block w-3 h-3 rounded-sm bg-emerald-500/40 border border-emerald-400"></i>操场/绿地</span>
      <button data-role="resetViewBtn" class="ml-2 px-2 py-0.5 rounded bg-slate-700 hover:bg-slate-600 text-slate-200 cursor-pointer">重置视角</button>
    </div>
  `;
  container.appendChild(root);

  const canvas = root.querySelector('[data-role="canvas"]') as HTMLCanvasElement;
  const ctx = canvas.getContext('2d')!;
  const statsText = root.querySelector('[data-role="stats"]') as HTMLElement;
  const cursorCoord = root.querySelector('[data-role="cursorCoord"]') as HTMLElement;
  const resetViewBtn = root.querySelector('[data-role="resetViewBtn"]') as HTMLButtonElement;
  const satInput = root.querySelector('[data-role="satInput"]') as HTMLInputElement;
  const satControls = root.querySelector('[data-role="satControls"]') as HTMLElement;
  const satOpacity = root.querySelector('[data-role="satOpacity"]') as HTMLInputElement;
  const satScale = root.querySelector('[data-role="satScale"]') as HTMLInputElement;
  const satOffX = root.querySelector('[data-role="satOffX"]') as HTMLInputElement;
  const satOffY = root.querySelector('[data-role="satOffY"]') as HTMLInputElement;

  let data: CampusData | null = initialData ?? null;
  let satImg: HTMLImageElement | null = null;
  let satObjectUrl: string | null = null;
  let destroyed = false;

  // 视图变换：世界局部米制 (x东, y北) -> 屏幕像素
  let camX = 0;
  let camY = 0;
  let pxPerMeter = 1.2;
  let dragging = false;
  let lastMouseX = 0;
  let lastMouseY = 0;
  let pickedPoint: [number, number] | null = null;

  function worldToScreen(wx: number, wy: number): [number, number] {
    const sx = canvas.clientWidth / 2 + (wx - camX) * pxPerMeter;
    const sy = canvas.clientHeight / 2 - (wy - camY) * pxPerMeter;
    return [sx, sy];
  }

  function screenToWorld(sx: number, sy: number): [number, number] {
    const wx = camX + (sx - canvas.clientWidth / 2) / pxPerMeter;
    const wy = camY - (sy - canvas.clientHeight / 2) / pxPerMeter;
    return [wx, wy];
  }

  function resize() {
    if (destroyed) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.floor(canvas.clientWidth * dpr);
    canvas.height = Math.floor(canvas.clientHeight * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    draw();
  }

  function drawGrid(w: number, h: number) {
    const step = pxPerMeter < 0.4 ? 100 : pxPerMeter < 1.5 ? 50 : 20;
    const [minX, maxY] = screenToWorld(0, 0);
    const [maxX, minY] = screenToWorld(w, h);

    ctx.strokeStyle = 'rgba(148, 163, 184, 0.12)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = Math.floor(minX / step) * step; x <= maxX; x += step) {
      const [sx] = worldToScreen(x, 0);
      ctx.moveTo(sx, 0);
      ctx.lineTo(sx, h);
    }
    for (let y = Math.floor(minY / step) * step; y <= maxY; y += step) {
      const [, sy] = worldToScreen(0, y);
      ctx.moveTo(0, sy);
      ctx.lineTo(w, sy);
    }
    ctx.stroke();

    // 原点十字轴
    const [ox, oy] = worldToScreen(0, 0);
    ctx.strokeStyle = 'rgba(248, 113, 113, 0.45)';
    ctx.beginPath();
    ctx.moveTo(ox - 16, oy);
    ctx.lineTo(ox + 16, oy);
    ctx.moveTo(ox, oy - 16);
    ctx.lineTo(ox, oy + 16);
    ctx.stroke();
  }

  function draw() {
    if (destroyed) return;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    ctx.clearRect(0, 0, w, h);

    // 1. 卫星底图（若已导入）
    if (satImg) {
      const mPerPx = Number(satScale.value) || 0.5;
      const offX = Number(satOffX.value) || 0;
      const offY = Number(satOffY.value) || 0;
      const worldW = satImg.width * mPerPx;
      const worldH = satImg.height * mPerPx;
      const [sx, sy] = worldToScreen(offX - worldW / 2, offY + worldH / 2);
      ctx.save();
      ctx.globalAlpha = Number(satOpacity.value) || 0.5;
      ctx.drawImage(satImg, sx, sy, worldW * pxPerMeter, worldH * pxPerMeter);
      ctx.restore();
    }

    drawGrid(w, h);
    if (!data) return;

    // 2. 操场/绿地/水体/校界
    for (const area of data.areas) {
      if (area.points.length < 3) continue;
      ctx.beginPath();
      area.points.forEach(([x, y], idx) => {
        const [sx, sy] = worldToScreen(x, y);
        if (idx === 0) ctx.moveTo(sx, sy);
        else ctx.lineTo(sx, sy);
      });
      ctx.closePath();
      if (area.kind === 'campus_boundary') {
        ctx.strokeStyle = 'rgba(250, 204, 21, 0.85)';
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 4]);
        ctx.stroke();
        ctx.setLineDash([]);
      } else if (area.kind === 'water') {
        ctx.fillStyle = 'rgba(56, 189, 248, 0.25)';
        ctx.fill();
      } else if (area.kind === 'pitch' || area.kind === 'track') {
        ctx.fillStyle = 'rgba(16, 185, 129, 0.28)';
        ctx.strokeStyle = 'rgba(52, 211, 153, 0.7)';
        ctx.lineWidth = 1.2;
        ctx.fill();
        ctx.stroke();
      } else {
        ctx.fillStyle = 'rgba(34, 197, 94, 0.14)';
        ctx.fill();
      }
    }

    // 3. 道路
    for (const road of data.roads) {
      if (road.points.length < 2) continue;
      ctx.beginPath();
      road.points.forEach(([x, y], idx) => {
        const [sx, sy] = worldToScreen(x, y);
        if (idx === 0) ctx.moveTo(sx, sy);
        else ctx.lineTo(sx, sy);
      });
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.55)';
      ctx.lineWidth = Math.max(1, road.width * pxPerMeter * 0.45);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.stroke();
    }

    // 4. 建筑轮廓
    for (const b of data.buildings) {
      if (b.footprint.length < 3) continue;
      let cx = 0;
      let cy = 0;
      ctx.beginPath();
      b.footprint.forEach(([x, y], idx) => {
        const [sx, sy] = worldToScreen(x, y);
        if (idx === 0) ctx.moveTo(sx, sy);
        else ctx.lineTo(sx, sy);
        if (idx < b.footprint.length - 1) {
          cx += x;
          cy += y;
        }
      });
      ctx.closePath();
      const isManual = b.source !== 'osm';
      ctx.fillStyle = isManual ? 'rgba(251, 191, 36, 0.45)' : 'rgba(56, 189, 248, 0.35)';
      ctx.strokeStyle = isManual ? 'rgba(253, 224, 71, 0.95)' : 'rgba(125, 211, 252, 0.9)';
      ctx.lineWidth = 1.4;
      ctx.fill();
      ctx.stroke();

      if (pxPerMeter >= 0.6) {
        const n = Math.max(1, b.footprint.length - 1);
        const [lx, ly] = worldToScreen(cx / n, cy / n);
        ctx.fillStyle = '#f8fafc';
        ctx.font = '11px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(`${b.name} (${b.floors}F)`, lx, ly);
      }
    }

    // 5. 拾取点标记
    if (pickedPoint) {
      const [px, py] = worldToScreen(pickedPoint[0], pickedPoint[1]);
      ctx.fillStyle = '#34d399';
      ctx.beginPath();
      ctx.arc(px, py, 4, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const onMouseDown = (e: MouseEvent) => {
    dragging = true;
    lastMouseX = e.clientX;
    lastMouseY = e.clientY;
  };

  const onMouseUp = (e: MouseEvent) => {
    if (dragging && Math.hypot(e.clientX - lastMouseX, e.clientY - lastMouseY) < 4) {
      const rect = canvas.getBoundingClientRect();
      const [wx, wy] = screenToWorld(e.clientX - rect.left, e.clientY - rect.top);
      pickedPoint = [wx, wy];
      cursorCoord.textContent = `拾取坐标: x=${wx.toFixed(1)}m (东), y=${wy.toFixed(1)}m (北)`;
      draw();
    }
    dragging = false;
  };

  const onMouseMove = (e: MouseEvent) => {
    if (!dragging) return;
    const dx = e.clientX - lastMouseX;
    const dy = e.clientY - lastMouseY;
    lastMouseX = e.clientX;
    lastMouseY = e.clientY;
    camX -= dx / pxPerMeter;
    camY += dy / pxPerMeter;
    draw();
  };

  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
    pxPerMeter = Math.min(8, Math.max(0.15, pxPerMeter * factor));
    draw();
  };

  const onResetView = () => {
    camX = 0;
    camY = 0;
    pxPerMeter = 1.2;
    draw();
  };

  const onSatChange = () => {
    const file = satInput.files?.[0];
    if (!file) return;
    if (satObjectUrl) URL.revokeObjectURL(satObjectUrl);
    satObjectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      if (destroyed) return;
      satImg = img;
      satControls.classList.remove('hidden');
      draw();
    };
    img.src = satObjectUrl;
  };

  canvas.addEventListener('mousedown', onMouseDown);
  window.addEventListener('mouseup', onMouseUp);
  window.addEventListener('mousemove', onMouseMove);
  canvas.addEventListener('wheel', onWheel, { passive: false });
  resetViewBtn.addEventListener('click', onResetView);
  satInput.addEventListener('change', onSatChange);
  [satOpacity, satScale, satOffX, satOffY].forEach((el) => el.addEventListener('input', draw));
  window.addEventListener('resize', resize);

  const applyStats = (json: CampusData) => {
    statsText.textContent = `原点 WGS-84 (${json.origin.lat}, ${json.origin.lng}) · 建筑 ${json.stats.buildings} 栋 · 道路 ${json.stats.roads} 条 · 区域 ${json.stats.areas} 块`;
  };

  if (data) {
    applyStats(data);
    resize();
  } else {
    fetch('/data/campus.json')
      .then((r) => r.json())
      .then((json: CampusData) => {
        if (destroyed) return;
        data = json;
        applyStats(json);
        resize();
      })
      .catch((err: Error) => {
        if (destroyed) return;
        statsText.textContent = `加载 campus.json 失败: ${err.message}（请先运行 npm run data:build）`;
        resize();
      });
  }

  return {
    destroy: () => {
      destroyed = true;
      canvas.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('mousemove', onMouseMove);
      canvas.removeEventListener('wheel', onWheel);
      resetViewBtn.removeEventListener('click', onResetView);
      satInput.removeEventListener('change', onSatChange);
      [satOpacity, satScale, satOffX, satOffY].forEach((el) => el.removeEventListener('input', draw));
      window.removeEventListener('resize', resize);
      if (satObjectUrl) {
        URL.revokeObjectURL(satObjectUrl);
        satObjectUrl = null;
      }
      if (root.parentNode === container) {
        container.removeChild(root);
      }
    },
  };
}
