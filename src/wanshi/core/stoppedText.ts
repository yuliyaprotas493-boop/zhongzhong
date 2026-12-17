import { stopSnapshot } from './stopSnapshot';
// One same-tab intent, never a second copy of the game state. Use the existing
// suspension envelope in sessionStorage, not the cross-tab re-request queue.
// This path only saves plain text already requested by Stop. No engine replay,
// URL, key, hidden thinking, authorization, settlement, tool or model request.
import { buildSuspendedTurn, clearSuspendedTurn, saveSuspendedTurn, type SuspendedTurn } from './kernel/turnSuspension';
import { PENDING_RETRY_KEY } from '../text/storageKeys';
import { buildUserContext } from './userContext';
import { captureTurnHead, saveTurnCandidate, turnHeadMatches, type TurnHead, safeParse } from './storage';
import { verifiedSnapshotGeneration } from './saveIdb';
import { peekPendingHistory } from './history/pending';
import { classifyTurnInput } from './turnKind';
import type { GameState } from '../types';
import { stampProtocol } from '../genui/messageKernel';
import { stampNewMessage } from './messageIdentity';

type Stop = SuspendedTurn & { generation: string; silent: boolean; count: number };
const plain = (s: string) => typeof s === 'string' && s.length <= 8192 && !!s.trim()
  && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x60\[\]【】{}<>]|^\s*(?:#{1,6}\s|~~~|\||data:)/imu.test(s);
const freeInput = (s: string, silent: boolean) => typeof s === 'string' && !!s.trim() && s.length <= 2048
  && typeof silent === 'boolean' && (!silent || s === '继续') && classifyTurnInput(s) === 'story';
const player = (state: GameState, text: string, silent: boolean) => ({
  role: 'user' as const, content: buildUserContext(text, state), ...(silent ? {silent:true} : {}),
});

export function stageStoppedText(head: TurnHead, candidate: GameState, turnId: string, text: string, raw: string, silent: boolean) {
  const generation = verifiedSnapshotGeneration(head.disk);
  if (!generation || !plain(raw) || !freeInput(text,silent) || head.state.phase !== 'life' || head.state.ended) return;
  const history = peekPendingHistory(candidate);
  if (history && (history.drafts.length || history.spans.length || history.notes.length)) return;
  const count = head.state.messages.length;
  if (candidate.messages.length !== count + 1 || !turnHeadMatches(head,head.state,'stop')
      || JSON.stringify({ ...candidate.messages[count], id: undefined, turnId: undefined, round: undefined }) !== JSON.stringify({ ...player(head.state,text,silent), id: undefined, turnId: undefined, round: undefined })) return;
  const proof = stopSnapshot(candidate);
  if (JSON.stringify({ ...proof, messages: proof.messages.slice(0,count) }) !== head.baseline) return;
  const receipt: Stop = { ...buildSuspendedTurn({ turnId, slotId:head.slot.id, reason:'manual', inputText:text, sampledProse:raw }),
    generation, silent, count };
  saveSuspendedTurn(receipt, sessionStorage);
}

function read(): Stop | null {
  try {
    const item = sessionStorage.getItem(PENDING_RETRY_KEY);
    return item && item.length <= 32768 ? safeParse<Stop>(item) : null;
  } catch { return null; }
}

export function releaseStoppedText(id: string) {
  try { if (read()?.turnId === id) clearSuspendedTurn(sessionStorage); } catch { /* stale generation cannot publish */ }
}

export async function recoverStoppedText(source: GameState): Promise<GameState | null | 'failed'> {
  const r = read();
  if (!r || r.reason !== 'manual' || typeof r.turnId !== 'string' || !r.turnId) return null;
  try {
    const head = captureTurnHead(source);
    const age = Date.now() - Date.parse(r.savedAt);
    if (!head || r.version !== 1 || typeof r.generation !== 'string' || !r.generation
        || r.generation !== verifiedSnapshotGeneration(head.disk) || r.slotId !== head.slot.id
        || r.count !== source.messages.length || source.phase !== 'life' || source.ended || r.step !== 0
        || !Array.isArray(r.executedCallIds) || r.executedCallIds.length
        || !Array.isArray(r.unclaimedInputs) || r.unclaimedInputs.length || r.retryHead
        || !Number.isFinite(age) || age < 0 || age > 300000
        || !freeInput(r.inputText,r.silent) || !plain(r.sampledProse)) {
      releaseStoppedText(r.turnId);
      return null;
    }
    const candidate: GameState = JSON.parse(head.baseline);
    candidate.messages.push(stampNewMessage(candidate, player(candidate,r.inputText,r.silent)));
    candidate.messages.push(stampNewMessage(candidate, {role:'assistant',content:r.sampledProse,silent:true}));
    stampProtocol(candidate.messages.at(-1));
    candidate.updatedAt = r.savedAt;
    const result = await saveTurnCandidate(head,source,candidate);
    if (result !== 'saved') return 'failed';
    releaseStoppedText(r.turnId);
    return candidate;
  } catch { return 'failed'; }
}
