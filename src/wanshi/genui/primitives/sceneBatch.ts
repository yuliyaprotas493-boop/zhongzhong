// Straight-line, strict numeric Scene subset. The original evaluator remains
// authoritative for all other expressions and any rejected batch. No state writes.
import {sceneBatchSyntax} from './sceneMath';
import {activeEgiCompute} from '../../core/rust/backend';
export const SCENE_BATCH_OPS = ['literal','load','store','add','sub','mul','div','min','max','abs','neg','eq','neq','lt','lte','gt','gte','sqrt'] as const;
const MAX_CODE=8192, MAX_SLOTS=128, MAX_ROWS=513;
const BINARY=new Set(['div','eq','neq','lt','lte','gt','gte']);
const UNARY=new Set(['abs','neg','sqrt']);
export interface SceneBatchPlan { code:Float64Array; slots:number; baseNames:string[]; outputStart:number; cost:number; outputCount:number }
export function compileSceneBatch(baseNames:string[], formulas:ReadonlyMap<string,string>, outputs:string[]):SceneBatchPlan|undefined {
  const names=new Map(baseNames.map((n,i)=>[n,i]));
  if(names.size!==baseNames.length||baseNames.length+formulas.size+outputs.length>MAX_SLOTS||!outputs.length)return;
  for(const n of formulas.keys()){if(names.has(n))return;names.set(n,names.size);}
  const outputStart=names.size, code:number[]=[];
  const done=new Set<string>(),active=new Set<string>();let cost=0;
  const emit=(op:number,arg:number)=>{code.push(op,arg);return code.length<=MAX_CODE*2;};
  const visit=(n:string):boolean=>{
    if(done.has(n))return true;
    if(active.has(n)||!formulas.has(n))return false;
    active.add(n);
    if(!refs(formulas.get(n)!,0)||!expr(formulas.get(n)!,0)||!emit(2,names.get(n)!))return false;
    active.delete(n);done.add(n);return true;
  };
  // Dependency discovery must emit each formula before any operand of its
  // consumer: first discover recursively, then emit that consumer's stack code.
  const refs=(t:string,depth:number):boolean=>{
    t=t.trim();if(!t||t.length>2000||depth>12)return false;
    const s=sceneBatchSyntax(t);
    if(s.literal!==undefined)return true;
    if(s.ref&&names.has(s.ref))return !formulas.has(s.ref)||visit(s.ref);
    if(s.splits?.length||!s.call)return false;
    return s.call.args.every(x=>refs(x,depth+1));
  };
  function expr(t:string,depth:number):boolean {
    t=t.trim();if(!t||t.length>2000||depth>12||++cost>MAX_CODE)return false;
    const s=sceneBatchSyntax(t);
    if(s.literal!==undefined)return Number.isFinite(s.literal)&&Math.abs(s.literal)<=1e6&&emit(0,s.literal);
    if(s.ref&&names.has(s.ref))return emit(1,names.get(s.ref)!);
    if(s.splits?.length||!s.call)return false;
    const {op,args}=s.call, id=SCENE_BATCH_OPS.indexOf(op as typeof SCENE_BATCH_OPS[number]);
    if(id<3||!args.length||(BINARY.has(op)&&args.length!==2)||(UNARY.has(op)&&args.length!==1))return false;
    return args.every(a=>expr(a,depth+1))&&emit(id,args.length);
  }
  // Resolve dependencies before emitting each formula's expression.
  // Re-entering a formula during refs() is a cycle.
  function resolve(n:string):boolean {return visit(n);}
  for(const n of [...formulas.keys()].sort())if(!resolve(n))return;
  for(let i=0;i<outputs.length;i++)if(!expr(outputs[i]!,0)||!emit(2,outputStart+i))return;
  return {code:Float64Array.from(code),slots:outputStart+outputs.length,baseNames:[...baseNames],outputStart,cost,outputCount:outputs.length};
}
const valid=(v:number)=>Number.isFinite(v)&&Math.abs(v)<=1e6;
// Internal reference interpreter. All intermediates use original strict
// bounds; variadic operators fold in original order, without reassociation.
export function executeSceneBatch(plan:SceneBatchPlan, rows:Float64Array):Float64Array|undefined {
  const width=plan.baseNames.length;
  if(!width||rows.length%width||rows.length/width>MAX_ROWS)return;
  const count=rows.length/width, out=new Float64Array(count*plan.outputCount), slots=new Float64Array(plan.slots), stack:number[]=[];
  for(let r=0;r<count;r++){
    slots.fill(NaN);slots.set(rows.subarray(r*width,(r+1)*width));stack.length=0;
    for(let i=0;i<plan.code.length;i+=2){
      const op=plan.code[i]!,a=plan.code[i+1]!;
      if(op===2){if(stack.length!==1)return;slots[a]=stack.pop()!;continue;}
      let v:number;
      if(op===0)v=a;
      else if(op===1)v=slots[a]!;
      else {
        if(a<1||a>stack.length)return;
        const start=stack.length-a,x=stack[start]!,y=stack[start+1]!;
        switch(op){
          case 3:v=0;for(let j=start;j<stack.length;j++)v+=stack[j]!;break;
          case 4:v=x;for(let j=start+1;j<stack.length;j++)v-=stack[j]!;break;
          case 5:v=1;for(let j=start;j<stack.length;j++)v*=stack[j]!;break;
          case 6:v=x/y;break;
          case 7:v=Infinity;for(let j=start;j<stack.length;j++)v=Math.min(v,stack[j]!);break;
          case 8:v=-Infinity;for(let j=start;j<stack.length;j++)v=Math.max(v,stack[j]!);break;
          case 9:v=Math.abs(x);break;case 10:v=-x;break;
          case 11:v=Number(x===y);break;case 12:v=Number(x!==y);break;
          case 13:v=Number(x<y);break;case 14:v=Number(x<=y);break;
          case 15:v=Number(x>y);break;case 16:v=Number(x>=y);break;
          case 17:v=Math.sqrt(x);break;default:return;
        }
        stack.length=start;
      }
      if(!valid(v))return;stack.push(v);
    }
    if(stack.length)return;
    out.set(slots.subarray(plan.outputStart),r*plan.outputCount);
  }
  return out;
}
export function runSceneBatch(plan:SceneBatchPlan, rows:Float64Array):Float64Array|undefined {
  const native=activeEgiCompute()?.sceneBatch;
  if(native){try{return native(plan.code,plan.slots,plan.baseNames.length,plan.outputStart,rows);}catch{/* local optional accelerator, never disable host core */}}
  return executeSceneBatch(plan,rows);
}
