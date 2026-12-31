import type * as THREE from 'three';
import type {
  Zh1zAvatarInstance,
  Zh1zCharacterChoice,
  Zh1zCharacterId,
} from './types';

export const defaultCharacter: Zh1zCharacterId;
export const characterOptions: Map<string, Zh1zCharacterChoice>;
export function characterId(id: string): Zh1zCharacterId;
export function createCharacter(
  id: string,
  compact?: boolean,
): Zh1zAvatarInstance;
export function createAvatar(
  compact?: boolean,
  initial?: Zh1zCharacterId,
): Zh1zAvatarInstance;
export function disposeAppearance(root: THREE.Object3D): void;
