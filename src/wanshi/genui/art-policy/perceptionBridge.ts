/** Trusted host adapter for actual PA R10 binding.read(channel). No frames, leases,
 * business callbacks, DOM, retention, model protocol or extra scheduler here.
 * The existing host re-evaluates with the newest authorized snapshot on release.
 * Do not cache a deferred plan: it may contain revoked or stale facts. */
import { planOverview, type Category, type Constraints, type Preference, type Result, type Role, materialIntent } from './index';
export interface PAReadBinding { read(channel:string): { held:boolean }; }
export interface ProtectedChannel { binding: PAReadBinding; channel:string; }
export function planWithPerception(cats:readonly Category[], constraints:Constraints, pref:Preference, channels:readonly ProtectedChannel[]):Result {
  // Authorization/accessibility must win even when a binding is stale.
  if(constraints.authorizedChanged||constraints.accessibilityChanged||constraints.previousIds?.some(id=>!cats.some(c=>c.id===id&&c.authorized)))return planOverview(cats,constraints,pref);
  let held=constraints.busy===true;
  for(const {binding,channel} of channels){
    try { const status=binding.read(channel); if(typeof status.held!=='boolean')throw Error('invalid binding'); held ||= status.held; }
    catch { // A stale mount cannot be allowed to drive a fresh layout. Host must detach it.
      return {status:'invalidate',reason:'authorization'};
    }
  }
  return planOverview(cats,{...constraints,busy:held},pref);
}
/** R10 does not implement an optical renderer. Even verified performance/contrast
 * cannot enable it on the R10 reference runtime. Explicit future capability required. */
export function r10Material(role:Role, options:{reducedTransparency?:boolean; contrastVerified?:boolean; performanceOK?:boolean}={}) {
  return materialIntent(role,{...options,opticalAvailable:false});
}
