import type { Zh1zCharacterId, Zh1zLaughAudioBundle } from './types';

export function prepareLaugh(): Promise<Zh1zLaughAudioBundle>;
export function laughLoop(
  bundle: Zh1zLaughAudioBundle,
  character: Zh1zCharacterId,
): AudioBufferSourceNode;
export function volumeAt(distance: number): number;
