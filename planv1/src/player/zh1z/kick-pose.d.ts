import type * as THREE from 'three';
import type { Zh1zKickMotion, Zh1zKickState, Zh1zLimbRig } from './types';

export function kickPower(ms: number): number;
export function kickMotion(): Zh1zKickMotion;
export function kickPose(
  body: THREE.Object3D,
  limbs: Zh1zLimbRig[],
  state: Zh1zKickState,
): void;
