import type { GameState } from '../../types';
import { commitScopedRecord, type TurnHead, type ScopedEditResult } from '../storage';
import type { MindBundleData } from './types';

/** Publish exactly the prepared mind bundle through the existing save CAS.
 * The caller owns its lifecycle lock and current-generation guard. This is
 * deliberately not a separate persistence authority. */
export function commitColdMind(head: TurnHead, current: GameState, next: MindBundleData, isCurrent: () => boolean): Promise<ScopedEditResult> {
  return commitScopedRecord(head, current, s => s.mind, target => {
    for (const key of Object.keys(target)) {
      if (!Object.hasOwn(next, key)) delete (target as unknown as Record<string, unknown>)[key];
    }
    Object.assign(target, next);
    return true;
  }, isCurrent);
}
