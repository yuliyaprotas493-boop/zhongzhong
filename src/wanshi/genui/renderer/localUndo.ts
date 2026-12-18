import { isPlainRecord } from '../objects';

export const draftEditValues = new Set(['Input','Textarea','Slider','Radio','Checkbox','Select','Segmented']);

/** No journal for a form that may submit or for row lifecycle mutations.
 * A complete local composition may mix numeric edits, choices, text and
 * atomic operations. Viewing panes/camera and history are not document edits. */
export function canUndoLocalDraft(root:unknown): boolean {
 let editable=false;
 const visit=(n:unknown):boolean=>{
  if(!isPlainRecord(n)||typeof n.type!=='string')return false;
  const p=isPlainRecord(n.props)?n.props:undefined;
  if (p?.draftRowFields!==undefined) return false;
  if (p&&Object.hasOwn(p,'action')){
   if(!isPlainRecord(p.action)||p.action.type!=='updateLocalState')return false;
   if(n.type==='Button'&&Array.isArray(p.action.set))editable=true;
  }
  const b=isPlainRecord(n.bind)?n.bind.value:undefined;
  if(draftEditValues.has(n.type)&&isPlainRecord(b)&&typeof b.state==='string')editable=true;
  return n.children===undefined||Array.isArray(n.children)&&n.children.every(visit);
 };
 return visit(root)&&editable;
}
