import { toRaw } from 'vue';
import type { GameState } from '../../types';

// Both message projections read the same saved attachments, including v1.
export const msgImgs = (m: { images?: string[]; image?: string }): string[] => Array.isArray(m.images) ? m.images : (m.image ? [m.image] : []);

export const imageJobs = new WeakMap<GameState, Map<string, Promise<string | undefined>>>();
export const protagonistImages = new WeakMap<GameState, Map<string, { image: string; prompt: string}>>();
const imageSuccessors = new WeakMap<GameState, GameState>();

export function imageTarget(state: GameState): GameState {
  let target = toRaw(state);
  for (let successor = imageSuccessors.get(target); successor; successor = imageSuccessors.get(target)) target = successor;
  return target;
}

export function hasPendingTurnImages(state: GameState) {
  return!!imageJobs.get(imageTarget(state))?.size;
}

/** 逐条目查在途（只读口子，供 outbox 复用 imageJobs 去重）：该条目已有在途生图任务时 true。 */
export function hasPendingEntryImage(state: GameState, name: string): boolean {
  return !!imageJobs.get(imageTarget(state))?.get(name);
}

export function carryTurnImages(previous: GameState, current: GameState) {
  const source = imageTarget(previous);
  const target = toRaw(current);
  if (source === target) return;
  imageSuccessors.set(source, target);
  imageJobs.set(target, new Map([...(imageJobs.get(source)?? []),...(imageJobs.get(target)?? [])]));
  protagonistImages.set(target, new Map([...(protagonistImages.get(source)?? []),...(protagonistImages.get(target)?? [])]));
}

