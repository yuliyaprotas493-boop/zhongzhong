import { prepareStep } from '../actions/step';
import { nodes, record, verdict, type Verdict } from './common';
import { isRoomLocalState, type LocalState } from '../state';
import { COMPOSITION_LIMITS, activeMaxSubmitIntentSetItems } from '../schema/composition';
/** This only checks declarations; it does not dispatch actions. */
export function validateInteraction(spec: unknown, context?: unknown, roomState?: LocalState): Verdict {
 const allowedIntents = record(context)?.allowedIntents;
 const root = record(spec); const state = record(root?.state) ?? {}; const errors: string[] = [];
 // S4 · 房状态下动作键按房间声明复核类型（结构阶段已按归属房验过所有权，这里不再
 // 拿信封 state 误判节点私有键）；无房状态时沿用旧信封比对，一字不动。
 // This pass only inspects types. State writes/restores cannot change a
 // declaration's type. Never reuse a value or approval across validations.
 let declarations: Map<string, unknown> | undefined;
 const checkLocalWrite = (k: unknown, val: unknown) => {
  if (typeof k !== 'string') { errors.push('非法本地状态动作'); return; }
  if (roomState && isRoomLocalState(roomState)) {
   if (!declarations) {
    declarations = new Map();
    // As before, a duplicate key resolves to its first room for this check.
    for (const room of Object.values(roomState.snapshotRooms())) {
     for (const key of Object.keys(room)) if (!declarations.has(key)) declarations.set(key, room[key]);
    }
   }
   const declared = declarations.get(k);
   if (!declarations.has(k) || Array.isArray(declared) !== Array.isArray(val) || typeof declared !== typeof val || (declared === null) !== (val === null)) errors.push('非法本地状态动作');
  } else if (!Object.hasOwn(state,k) || Array.isArray(state[k]) !== Array.isArray(val) || typeof state[k] !== typeof val || (state[k] === null) !== (val === null)) errors.push('非法本地状态动作');
 };
 nodes(spec, n => {
  const p = record(n.props) ?? {}; const action = record(p.action ?? n.action);
  if (p.action !== undefined || n.action !== undefined) {
   if (n.type !== 'Button' || !action) { errors.push('非法动作位置'); return; }
   const keys = Object.keys(action);
   if (action.type === 'submitIntent') {
    if (keys.some(k => !['type','value','set'].includes(k)) || typeof action.value !== 'string' || !action.value.trim() || !Array.isArray(allowedIntents) || !allowedIntents.includes(action.value)) errors.push('提交意图未获宿主授权');
    else if (action.set !== undefined) {
     const sets = Array.isArray(action.set) ? action.set : [action.set];
     if (!sets.length || sets.length > activeMaxSubmitIntentSetItems()) errors.push('非法本地状态动作');
     for (const item of sets) {
      const s = record(item);
      if (!s || Object.keys(s).some(x => !['key','value'].includes(x)) || typeof s.key !== 'string' || !Object.hasOwn(s,'value')) errors.push('非法本地状态动作');
      else checkLocalWrite(s.key, s.value);
     }
    }
   } else if (action.type === 'updateLocalState' && Object.hasOwn(action,'set')) {
    // Room ownership is checked by indexComposition. This pass only checks shape.
    if (!prepareStep(action)) errors.push('无效的本地计算动作');
   } else if (action.type === 'updateLocalState') {
    const k = action.key;
    if (keys.some(x => !['type','key','value'].includes(x)) || typeof k !== 'string' || !Object.hasOwn(action,'value')) errors.push('非法本地状态动作');
    else checkLocalWrite(k, action.value);
   } else errors.push('动作不在白名单');
  }
  if (['Input','Textarea'].includes(String(n.type)) && p.maxLength !== undefined && (typeof p.maxLength !== 'number' || !Number.isInteger(p.maxLength) || p.maxLength < 1 || p.maxLength > COMPOSITION_LIMITS.maxString || (typeof p.value === 'string' && p.value.length > p.maxLength))) errors.push('输入长度越界');
 });
 return verdict(errors);
}
