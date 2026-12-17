import { readLifeRequest, type LifeRequestRef } from '../core/lifeRequest';
import { LIFE_INTENT } from '../genui/host/context';
import { lifeIntentText } from '../genui/lifeIntent';
import { readStoredReceipt } from '../genui/isolation/replay';
import { isPlainRecord } from '../genui/objects';
import type { CompositionSpec, StateValue } from '../genui/schema/composition';
import { ROOT_ADDR } from '../genui/state/keys';
import type { GameState } from '../types';

type GroupSource = {
  assistantIndex?: number;
  compositions?: readonly { fenceIndex: number; spec: CompositionSpec; isolatedRecovery?: true; revisionOf?: string; state?: unknown }[];
};

function choice(raw: StateValue, options: unknown): StateValue | undefined {
  if (raw == null || !Array.isArray(options) || !options.length) return;
  const values = new Map<string, string>(), labels = new Set<string>();
  for (const opt of options) {
    if (!isPlainRecord(opt) || typeof opt.value !== 'string' || typeof opt.label !== 'string') return;
    const label = opt.label.trim().replace(/\s*::\s*/g, ' · ');
    if (!label || label.length > 96 || /[\p{Cc}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]/u.test(opt.label)
        || labels.has(label) || values.has(opt.value)) return;
    values.set(opt.value, opt.disabled ? '' : label);
    labels.add(label);
  }
  const parts = Array.isArray(raw) ? raw : [String(raw)];
  if (!parts.length || new Set(parts).size !== parts.length || parts.some(v => !v || !values.get(v))) return;
  return Array.isArray(raw) ? parts.map(v => values.get(v)!) : values.get(parts[0]);
}

// Only the immediately preceding, matched form can explain a recorded choice.
// The journal, message, quote, editor and next model call retain canonical text.
export function decisionEcho(sent: string, previous: GroupSource | undefined,
  messages: GameState['messages'], source: LifeRequestRef | number): string | undefined {
  const live = typeof source !== 'number';
  const i = live ? source.messageIndex : source - 1;
  if (i < 0 || previous?.assistantIndex !== i || messages[i]?.role !== 'assistant') return;
  const matches = messages[i].compositions?.flatMap((ticket, fence) =>
    ticket?.validated && ticket.lifeRequest?.text === sent ? [{ ticket, fence }] : []);
  if (matches?.length !== 1) return;
  const { ticket, fence } = matches[0], journal = readLifeRequest(ticket.lifeRequest);
  if (!journal || ticket.revisionOf || (live
    ? journal.id !== source.id || fence !== source.fenceIndex || journal.phase !== 'claimed'
    : messages[source]?.role !== 'user' || ticket.submitted !== journal.selection ||
      !['response-saved', 'partial-saved'].includes(journal.phase))) return;
  const parts = previous.compositions?.filter(p => p.fenceIndex === fence);
  if (parts?.length !== 1 || parts[0].isolatedRecovery || parts[0].revisionOf) return;
  const { spec, state } = parts[0], stored = readStoredReceipt(ticket);
  if (stored.kind !== 'ok' || !isPlainRecord(state) || stored.receipt.stateHash !== state.specHash) return;
  const fields = stored.receipt.state?.[ROOT_ADDR], root = spec.root;
  if (!fields || !root.children?.length) return;
  // Flatten plain layout containers, not rooms, conditional branches or view switchers.
  const nodes = [root];
  for (const n of nodes) {
    if (n.when || n.repeat || n.derived || Object.hasOwn(n,'state')) return;
    if (!n.children?.length) continue;
    if (!['Column','Row','Grid','Flow','Container','Card','ScrollArea'].includes(n.type)) return;
    nodes.push(...n.children);
  }
  const actions = nodes.filter(n => n.props?.action);
  const action = actions[0]?.props?.action;
  if (actions.length !== 1 || actions[0].type !== 'Button' || !isPlainRecord(action)
      || action.type !== 'submitIntent') return;
  // The host canonicalizes a named button into LIFE_INTENT + one action assignment.
  // No button-supplied data overrides may be mistaken for fields the player selected.
  const assignment = Array.isArray(action.set) && action.set.length === 1 ? action.set[0] : action.set;
  const intent = assignment === undefined ? action.value
    : action.value === LIFE_INTENT && isPlainRecord(assignment) && assignment.key === '行动' ? assignment.value : null;
  if (typeof intent !== 'string' || !intent.trim() || fields['行动'] !== intent) return;

  let chosen: Record<string, StateValue>;
  try {
    chosen = JSON.parse(journal.selection);
    if (!isPlainRecord(chosen) || chosen['行动'] !== intent || lifeIntentText(chosen) !== sent) return;
  } catch { return; }
  const names = new Set<string>(), duplicates = new Set<string>();
  for (const n of nodes) {
    const b = n.bind?.value;
    if (!b || !('state' in b)) continue;
    if (names.has(b.state)) duplicates.add(b.state);
    names.add(b.state);
  }
  const view = { ...chosen };
  let changed = false;
  for (const node of nodes) {
    if (!['Radio', 'Select', 'Segmented', 'Checkbox'].includes(node.type) ||
        node.props?.disabled || node.bind?.disabled || node.bind?.options) continue;
    const binding = node.bind?.value;
    if (!binding || !('state' in binding)) continue;
    const key = binding.state;
    if ((node.type === 'Checkbox') !== Array.isArray(chosen[key]) || key === '行动' || duplicates.has(key) || !Object.hasOwn(chosen, key) || !Object.hasOwn(fields, key) ||
        JSON.stringify(fields[key]) !== JSON.stringify(chosen[key])) continue;
    const label = choice(chosen[key], node.props?.options);
    if (label !== undefined) { view[key] = label; changed = true; }
  }
  if (!changed) return;
  const text = lifeIntentText(view);
  return text !== sent ? text : undefined;
}
