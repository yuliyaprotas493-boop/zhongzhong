// Diagnostic only. Never score beauty by the count of components.
import {createHash} from 'node:crypto';
import {parseCompositionMessage} from '../../src/wanshi/genui/parser/index.ts';
import {indexComposition} from '../../src/wanshi/genui/state/scope.ts';
import {createRoomState} from '../../src/wanshi/genui/isolation/rooms.ts';
import {validateCompositionFrame} from '../../src/wanshi/genui/renderer/validation.ts';
import {prunedOf} from '../../src/wanshi/genui/pruneComposition.ts';
import {inspectCreation} from '../../src/wanshi/genui/creationContract.ts';
export const sha = text => createHash('sha256').update(text).digest('hex');
function inspect(raw,repair,phase,genre){
 const parsed=parseCompositionMessage(raw,repair);const frames=[];
 for(const p of parsed.parts){
  if(p.kind==='legacy'){frames.push({legacy:true,valid:false});continue;}
  if(p.kind!=='composition')continue;
  const doc=p.spec;const types={};let submit=0;
  const walk=n=>{types[n.type]=(types[n.type]??0)+1;if(n.props?.action?.type==='submitIntent')submit++;for(const c of n.children??[])walk(c);};walk(doc.root);
  const row={types,submit,pruned:prunedOf(doc),valid:false};
  try{const ix=indexComposition(doc);validateCompositionFrame(doc,{mode:'live'},createRoomState(ix,{persist:false}),ix);row.valid=true;
   if(phase==='character'){const c=inspectCreation(doc,genre);row.creation={complete:c.complete,errors:c.errors,missing:c.missing};}
  }catch(e){row.error=String(e?.message??e);}
  frames.push(row);
 }
 return {parserFailed:parsed.failed,errors:parsed.errors,frames,proseOnly:frames.length===0&&!parsed.failed,validatedFrames:frames.filter(f=>f.valid).length, ...(phase==='character'?{creationStructureComplete:!parsed.failed&&frames.length===1&&frames[0].valid&&frames[0].creation?.complete===true}:{})};
}
export function audit(raw,phase='life',genre='xianxia'){
 if(typeof raw!=='string'||!raw.trim())return {status:'missing-output',humanReview:'not-started'};
 const strict=inspect(raw,false,phase,genre);const recovered=phase==='life'?inspect(raw,true,phase,genre):null;
 return {status:'captured',sha256:sha(raw),chars:raw.length,strict,recovered,humanReview:'pending',note:'Strict parser still normalizes; pruned diagnostics are reported. No visual or literary score is inferred.'};
}
