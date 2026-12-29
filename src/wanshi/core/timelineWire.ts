import { storyMemories } from './storyDetails';
import { z } from 'zod';
import { outsideWidgets } from '../protocol/widgetFence';
import type { GameState } from '../types';

const text = z.string().trim().min(1).max(240);
export const timelineCommand = z.object({
  move: z.enum(['anchor', 'restart', 'next']),
  reason: text,
  memory: z.array(text).max(8).default([]).transform(items=>storyMemories(items)),
  sealed: text.optional(),
  ties: z.array(text).max(8).default([]),
});

/** Same unambiguous, final, out-of-widget command as a live transition.
 * Never infer a reset from the prose, a player's words, or a clock value. */
export function isReturnTurn(st: GameState, index: number): boolean {
  const turn = st.messages[index];
  if (turn?.role !== 'assistant' || turn.silent || turn.planning || turn.turnKind === 'meta'
    || typeof turn.content !== 'string' || !turn.content.includes('[界]')) return false;
  const lines = outsideWidgets(turn.content).split('\n').map(s => s.trim()).filter(Boolean);
  const last = lines.at(-1);
  if (!last?.startsWith('[界]') || lines.filter(s => s.startsWith('[界]')).length !== 1
    || lines.some(s => /^\[(?:终|输入|议|按钮|定)\]/u.test(s))) return false;
  try {
    const result = timelineCommand.safeParse(JSON.parse(last.slice(3)));
    if (!result.success) return false;
    return result.data.move === 'restart' || (result.data.move === 'next' && st.mechanism !== 'time-loop');
  } catch { return false; }
}

/** Older imports subtracted every message from boundary, leaving -1. Repair
 * only that signature and only if every recorded crossing can be accounted
 * for. Do not replay settlement, reassign events or manufacture memories. */
export function repairImportedBoundary(st: GameState): void {
  const t = st.timeline;
  if (t?.boundary !== -1 || !Number.isSafeInteger(t.iteration) || t.iteration < 1) return;
  let count = 0, last = 0;
  for (let i = 0; i < st.messages.length; i++) {
    if (!isReturnTurn(st, i)) continue;
    if (++count >= t.iteration) return;
    last = i;
  }
  if (count === t.iteration - 1) t.boundary = last;
}
