import { presentedChild } from './branchView';
import type { LocalWrites } from '../actions/step';
import type { PrimitiveEvent } from '../primitives/shared';
import { dispatchAction, dispatchBindingUpdate } from '../actions';
import { readPresentationBinding } from '../binding';
import { definitions, WRITABLE_PROPS } from '../fieldPolicy';
import { fchartOptions } from '../fchartSelection';
import { coercePropValue, sanitizeControlProps } from '../fieldValidation';
import { isPlainRecord } from '../objects';
import { isRoomLocalState, type LocalState } from '../state';
import type { CompositionIndex } from '../state/scope';
import type { LocalRowSeed } from '../state/draftRows';
import { evalWhen, viewForNode, type Node } from './validation';

type Fields = Record<string, unknown>;
type Visible = (id?: string) => boolean;
type Control = {
  node: Node; now: Fields; local: LocalState;
  context: {component: Node['type']; visible: boolean; disabled: boolean; userInitiated: true};
};

/** User events and deferred edits use one rule. A field may have disappeared
 * or become disabled between painting the control and receiving its event. */
export function currentControl(root: Node, path: string, state: LocalState, index: CompositionIndex | undefined, visible?: Visible, mounted = false): Control | undefined {
  let node = root;
  if (!evalWhen(node, state, index)) return;
  for (const part of path.split('/').slice(1)) {
    // Initial draft handoff runs before mount; only a live user event requires
    // the same displayed branch that is checked again at confirmation.
    if (mounted && index && !presentedChild(index, node, Number(part))) return;
    const child = node.children?.[Number(part)];
    if (!child || !evalWhen(child, state, index)) return;
    node = child;
  }
  const local = viewForNode(state, node);
  const now: Fields = {...node.props};
  for (const [name, binding] of Object.entries(node.bind ?? {})) now[name] = readPresentationBinding(node.type, name, binding, local);
  const defs = definitions(node.type);
  if (defs) for (const k of Object.keys(now)) if (Object.hasOwn(defs, k)) now[k] = coercePropValue(defs[k], now[k]);
  sanitizeControlProps(node.type, now);
  if (node.type === 'FChart') {
    const cells = index?.cells?.get(node);
    // Recheck the current resolved points. A stale picture or a failed
    // calculation cannot manufacture an option when its event arrives.
    now.options = index?.chartPickers?.has(node) ? fchartOptions(now.kind, cells ? cells.read(local) : now.data) : undefined;
  }
  const disabled = now.disabled === true || (Object.hasOwn(node.bind ?? {}, 'disabled') && now.disabled !== false);
  return {node, now, local, context: {component:node.type, visible:visible?.(node.id) === true, disabled, userInitiated:true}};
}

export function writeInput({ node, local, now, context }: Control, event: PrimitiveEvent): boolean {
  if (!node.bind || !Object.hasOwn(node.bind, event.prop)) return false;
  return dispatchBindingUpdate(node.bind[event.prop], event.value, local, {
    ...context, prop:event.prop, maxLength:now.maxLength as number | undefined,
    inputType:now.type === 'number' ? 'number' : 'text',
    options:now.options as { value:string; disabled?:boolean }[] | undefined,
    min:now.min as number | undefined, max:now.max as number | undefined, step:now.step as number | undefined
  }).ok;
}

export function canAdjust(node: Node): boolean {
  const prop = WRITABLE_PROPS[node.type];
  const field = prop ? node.bind?.[prop] : undefined;
  // A drawing can itself be the whole interaction. It needs the same
  // closed-fence morph even when there is no writable form or action.
  return (node.type === 'Scene' && (node.props?.lens === true || typeof node.props?.wipe === 'string' || typeof node.props?.brush === 'string' || node.props?.ink === true ||
      (Array.isArray(node.props?.spots) && node.props.spots.length > 0)))
    || (isPlainRecord(field) && typeof field.state === 'string')
    || (node.type === 'Button' && isPlainRecord(node.props?.action) && node.props.action.type === 'updateLocalState')
    || !!node.children?.some(canAdjust);
}

/** One short-lived buffer per complete fence, never shared across turns.
 * Save only accepted control events, not the preview's state or authority.
 * At most one item per control even for thousands of pointer movements. */
export class PendingEdits {
  private readonly changes = new Map<string, {event:PrimitiveEvent; writes?:undefined} | {writes:LocalWrites; event?:undefined}>();
  private apply?: () => boolean;
  private rowSeed?:LocalRowSeed;
  private closed = false;
  constructor(readonly body: string, private readonly source: unknown, private readonly current: () => boolean) {}
  active() { return !this.closed && this.current(); }
  rememberRowSeed(seed:LocalRowSeed) { if(this.active())this.rowSeed=seed; }
  previewRowSeed() {return this.active()?this.rowSeed:undefined;}
  remember(path: string, event: PrimitiveEvent, writes?:LocalWrites) {
    if (!this.active()) return;
    if (writes) { this.rememberStep(path,writes); return; }
    const {component, prop, name, value} = event;
    this.changes.delete(path);
    this.changes.set(path, {event:{component, prop, name, value: Array.isArray(value) ? [...value] : value, userInitiated: true}});
  }
  // Transfer a validated numeric snapshot; never invent or replay the click.
  rememberStep(path: string, writes: LocalWrites) {
    if (!this.active()) return;
    this.changes.delete(path);
    this.changes.set(path,{writes:new Map(writes)});
  }

  /** Registered by the freshly validated *live* tree, not a replay. Any
   * structural change, host conflict or prior draft fails closed. */
  offer(value: unknown, root: Node, state: LocalState, index: CompositionIndex, visible?: Visible) {
    if (this.closed || this.apply || !isRoomLocalState(state)) return;
    this.apply = () => {
      if (state.restoreReport.applied > 0 || JSON.stringify(this.source) !== JSON.stringify(value)) return false;
      if(this.rowSeed&&!state.applyAdmittedDraftRows?.(this.rowSeed))return false;
      let all = true;
      for (const [path, {event,writes}] of this.changes) {
        // A pressed button can hide or disable itself. Replaying the last
        // click would lose earlier steps. Transfer only accepted numeric /
        // boolean results to the same exact node and ownership capability.
        if (writes) {
          let target:Node | undefined = root;
          for (const i of path.split('/').slice(1)) target = target?.children?.[Number(i)];
          if (target?.type !== 'Button' || !state.viewFor(target).commitStep?.(writes)) all=false;
          continue;
        }
        const control = currentControl(root, path, state, index, visible);
        if (!control || control.node.type !== event.component) { all=false; continue; }
        const {node, now, local, context} = control;
        const action = now.action;
        if (node.type === 'Button') {
          if (event.prop !== 'action' || !isPlainRecord(action) || action.type !== 'updateLocalState'
              || !dispatchAction(action, local, context).ok) all=false;
        } else if (!writeInput(control, event)) all=false;
      }
      if(this.rowSeed&&!state.persist().ok)all=false;
      return all;
    };
  }
  close(admit: boolean): boolean {
    const allowed = admit && this.active();
    this.closed = true;
    try { return (!this.changes.size&&!this.rowSeed) || (allowed && this.apply?.() === true); }
    catch { return false; }
    finally { this.apply = undefined; this.rowSeed=undefined;this.changes.clear(); }
  }
}

