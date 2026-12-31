import type * as THREE from 'three';

export type Zh1zCharacterId = 'frog' | 'niulai';
export type Zh1zOutfitKit = '' | 'track' | 'polo';

export interface Zh1zKickState {
  load: number;
  swing: number;
  brace: number;
}

export interface Zh1zRideState {
  time: number;
  speed: number;
  pitch?: number;
  bank?: number;
  mount?: string;
  level?: 'low' | 'mid';
  night?: boolean;
  bake?: boolean;
}

export interface Zh1zAvatarInstance {
  root: THREE.Group;
  setAppearance(id: Zh1zCharacterId, color: number, kit: Zh1zOutfitKit): void;
  pose(
    phase: number,
    walk: number,
    run: number,
    air: boolean,
    velocity: number,
    squash: number,
    blink?: number,
    laughTime?: number,
    kick?: Zh1zKickState | null,
    ride?: Zh1zRideState | null,
  ): void;
  light(night: boolean): void;
}

export interface Zh1zCharacterChoice {
  label: string;
  icon: string;
  defaultColor?: number;
}

export interface Zh1zLaughAudioBundle {
  context: AudioContext;
  buffer: AudioBuffer;
  call: AudioBuffer;
}

export interface Zh1zKickMotion {
  sample(now: number): Zh1zKickState | null;
  begin(now: number): void;
  release(now: number, power?: number | null): void;
}

export interface Zh1zLimbRig {
  s: number;
  leg: THREE.Object3D;
  knee: THREE.Object3D;
  ankle: THREE.Object3D;
  arm: THREE.Object3D;
  wrist: THREE.Object3D;
}
