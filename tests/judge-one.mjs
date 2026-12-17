import { readFileSync } from 'node:fs';
import { parseCompositionMessage } from '../src/wanshi/genui/parser/index.ts';
import { normalizeCompositionSpec } from '../src/wanshi/genui/normalizeComposition.ts';
import { prunedOf } from '../src/wanshi/genui/pruneComposition.ts';
import { indexComposition } from '../src/wanshi/genui/state/scope.ts';
import { createRoomState } from '../src/wanshi/genui/isolation/rooms.ts';
import { validateCompositionFrame } from '../src/wanshi/genui/renderer/validation.ts';
import { checkComposition } from '../src/wanshi/genui/validation/index.ts';
const raw = readFileSync(process.argv[2], 'utf8');
const parsed = parseCompositionMessage(raw, true);
console.log('failed', parsed.failed, 'errors', parsed.errors, 'parts', parsed.parts.map(p=>p.kind));
for (const p of parsed.parts.filter(x=>x.kind==='composition')) {
  const doc = structuredClone(p.spec);
  try { normalizeCompositionSpec(doc); console.log('normalize ok pruned', prunedOf(doc)); } catch(e){ console.log('normalize throw', e.message); continue; }
  try { const ix=indexComposition(doc); validateCompositionFrame(doc,{mode:'live'},createRoomState(ix,{persist:false}),ix); console.log('validate ok'); } catch(e){ console.log('validate throw', e.message); }
  console.log('check', JSON.stringify(checkComposition(structuredClone(doc), {}, {mode:'live', isVisible:()=>true}, {submission:false})).slice(0,600));
}
