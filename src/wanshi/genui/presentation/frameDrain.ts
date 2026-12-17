/** A frame owns at most one outstanding scheduling notification. An event
 * handler must drain pending validation before dispatching an old handler.
 * Reentrant work never grants an event permission; it schedules a later drain.
 * No model, timer, state write or authorization authority lives here. */
export function createPresentationDrain(perform:()=>void) {
 let work:(()=>void)|undefined=perform,pending=false,running=false;
 return Object.freeze({
  mark():boolean {if(!work||pending)return false;pending=true;return true;},
  drain():boolean {
   if(!work||running)return false;
   if(!pending)return true;
   pending=false;running=true;
   try{work();return !!work&&!pending;}
   catch(error){work=undefined;pending=false;throw error;}
   finally{running=false;}
  },
  dispose(){work=undefined;pending=false;}
 });
}
