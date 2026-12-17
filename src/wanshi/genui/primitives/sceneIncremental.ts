// Instance-local numeric result reuse. No VNodes, getters, scene state or host
// references are retained. Budget charges are replayed, not discounted.
import { evalSceneExpr } from './sceneMath';
export const SCENE_MISSING = Symbol('missing');
export const SCENE_UNREADY = Symbol('unready');
type DependencyValue = number | typeof SCENE_MISSING | typeof SCENE_UNREADY;
type Peek = (name:string) => DependencyValue;
type Budget = {remaining:number; strict?:boolean};
interface Entry { names:string[] | null; values?:DependencyValue[]; value?:number; cost?:number; strict?:boolean }
const LIMIT=256, MAX_DEPS=64;
// Conservative lexical superset. A hyphenated reference may fall back to an
// infix subtraction when the whole name is absent; include every prefix at a
// hyphen. Unchosen branches may invalidate a hit, but never make one unsound.
function dependencies(expr:string):string[]|null {
  if(expr.length>2000)return null;
  const names=new Set<string>();
  for(const match of expr.matchAll(/\$([\p{L}_][\p{L}\p{N}_-]*)/gu)){
    const n=match[1]!;names.add(n);
    for(let i=n.indexOf('-');i>=0;i=n.indexOf('-',i+1)){
      names.add(n.slice(0,i));if(names.size>MAX_DEPS)return null;
    }
    if(names.size>MAX_DEPS)return null;
  }
  return [...names];
}
export class SceneIncremental {
  private entries=new Map<string,Entry>();
  private hits=0;
  private evaluations=0;
  stats(){return {hits:this.hits,evaluations:this.evaluations,entries:this.entries.size};}
  // Call only with stable plain numeric records, or a peek that explicitly
  // refuses unresolved lazy dependencies without invoking their getters.
  evaluate(expr:string,vars:Record<string,number>,budget:Budget,peek?:Peek):number|null {
    // Short expressions are cheaper to evaluate than to track.
    if(expr.length<48||expr.length>2000)return evalSceneExpr(expr,vars,0,budget);
    let entry=this.entries.get(expr);
    if(!entry){
      if(this.entries.size>=LIMIT)this.entries.delete(this.entries.keys().next().value!);
      entry={names:dependencies(expr)};this.entries.set(expr,entry);
    }
    const read=peek??((name:string)=>Object.hasOwn(vars,name)?vars[name]!:SCENE_MISSING);
    const names=entry.names;
    if(names && entry.values && entry.cost!==undefined && entry.strict===!!budget.strict && budget.remaining>entry.cost){
      let same=true;
      for(let i=0;i<names.length;i++)if(!Object.is(read(names[i]!),entry.values[i])){same=false;break;}
      if(same){this.hits++;budget.remaining-=entry.cost;return entry.value!;}
    }
    const snapshot=names?.map(read);
    const start=budget.remaining;
    this.evaluations++;
    const value=evalSceneExpr(expr,vars,0,budget);
    // A successful evaluation with spare budget did not take any exhausted
    // path. Never cache unknowns or evaluations which resolved lazy getters.
    if(value!==null&&budget.remaining>0&&snapshot&&!snapshot.includes(SCENE_UNREADY)){
      entry.values=snapshot;entry.value=value;entry.cost=start-budget.remaining;entry.strict=!!budget.strict;
    }
    return value;
  }
}
