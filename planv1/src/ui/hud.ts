import type { CampusBuilding, CampusData } from '../config/campus';
import {
  TELEPORT_GROUPS,
  TELEPORT_POINTS,
  type TeleportPoint,
  setUrlTeleportHash,
} from '../config/teleports';
import {
  AVATAR_COLORS,
  type CharacterId,
  type OutfitStyle,
} from '../player/avatar';

export type HUDCameraMode = 'third' | 'first' | 'fly' | 'orbit';
export type HUDDayPreset = 'morning' | 'noon' | 'sunset' | 'night';

export interface HUDCallbacks {
  onCameraModeChange(mode: HUDCameraMode): void;
  onResetView(): void;
  onToggle2D(): void;
  onDayPresetChange(preset: HUDDayPreset): void;
  onHourChange(hour: number): void;
  onTeleport(point: TeleportPoint): void;
  onToggleLabels(visible: boolean): void;
  onSelectBuilding(buildingId: string | null): void;
  onFloorFilterChange(buildingId: string, maxFloor: number, showRoof: boolean): void;
  onResetAllFloors(): void;
  onFocusBuilding(buildingId: string): void;
  onCharacterChange?: (id: CharacterId) => void;
  onColorChange?: (hex: number) => void;
  onOutfitChange?: (outfit: OutfitStyle) => void;
  onLaughChange?: (active: boolean) => void;
}

type PopoverKind = 'time' | 'teleport' | 'floors' | 'avatar' | null;

const CAMERA_MODES: { id: HUDCameraMode; label: string }[] = [
  { id: 'third', label: '第三人称' },
  { id: 'first', label: '第一人称' },
  { id: 'fly', label: '🧹 扫帚飞' },
  { id: 'orbit', label: '上帝俯瞰' },
];

const CHARACTER_OPTIONS: { id: CharacterId; label: string; emoji: string; desc: string }[] = [
  { id: 'frog', label: '奶蛙', emoji: '🐸', desc: 'Q弹大笑' },
  { id: 'niulai', label: '牛来', emoji: '🐮', desc: '魔性喊妈妈' },
];

const OUTFIT_OPTIONS: { id: OutfitStyle; label: string }[] = [
  { id: '', label: '无校服' },
  { id: 'jacket', label: '运动外套' },
  { id: 'polo', label: '夏季 POLO' },
];

const DAY_PRESETS: { id: HUDDayPreset; label: string; hour: number }[] = [
  { id: 'morning', label: '清晨', hour: 7.25 },
  { id: 'noon', label: '白天', hour: 12.5 },
  { id: 'sunset', label: '黄昏', hour: 17.75 },
  { id: 'night', label: '夜晚', hour: 21.5 },
];

const CATEGORY_LABELS: Record<CampusBuilding['category'], string> = {
  teaching: '教学',
  dorm: '宿舍',
  dining: '食堂',
  sports: '体育',
  admin: '行政',
  library: '图书馆',
  gate: '校门',
  corridor: '连廊',
  bridge: '连桥',
  other: '其他',
};

const ZONE_LABELS: Record<CampusBuilding['zone'], string> = {
  west: '西区',
  east: '东区',
  shared: '东西共享',
  unknown: '未分区',
};

function formatHour(hour: number): string {
  const clamped = ((hour % 24) + 24) % 24;
  const h = Math.floor(clamped);
  const m = Math.floor((clamped - h) * 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function formatTriangles(tris: number): string {
  if (tris >= 1_000_000) return `${(tris / 1_000_000).toFixed(2)}M`;
  if (tris >= 1_000) return `${(tris / 1_000).toFixed(1)}k`;
  return `${Math.round(tris)}`;
}

function getHintForMode(mode: HUDCameraMode): string {
  switch (mode) {
    case 'fly':
      return 'WASD 骑扫帚飞 · Space 上升 · C/Q 下降 · Shift 加速 · V 切视角';
    case 'orbit':
      return '左键旋转 · 右键平移 · 滚轮缩放 · 点击建筑分层看';
    case 'third':
    case 'first':
    default:
      return 'WASD 移动 · Shift 冲刺 · Space 跳跃 · E 笑/喊妈妈 · F 操场踢球 · V 切视角';
  }
}

function extractFloorNumber(hitNodeName: string, fallbackFloors: number): number {
  const match = /_F(\d+)$/i.exec(hitNodeName);
  if (!match) return fallbackFloors;
  const n = Number(match[1]);
  return Number.isFinite(n) && n >= 1 ? n : fallbackFloors;
}

/**
 * 华师珠海附中 3D 校园漫游毛玻璃 HUD
 * - 左上角：标题 + 4 视角胶囊按钮 + 可折叠性能统计行
 * - 右上角：昼夜 / 传送 / 分层 / 楼名 / 2D 校验 工具条及毛玻璃弹出卡
 * - 左下角：建筑分层查看浮卡（点击楼栋或列表选中后弹出）
 * - 底部中央：随视角动态更新的按键提示条（可关闭）
 */
export class CampusHUD {
  private readonly container: HTMLElement;
  private readonly data: CampusData;
  private readonly callbacks: HUDCallbacks;

  private readonly rootEl: HTMLDivElement;
  private readonly topLeftCard: HTMLDivElement;
  private readonly topRightWrap: HTMLDivElement;
  private readonly popoverContainer: HTMLDivElement;
  private readonly inspectorCard: HTMLDivElement;
  private readonly bottomDock: HTMLDivElement;
  private readonly laughBtn: HTMLButtonElement;
  private readonly hintBar: HTMLDivElement;
  private readonly hintTextEl: HTMLSpanElement;

  private readonly modeButtons = new Map<HUDCameraMode, HTMLButtonElement>();
  private readonly presetButtons = new Map<HUDDayPreset, HTMLButtonElement>();
  private readonly characterButtons = new Map<CharacterId, HTMLButtonElement>();
  private readonly outfitButtons = new Map<OutfitStyle, HTMLButtonElement>();
  private readonly colorButtons = new Map<number, HTMLButtonElement>();
  private readonly toolbarButtons: {
    time: HTMLButtonElement;
    teleport: HTMLButtonElement;
    floors: HTMLButtonElement;
    avatar: HTMLButtonElement;
    labels: HTMLButtonElement;
    mode2d: HTMLButtonElement;
  };

  private readonly perfToggleBtn: HTMLButtonElement;
  private readonly perfPanel: HTMLDivElement;
  private readonly fpsDot: HTMLSpanElement;
  private readonly fpsText: HTMLSpanElement;
  private readonly drawCallText: HTMLSpanElement;
  private readonly triText: HTMLSpanElement;
  private readonly summaryText: HTMLSpanElement;
  private readonly coordText: HTMLSpanElement;

  private readonly timeSlider: HTMLInputElement;
  private readonly timeReadout: HTMLSpanElement;
  private readonly toastEl: HTMLDivElement;

  // 建筑分层查看浮卡子元素
  private readonly inspectorTitle: HTMLDivElement;
  private readonly inspectorMeta: HTMLDivElement;
  private readonly inspectorNode: HTMLDivElement;
  private readonly floorSlider: HTMLInputElement;
  private readonly floorLabel: HTMLSpanElement;
  private readonly roofCheckbox: HTMLInputElement;

  private currentMode: HUDCameraMode = 'third';
  private currentHour = 10.5;
  private currentCharacter: CharacterId = 'frog';
  private currentColor: number = AVATAR_COLORS[0].hex;
  private currentOutfit: OutfitStyle = '';
  private laughPressed = false;
  private labelsVisible = true;
  private is2DMode = false;
  private hudVisible = true;
  private perfExpanded = false;
  private activePopover: PopoverKind = null;
  private selectedBuilding: CampusBuilding | null = null;
  private currentMaxFloor = 1;
  private currentShowRoof = true;
  private hintDismissed = false;
  private toastTimer: number | null = null;
  private disposed = false;

  constructor(container: HTMLElement, data: CampusData, callbacks: HUDCallbacks) {
    this.container = container;
    this.data = data;
    this.callbacks = callbacks;

    this.rootEl = document.createElement('div');
    this.rootEl.className = 'pointer-events-none fixed inset-0 z-30 text-slate-800';

    // === 1. 左上角主卡片 ===
    this.topLeftCard = document.createElement('div');
    this.topLeftCard.className = [
      'pointer-events-auto fixed top-4 left-4 max-w-[min(92vw,376px)] rounded-2xl',
      'border border-white/60 bg-white/78 p-3 shadow-lg backdrop-blur-md transition-colors',
    ].join(' ');

    const headerRow = document.createElement('div');
    headerRow.className = 'flex items-center justify-between gap-3';

    const titleEl = document.createElement('div');
    titleEl.innerHTML =
      '<div class="text-[13px] font-semibold tracking-tight text-slate-900">华师珠海附中 · 3D 校园漫游</div>';

    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = [
      'shrink-0 cursor-pointer rounded-full border border-slate-200/80 bg-white/75 px-2.5 py-0.5',
      'text-[11px] font-medium text-slate-600 transition hover:bg-white hover:text-slate-900',
    ].join(' ');
    resetBtn.textContent = '重置视角';
    resetBtn.addEventListener('click', () => this.callbacks.onResetView());

    headerRow.append(titleEl, resetBtn);

    // 4 个视角模式胶囊按钮
    const modeBar = document.createElement('div');
    modeBar.className =
      'mt-2.5 grid grid-cols-4 gap-1 rounded-xl bg-slate-900/5 p-1 ring-1 ring-slate-200/60';
    for (const item of CAMERA_MODES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className =
        'cursor-pointer rounded-lg px-2 py-1 text-[11px] font-medium transition select-none whitespace-nowrap';
      btn.textContent = item.label;
      btn.addEventListener('click', () => {
        this.setCameraMode(item.id);
        this.callbacks.onCameraModeChange(item.id);
      });
      this.modeButtons.set(item.id, btn);
      modeBar.appendChild(btn);
    }

    // 可折叠性能统计行
    const perfBar = document.createElement('div');
    perfBar.className = 'mt-2 border-t border-slate-200/70 pt-1.5';

    this.perfToggleBtn = document.createElement('button');
    this.perfToggleBtn.type = 'button';
    this.perfToggleBtn.className =
      'flex w-full cursor-pointer items-center justify-between text-[11px] text-slate-600 hover:text-slate-900';

    const fpsWrap = document.createElement('div');
    fpsWrap.className = 'flex items-center gap-1.5 font-mono';
    this.fpsDot = document.createElement('span');
    this.fpsDot.className = 'inline-block h-2 w-2 rounded-full bg-emerald-500';
    this.fpsText = document.createElement('span');
    this.fpsText.className = 'font-semibold text-slate-800';
    this.fpsText.textContent = '-- FPS';
    this.drawCallText = document.createElement('span');
    this.drawCallText.className = 'text-slate-500';
    this.drawCallText.textContent = 'DC --';
    this.triText = document.createElement('span');
    this.triText.className = 'text-slate-500';
    this.triText.textContent = 'Tris --';
    fpsWrap.append(this.fpsDot, this.fpsText, this.drawCallText, this.triText);

    const perfChevron = document.createElement('span');
    perfChevron.className = 'text-[10px] text-slate-400';
    perfChevron.textContent = '详情 ▾';

    this.perfToggleBtn.append(fpsWrap, perfChevron);
    this.perfToggleBtn.addEventListener('click', () => {
      this.perfExpanded = !this.perfExpanded;
      this.perfPanel.classList.toggle('hidden', !this.perfExpanded);
      perfChevron.textContent = this.perfExpanded ? '收起 ▴' : '详情 ▾';
    });

    this.perfPanel = document.createElement('div');
    this.perfPanel.className = 'mt-1.5 hidden space-y-1 text-[11px] text-slate-600';

    this.summaryText = document.createElement('div');
    this.summaryText.textContent = `建筑 ${data.stats.buildings} 栋 · 道路 ${data.stats.roads} 条 · 区域 ${data.stats.areas} 处`;

    this.coordText = document.createElement('div');
    this.coordText.className = 'font-mono text-[10px] text-slate-500';
    this.coordText.textContent = '位置: X --, Y --, Z --';

    this.perfPanel.append(this.summaryText, this.coordText);
    perfBar.append(this.perfToggleBtn, this.perfPanel);
    this.topLeftCard.append(headerRow, modeBar, perfBar);

    // === 2. 右上角紧凑工具条 + 弹出卡 ===
    this.topRightWrap = document.createElement('div');
    this.topRightWrap.className =
      'pointer-events-auto fixed top-4 right-4 flex flex-col items-end gap-2';

    const toolbar = document.createElement('div');
    toolbar.className = [
      'flex flex-wrap items-center justify-end gap-1 rounded-2xl',
      'border border-white/60 bg-white/78 p-1 shadow-lg backdrop-blur-md transition-colors',
    ].join(' ');

    const makeToolBtn = (label: string, onClick: () => void): HTMLButtonElement => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className =
        'cursor-pointer rounded-xl px-2.5 py-1.5 text-[11px] font-medium transition select-none whitespace-nowrap';
      btn.textContent = label;
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        onClick();
      });
      return btn;
    };

    this.toolbarButtons = {
      time: makeToolBtn('昼夜', () => this.togglePopover('time')),
      teleport: makeToolBtn('传送', () => this.togglePopover('teleport')),
      floors: makeToolBtn('分层', () => this.togglePopover('floors')),
      avatar: makeToolBtn('装扮', () => this.togglePopover('avatar')),
      labels: makeToolBtn('楼名', () => {
        this.setLabelsVisible(!this.labelsVisible);
        this.callbacks.onToggleLabels(this.labelsVisible);
      }),
      mode2d: makeToolBtn('2D 校验', () => this.callbacks.onToggle2D()),
    };

    toolbar.append(
      this.toolbarButtons.time,
      this.toolbarButtons.teleport,
      this.toolbarButtons.floors,
      this.toolbarButtons.avatar,
      this.toolbarButtons.labels,
      this.toolbarButtons.mode2d,
    );

    this.popoverContainer = document.createElement('div');
    this.popoverContainer.className = [
      'hidden w-[min(90vw,310px)] overflow-hidden rounded-2xl',
      'border border-white/60 bg-white/86 shadow-xl backdrop-blur-md',
    ].join(' ');

    // 昼夜滑块组件（提前创建以便 setHour 更新）
    this.timeSlider = document.createElement('input');
    this.timeSlider.type = 'range';
    this.timeSlider.min = '0';
    this.timeSlider.max = '24';
    this.timeSlider.step = '0.05';
    this.timeSlider.value = String(this.currentHour);
    this.timeSlider.className = 'w-full accent-blue-600 cursor-pointer';
    this.timeSlider.addEventListener('input', () => {
      const h = Number(this.timeSlider.value);
      this.setHour(h);
      this.callbacks.onHourChange(h);
    });

    this.timeReadout = document.createElement('span');
    this.timeReadout.className = 'font-mono text-xs font-semibold text-slate-800';
    this.timeReadout.textContent = formatHour(this.currentHour);

    // 轻量提示 toast
    this.toastEl = document.createElement('div');
    this.toastEl.className = [
      'pointer-events-none hidden rounded-full bg-slate-900/80 px-3 py-1 text-[11px] font-medium',
      'text-white shadow-md backdrop-blur-sm',
    ].join(' ');

    this.topRightWrap.append(toolbar, this.popoverContainer, this.toastEl);

    // === 3. 左下角建筑分层查看浮卡 ===
    this.inspectorCard = document.createElement('div');
    this.inspectorCard.className = [
      'pointer-events-auto fixed bottom-4 left-4 hidden w-[min(90vw,288px)] rounded-2xl',
      'border border-white/60 bg-white/84 p-3 shadow-xl backdrop-blur-md',
    ].join(' ');

    const inspHeader = document.createElement('div');
    inspHeader.className = 'flex items-start justify-between gap-2';

    const inspTitleWrap = document.createElement('div');
    this.inspectorTitle = document.createElement('div');
    this.inspectorTitle.className = 'text-[13px] font-semibold text-slate-900';
    this.inspectorMeta = document.createElement('div');
    this.inspectorMeta.className = 'mt-0.5 text-[11px] text-slate-500';
    inspTitleWrap.append(this.inspectorTitle, this.inspectorMeta);

    const inspCloseBtn = document.createElement('button');
    inspCloseBtn.type = 'button';
    inspCloseBtn.className =
      'cursor-pointer rounded-full px-1.5 py-0.5 text-sm leading-none text-slate-400 hover:bg-slate-200/60 hover:text-slate-700';
    inspCloseBtn.textContent = '×';
    inspCloseBtn.title = '关闭分层卡';
    inspCloseBtn.addEventListener('click', () => {
      this.hideBuildingInspector();
      this.callbacks.onSelectBuilding(null);
    });

    inspHeader.append(inspTitleWrap, inspCloseBtn);

    this.inspectorNode = document.createElement('div');
    this.inspectorNode.className =
      'mt-2 rounded-lg bg-slate-900/5 px-2 py-1 font-mono text-[10px] text-slate-600';

    const sliderWrap = document.createElement('div');
    sliderWrap.className = 'mt-2.5';
    const sliderHead = document.createElement('div');
    sliderHead.className = 'mb-1 flex items-center justify-between text-[11px]';
    const sliderTitle = document.createElement('span');
    sliderTitle.className = 'font-medium text-slate-700';
    sliderTitle.textContent = '逐层查看';
    this.floorLabel = document.createElement('span');
    this.floorLabel.className = 'font-mono font-semibold text-blue-600';
    sliderHead.append(sliderTitle, this.floorLabel);

    this.floorSlider = document.createElement('input');
    this.floorSlider.type = 'range';
    this.floorSlider.min = '1';
    this.floorSlider.max = '1';
    this.floorSlider.step = '1';
    this.floorSlider.value = '1';
    this.floorSlider.className = 'w-full accent-blue-600 cursor-pointer';
    this.floorSlider.addEventListener('input', () => {
      if (!this.selectedBuilding) return;
      this.currentMaxFloor = Number(this.floorSlider.value);
      this.updateFloorLabel();
      this.callbacks.onFloorFilterChange(
        this.selectedBuilding.id,
        this.currentMaxFloor,
        this.currentShowRoof,
      );
    });
    sliderWrap.append(sliderHead, this.floorSlider);

    const roofRow = document.createElement('label');
    roofRow.className =
      'mt-2 flex cursor-pointer items-center justify-between rounded-lg bg-white/60 px-2 py-1 text-[11px] text-slate-700';
    const roofText = document.createElement('span');
    roofText.textContent = '显示屋顶';
    this.roofCheckbox = document.createElement('input');
    this.roofCheckbox.type = 'checkbox';
    this.roofCheckbox.checked = true;
    this.roofCheckbox.className = 'h-3.5 w-3.5 accent-blue-600 cursor-pointer';
    this.roofCheckbox.addEventListener('change', () => {
      if (!this.selectedBuilding) return;
      this.currentShowRoof = this.roofCheckbox.checked;
      this.callbacks.onFloorFilterChange(
        this.selectedBuilding.id,
        this.currentMaxFloor,
        this.currentShowRoof,
      );
    });
    roofRow.append(roofText, this.roofCheckbox);

    const inspActions = document.createElement('div');
    inspActions.className = 'mt-2.5 flex gap-1.5';

    const focusBtn = document.createElement('button');
    focusBtn.type = 'button';
    focusBtn.className =
      'flex-1 cursor-pointer rounded-xl bg-blue-600 px-2.5 py-1.5 text-[11px] font-medium text-white transition hover:bg-blue-700';
    focusBtn.textContent = '聚焦此楼';
    focusBtn.addEventListener('click', () => {
      if (this.selectedBuilding) this.callbacks.onFocusBuilding(this.selectedBuilding.id);
    });

    const resetFloorsBtn = document.createElement('button');
    resetFloorsBtn.type = 'button';
    resetFloorsBtn.className =
      'flex-1 cursor-pointer rounded-xl border border-slate-200 bg-white/80 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 transition hover:bg-white';
    resetFloorsBtn.textContent = '全部复原';
    resetFloorsBtn.addEventListener('click', () => {
      this.callbacks.onResetAllFloors();
      if (this.selectedBuilding) {
        this.currentMaxFloor = Math.max(1, this.selectedBuilding.floors);
        this.currentShowRoof = true;
        this.floorSlider.value = String(this.currentMaxFloor);
        this.roofCheckbox.checked = true;
        this.updateFloorLabel();
      }
    });

    inspActions.append(focusBtn, resetFloorsBtn);
    this.inspectorCard.append(inspHeader, this.inspectorNode, sliderWrap, roofRow, inspActions);

    // === 4. 底部中央动作快捷按钮 + 按键提示条 ===
    this.bottomDock = document.createElement('div');
    this.bottomDock.className =
      'pointer-events-none fixed bottom-4 left-1/2 z-20 flex -translate-x-1/2 items-center gap-2';

    this.laughBtn = document.createElement('button');
    this.laughBtn.type = 'button';
    this.laughBtn.className = this.getLaughButtonClass(false);
    this.laughBtn.style.touchAction = 'none';
    this.laughBtn.textContent = this.getLaughButtonLabel();
    this.laughBtn.title = '按住触发角色动作与音效（快捷键 E）';

    const releaseLaugh = (): void => {
      if (!this.laughPressed) return;
      this.laughPressed = false;
      this.laughBtn.className = this.getLaughButtonClass(false);
      this.callbacks.onLaughChange?.(false);
    };

    this.laughBtn.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      try {
        this.laughBtn.setPointerCapture(ev.pointerId);
      } catch {
        // ignore if pointer capture is unavailable
      }
      if (!this.laughPressed) {
        this.laughPressed = true;
        this.laughBtn.className = this.getLaughButtonClass(true);
        this.callbacks.onLaughChange?.(true);
      }
    });
    this.laughBtn.addEventListener('pointerup', releaseLaugh);
    this.laughBtn.addEventListener('pointercancel', releaseLaugh);
    this.laughBtn.addEventListener('lostpointercapture', releaseLaugh);

    this.hintBar = document.createElement('div');
    this.hintBar.className = [
      'pointer-events-auto flex items-center gap-2 rounded-full border border-white/60',
      'bg-white/78 px-3.5 py-1.5 text-[11px] font-medium whitespace-nowrap text-slate-700',
      'shadow-lg backdrop-blur-md',
    ].join(' ');

    this.hintTextEl = document.createElement('span');
    this.hintTextEl.textContent = getHintForMode(this.currentMode);

    const hintCloseBtn = document.createElement('button');
    hintCloseBtn.type = 'button';
    hintCloseBtn.className =
      'cursor-pointer rounded-full px-1 text-slate-400 transition hover:text-slate-800';
    hintCloseBtn.textContent = '×';
    hintCloseBtn.title = '隐藏提示';
    hintCloseBtn.addEventListener('click', () => {
      this.hintDismissed = true;
      this.hintBar.classList.add('hidden');
    });

    this.hintBar.append(this.hintTextEl, hintCloseBtn);
    this.bottomDock.append(this.laughBtn, this.hintBar);

    this.rootEl.append(this.topLeftCard, this.topRightWrap, this.inspectorCard, this.bottomDock);
    this.container.appendChild(this.rootEl);

    // 点击外部关闭弹出层
    document.addEventListener('pointerdown', this.handleDocumentPointerDown);

    // 初始化样式态
    this.setCameraMode(this.currentMode);
    this.setLabelsVisible(this.labelsVisible);
    this.setHour(this.currentHour);
    this.updateToolbarStyles();
  }

  public setCameraMode(mode: HUDCameraMode): void {
    this.currentMode = mode;
    for (const [id, btn] of this.modeButtons.entries()) {
      const active = id === mode;
      btn.className = active
        ? 'cursor-pointer rounded-lg bg-blue-600 px-2 py-1 text-[11px] font-semibold text-white shadow-sm transition select-none whitespace-nowrap'
        : 'cursor-pointer rounded-lg px-2 py-1 text-[11px] font-medium text-slate-600 transition hover:bg-white/70 hover:text-slate-900 select-none whitespace-nowrap';
    }
    this.hintTextEl.textContent = getHintForMode(mode);

    const isWalkMode = mode === 'third' || mode === 'first';
    this.laughBtn.classList.toggle('hidden', !isWalkMode);
    if (!isWalkMode && this.laughPressed) {
      this.laughPressed = false;
      this.laughBtn.className = `${this.getLaughButtonClass(false)} hidden`;
      this.callbacks.onLaughChange?.(false);
    }
  }

  public setAppearanceState(state: {
    character: CharacterId;
    color: number;
    outfit: OutfitStyle;
  }): void {
    this.currentCharacter = state.character;
    this.currentColor = state.color;
    this.currentOutfit = state.outfit;
    this.laughBtn.textContent = this.getLaughButtonLabel();
    this.updateAvatarPopoverStyles();
  }

  public setHour(hour: number): void {
    const clamped = Math.max(0, Math.min(24, hour));
    this.currentHour = clamped;
    this.timeSlider.value = String(clamped);
    this.timeReadout.textContent = formatHour(clamped);

    // 夜晚微调毛玻璃底色，保持高对比度清晰可读
    const isNight = clamped < 6 || clamped >= 19.5;
    this.topLeftCard.classList.toggle('bg-white/88', isNight);
    this.topLeftCard.classList.toggle('bg-white/78', !isNight);
    this.updatePresetButtonStyles();
  }

  public setLabelsVisible(visible: boolean): void {
    this.labelsVisible = visible;
    this.updateToolbarStyles();
  }

  public setPerfStats(stats: {
    fps: number;
    drawCalls: number;
    triangles: number;
    x?: number;
    y?: number;
    z?: number;
  }): void {
    const fps = Math.round(stats.fps);
    this.fpsText.textContent = `${fps} FPS`;
    this.drawCallText.textContent = `DC ${stats.drawCalls}`;
    this.triText.textContent = `Tris ${formatTriangles(stats.triangles)}`;

    this.fpsDot.classList.remove('bg-emerald-500', 'bg-amber-400', 'bg-rose-500');
    if (fps >= 50) {
      this.fpsDot.classList.add('bg-emerald-500');
    } else if (fps >= 30) {
      this.fpsDot.classList.add('bg-amber-400');
    } else {
      this.fpsDot.classList.add('bg-rose-500');
    }

    if (stats.x !== undefined && stats.y !== undefined) {
      const zStr = stats.z !== undefined ? stats.z.toFixed(1) : '--';
      this.coordText.textContent = `位置: X ${stats.x.toFixed(1)}m, Y ${stats.y.toFixed(1)}m, Z ${zStr}m`;
    }
  }

  public setCampusSummary(text: string): void {
    this.summaryText.textContent = text;
  }

  public showBuildingInspector(building: CampusBuilding, hitNodeName: string): void {
    this.selectedBuilding = building;
    const totalFloors = Math.max(1, building.floors);
    const totalHeight = building.baseHeight + totalFloors * building.floorHeight;
    const hitFloor = extractFloorNumber(hitNodeName, totalFloors);

    this.currentMaxFloor = totalFloors;
    this.currentShowRoof = true;

    this.inspectorTitle.textContent = building.name || building.id;
    const cat = CATEGORY_LABELS[building.category] ?? building.category;
    const zone = ZONE_LABELS[building.zone] ?? building.zone;
    this.inspectorMeta.textContent = `${cat} · ${zone} · 共 ${totalFloors} 层 · 约 ${totalHeight.toFixed(1)}m`;
    this.inspectorNode.textContent = `组 B_${building.id}  |  命中 ${hitNodeName || `B_${building.id}_F${hitFloor}`}`;

    this.floorSlider.min = '1';
    this.floorSlider.max = String(totalFloors);
    this.floorSlider.value = String(this.currentMaxFloor);
    this.roofCheckbox.checked = true;
    this.updateFloorLabel();

    if (this.hudVisible && !this.is2DMode) {
      this.inspectorCard.classList.remove('hidden');
    }
  }

  public hideBuildingInspector(): void {
    this.selectedBuilding = null;
    this.inspectorCard.classList.add('hidden');
  }

  public setVisible(visible: boolean): void {
    this.hudVisible = visible;
    this.topLeftCard.classList.toggle('hidden', !visible);
    this.popoverContainer.classList.toggle('hidden', !visible || this.activePopover === null);
    this.inspectorCard.classList.toggle('hidden', !visible || this.selectedBuilding === null);
    this.bottomDock.classList.toggle('hidden', !visible);
    this.hintBar.classList.toggle('hidden', !visible || this.hintDismissed);

    // 2D 模式下仅保留右上角切回按钮
    this.toolbarButtons.time.classList.toggle('hidden', !visible);
    this.toolbarButtons.teleport.classList.toggle('hidden', !visible);
    this.toolbarButtons.floors.classList.toggle('hidden', !visible);
    this.toolbarButtons.avatar.classList.toggle('hidden', !visible);
    this.toolbarButtons.labels.classList.toggle('hidden', !visible);
  }

  public set2DMode(is2D: boolean): void {
    this.is2DMode = is2D;
    this.toolbarButtons.mode2d.textContent = is2D ? '返回 3D' : '2D 校验';
    this.setVisible(!is2D);
    this.updateToolbarStyles();
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    document.removeEventListener('pointerdown', this.handleDocumentPointerDown);
    if (this.toastTimer !== null) {
      window.clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }
    this.rootEl.remove();
  }

  private readonly handleDocumentPointerDown = (ev: PointerEvent): void => {
    if (this.activePopover === null) return;
    const target = ev.target as Node | null;
    if (target && this.topRightWrap.contains(target)) return;
    this.activePopover = null;
    this.popoverContainer.classList.add('hidden');
    this.updateToolbarStyles();
  };

  private togglePopover(kind: Exclude<PopoverKind, null>): void {
    if (this.activePopover === kind) {
      this.activePopover = null;
      this.popoverContainer.classList.add('hidden');
      this.updateToolbarStyles();
      return;
    }
    this.activePopover = kind;
    this.renderPopoverContent(kind);
    this.popoverContainer.classList.remove('hidden');
    this.updateToolbarStyles();
  }

  private updateToolbarStyles(): void {
    const styleBtn = (btn: HTMLButtonElement, active: boolean, accent = false): void => {
      if (active) {
        btn.className = accent
          ? 'cursor-pointer rounded-xl bg-blue-600 px-2.5 py-1.5 text-[11px] font-semibold text-white shadow-sm transition select-none whitespace-nowrap'
          : 'cursor-pointer rounded-xl bg-slate-900/85 px-2.5 py-1.5 text-[11px] font-semibold text-white shadow-sm transition select-none whitespace-nowrap';
      } else {
        btn.className =
          'cursor-pointer rounded-xl px-2.5 py-1.5 text-[11px] font-medium text-slate-700 transition hover:bg-slate-900/8 select-none whitespace-nowrap';
      }
    };

    styleBtn(this.toolbarButtons.time, this.activePopover === 'time', true);
    styleBtn(this.toolbarButtons.teleport, this.activePopover === 'teleport', true);
    styleBtn(this.toolbarButtons.floors, this.activePopover === 'floors', true);
    styleBtn(this.toolbarButtons.avatar, this.activePopover === 'avatar', true);
    styleBtn(this.toolbarButtons.labels, this.labelsVisible, true);
    styleBtn(this.toolbarButtons.mode2d, this.is2DMode, false);
  }

  private updatePresetButtonStyles(): void {
    for (const preset of DAY_PRESETS) {
      const btn = this.presetButtons.get(preset.id);
      if (!btn) continue;
      const active = Math.abs(this.currentHour - preset.hour) < 0.75;
      btn.className = active
        ? 'cursor-pointer rounded-xl bg-blue-600 px-2 py-1 text-[11px] font-semibold text-white shadow-sm transition'
        : 'cursor-pointer rounded-xl border border-slate-200/80 bg-white/80 px-2 py-1 text-[11px] font-medium text-slate-700 transition hover:bg-white';
    }
  }

  private updateFloorLabel(): void {
    const total = this.selectedBuilding ? Math.max(1, this.selectedBuilding.floors) : 1;
    this.floorLabel.textContent =
      this.currentMaxFloor >= total ? `全部 ${total} 层` : `1 ~ ${this.currentMaxFloor} 层`;
  }

  private getLaughButtonLabel(): string {
    return this.currentCharacter === 'niulai' ? '🐮 喊妈妈 (E)' : '🐸 按住大笑 (E)';
  }

  private getLaughButtonClass(pressed: boolean): string {
    return pressed
      ? 'pointer-events-auto cursor-pointer rounded-full border border-amber-400/90 bg-amber-500 px-3.5 py-1.5 text-[11px] font-semibold whitespace-nowrap text-white shadow-lg scale-95 transition select-none'
      : 'pointer-events-auto cursor-pointer rounded-full border border-white/60 bg-white/82 px-3.5 py-1.5 text-[11px] font-semibold whitespace-nowrap text-slate-800 shadow-lg backdrop-blur-md transition hover:bg-white hover:text-amber-700 select-none';
  }

  private updateAvatarPopoverStyles(): void {
    for (const [id, btn] of this.characterButtons.entries()) {
      const active = id === this.currentCharacter;
      btn.className = active
        ? 'flex cursor-pointer flex-col items-center gap-0.5 rounded-xl border border-blue-500 bg-blue-600/10 px-3 py-2 text-center shadow-sm ring-1 ring-blue-500/30 transition'
        : 'flex cursor-pointer flex-col items-center gap-0.5 rounded-xl border border-slate-200/80 bg-white/75 px-3 py-2 text-center transition hover:border-blue-300 hover:bg-blue-50/50';
    }

    for (const [id, btn] of this.outfitButtons.entries()) {
      const active = id === this.currentOutfit;
      btn.className = active
        ? 'cursor-pointer rounded-full bg-blue-600 px-2.5 py-1 text-[11px] font-semibold text-white shadow-sm transition whitespace-nowrap'
        : 'cursor-pointer rounded-full border border-slate-200/80 bg-white/80 px-2.5 py-1 text-[11px] font-medium text-slate-700 transition hover:bg-white whitespace-nowrap';
    }

    for (const [hex, btn] of this.colorButtons.entries()) {
      const active = hex === this.currentColor;
      btn.className = active
        ? 'h-7 w-7 cursor-pointer rounded-full border border-black/15 shadow-sm ring-2 ring-blue-600 ring-offset-2 ring-offset-white/90 transition scale-105'
        : 'h-7 w-7 cursor-pointer rounded-full border border-black/15 shadow-sm transition hover:scale-110';
    }
  }

  private renderPopoverContent(kind: Exclude<PopoverKind, null>): void {
    this.popoverContainer.replaceChildren();
    if (kind === 'time') {
      this.renderTimePopover();
    } else if (kind === 'teleport') {
      this.renderTeleportPopover();
    } else if (kind === 'avatar') {
      this.renderAvatarPopover();
    } else {
      this.renderFloorsPopover();
    }
  }

  private renderAvatarPopover(): void {
    const wrap = document.createElement('div');
    wrap.className = 'space-y-3 p-3';

    const head = document.createElement('div');
    head.className = 'flex items-center justify-between';
    const title = document.createElement('span');
    title.className = 'text-xs font-semibold text-slate-800';
    title.textContent = '角色装扮';
    const sub = document.createElement('span');
    sub.className = 'text-[10px] text-slate-500';
    sub.textContent = '华师附中定制';
    head.append(title, sub);
    wrap.appendChild(head);

    // 1. 角色切换
    const charSection = document.createElement('div');
    const charLabel = document.createElement('div');
    charLabel.className = 'mb-1.5 text-[10px] font-semibold tracking-wider text-slate-400';
    charLabel.textContent = '角色切换';

    const charGrid = document.createElement('div');
    charGrid.className = 'grid grid-cols-2 gap-2';
    this.characterButtons.clear();
    for (const opt of CHARACTER_OPTIONS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.innerHTML = `<div class="text-lg leading-tight">${opt.emoji}</div><div class="text-[11px] font-semibold text-slate-800">${opt.label}</div><div class="text-[10px] text-slate-500">${opt.desc}</div>`;
      btn.addEventListener('click', () => {
        this.currentCharacter = opt.id;
        this.laughBtn.textContent = this.getLaughButtonLabel();
        this.updateAvatarPopoverStyles();
        this.callbacks.onCharacterChange?.(opt.id);
      });
      this.characterButtons.set(opt.id, btn);
      charGrid.appendChild(btn);
    }
    charSection.append(charLabel, charGrid);

    // 2. 校服换装
    const outfitSection = document.createElement('div');
    const outfitLabel = document.createElement('div');
    outfitLabel.className = 'mb-1.5 text-[10px] font-semibold tracking-wider text-slate-400';
    outfitLabel.textContent = '校服换装（华师附中）';

    const outfitRow = document.createElement('div');
    outfitRow.className = 'grid grid-cols-3 gap-1.5';
    this.outfitButtons.clear();
    for (const opt of OUTFIT_OPTIONS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = opt.label;
      btn.addEventListener('click', () => {
        this.currentOutfit = opt.id;
        this.updateAvatarPopoverStyles();
        this.callbacks.onOutfitChange?.(opt.id);
      });
      this.outfitButtons.set(opt.id, btn);
      outfitRow.appendChild(btn);
    }
    outfitSection.append(outfitLabel, outfitRow);

    // 3. 皮肤染色
    const colorSection = document.createElement('div');
    const colorLabel = document.createElement('div');
    colorLabel.className = 'mb-1.5 text-[10px] font-semibold tracking-wider text-slate-400';
    colorLabel.textContent = '皮肤染色';

    const colorRow = document.createElement('div');
    colorRow.className = 'flex items-center justify-between gap-1.5 px-0.5 py-0.5';
    this.colorButtons.clear();
    for (const c of AVATAR_COLORS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.title = c.name;
      btn.setAttribute('aria-label', c.name);
      btn.style.backgroundColor = c.css;
      btn.addEventListener('click', () => {
        this.currentColor = c.hex;
        this.updateAvatarPopoverStyles();
        this.callbacks.onColorChange?.(c.hex);
      });
      this.colorButtons.set(c.hex, btn);
      colorRow.appendChild(btn);
    }
    colorSection.append(colorLabel, colorRow);

    this.updateAvatarPopoverStyles();
    wrap.append(charSection, outfitSection, colorSection);
    this.popoverContainer.appendChild(wrap);
  }

  private renderTimePopover(): void {
    const wrap = document.createElement('div');
    wrap.className = 'p-3';

    const head = document.createElement('div');
    head.className = 'mb-2 flex items-center justify-between';
    const title = document.createElement('span');
    title.className = 'text-xs font-semibold text-slate-800';
    title.textContent = '昼夜光照';
    head.append(title, this.timeReadout);

    const presets = document.createElement('div');
    presets.className = 'mb-2.5 grid grid-cols-4 gap-1.5';
    this.presetButtons.clear();
    for (const preset of DAY_PRESETS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = preset.label;
      btn.addEventListener('click', () => {
        this.setHour(preset.hour);
        this.callbacks.onDayPresetChange(preset.id);
      });
      this.presetButtons.set(preset.id, btn);
      presets.appendChild(btn);
    }
    this.updatePresetButtonStyles();

    const sliderScale = document.createElement('div');
    sliderScale.className = 'mt-0.5 flex justify-between font-mono text-[9px] text-slate-400';
    sliderScale.innerHTML = '<span>0:00</span><span>6:00</span><span>12:00</span><span>18:00</span><span>24:00</span>';

    wrap.append(head, presets, this.timeSlider, sliderScale);
    this.popoverContainer.appendChild(wrap);
  }

  private renderTeleportPopover(): void {
    const wrap = document.createElement('div');
    wrap.className = 'max-h-[min(62vh,400px)] overflow-y-auto p-3';

    const head = document.createElement('div');
    head.className = 'mb-2 flex items-center justify-between';
    const title = document.createElement('span');
    title.className = 'text-xs font-semibold text-slate-800';
    title.textContent = '快速传送';
    const sub = document.createElement('span');
    sub.className = 'text-[10px] text-slate-500';
    sub.textContent = '点击直达 · 可复制链接';
    head.append(title, sub);
    wrap.appendChild(head);

    for (const group of TELEPORT_GROUPS) {
      const points = TELEPORT_POINTS.filter((p) => p.group === group);
      if (points.length === 0) continue;

      const groupTitle = document.createElement('div');
      groupTitle.className = 'mt-2 mb-1 text-[10px] font-semibold tracking-wider text-slate-400';
      groupTitle.textContent = group;
      wrap.appendChild(groupTitle);

      const list = document.createElement('div');
      list.className = 'space-y-1';
      for (const pt of points) {
        const row = document.createElement('div');
        row.className =
          'flex items-center gap-1 rounded-xl border border-slate-200/70 bg-white/75 px-2 py-1.5 transition hover:border-blue-300 hover:bg-blue-50/70';

        const goBtn = document.createElement('button');
        goBtn.type = 'button';
        goBtn.className = 'flex-1 cursor-pointer text-left';
        goBtn.innerHTML = `<div class="text-[11px] font-medium text-slate-800">${pt.name}</div>${
          pt.description
            ? `<div class="truncate text-[10px] text-slate-500">${pt.description}</div>`
            : ''
        }`;
        goBtn.addEventListener('click', () => {
          setUrlTeleportHash(pt.id);
          this.callbacks.onTeleport(pt);
          this.activePopover = null;
          this.popoverContainer.classList.add('hidden');
          this.updateToolbarStyles();
        });

        const copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.className =
          'shrink-0 cursor-pointer rounded-lg px-1.5 py-1 text-[10px] font-medium text-slate-500 transition hover:bg-white hover:text-blue-600';
        copyBtn.textContent = '复制';
        copyBtn.title = `复制 #${pt.id} 直达链接`;
        copyBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          void this.copyTeleportLink(pt);
        });

        row.append(goBtn, copyBtn);
        list.appendChild(row);
      }
      wrap.appendChild(list);
    }

    this.popoverContainer.appendChild(wrap);
  }

  private renderFloorsPopover(): void {
    const wrap = document.createElement('div');
    wrap.className = 'flex max-h-[min(62vh,400px)] flex-col p-3';

    const head = document.createElement('div');
    head.className = 'mb-2 flex items-center justify-between';
    const title = document.createElement('span');
    title.className = 'text-xs font-semibold text-slate-800';
    title.textContent = '选择楼栋分层查看';

    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className =
      'cursor-pointer rounded-lg px-1.5 py-0.5 text-[10px] font-medium text-blue-600 hover:bg-blue-50';
    resetBtn.textContent = '全部复原';
    resetBtn.addEventListener('click', () => {
      this.callbacks.onResetAllFloors();
      this.showToast('已复原所有楼栋楼层');
    });
    head.append(title, resetBtn);

    const list = document.createElement('div');
    list.className = 'space-y-1 overflow-y-auto pr-0.5';

    const sorted = [...this.data.buildings].sort((a, b) => {
      if (a.zone !== b.zone) return a.zone.localeCompare(b.zone);
      return (a.name || a.id).localeCompare(b.name || b.id, 'zh-CN');
    });

    for (const b of sorted) {
      const btn = document.createElement('button');
      btn.type = 'button';
      const selected = this.selectedBuilding?.id === b.id;
      btn.className = selected
        ? 'flex w-full cursor-pointer items-center justify-between rounded-xl bg-blue-600 px-2.5 py-1.5 text-left text-[11px] font-medium text-white shadow-sm'
        : 'flex w-full cursor-pointer items-center justify-between rounded-xl border border-slate-200/70 bg-white/75 px-2.5 py-1.5 text-left text-[11px] text-slate-700 transition hover:border-blue-300 hover:bg-blue-50/70';

      const nameSpan = document.createElement('span');
      nameSpan.className = 'truncate pr-2 font-medium';
      nameSpan.textContent = b.name || b.id;

      const metaSpan = document.createElement('span');
      metaSpan.className = selected
        ? 'shrink-0 text-[10px] text-blue-100'
        : 'shrink-0 text-[10px] text-slate-400';
      metaSpan.textContent = `${ZONE_LABELS[b.zone]} · ${b.floors}F`;

      btn.append(nameSpan, metaSpan);
      btn.addEventListener('click', () => {
        this.callbacks.onSelectBuilding(b.id);
        this.showBuildingInspector(b, `B_${b.id}_F${Math.max(1, b.floors)}`);
        this.activePopover = null;
        this.popoverContainer.classList.add('hidden');
        this.updateToolbarStyles();
      });
      list.appendChild(btn);
    }

    wrap.append(head, list);
    this.popoverContainer.appendChild(wrap);
  }

  private async copyTeleportLink(point: TeleportPoint): Promise<void> {
    const url = `${window.location.origin}${window.location.pathname}${window.location.search}#${encodeURIComponent(point.id)}`;
    try {
      await navigator.clipboard.writeText(url);
      this.showToast(`已复制「${point.name}」直达链接`);
    } catch {
      this.showToast(`直达链接：#${point.id}`);
    }
  }

  private showToast(message: string): void {
    this.toastEl.textContent = message;
    this.toastEl.classList.remove('hidden');
    if (this.toastTimer !== null) {
      window.clearTimeout(this.toastTimer);
    }
    this.toastTimer = window.setTimeout(() => {
      this.toastEl.classList.add('hidden');
      this.toastTimer = null;
    }, 2000);
  }
}
