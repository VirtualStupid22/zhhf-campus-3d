/**
 * 华中师范大学珠海附属中学 · 统一坐标系与校园常量配置
 * 数据层局部坐标：单位米，X 朝东，Y 朝北，Z 朝上。
 * Three.js 世界坐标转换：(x, y, z) -> (x, z, -y)
 */
export const CAMPUS_ORIGIN = {
  name: '华中师范大学珠海附属中学',
  // 由百度地图分享链接 https://j.map.baidu.com/5c/Q-GM (BD-09MC 12607786,2515283) 换算
  lat: 22.163495,
  lng: 113.244693,
  // 东西南北各扩展 600 米覆盖东西两区及周边主干道
  radiusMeters: 600,
} as const;

const METERS_PER_DEG_LAT = 111_320;
const METERS_PER_DEG_LNG = METERS_PER_DEG_LAT * Math.cos((CAMPUS_ORIGIN.lat * Math.PI) / 180);

export function latLngToLocal(lat: number, lng: number): [number, number] {
  const x = (lng - CAMPUS_ORIGIN.lng) * METERS_PER_DEG_LNG;
  const y = (lat - CAMPUS_ORIGIN.lat) * METERS_PER_DEG_LAT;
  return [Number(x.toFixed(2)), Number(y.toFixed(2))];
}

export function localToThree(x: number, y: number, z = 0): [number, number, number] {
  return [x, z, -y];
}

export interface CampusBuilding {
  id: string;
  osmId?: string;
  name: string;
  zone: 'west' | 'east' | 'shared' | 'unknown';
  category:
    | 'teaching'
    | 'dorm'
    | 'dining'
    | 'sports'
    | 'admin'
    | 'library'
    | 'gate'
    | 'corridor'
    | 'bridge'
    | 'other';
  floors: number;
  floorHeight: number;
  baseHeight: number;
  roof: 'flat' | 'gable' | 'hip';
  footprint: [number, number][]; // 局部米制坐标 [x东, y北] 闭合多边形
  source: 'osm' | 'osm+manual' | 'manual';
  evidence: string;
  notes?: string;
}

export interface CampusRoad {
  id: string;
  name?: string;
  highway: string;
  width: number;
  points: [number, number][];
}

export interface CampusArea {
  id: string;
  name?: string;
  kind: 'pitch' | 'track' | 'green' | 'water' | 'campus_boundary' | 'other';
  points: [number, number][];
}

export interface CampusData {
  version: number;
  generatedAt: string;
  origin: {
    name: string;
    lat: number;
    lng: number;
  };
  stats: {
    buildings: number;
    roads: number;
    areas: number;
    osmAvailable: boolean;
  };
  buildings: CampusBuilding[];
  roads: CampusRoad[];
  areas: CampusArea[];
}
