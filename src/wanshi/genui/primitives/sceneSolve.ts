// Bounded, deterministic local scenario comparison. Reuses the Scene frame and
// relation evaluator; never writes to K3, world state or the supplied inputs.
import { parseSceneParams, parseSceneMotion, resolveSceneFrame, SCENE_INPUTS, SCENE_CLOCK } from './sceneMath';
import { parseSceneRelations, evaluateSceneRelations, type SceneSolve } from './sceneRelations';
import { SceneIncremental } from './sceneIncremental';
import {compileSceneBatch,runSceneBatch} from './sceneBatch';
import { SCENE_LIMITS } from '../schema/scene';
export const SCENE_SOLVE_MAX_POINTS = SCENE_LIMITS.solvePoints;
const MAX_TOTAL_WORK = 180_000, MAX_FRAME_WORK = 8192, MAX_CANDIDATES = 5;
export interface SolveMetric {label:string; value:number|null; unit:string}
export interface SolveCandidate { values:Record<string,number>; score:number|null; distance:number; metrics:SolveMetric[] }
export interface SolveResult {kind:'found'|'none'|'unknown'|'unsupported'; total:number; tested:number; matched:number; uncertain:number; complete:boolean; ranked:boolean; candidates:SolveCandidate[]; baseline:SolveMetric[]; reason?:string}
const invalid = (reason:string):SolveResult => ({kind:'unsupported',total:0,tested:0,matched:0,uncertain:0,complete:false,ranked:false,candidates:[],baseline:[],reason});
const reserve = new Set<string>([...SCENE_INPUTS,...SCENE_CLOCK,'i','__proto__','constructor','prototype']);
export function solveScene(p:Record<string,unknown>, input:Record<string,number>, time:number, request:SceneSolve):SolveResult {
  const steps=solveSceneSteps(p,input,time,request);
  for(;;){const next=steps.next();if(next.done)return next.value;}
}
/** Same authority as synchronous solve. Cooperative callers bound batch size and
 * yield between rows/chunks; all speculative output is discarded on failure. */
export function* solveSceneSteps(p:Record<string,unknown>, input:Record<string,number>, time:number, request:SceneSolve, cooperative=false):Generator<void,SolveResult,void> {
  const params=parseSceneParams(p.params), motion=parseSceneMotion(p.tracks,params), plan=parseSceneRelations(p.relations,params.map(x=>x.name));
  // Only admit an actual declared request, never a fabricated UI event.
  const spec=plan.solves.find(s=>JSON.stringify(s)===JSON.stringify(request));
  if(!spec || plan.invalid || motion.invalid) return invalid('关系或时间编排无效。');
  // Sorted names make enumeration and tie breaking independent of declaration order.
  const names=[...spec.params].sort();
  const grids:{name:string; values:number[]; current:number; scale:number}[]=[];
  let total=1;
  for(const name of names){
    const param=params.find(x=>x.name===name);
    if(!param || reserve.has(name) || motion.tracks.some(t=>t.param===name)) return invalid('仅允许搜索可编辑的局部参数。');
    const span=(param.max-param.min)/param.step;
    if(!Number.isFinite(span)||span<0||span>=SCENE_SOLVE_MAX_POINTS||Math.max(Math.abs(param.min),Math.abs(param.max))>1e6||(span>0&&param.min+param.step===param.min)) return invalid('参数网格超出安全范围。');
    const count=Math.floor(span+1e-10)+1;
    total*=count;
    if(total>SCENE_SOLVE_MAX_POINTS)return invalid(`组合数超过 ${SCENE_SOLVE_MAX_POINTS}，请减少参数范围或增大步长。`);
    const values=Array.from({length:count},(_,i)=>Math.min(param.max,param.min+i*param.step));
    if(new Set(values).size!==values.length)return invalid('参数步长无法精确区分。');
    const current=Number.isFinite(input[name])?Math.max(param.min,Math.min(param.max,input[name]!)):param.value;
    grids.push({name,values,current,scale:param.max-param.min||1});
  }
  // Track sampling has its own 8192-node cap; reserve a conservative estimate
  // per frame so repeated searches cannot multiply that cap without bound.
  const motionCost=1+motion.tracks.reduce((sum,t)=>sum+t.keys.reduce((n,k)=>n+(typeof k.value==='number'?1:256),0),0);
  const metrics=Array.isArray(p.readouts)?p.readouts.slice(0,4).flatMap(entry=>{
    if(typeof entry!=='string')return [];
    const a=entry.split('|').map(s=>s.trim());
    return a.length>=2&&a.length<=3&&a[0]&&a[1]?[{label:a[0].slice(0,80),expr:a[1],unit:(a[2]??'').slice(0,24)}]:[];
  }):[];
  let remaining=MAX_TOTAL_WORK;
  const incremental = new SceneIncremental();
  const frame=(values:Record<string,number>)=>{
    const allowance=Math.min(MAX_FRAME_WORK,Math.max(0,remaining-motionCost));
    if(allowance<1)return null;
    const budget={remaining:allowance,strict:true};
    const sampled=resolveSceneFrame(params,motion,values,time,p);
    const rel=evaluateSceneRelations(plan,sampled.vars,budget,incremental);
    const condition=incremental.evaluate(spec.expression,rel.vars,budget);
    const score=spec.objective?incremental.evaluate(spec.objective.expression,rel.vars,budget):null;
    const results=metrics.map(m=>({label:m.label,value:incremental.evaluate(m.expr,rel.vars,budget),unit:m.unit}));
    remaining-=motionCost+allowance-Math.max(0,budget.remaining);
    const unknown=rel.invalid>0||sampled.invalidTracks>0||budget.remaining<0||(condition!==0&&condition!==1)||rel.checks.some(c=>c.status==='unknown')||(!!spec.objective&&score===null);
    return {status:unknown?'unknown':condition===0||rel.checks.some(c=>c.status==='fail')?'fail':'pass',score,metrics:results};
  };
  // A complete, eager numeric grid has a fixed logical cost per row. Batch
  // only if the original frame/global budgets cannot be exhausted. If any
  // value is invalid, abandon the entire speculative batch before publishing.
  const gridAt=(index:number)=>{
    const values:Record<string,number>=Object.create(null);let code=index,distance=0;
    for(let j=grids.length-1;j>=0;j--){const g=grids[j]!;const v=g.values[code%g.values.length]!;code=Math.floor(code/g.values.length);values[g.name]=v;distance+=Math.abs(v-g.current)/g.scale;}
    return {values,distance};
  };
  type FrameResult=NonNullable<ReturnType<typeof frame>>;
  let batch:FrameResult[]|undefined;
  if(!motion.tracks.length && total>=32){
    const base=resolveSceneFrame(params,motion,input,time,p).vars;
    const keys=Object.keys(base);
    const expressions=[...plan.checks.map(c=>c.expression),spec.expression,...(spec.objective?[spec.objective.expression]:[]),...metrics.map(m=>m.expr)];
    const compiled=compileSceneBatch(keys,plan.formulas,expressions);
    if(compiled&&keys.length&&compiled.cost<=MAX_FRAME_WORK&&(compiled.cost+motionCost)*(total+1)<=MAX_TOTAL_WORK){
      const rows=new Float64Array((total+1)*keys.length);
      for(let r=0;r<=total;r++){
        const vars=r===0?base:resolveSceneFrame(params,motion,{...input,...gridAt(r-1).values},time,p).vars;
        for(let k=0;k<keys.length;k++)rows[r*keys.length+k]=vars[keys[k]!]??NaN;
        if(cooperative)yield;
      }
      let out:Float64Array|undefined;
      if(!cooperative)out=runSceneBatch(compiled,rows);
      else {
        out=new Float64Array((total+1)*expressions.length);
        // Bound each native/JS crossing by instruction work, not only row count.
        const chunk=Math.max(1,Math.min(16,Math.floor(8192/Math.max(1,compiled.cost))));
        for(let r=0;r<=total;r+=chunk){
          const end=Math.min(total+1,r+chunk), part=runSceneBatch(compiled,rows.subarray(r*keys.length,end*keys.length));
          if(!part||part.length!==(end-r)*expressions.length){out=undefined;break;}
          out.set(part,r*expressions.length);yield;
        }
      }
      if(out){
        const result:FrameResult[]=[];
        for(let r=0;r<=total;r++){
          if(cooperative)yield;
          const offset=r*expressions.length, checks=Array.from(out.subarray(offset,offset+plan.checks.length));
          const condition=out[offset+plan.checks.length]!;
          if([...checks,condition].some(v=>v!==0&&v!==1))break;
          const score=spec.objective?out[offset+plan.checks.length+1]!:null;
          const values=metrics.map((m,i)=>({label:m.label,unit:m.unit,value:out[offset+plan.checks.length+1+(spec.objective?1:0)+i]!}));
          result.push({status:condition===0||checks.includes(0)?'fail':'pass',score,metrics:values});
        }
        if(result.length===total+1)batch=result;
      }
    }
  }
  const baseline=batch?batch[0]!.metrics:frame(input)?.metrics??[];
  if(cooperative)yield;
  let tested=0,matched=0,uncertain=0;
  const candidates:SolveCandidate[]=[];
  // Exact Cartesian enumeration only when the whole grid fits. No silent sampling.
  for(let index=0;index<total;index++){
    const {values,distance}=gridAt(index);
    const result=batch?batch[index+1]!:frame({...input,...values});if(!result)break;
    tested++;
    if(cooperative)yield;
    if(result.status==='unknown'){uncertain++;continue;}
    if(result.status==='fail')continue;
    matched++;
    candidates.push({values,score:result.score,distance,metrics:result.metrics});
    candidates.sort((a,b)=> (spec.objective?(spec.objective.direction==='min'?1:-1)*(a.score!-b.score!):0)||a.distance-b.distance||names.reduce((d,n)=>d||a.values[n]!-b.values[n]!,0));
    if(candidates.length>MAX_CANDIDATES)candidates.pop();
  }
  const complete=tested===total;
  return {kind:matched?'found':!complete||uncertain?'unknown':'none',total,tested,matched,uncertain,complete,ranked:complete&&!uncertain,candidates,baseline};
}
