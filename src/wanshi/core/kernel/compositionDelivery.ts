import type { GameState } from '../../types';
import { findGenreMeta } from '../../text/genreMeta';
import { safeClone } from '../safeClone';
import { newCtx } from '../../protocol/parser';
import { parseAssistantV2Compositions, stampProtocol } from '../../genui/messageKernel';
import { indexComposition } from '../../genui/state/scope';
import { createRoomState } from '../../genui/isolation/rooms';
import { evalWhen } from '../../genui/renderer/validation';
import type { CompositionNode } from '../../genui/schema';
const structural = new Set(['Container','Row','Column','Grid','Stack','Flow','ScrollArea','AspectRatio','Divider','Spacer','Card']);
/** Rare interface-only turn: use the same completed host validation/render path on a
 * detached candidate. Never mount, dispatch, save, restore drafts or grant real authority.
 * A fallback/preview or a blank layout alone is not a successful delivery. */
export function hasValidatedCompositionDelivery(raw: string, st: GameState, slotId: string): boolean {
 if (st.phase !== 'life' || st.ended || !raw.trim()) return false;
 const genre = findGenreMeta(st.genre);
 if (!genre) return false;
 const candidate = safeClone(st);
 const message: GameState['messages'][number] = { role:'assistant', content:raw };
 stampProtocol(message);
 const i = candidate.messages.length;
 candidate.messages.push(message);
 const r = parseAssistantV2Compositions(raw, newCtx(candidate,i), {
  save:{id:slotId,name:'detached',state:candidate,savedAt:''},genre:genre.id,messageId:String(i),mode:'live',
  storage:{getItem:()=>null,setItem:()=>{},removeItem:()=>{}},isVisible:()=>false,
 });
 if (r.failed || r.expressionDiagnostics.length) return false;
 return r.compositions.some(part => {
  if (part.kind !== 'composition' || part.isolatedRecovery || !part.receipt) return false;
  const index = indexComposition(part.spec);
  const state = createRoomState(index,{persist:false});
  function meaningful(n: CompositionNode): boolean {
   if (!evalWhen(n,state,index)) return false;
   if (structural.has(n.type)) return (n.children??[]).some(meaningful);
   if (['Text','Title','Caption','Label','Quote','Emphasis'].includes(n.type)) return !!n.bind?.text || (typeof n.props?.text==='string' && !!n.props.text.trim());
   return true;
  }
  return meaningful(part.spec.root);
 });
}
