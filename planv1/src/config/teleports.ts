/**
 * 华中师范大学珠海附属中学 · 预设传送点配置
 * 坐标系：局部米制坐标 (x 东, y 北, z 上)
 * 朝向 yawDeg：0 朝北 (+Y)，90 朝东 (+X)，180 朝南 (-Y)，-90 朝西 (-X)
 */
export interface TeleportPoint {
  id: string; // 对应 URL hash，如 'gate' -> #gate
  name: string;
  group: '地标' | '教学' | '生活' | '运动';
  x: number; // 数据层局部米制 x东
  y: number; // 数据层局部米制 y北
  z?: number; // 可选起始高度（不传则由碰撞系统自动贴地）
  yawDeg: number; // 朝向角度（0 朝北，90 朝东，180 朝南，-90 朝西）
  description?: string;
}

export const TELEPORT_GROUPS = ['地标', '教学', '生活', '运动'] as const;

export const TELEPORT_POINTS: readonly TeleportPoint[] = [
  {
    id: 'gate',
    name: '南门广场',
    group: '地标',
    x: 25,
    y: -308,
    yawDeg: 12,
    description: '学校南大门入口与迎宾广场',
  },
  {
    id: 'library',
    name: '环形图书馆',
    group: '地标',
    x: -52,
    y: -6,
    yawDeg: 0,
    description: '校园中心标志性环形建筑与中庭广场',
  },
  {
    id: 'teach1',
    name: '教学楼 1 区',
    group: '教学',
    x: -36,
    y: -175,
    yawDeg: -85,
    description: '西侧教学楼群连廊中庭',
  },
  {
    id: 'teach2',
    name: '教学楼 2 区',
    group: '教学',
    x: 24,
    y: -175,
    yawDeg: 85,
    description: '东侧教学楼群主通道',
  },
  {
    id: 'arts',
    name: '演艺中心广场',
    group: '地标',
    x: -206,
    y: -62,
    yawDeg: 12,
    description: '艺术演艺中心前广场区域',
  },
  {
    id: 'track',
    name: '架空东操场跑道',
    group: '运动',
    x: 254,
    y: 72,
    z: 4.35,
    yawDeg: -90,
    description: '东区架空层标准田径跑道',
  },
  {
    id: 'gym',
    name: '体育馆',
    group: '运动',
    x: 256,
    y: -42,
    yawDeg: 180,
    description: '东区室内综合体育馆入口',
  },
  {
    id: 'canteen',
    name: '食堂与学生宿舍区',
    group: '生活',
    x: -62,
    y: 132,
    yawDeg: 0,
    description: '北部生活组团食堂及宿舍广场',
  },
  {
    id: 'bridge',
    name: '东西区连桥',
    group: '地标',
    x: 141,
    y: -62,
    z: 1.9,
    yawDeg: 90,
    description: '连接西区教学区与东区运动区的跨路连桥',
  },
];

/**
 * 根据 URL hash（如 '#gate' 或 'gate'）查找对应传送点
 */
export function findTeleportByHash(hash: string): TeleportPoint | undefined {
  const cleaned = decodeURIComponent(hash).replace(/^#/, '').trim().toLowerCase();
  if (!cleaned) return undefined;
  return TELEPORT_POINTS.find((p) => p.id.toLowerCase() === cleaned);
}

/**
 * 使用 history.replaceState 更新当前 URL hash，避免污染浏览器返回栈
 */
export function setUrlTeleportHash(id: string): void {
  const normalized = id.replace(/^#/, '').trim();
  const nextHash = normalized ? `#${encodeURIComponent(normalized)}` : '';
  if (typeof window === 'undefined' || !window.history?.replaceState) return;
  if (window.location.hash === nextHash) return;
  const url = `${window.location.pathname}${window.location.search}${nextHash}`;
  window.history.replaceState(null, '', url);
}
