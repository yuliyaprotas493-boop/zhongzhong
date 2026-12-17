// K3 宿主接线：按面板身份维护独立延续链。结构签名自动失效，
// 状态写入通过 LocalState 订阅标脏；历史回放永不播种。
// 不改变组件协议、状态授权或渲染器，不双跑旧宿主。
import { ContinuationRegistry, archiveVirtualWindow, parsePanelId } from './k3Kernel';
import { isRoomLocalState, type LocalState } from './state';
import { ROOT_ADDR } from './state/keys';
import type { StateValue } from './schema';

export interface K3PanelEntry {
  partial?: { committed?: boolean }; committed?: boolean;
  spec?: { root?: { id?: string }; state?: Record<string, StateValue> };
  state?: LocalState;
  continuationMode?: 'live' | 'replay';
  isolatedRecovery?: true;
}
export interface K3GroupLike { id: number; compositions?: readonly K3PanelEntry[] }
export interface K3HostStats {
  continued: number; rejected: number; seeded: number;
  segments: number; archived: number; livePanels: number;
}
/** Preserve the original entry lifetime, including across explicit rebuilds. */
const seenEntries = new WeakSet<object>();
const isEmptyValue = (v: unknown) => v === '' || v === null || v === undefined;
interface StructureEntry { entry: K3PanelEntry; id?: string; committed: boolean; state?: LocalState; mode?: 'live' | 'replay'; defaults: string }
interface GroupStructure { group: K3GroupLike; entries: readonly StructureEntry[] }
const emptyStructure: readonly StructureEntry[] = Object.freeze([]);
const publishedStructures = new WeakMap<readonly K3PanelEntry[], readonly StructureEntry[]>();
function describeEntries(entries: readonly K3PanelEntry[]): StructureEntry[] {
  return entries.filter(entry => !entry.isolatedRecovery).map(entry => ({entry, id: entry.spec?.root?.id,
    committed: entry.committed !== false && (!entry.partial || !!entry.partial.committed),
    state: entry.state, mode: entry.continuationMode, defaults: JSON.stringify(entry.spec?.state ?? {})}));
}
/** Final host publication only, never provisional frames. Seal exactly the
 * declarations used by the structural signature; LocalState remains writable.
 * All group writers replace the collection. Mutable third-party inputs still
 * receive full structural verification; mere object identity is not proof. */
export function sealPublishedPanels<T extends K3PanelEntry>(entries: T[]): readonly T[] {
  for (const entry of entries) {
    if (entry.spec) {
      if (entry.spec.state) {
        for (const value of Object.values(entry.spec.state)) if (Array.isArray(value)) Object.freeze(value);
        Object.freeze(entry.spec.state);
      }
      if (entry.spec.root) Object.freeze(entry.spec.root);
      Object.freeze(entry.spec);
    }
    if (entry.partial) Object.freeze(entry.partial);
    Object.freeze(entry);
  }
  const sealed = Object.freeze(entries);
  publishedStructures.set(sealed, describeEntries(sealed));
  return sealed;
}
function structureOf(group: K3GroupLike, previous?: GroupStructure): GroupStructure {
  const entries = group.compositions;
  const signature = entries ? publishedStructures.get(entries) ?? describeEntries(entries) : emptyStructure;
  if (previous?.group === group && previous.entries === signature) return previous;
  return { group, entries: signature };
}
function sameStructure(a: GroupStructure, b: GroupStructure): boolean {
  return a === b || (a.group === b.group && (a.entries === b.entries || (a.entries.length === b.entries.length && a.entries.every((x,i) => {
    const y = b.entries[i]!;
    return x.entry === y.entry && x.id === y.id && x.committed === y.committed && x.state === y.state && x.mode === y.mode && x.defaults === y.defaults;
  }))));
}
function publishedGroup(group: K3GroupLike): boolean {
  const entries = group.compositions;
  return entries === undefined || publishedStructures.has(entries);
}
interface PanelOccurrence { entry: K3PanelEntry; id: string; base: string; group: number; order: number; index: number }
interface Accepted { id: string; state: Record<string, unknown> }
/** One stable prefix per identity; no per-frame copies of merged history. */
interface Checkpoint { end: number; continued: number; rejected: number; firstGroup: number; last: Accepted }
interface Chain { entries: PanelOccurrence[]; continued: number; rejected: number; checkpoint?: Checkpoint }

/** Application-owned cache, not persistence or an authorization source.
 * Structural verification is intentionally conservative: O(groups + mutable declarations)
 * per sync, without rereading historical LocalState snapshots on the stable path.
 * Unknown state adapters are conservatively replayed on every synchronization.
 * All dirty occurrences replay in original group/entry order so seed writes
 * (including interaction draft LRU updates) retain their chronological order.
 */
export class K3HostSession {
  private chains = new Map<string, Chain>();
  private dirty = new Map<string, number>();
  private volatile = new Set<string>();
  private subscriptions = new Map<LocalState, { bases: Map<string, number>; release?: () => void }>();
  private count = 0;
  private structures: GroupStructure[] = [];
  private publishedSource?: readonly K3GroupLike[];
  private sequence = 0;
  private continued = 0;
  private rejected = 0;
  constructor(private cap = 800) { if (!Number.isInteger(cap) || cap < 1) throw Error('SegmentedArchive cap'); }

  reset(): void {
    for (const subscription of this.subscriptions.values()) subscription.release?.();
    this.subscriptions.clear();
    this.chains.clear(); this.dirty.clear(); this.volatile.clear();
    this.count = this.sequence = this.continued = this.rejected = 0;
    this.structures = [];
    this.publishedSource = undefined;
  }

  private markDirty(base: string, index: number): void {
    this.dirty.set(base, Math.min(index, this.dirty.get(base) ?? Infinity));
  }

  private observe(state: LocalState, base: string, index: number): void {
    let subscription = this.subscriptions.get(state);
    if (!subscription) {
      const bases = new Map([[base, index]]);
      subscription = { bases, release: state.onSnapshotChange?.(() => {
        for (const [changed, from] of bases) this.markDirty(changed, from);
      }) };
      this.subscriptions.set(state, subscription);
    } else subscription.bases.set(base, Math.min(index, subscription.bases.get(base) ?? Infinity));
    // Custom/nonobservable adapters and cross-chain shared states must replay
    // from the start. Ordinary production states are isolated per envelope.
    if (!subscription.release || subscription.bases.size > 1) {
      for (const affected of subscription.bases.keys()) {
        this.volatile.add(affected); this.markDirty(affected, 0);
      }
    }
  }

  syncAppend(groups: readonly K3GroupLike[]): K3HostStats {
    try { return this.update(groups); }
    catch (error) { this.reset(); throw error; }
  }

  /** App-owned publication path only: the caller guarantees that previous
   * groups are not edited/reordered without reset or full sync. The App owns
   * the only group writers; rollback, removal and replay all reset the host.
   * Arbitrary/mutable callers MUST use syncAppend, which verifies the prefix.
   * Boundary checks and sealed declarations guard accidental tail replacement. */
  syncPublishedAppend(groups: readonly K3GroupLike[]): K3HostStats {
    try { return this.update(groups, true); }
    catch (error) { this.reset(); throw error; }
  }

  private update(groups: readonly K3GroupLike[], appendOnly = false): K3HostStats {
    let fast = appendOnly && this.publishedSource === groups && groups.length >= this.count;
    if (fast && this.count) {
      const last = this.count - 1;
      fast = publishedGroup(groups[last]!) && sameStructure(this.structures[last]!, structureOf(groups[last]!, this.structures[last]));
    }
    if (fast) {
      for (let i = this.count; i < groups.length; i++) {
        if (!publishedGroup(groups[i]!)) { fast = false; break; }
      }
    }
    if (fast) {
      for (let i = this.count; i < groups.length; i++) this.structures.push(structureOf(groups[i]!));
    } else {
      const structures = groups.map((group, i) => structureOf(group, this.structures[i]));
      if (groups.length < this.count || this.structures.some((old,i) => !sameStructure(old, structures[i]!))) this.reset();
      this.structures = structures;
      this.publishedSource = groups.every(publishedGroup) ? groups : undefined;
    }
    for (let i = this.count; i < groups.length; i++) {
      for (const declaration of this.structures[i]!.entries) {
        if (!declaration.committed) continue;
        const { entry, id } = declaration;
        const parsed = id && parsePanelId(id);
        if (!id || !parsed) continue;
        const base = parsed.base;
        let chain = this.chains.get(base);
        if (!chain) { chain = {entries: [], continued: 0, rejected: 0}; this.chains.set(base, chain); }
        const index = chain.entries.length;
        chain.entries.push({entry, id, base, group: i, order: this.sequence++, index});
        this.markDirty(base, index);
        if (entry.state) this.observe(entry.state, base, index);
      }
    }
    this.count = groups.length;
    for (const base of this.volatile) this.markDirty(base, 0);

    const replay: PanelOccurrence[] = [];
    const dirtyNow = this.dirty;
    this.dirty = new Map(); // mutations during seed/replay belong to the next synchronization
    const firstGroup = new Map<string, number>();
    const last = new Map<string, Accepted>();
    let currentGroup = -1;
    const registry = new ContinuationRegistry(base => (firstGroup.get(base) ?? Infinity) < currentGroup);
    for (const [base, from] of dirtyNow) {
      const chain = this.chains.get(base)!;
      this.continued -= chain.continued; this.rejected -= chain.rejected;
      const prefix = chain.checkpoint && chain.checkpoint.end <= from ? chain.checkpoint : undefined;
      chain.checkpoint = prefix;
      chain.continued = prefix?.continued ?? 0;
      chain.rejected = prefix?.rejected ?? 0;
      this.continued += chain.continued; this.rejected += chain.rejected;
      if (prefix) {
        registry.declare(prefix.last.id, prefix.last.state);
        firstGroup.set(base, prefix.firstGroup);
        last.set(base, prefix.last);
      }
      for (let i = prefix?.end ?? 0; i < chain.entries.length; i++) replay.push(chain.entries[i]!);
    }
    replay.sort((a,b) => a.order - b.order);
    let seeded = 0;
    for (const occurrence of replay) {
      const {entry, id, base, group, index} = occurrence;
      currentGroup = group;
      const replayOnly = entry.continuationMode === 'replay';
      const seenBefore = seenEntries.has(entry);
      const firstSync = !replayOnly && !seenBefore;
      seenEntries.add(entry);
      const specState = entry.spec?.state ?? {};
      const snapshot = entry.state?.snapshot() ?? {};
      const declared: Record<string, unknown> = {};
      const origin = entry.state && isRoomLocalState(entry.state) ? entry.state.roomView(ROOT_ADDR) : undefined;
      const authoritativeKey = (key: string) => replayOnly || seenBefore || (origin?.originOf(key) !== undefined && origin.originOf(key) !== 'initial');
      for (const [key, value] of Object.entries(specState)) {
        const current = snapshot[key];
        const authoritative = authoritativeKey(key);
        const chosen = authoritative && Object.hasOwn(snapshot, key) ? current : !isEmptyValue(current) ? current : value;
        if (authoritative || !isEmptyValue(chosen)) declared[key] = chosen;
        else this.markDirty(base, index);
      }
      for (const [key, value] of Object.entries(snapshot)) {
        if (Object.hasOwn(specState, key)) continue;
        if (!authoritativeKey(key) && isEmptyValue(value)) { this.markDirty(base, index); continue; }
        if (authoritativeKey(key) || value !== 0 && value !== false) declared[key] = value;
        // Original first-seen placeholder semantics change on the next pass,
        // even without a local edit. Do not hide this transition in the cache.
        else this.markDirty(base, index);
      }
      const chain = this.chains.get(base)!;
      const result = registry.declare(id, declared);
      if (!result.ok) { chain.rejected++; this.rejected++; }
      else {
        if (!firstGroup.has(base)) firstGroup.set(base, group);
        last.set(base, {id, state: result.state});
        if (result.continued) {
          chain.continued++; this.continued++;
          if (entry.state && firstSync) {
            for (const [key, value] of Object.entries(result.state)) {
              if (entry.state.has(key) && entry.state.get(key) !== value && entry.state.set(key, value)) {
                seeded++;
                this.markDirty(base, index);
              }
            }
          }
        }
      }
      // Retain only a prefix known to be stable for the *next* pass. If the
      // new tail was seeded or a placeholder becomes visible on its second
      // pass, replay that tail next time, not all preceding versions.
      // Single-occurrence chains need no retained merged snapshot: one old
      // read on their first continuation is cheaper than retaining every
      // unique historical panel's state indefinitely on mobile.
      if (chain.entries.length > 1 && !this.volatile.has(base) && (this.dirty.get(base) ?? Infinity) > index) {
        chain.checkpoint = {end: index + 1, continued: chain.continued, rejected: chain.rejected,
          firstGroup: firstGroup.get(base)!, last: last.get(base)!};
      }
    }
    for (const [base, from] of this.dirty) {
      const chain = this.chains.get(base)!;
      if (chain.checkpoint && chain.checkpoint.end > from) chain.checkpoint = undefined;
    }
    // The old host constructed a temporary SegmentedArchive solely for these
    // counts and then discarded it. Every chain has one accepted first entry.
    return { continued: this.continued, rejected: this.rejected, seeded,
      segments: Math.max(1, Math.ceil(this.count / this.cap)), archived: this.count, livePanels: this.chains.size };
  }
}

/** One-shot API: arbitrary group snapshots are fully replayed via the same
 * implementation, with no retained listeners. Production uses K3HostSession. */
export function syncK3Host(groups: readonly K3GroupLike[], cap = 800): K3HostStats {
  const host = new K3HostSession(cap);
  try { return host.syncAppend(groups); } finally { host.reset(); }
}

/** 虚拟窗口守恒核对：spacer+窗口+spacer 恒等于总高，DOM 有界。 */
export function k3VirtualCheck(heights: readonly number[], scrollTop: number, viewport: number): { domCount: number; conserved: boolean } {
  const w = archiveVirtualWindow(heights, scrollTop, viewport, 4);
  const total = heights.reduce((n, h) => n + Math.max(0, h), 0);
  const windowHeight = heights.slice(w.start, w.end).reduce((n, h) => n + Math.max(0, h), 0);
  return { domCount: w.domCount, conserved: Math.abs(w.spacerTop + windowHeight + w.spacerBottom - total) < 0.5 };
}
