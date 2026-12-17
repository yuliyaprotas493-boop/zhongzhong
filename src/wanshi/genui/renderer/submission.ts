import { presentedChild } from './branchView';
import { EXPRESSION_OPS, type CompositionSpec, type StateValue } from '../schema';
import { isRoomLocalState, type LocalState } from '../state';
import type { CompositionIndex } from '../state/scope';
import { childAddr, ROOT_ADDR } from '../state/keys';
import { readPresentationBinding } from '../binding';
import { WRITABLE_PROPS } from '../fieldPolicy';
import { isPlainRecord } from '../objects';
import { evalWhen, type Node } from './validation';
import { rootOverflowFields } from '../normalizeComposition';
import { analyzeLifeCompositionSubmit } from '../../interactionGuards';

const spillAddr = childAddr(ROOT_ADDR, {}, 0);
const allowedFormulaOps = new Set<string>(EXPRESSION_OPS);
export type LifeCalculationBasis = Readonly<{表项:string; 数值:number; 单位?:string; 公式:string}>;
type ActedSurface = {owner:Set<string>; node:Node};
const containsAddress = (parent:string,child:string) => child === parent || child.startsWith(parent+'/');
const remark = (input:unknown, limit:number) =>
  typeof input === 'string' ? input.replace(/[\u0000-\u001f\u007f]+/g,' ').trim().slice(0,limit) : '';
/** Public calculation only: not raw panel state. All state operands must
 * already be eligible for this same button, and their scalar type matters. */
function calculationOf(node:Node, view:LocalState, use: (key:string) => StateValue | undefined): LifeCalculationBasis | undefined {
  const binding = node.bind?.value;
  const label = remark(node.props?.label,48), unit = remark(node.props?.unit,12);
  if (!label || !isPlainRecord(binding) || !Object.hasOwn(binding,'expression')) return;
  const value = readPresentationBinding('Metric','value',binding,view);
  if (typeof value !== 'number' || !Number.isFinite(value)) return;
  let count=0, usesInput=false;
  const term = (raw:unknown, depth=0):string | undefined => {
    if (++count > 36 || depth > 9 || !isPlainRecord(raw)) return;
    if (Object.hasOwn(raw,'literal')) {
      if (typeof raw.literal === 'boolean' || typeof raw.literal === 'number' && Number.isFinite(raw.literal))
        return String(raw.literal);
      return;
    }
    if (typeof raw.ref === 'string') {
      const selected = use(raw.ref), current = view.get(raw.ref);
      if (selected === current && (typeof selected === 'boolean' ||
          typeof selected === 'number' && Number.isFinite(selected))) { usesInput=true; return raw.ref; }
      return;
    }
    if (typeof raw.op !== 'string' || !allowedFormulaOps.has(raw.op) ||
        !Array.isArray(raw.args) || raw.args.length > 8) return;
    const args:string[]=[];
    for (const child of raw.args) { const item=term(child,depth+1); if (item === undefined) return; args.push(item); }
    const expression=raw.op+'('+args.join(',')+')';
    return expression.length <= 180 ? expression : undefined;
  };
  const formula=term(binding.expression);
  return usesInput && formula ? {表项:label,数值:value,...(unit ? {单位:unit} : {}),公式:formula} : undefined;
}
// Preflight sees exactly the same logical action as commit. A user choice
// in an ordinary child room is never promoted to the root.
export function analyzeLifeSubmission(spec: CompositionSpec, state?: LocalState) {
  if (state && isRoomLocalState(state) && rootOverflowFields(spec)?.includes('行动')) {
    const value = state.roomView(spillAddr).get('行动');
    return analyzeLifeCompositionSubmit({root: spec.root, state: {行动: value}}, {行动: value});
  }
  return analyzeLifeCompositionSubmit(spec, state ? {行动: state.get('行动')} : null);
}

// Only successful, authorized clicks get a live lease. Re-evaluate it when
// an async model load finishes; a different button replaces the previous one.
const activations = new WeakMap<LocalState, {
  index: CompositionIndex; root: Node; button: Node; live: () => boolean;
  visible: (id: string | undefined) => boolean;
}>();
export function noteSubmit(state: LocalState, index: CompositionIndex, root: Node, button: Node, live: () => boolean, visible: (id: string | undefined) => boolean) {
  activations.set(state, { index, root, button, live, visible });
}

/** A legacy split root must retain its wire, room addresses and receipt.
 * Never flatten all rooms: only submit active user inputs and the clicked
 * button's parameters, and only from the original root declarations. */
export function lifeSubmissionSnapshot(spec: CompositionSpec, state: LocalState,
    onCalculationBasis?: (items: readonly LifeCalculationBasis[]) => void) {
  const fields = rootOverflowFields(spec) ?? [];
  const grant = activations.get(state);
  if (!grant?.live() || !isRoomLocalState(state)) return {};
  const { index, root, button, visible } = grant;
  const wrapper = root.children?.[0];
  if (fields.length && (!wrapper || root.children?.length !== 1 || index.addrOf.get(wrapper) !== spillAddr)) return {};
  const rootView = state.roomView(ROOT_ADDR);
  const view = fields.length ? state.roomView(spillAddr) : rootView;
  const maySubmit = (node: Node, key: string) => {
    const addr=index.visible.get(node)?.get(key);
    // Row membership is device-local presentation state, not a confirmed
    // value, even if an author leaves its Add control visible.
    return addr===(fields.includes(key) ? spillAddr : ROOT_ADDR) &&
      index.draftRows?.fields.get(key)?.addr!==addr;
  };
  const page = new Set<string>();
  const readouts: ActedSurface[] | undefined = onCalculationBasis ? [] : undefined;
  const submitters:ActedSurface[]=[];
  const writers: Readonly<ActedSurface & {key:string}>[] | undefined = onCalculationBasis ? [] : undefined;
  const origins=new Map<Set<string>,Map<string,Node[]>>();
  const allow=(surface:Set<string>,node:Node,key:string) => {
    surface.add(key);
    let fields=origins.get(surface);
    if (!fields) { fields=new Map(); origins.set(surface,fields); }
    const nodes=fields.get(key);
    if (nodes) nodes.push(node);
    else fields.set(key,[node]);
  };
  const obscured = new Set<Set<string>>();
  let confirmed: Set<string> | undefined;
  const visit = (n: Node, allowed: Set<string>) => {
    if (!evalWhen(n, state, index)) return;
    if (n.type === 'Overlay' || n.type === 'Popup') {
      if (!presentedChild(index, n, 0)) return;
      obscured.add(allowed);
      allowed = new Set();
    }
    const disabled = n.bind?.disabled !== undefined
      ? readPresentationBinding(n.type, 'disabled', n.bind.disabled, state.viewFor(n)) !== false
      : n.props?.disabled === true;
    if (!disabled && visible(n.id)) {
      const binding = WRITABLE_PROPS[n.type] === 'value' ? n.bind?.value : undefined;
      if (n.type !== 'FChart' && isPlainRecord(binding) && typeof binding.state === 'string' && maySubmit(n,binding.state)) {
        allow(allowed,n,binding.state);
        writers?.push({owner:allowed,node:n,key:binding.state});
      }
      // Scratch registers are local by default. A directly displayed
      // number changed by the player may accompany the explicit intent;
      // no derived, hidden, child-private, text or boolean fields.
      const source = n.bind?.value;
      if (n.type === 'Metric' && isPlainRecord(source) && Object.hasOwn(source,'expression')) {
        readouts?.push({owner:allowed,node:n});
      }
      if (n.type === 'Metric' && isPlainRecord(source) && typeof source.state === 'string') {
        const key = source.state, addr = index.visible.get(n)?.get(key);
        if (addr === (fields.includes(key) ? spillAddr : ROOT_ADDR) && index.steppedKeys?.get(addr)?.has(key)) {
          const current = state.viewFor(n), value = current.get(key), origin = current.originOf(key);
          if (typeof value === 'number' && (origin === 'local' || (origin === 'draft' && value !== index.byAddr.get(addr)?.keys.get(key)))) {
            allow(allowed,n,key);
          }
        }
      }
      const action = n.props?.action;
      if (isPlainRecord(action) && action.type === 'submitIntent') {
        submitters.push({owner:allowed,node:n});
        if (n === button) {
          confirmed = allowed;
          for (const item of Array.isArray(action.set) ? action.set : [action.set]) {
            if (isPlainRecord(item) && typeof item.key === 'string' && maySubmit(n,item.key)) allow(allowed,n,item.key);
          }
        }
      }
      if (isPlainRecord(action) && action.type === 'updateLocalState' && typeof action.key === 'string') {
        const source = state.viewFor(n);
        if (maySubmit(n, action.key) && source.originOf(action.key) !== 'initial' && source.get(action.key) === action.value) allow(allowed,n,action.key);
      }
    }
    n.children?.forEach((child, i) => {
      if (presentedChild(index, n, i)) visit(child, allowed);
    });
  };
  try { visit(root, page); } catch { return {}; }
  const allowed = confirmed;
  if (!allowed || obscured.has(allowed)) return {};
  const clicked = index.addrOf.get(button);
  if (!clicked) return {};
  const other = submitters.flatMap(x => {
    const addr=x.owner===allowed && x.node!==button ? index.addrOf.get(x.node) : undefined;
    return addr ? [addr] : [];
  });
  if (other.length) {
    // A control in an independently confirmable sibling branch is not
    // authorization to send its value. Truly shared controls retain both
    // actions; distinguish the activated branch, never guess from labels.
    const fromChosenOrShared = (node:Node):boolean => {
      let addr=index.addrOf.get(node);
      while (addr) {
        if (containsAddress(addr,clicked)) return true;
        if (other.some(x=>containsAddress(addr!,x))) return false;
        addr=index.byAddr.get(addr)?.parent ?? undefined;
      }
      return false;
    };
    const sources=origins.get(allowed);
    for (const key of allowed) if (!sources?.get(key)?.some(fromChosenOrShared)) allowed.delete(key);
  }
  const out = state.snapshot();
  const scope = fields.includes('行动') ? spillAddr : ROOT_ADDR;
  const actionView = scope === spillAddr ? view : rootView;
  // Existing predeclared actions are valid if unchanged; not other literals.
  if (index.byAddr.get(scope)?.keys.get('行动') === actionView.get('行动')) allowed.add('行动');
  // Inspection lives in the selected room, never in a confirmation packet.
  // Even a same-key local button must not implicitly submit this readout.
  const chartRoots = index.chartKeys?.get(ROOT_ADDR);
  const chartSpill = index.chartKeys?.get(spillAddr);
  for (const key of Object.keys(out)) if (!allowed.has(key) || chartRoots?.has(key)) delete out[key];
  for (const key of fields) {
    const value = allowed.has(key) && !chartSpill?.has(key) ? view.get(key) : undefined;
    if (value !== undefined && !Object.hasOwn(out, key)) out[key] = value;
  }
  if (!actionView.has('行动') || !Object.hasOwn(out,'行动')) return {};
  if (readouts?.length && onCalculationBasis) {
    const basis:LifeCalculationBasis[]=[];
    for (const hit of readouts) {
      if (hit.owner !== allowed) continue;
      // In one combined panel, only the smallest branch shared by this
      // readout and the chosen button may supply evidence. A sibling
      // confirmation in that branch makes the intended association unclear.
      let region:string | undefined;
      if (other.length) {
        const addr=index.addrOf.get(hit.node);
        let common:string | undefined=clicked;
        while (common && addr && !containsAddress(common,addr)) common=index.byAddr.get(common)?.parent ?? undefined;
        if (!common || !addr || other.some(x=>containsAddress(common!,x))) continue;
        region=common;
      }
      const item=calculationOf(hit.node,state.viewFor(hit.node),key => {
        if (!Object.hasOwn(out,key) || !maySubmit(hit.node,key)) return;
        if (region && !writers?.some(w => {
          const addr=index.addrOf.get(w.node);
          return w.key===key && w.owner===allowed && !!addr && containsAddress(region!,addr);
        })) return;
        return out[key];
      });
      if (!item) continue;
      basis.push(item);
      if (basis.length===3) break;
    }
    if (basis.length) onCalculationBasis(basis);
  }
  return out;
}
