import { trapTabKey } from './focusTrap';
/** Prefer the browser top layer. For older WebViews, isolate sibling trees and
 * restore only inert attributes that this fallback changed. */
export function activateModal(dialog:HTMLDialogElement) {
 const origin=document.activeElement instanceof HTMLElement?document.activeElement:null;
 let native=false;const restore:HTMLElement[]=[];
 if(typeof dialog.showModal==='function'){try{dialog.showModal();native=true;}catch{/* old/embedded document */}}
 const trap=(e:KeyboardEvent)=>{trapTabKey(e,dialog);};
 if(!native){
  dialog.setAttribute('open','');dialog.setAttribute('data-modal-fallback','');
  let child:HTMLElement=dialog;
  for(let parent=child.parentElement;parent;parent=child.parentElement){
   for(const sibling of Array.from(parent.children))if(sibling!==child&&sibling instanceof HTMLElement&&!sibling.hasAttribute('inert')){sibling.setAttribute('inert','');restore.push(sibling);}
   if(parent===document.body)break;child=parent;
  }
  dialog.focus({preventScroll:true});document.addEventListener('keydown',trap,true);
 }
 let closed=false;
 return ()=>{if(closed)return;closed=true;document.removeEventListener('keydown',trap,true);if(native&&dialog.open)dialog.close();else{dialog.removeAttribute('open');dialog.removeAttribute('data-modal-fallback');}
  for(const sibling of restore)sibling.removeAttribute('inert');if(origin?.isConnected)origin.focus({preventScroll:true});};
}
