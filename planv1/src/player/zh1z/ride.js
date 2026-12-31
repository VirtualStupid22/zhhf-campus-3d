// Adapted from zh1z-campus (MIT License, Copyright (c) 2026 Reeeeeconer & flyingbee787)
// Pure broom mount controller (peacock GLB & campusBirdFiles removed to avoid network 404).
import { makeBroom } from './broom.js';

const shared = new WeakSet();
export const sharedMount = (node) => shared.has(node?.geometry);

export function mountController(parent, compact, broomZ = 0) {
  let broom = null;
  return (ride) => {
    if (broom) broom.visible = !!ride;
    if (!ride) return false;
    const { time, speed } = ride;
    const bob = 0.015 * Math.sin(time * 3.1);
    if (!broom) {
      broom = makeBroom(compact);
      parent.add(broom);
    }
    broom.position.set(0, bob, broomZ);
    broom.animate?.(time, speed);
    return false;
  };
}
