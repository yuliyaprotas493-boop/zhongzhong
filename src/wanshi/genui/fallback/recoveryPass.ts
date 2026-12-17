// Per-message recovery admission. No shared/global cache, no receipt authority.
// Keep positions, not duplicated bodies or normalized trees. A changed source
// cannot borrow this pass's identity or remaining budget.
import { scanFences, bareEnvelope, type FenceSpan } from '../fenceAlias';
import { MAX_WIRE_FENCE_CHARS, MAX_WIRE_REPAIR_CHARS } from '../wireBudget';
import { readRecoveryEnvelope } from './recoverReadable';

export const RECOVERY_LIMITS = Object.freeze({ attempts: 32, chars: 1024 * 1024, checks: 192, positions: 128 });
type Position = { start:number; end:number; closed:boolean };
export class RecoveryFenceIndex {
 private lines?: string[];
 private positions?: Position[];
 private bare = false;
 private scan?:Generator<FenceSpan>;
 private closed=false;
 constructor(private readonly content:string) {}
 matches(raw:string,index:number):boolean {
  if(this.closed||!Number.isSafeInteger(index)||index<0||index>=RECOVERY_LIMITS.positions||this.content.length>2*MAX_WIRE_FENCE_CHARS||raw.length>MAX_WIRE_REPAIR_CHARS)return false;
  if(!this.positions){
   this.positions=[];
   this.bare=!!bareEnvelope(this.content);
   if(!this.bare){
    this.lines=this.content.split(/\r?\n/);
    this.scan=scanFences(this.lines);
   }
  }
  if(this.bare)return index===0&&this.content.trim()===raw.trim();
  // Advance only as far as required; subsequent failures resume this cursor.
  while(this.scan&&this.positions.length<=index){
   const next=this.scan.next();
   if(next.done){this.scan=undefined;break;}
   const span=next.value;
   if(span.envelope)this.positions.push({start:span.start,end:span.end,closed:span.closed});
  }
  const pos=this.positions[index];
  return !!pos?.closed&&this.lines!.slice(pos.start,pos.end).join('\n').trim()===raw.replace(/\r\n/g,'\n').trim();
 }
 close(){this.closed=true;this.scan?.return(undefined);this.scan=undefined;this.lines=undefined;this.positions=undefined;}
}
export class RecoveryPass {
 private readonly index:RecoveryFenceIndex;
 private readonly seen=new Set<number>();
 private attempts=0;
 private chars=0;
 private checks=0;
 private closed=false;
 constructor(private readonly content:string){this.index=new RecoveryFenceIndex(content);}
 get usage(){return {attempts:this.attempts,chars:this.chars,checks:this.checks};}
 read(content:string,raw:string,index:number):Record<string,unknown>|undefined {
  if(this.closed||content!==this.content||this.seen.has(index)||this.attempts>=RECOVERY_LIMITS.attempts||raw.length>MAX_WIRE_REPAIR_CHARS||this.chars+raw.length>RECOVERY_LIMITS.chars)return;
  this.attempts++;this.chars+=raw.length;this.seen.add(index);
  if(!this.index.matches(raw,index))return;
  return readRecoveryEnvelope(raw);
 }
 takeCheck=():boolean=>{
  if(this.closed||this.checks>=RECOVERY_LIMITS.checks)return false;
  this.checks++;return true;
 };
 matchesSource(content:string){return content===this.content;}
 get exhausted(){return this.closed||this.checks>=RECOVERY_LIMITS.checks;}
 close(){this.closed=true;this.index.close();this.seen.clear();}
}
