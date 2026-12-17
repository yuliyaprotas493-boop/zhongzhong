// R04: durable, data-only action journal inside the original composition receipt.
// No recovered record grants capability or automatically starts a model request.
import type { CompositionReceipt, GameState } from '../types';
export type LifeRequestPhase = 'queued' | 'claimed' | 'response-saved' | 'partial-saved' | 'reviewed-effective' | 'reviewed-not-effective' | 'cancelled';
export interface LifeRequestRecord {
  id: string;
  phase: LifeRequestPhase;
  text: string;
  selection: string;
  at: number;
}
export interface LifeRequestRef { id: string; messageIndex: number; fenceIndex: number }
const phases: readonly LifeRequestPhase[] = ['queued','claimed','response-saved','partial-saved','reviewed-effective','reviewed-not-effective','cancelled'];
export function readLifeRequest(raw: unknown): LifeRequestRecord | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Partial<LifeRequestRecord>;
  if (typeof r.id !== 'string' || !/^life-[a-f0-9]{16}$/.test(r.id) || !phases.includes(r.phase as LifeRequestPhase)
      || typeof r.text !== 'string' || !r.text.trim() || typeof r.selection !== 'string' || !r.selection
      || typeof r.at !== 'number' || !Number.isFinite(r.at)) return null;
  // Reconstruct allowed scalar data only; never carry unknown authority fields.
  return { id:r.id, phase:r.phase!, text:r.text, selection:r.selection, at:r.at };
}
export function pendingLifeRequest(receipt: CompositionReceipt | undefined): boolean {
  return receipt?.lifeRequest?.phase === 'queued' || receipt?.lifeRequest?.phase === 'claimed';
}
export function pendingLifeRequests(state: GameState): Array<LifeRequestRef & {record:LifeRequestRecord}> {
  const found: Array<LifeRequestRef & {record:LifeRequestRecord}> = [];
  state.messages.forEach((m,messageIndex)=>m.compositions?.forEach((r,fenceIndex)=>{
    if (pendingLifeRequest(r) && r.lifeRequest) found.push({id:r.lifeRequest.id,messageIndex,fenceIndex,record:r.lifeRequest});
  }));
  return found;
}
export function hasPendingLifeRequest(state: GameState): boolean { return state.messages.some(m => m.compositions?.some(pendingLifeRequest)); }
export function requestReceipt(state: GameState, ref: LifeRequestRef): CompositionReceipt | undefined {
  const receipt = state.messages[ref.messageIndex]?.compositions?.[ref.fenceIndex];
  return receipt?.lifeRequest?.id === ref.id ? receipt : undefined;
}
export function queueLifeRequest(receipt: CompositionReceipt, record: LifeRequestRecord): boolean {
  const clean = readLifeRequest(record);
  if (!receipt.validated || receipt.submitted || receipt.settlement || pendingLifeRequest(receipt) || !clean || clean.phase !== 'queued') return false;
  receipt.lifeRequest = clean;
  receipt.settlement = 'uncertain'; // old readers fail closed as well
  receipt.uncertainAt = record.at;
  delete receipt.uncertainResolution; delete receipt.uncertainResolvedAt;
  return true;
}
export function claimLifeRequest(receipt: CompositionReceipt, id: string): boolean {
  if (!receipt.validated || receipt.lifeRequest?.id !== id || receipt.lifeRequest.phase !== 'queued' || receipt.submitted || receipt.settlement !== 'uncertain') return false;
  receipt.lifeRequest = { ...receipt.lifeRequest, phase:'claimed' };
  return true;
}
export function settleLifeResponse(state: GameState, ref: LifeRequestRef, partial: boolean): boolean {
  const r = requestReceipt(state, ref);
  if (!r?.validated || r.lifeRequest?.phase !== 'claimed' || r.submitted || r.settlement !== 'uncertain') return false;
  r.lifeRequest = { ...r.lifeRequest, phase:partial ? 'partial-saved' : 'response-saved' };
  r.submitted = r.lifeRequest.selection; r.at = Date.now();
  delete r.settlement; delete r.uncertainAt;
  return true;
}
// A queued request is known not to have crossed the claim boundary. A claimed
// request has UNKNOWN remote outcome; no automatic release or re-execution.
export function reviewLifeRequest(receipt: CompositionReceipt, resolution: 'confirmed-committed' | 'confirmed-not-committed'): boolean {
  const r = receipt.lifeRequest;
  if (!r || !pendingLifeRequest(receipt)) return true; // legacy review
  if (r.phase === 'queued' && resolution === 'confirmed-committed') return false;
  receipt.lifeRequest = { ...r, phase: r.phase === 'queued' ? 'cancelled' : resolution === 'confirmed-committed' ? 'reviewed-effective' : 'reviewed-not-effective' };
  return true;
}
