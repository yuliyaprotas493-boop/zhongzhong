import { creationBlocker } from '../interactionGuards';
import { collectCreationComposition, CREATION_INTENT } from './creationContract';
import { buildHostContext, type HostSave } from './host/context';
import type { CompositionSpec } from './schema';
import type { LocalState, Scope } from './state';
import { checkComposition } from './validation';
import { findGenreMeta } from '../text/genreMeta';
import { safeClone } from '../core/safeClone';
import type { GameState } from '../types';

/** Only the latest, persisted and still uncommitted creation panel is eligible.
 * Reuse at display, click, deferred request start and atomic commit. */
export function currentCreationReceipt(state: GameState | undefined, index: number, fenceIndex: number, genre: string) {
 if (!state || state.phase !== 'character' || state.ended || findGenreMeta(state.genre)?.id !== genre
     || !Number.isSafeInteger(index) || index < 0 || index !== state.messages.length - 1
     || !Number.isSafeInteger(fenceIndex) || fenceIndex < 0) return undefined;
 const message = state.messages[index];
 const receipt = message?.compositions?.[fenceIndex];
 if (message?.role !== 'assistant' || message.protocol !== 2 || message.silent || message.planning || message.turnKind === 'meta'
     || !receipt?.validated || creationBlocker(state.messages)) return undefined;
 return receipt;
}


/** Prepare only the explicitly scoped, live tree's current values. */
export function prepareCompositionSubmission(spec: CompositionSpec, state: LocalState, scope: Scope, save: HostSave, genre: string, intent: string) {
 const values = state.snapshot();
 const result = collectCreationComposition(spec, values, genre);
 const errors = [...result.errors];
 const index = Number(scope.messageId);
 if (String(index) !== scope.messageId || intent !== CREATION_INTENT || !currentCreationReceipt(save.state ?? undefined, index, scope.fenceIndex, genre)) errors.push('创角任务已失效');
 try {
  if (save.id !== scope.saveId) throw Error('存档已变化');
  const supplied = buildHostContext({ save, genre, messageId: scope.messageId, fenceIndex: scope.fenceIndex });
  if (!supplied.allowedIntents.includes(intent)) errors.push('提交意图未获宿主授权');
  const facts: Record<string, Record<string, unknown>> = Object.create(null);
  const ambiguous = new Set<string>();
  const add = (id: string, value: Record<string, unknown>) => {
   if (Object.hasOwn(facts, id) || ambiguous.has(id)) { delete facts[id]; ambiguous.add(id); } else facts[id] = value;
  };
  for (const entry of supplied.facts.ledger?.entries ?? []) if (entry.id) add(entry.id, { value: entry.amount });
  for (const [id, entry] of Object.entries(supplied.facts.tujian?.entries ?? {})) add(id, { ...entry });
  const checked = checkComposition(safeClone({ ...spec, state: values }), { ...supplied, world: supplied.facts, facts }, { mode: 'live', allowedIntents: supplied.allowedIntents, isVisible: () => true });
  if (!checked.ok) errors.push(...checked.errors);
 } catch (error) { errors.push(error instanceof Error ? error.message : '提交检查失败'); }
 return { ...result, ok: errors.length === 0, errors };
}
