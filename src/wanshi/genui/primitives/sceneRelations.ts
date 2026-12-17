// Read-only local derivation over the existing Scene numeric evaluator. No K3
// writes, persistence, IO, arbitrary code or second cross-component state store.
// K3 derived/bind remain the authority for values shared across components.
import { evalSceneExpr, parseSceneParams, parseSceneMotion, resolveSceneFrame, SCENE_INPUTS, SCENE_CLOCK } from './sceneMath';
import { SCENE_LIMITS } from '../schema/scene';

import { SceneIncremental, SCENE_MISSING, SCENE_UNREADY } from './sceneIncremental';

const MAX_ENTRIES = SCENE_LIMITS.relations, MAX_DEPTH = MAX_ENTRIES, MAX_SEARCH = SCENE_LIMITS.seekPoints, MAX_WORK = 8192;
const namePattern = /^[\p{L}_][\p{L}\p{N}_-]{0,39}$/u;
const reserved = new Set<string>([...SCENE_INPUTS, ...SCENE_CLOCK, 'i', '__proto__', 'prototype', 'constructor']);
export type RelationStatus = 'pass' | 'fail' | 'unknown';
export interface SceneCheck { label: string; expression: string }
export interface SceneSeek extends SceneCheck { param: string }
export interface SceneSolve extends SceneCheck { params: string[]; objective?: { direction: 'min' | 'max'; expression: string } }
export interface SceneRelations { formulas: Map<string, string>; checks: SceneCheck[]; seeks: SceneSeek[]; solves: SceneSolve[]; invalid: number }
const cleanLabel = (s: string) => s.trim().slice(0, 80);
export function parseSceneRelations(raw: unknown, occupied: readonly string[] = []): SceneRelations {
  const out: SceneRelations = { formulas: new Map(), checks: [], seeks: [], solves: [], invalid: 0 };
  if (raw === undefined) return out;
  if (!Array.isArray(raw)) { out.invalid++; return out; }
  const blocked = new Set([...reserved, ...occupied]);
  const duplicate = new Set<string>();
  out.invalid += Math.max(0, raw.length - MAX_ENTRIES);
  for (const line of raw.slice(0, MAX_ENTRIES)) {
    if (typeof line !== 'string' || line.length > 2000) { out.invalid++; continue; }
    const s = line.trim();
    const formula = /^let\s+([^=]+)=(.+)$/u.exec(s);
    if (formula) {
      const name = formula[1]!.trim(), expression = formula[2]!.trim();
      if (!namePattern.test(name) || blocked.has(name) || !expression || duplicate.has(name)) { out.invalid++; continue; }
      if (out.formulas.has(name)) { out.formulas.delete(name); duplicate.add(name); out.invalid++; continue; }
      out.formulas.set(name, expression); continue;
    }
    const fields = s.split('|').map(x => x.trim());
    if (fields.length === 3 && fields[0] === 'check' && fields[1] && fields[2]) {
      out.checks.push({label:cleanLabel(fields[1]),expression:fields[2]}); continue;
    }
    if (fields.length === 4 && fields[0] === 'seek' && namePattern.test(fields[1]!) && fields[2] && fields[3]) {
      out.seeks.push({param:fields[1]!,label:cleanLabel(fields[2]),expression:fields[3]!}); continue;
    }
    if (fields[0] === 'solve' && (fields.length === 4 || fields.length === 6) && fields[2] && fields[3]) {
      const params = fields[1]!.split(',').map(x => x.trim());
      if (params.length < SCENE_LIMITS.solveParamsMin || params.length > SCENE_LIMITS.solveParamsMax || new Set(params).size !== params.length || params.some(n => !namePattern.test(n) || reserved.has(n)) || (fields.length === 6 && (!['min','max'].includes(fields[4]!) || !fields[5])) || out.solves.length >= SCENE_LIMITS.solveTasks) { out.invalid++; continue; }
      out.solves.push({params,label:cleanLabel(fields[2]),expression:fields[3],...(fields.length===6?{objective:{direction:fields[4] as 'min'|'max',expression:fields[5]!}}:{})}); continue;
    }
    out.invalid++;
  }
  return out;
}

const status = (v: number | null): RelationStatus => v === 1 ? 'pass' : v === 0 ? 'fail' : 'unknown';
export function evaluateSceneRelations(plan: SceneRelations, base: Record<string, number>, budget = {remaining:MAX_WORK,strict:true}, incremental?: SceneIncremental) {
  const vars: Record<string, number> = Object.assign(Object.create(null), base);
  const view: Record<string, number> = Object.assign(Object.create(null), base);
  const memo = new Map<string, number | null>();
  const active = new Set<string>();
  let invalid = plan.invalid;
  // Lazy memoized dependency resolution, with cycles rejected on the actual
  // evaluation path. Unchosen branches do not read dependencies or invent data.
  const resolve = (name: string): number | null => {
    if (memo.has(name)) return memo.get(name)!;
    if (active.has(name) || active.size >= MAX_DEPTH || budget.remaining <= 0) { memo.set(name,null); return null; }
    active.add(name);
    const expression = plan.formulas.get(name)!;
    const value = incremental ? incremental.evaluate(expression, view, budget, dep => {
      if (Object.hasOwn(base,dep)) return base[dep]!;
      if (!Object.hasOwn(view,dep)) return SCENE_MISSING;
      return memo.has(dep) ? memo.get(dep) ?? NaN : SCENE_UNREADY;
    }) : evalSceneExpr(expression, view, 0, budget);
    active.delete(name);
    const result = memo.has(name) ? memo.get(name)! : value;
    memo.set(name,result); return result;
  };
  for (const name of plan.formulas.keys()) {
    if (Object.hasOwn(base,name) || reserved.has(name)) { invalid++; memo.set(name,null); continue; }
    Object.defineProperty(view,name,{enumerable:true,get:()=>resolve(name) ?? NaN});
  }
  // Stable order even when the aggregate budget is exhausted; declarations
  // need not be topologically sorted.
  for (const name of [...plan.formulas.keys()].sort()) {
    const value = resolve(name);
    if (value === null) { invalid++; continue; }
    vars[name]=value;
  }
  const checks = plan.checks.map(check => ({label:check.label,status:status(incremental ? incremental.evaluate(check.expression,vars,budget) : evalSceneExpr(check.expression,vars,0,budget))}));
  return {vars,checks,invalid};
}

export function prepareSceneRelations(p: Record<string, unknown>) {
  const params = parseSceneParams(p.params), motion = parseSceneMotion(p.tracks,params);
  return {params,motion,plan:parseSceneRelations(p.relations,params.map(x=>x.name))};
}
export type PreparedSceneRelations = ReturnType<typeof prepareSceneRelations>;
export function sceneRelationFrame(p: Record<string, unknown>, input?: Record<string, number>, time = 0, prepared = prepareSceneRelations(p), incremental?: SceneIncremental) {
  const {params,motion,plan}=prepared;
  const frame = resolveSceneFrame(params,motion,input,time,p);
  return { ...evaluateSceneRelations(plan,frame.vars,undefined,incremental), motion, motionErrors:motion.invalid+frame.invalidTracks };
}

export type SceneSearchResult = {kind:'found'; value:number; matches:number; tested:number; uncertain:number} | {kind:'none'|'unknown'|'unsupported'; tested:number};
/** Exact enumeration of ONE editable local slider's declared grid, not a
 * general solver. Never mutate inputs or apply a candidate. All checks must
 * pass and all formula/track errors must be absent for a candidate to qualify. */
export function searchSceneRelation(p: Record<string, unknown>, input: Record<string, number>, time: number, seek: SceneSeek): SceneSearchResult {
  const steps=searchSceneRelationSteps(p,input,time,seek);
  for(;;){const next=steps.next();if(next.done)return next.value;}
}
export function* searchSceneRelationSteps(p: Record<string, unknown>, input: Record<string, number>, time: number, seek: SceneSeek, cooperative=false): Generator<void,SceneSearchResult,void> {
  const params = parseSceneParams(p.params), motion = parseSceneMotion(p.tracks,params);
  const plan = parseSceneRelations(p.relations,params.map(x=>x.name));
  const param=params.find(x=>x.name===seek.param);
  if (!param || reserved.has(param.name) || motion.tracks.some(x=>x.param===param.name) || plan.invalid || !plan.seeks.some(x=>x.param===seek.param&&x.label===seek.label&&x.expression===seek.expression)) return {kind:'unsupported',tested:0};
  const span=(param.max-param.min)/param.step;
  if (!Number.isFinite(span) || span < 0 || span >= MAX_SEARCH || Math.abs(param.min)>1e6 || Math.abs(param.max)>1e6 || (span>0 && param.min+param.step===param.min)) return {kind:'unsupported',tested:0};
  const n=Math.floor(span+1e-10)+1;
  if (n>MAX_SEARCH) return {kind:'unsupported',tested:0};
  const current=Number.isFinite(input[param.name])?input[param.name]!:param.value;
  let best:number|undefined, matches=0, uncertain=0;
  const incremental = new SceneIncremental();
  for(let i=0;i<n;i++) {
    const value=Math.min(param.max, param.min+i*param.step);
    const frame=resolveSceneFrame(params,motion,{...input,[param.name]:value},time,p);
    const result=evaluateSceneRelations(plan,frame.vars,undefined,incremental);
    const condition=status(incremental.evaluate(seek.expression,result.vars,{remaining:256,strict:true}));
    if(cooperative)yield;
    if (motion.invalid || frame.invalidTracks || result.invalid || result.checks.some(x=>x.status==='unknown') || condition==='unknown') { uncertain++; continue; }
    if (condition==='fail' || result.checks.some(x=>x.status==='fail')) continue;
    matches++;
    if(best===undefined || Math.abs(value-current)<Math.abs(best-current)) best=value;
  }
  return best!==undefined?{kind:'found',value:best,matches,tested:n,uncertain}:{kind:uncertain?'unknown':'none',tested:n};
}
