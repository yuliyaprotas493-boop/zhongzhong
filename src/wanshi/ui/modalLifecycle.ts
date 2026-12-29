import { trapTabKey } from './focusTrap';
/** A manual popover (unlike showModal) doesn't isolate controls behind it.
 * Keep the live frame in place and undo only the attributes we applied. */
export function isolateModalSiblings(root: HTMLElement) {
  const restore: HTMLElement[] = []
  let child = root
  for (let parent = child.parentElement; parent; parent = child.parentElement) {
    for (const sibling of Array.from(parent.children)) {
      if (sibling === child || !(sibling instanceof HTMLElement) || sibling.hasAttribute('inert')) continue
      sibling.setAttribute('inert', '')
      restore.push(sibling)
    }
    if (parent === document.body) break
    child = parent
  }
  return () => { for (const sibling of restore) sibling.removeAttribute('inert') }
}

/** Prefer the browser top layer. Fall back to isolation in older WebViews. */
export function activateModal(dialog:HTMLDialogElement) {
 const origin=document.activeElement instanceof HTMLElement?document.activeElement:null;
 let native=false;let restore:(()=>void)|undefined;
 if(typeof dialog.showModal==='function'){try{dialog.showModal();native=true;}catch{/* old/embedded document */}}
 const trap=(e:KeyboardEvent)=>{trapTabKey(e,dialog);};
 if(!native){
  dialog.setAttribute('open','');dialog.setAttribute('data-modal-fallback','');
  restore=isolateModalSiblings(dialog);
  dialog.focus({preventScroll:true});document.addEventListener('keydown',trap,true);
 }
 let closed=false;
 return ()=>{if(closed)return;closed=true;document.removeEventListener('keydown',trap,true);if(native&&dialog.open)dialog.close();else{dialog.removeAttribute('open');dialog.removeAttribute('data-modal-fallback');}
  restore?.();if(origin?.isConnected)origin.focus({preventScroll:true});};
}
