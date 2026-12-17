// 种种 P-A R10 感知核心移植（绽 2026-12-12 发回参考实现 zip + README，
// 以 README 为准；按源码移植，语义与常数与 perception.mjs 一致）。
// 正式宿主负责挂载与释放，模型不接触控制器。
// API/JS/DOM/权限、无网络、无模型调用、不读写 scrollTop。
// 单一调度、临界阻尼运动、快速输入落定、属性独立控制权、租约防旧
// 输入、最新宿主修订暂存、局部联动（link）让位、取消、减弱动态、
// 后台释放、销毁、渲染失败隔离。
// 宿主接缝（README 已核对）：hostKey 由既有宿主身份（如 K3
// IdentityRegistry 的 identityKey）与当前挂载范围提供，不发明持久 ID，
// 复用 ID 重新绑定时旧租约无效（旧 binding dispose 后一切调用抛错）；
// 正式接入必须明确宿主帧权属——生产未接 ClockHub，不得假设已接，
// clockHubScheduler 只是 U04 ClockHub 的一个保留通道适配器；默认
// scheduler 仅供独立环境。业务提交不等动画；link 是可信临时视觉输入，
// 不得覆盖事实型属性；65ms/4px 手势阈值未实现，不假称完成；数值
// 阈值按归一化通道调整，当前绝对精度与频率仅候选参数。
import type { GraphNode } from './stateGraph';

export interface PerceptionScheduler {
  now(): number;
  request(fn: (now: number) => void): unknown;
  cancel(token: unknown): void;
}

export interface ChannelSpec {
  initial: number;
  min?: number;
  max?: number;
  /** 须同步、局部、不重入控制器；抛错则该通道隔离禁用，宿主降级或卸载。 */
  paint: (value: number) => void;
}

export interface TargetOptions {
  source?: 'host' | 'stream' | 'link';
  immediate?: boolean;
  interactive?: boolean;
}

export interface ChannelRead {
  value: number;
  velocity: number;
  target: number;
  revision: number;
  held: boolean;
  pending: number | null;
}

/** 不透明租约：只有当前持有者能 preview/release/cancel，旧租约一律拒绝。 */
export interface PerceptionLease {
  readonly pointerId: unknown;
  readonly serial: number;
}

export interface PerceptionBinding {
  target(name: string, value: number, revision: number, options?: TargetOptions): boolean;
  acquire(name: string, pointerId: unknown): PerceptionLease | null;
  preview(name: string, lease: PerceptionLease, value: number): boolean;
  release(name: string, lease: PerceptionLease, options?: { cancel?: boolean; value?: number }): boolean;
  cancel(name: string, lease: PerceptionLease): boolean;
  read(name: string): ChannelRead;
  dispose(): void;
}

interface Channel {
  host: Host;
  name: string;
  paint: (value: number) => void;
  min: number;
  max: number;
  p: number;
  v: number;
  t: number;
  rev: number;
  owner: { lease: PerceptionLease; before: number } | null;
  pending: { value: number; revision: number; immediate: boolean; interactive: boolean } | null;
  last: number;
  at: number;
  omega: number;
  disabled: boolean;
}

interface Host {
  id: string;
  channels: Map<string, Channel>;
  closed: boolean;
}

const finite = Number.isFinite;
const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
const defaults: PerceptionScheduler = {
  now: () => performance.now(),
  request: f => requestAnimationFrame(f),
  cancel: i => cancelAnimationFrame(i as number),
};

export class Perception {
  #hosts = new Map<string, Host>();
  #active = new Set<Channel>();
  #frame: unknown = null;
  #closed = false;
  #paused = false;
  #reduced = false;
  #seq = 0;
  readonly scheduler: PerceptionScheduler;
  readonly onError: (error: unknown, hostId: string, channel: string) => void;

  constructor({ scheduler = defaults, onError = () => {} }: {
    scheduler?: PerceptionScheduler;
    onError?: (error: unknown, hostId: string, channel: string) => void;
  } = {}) {
    this.scheduler = scheduler;
    this.onError = onError;
  }

  get stats() {
    return { hosts: this.#hosts.size, active: this.#active.size, scheduled: this.#frame !== null, paused: this.#paused };
  }

  bind(id: string, specs: Record<string, ChannelSpec>): PerceptionBinding {
    if (this.#closed || typeof id !== 'string' || !id || this.#hosts.has(id)) {
      throw Error('invalid/duplicate host identity');
    }
    const host: Host = { id, channels: new Map(), closed: false };
    for (const [name, s] of Object.entries(specs)) {
      if (!finite(s.initial) || typeof s.paint !== 'function') throw Error('invalid channel');
      const min = s.min ?? -Infinity;
      const max = s.max ?? Infinity;
      if (!(min <= s.initial && s.initial <= max)) throw Error('invalid range');
      host.channels.set(name, {
        host, name, paint: s.paint, min, max,
        p: s.initial, v: 0, t: s.initial, rev: -1,
        owner: null, pending: null, last: -Infinity, at: 0, omega: 30, disabled: false,
      });
    }
    this.#hosts.set(id, host);
    const get = (n: string): Channel => {
      if (host.closed) throw Error('binding disposed');
      const c = host.channels.get(n);
      if (!c) throw Error('unknown channel');
      return c;
    };
    const api: PerceptionBinding = {
      target: (n, value, revision, options) => this.#target(get(n), value, revision, options),
      acquire: (n, pointerId) => this.#acquire(get(n), pointerId),
      preview: (n, lease, value) => this.#preview(get(n), lease, value),
      release: (n, lease, options) => this.#release(get(n), lease, options),
      cancel: (n, lease) => this.#release(get(n), lease, { cancel: true }),
      read: n => {
        const c = get(n);
        return { value: c.p, velocity: c.v, target: c.t, revision: c.rev, held: !!c.owner, pending: c.pending?.revision ?? null };
      },
      dispose: () => this.#disposeHost(host),
    };
    return Object.freeze(api);
  }

  #value(c: Channel, v: number): number {
    if (!finite(v)) throw Error('non-finite value');
    return clamp(v, c.min, c.max);
  }

  #paint(c: Channel): void {
    if (c.host.closed || c.disabled) return;
    try {
      c.paint(c.p);
    } catch (e) {
      c.disabled = true;
      this.#active.delete(c);
      c.owner = null;
      c.pending = null;
      try { this.onError(e, c.host.id, c.name); } catch { /* 宿主错误回调失败不扩散 */ }
    }
  }

  #stop(c: Channel): void {
    this.#active.delete(c);
    c.v = 0;
  }

  #snap(c: Channel, v: number): void {
    this.#stop(c);
    c.p = c.t = v;
    this.#paint(c);
    this.#reconcile();
  }

  #advance(c: Channel, now: number): void {
    const dt = Math.max(0, (now - c.at) / 1000);
    c.at = now;
    if (!dt) return;
    const y = c.p - c.t;
    const b = c.v + c.omega * y;
    const k = Math.exp(-c.omega * dt);
    c.p = c.t + (y + b * dt) * k;
    c.v = (c.v - c.omega * b * dt) * k;
    const p = clamp(c.p, c.min, c.max);
    if (p !== c.p) { c.p = p; c.v = 0; }
    if (Math.abs(c.p - c.t) < .001 && Math.abs(c.v) < .01) { c.p = c.t; this.#stop(c); }
  }

  #move(c: Channel, v: number, { immediate = false, interactive = false }: { immediate?: boolean; interactive?: boolean } = {}): boolean {
    if (c.disabled) return false;
    const now = this.scheduler.now();
    const gap = now - c.last;
    if (interactive) c.last = now;
    if (this.#active.has(c)) this.#advance(c, now);
    if (immediate || this.#reduced || this.#paused || (interactive && gap < 95) || Math.abs(c.p - v) < .001) {
      this.#snap(c, v);
      return true;
    }
    c.t = v;
    c.at = now;
    c.omega = interactive && gap < 230 ? 55 : 36;
    // 反向继承速度，但及时刹车，限制错向 excursion。
    if (c.v * (v - c.p) < 0) c.v = Math.sign(c.v) * Math.min(Math.abs(c.v), Math.abs(v - c.p) * c.omega * .25);
    this.#active.add(c);
    this.#paint(c);
    this.#reconcile();
    return true;
  }

  #target(c: Channel, value: number, revision: number, { source = 'host', immediate = false, interactive = false }: TargetOptions = {}): boolean {
    if (c.disabled) return false;
    if (!['host', 'stream', 'link'].includes(source)) throw Error('invalid source');
    const v = this.#value(c, value);
    // link 是临时视觉输入，不是语义修订，也不暂存为宿主事实；被持有或有待落修订时让位。
    if (source === 'link') {
      if (c.owner || c.pending) return false;
      return this.#move(c, v, { immediate, interactive });
    }
    if (!Number.isSafeInteger(revision) || revision < 0 || revision <= c.rev) return false;
    c.rev = revision;
    if (c.owner) {
      // 释放时暂存的最新宿主修订优先于预览值（R10 保守策略）。
      c.pending = { value: v, revision, immediate, interactive };
      return true;
    }
    return this.#move(c, v, { immediate, interactive });
  }

  #acquire(c: Channel, pointerId: unknown): PerceptionLease | null {
    if (c.disabled || c.owner || this.#paused) return null;
    if (this.#active.has(c)) this.#advance(c, this.scheduler.now());
    const before = c.t;
    this.#stop(c);
    c.t = c.p;
    c.pending = null;
    const lease: PerceptionLease = Object.freeze({ pointerId, serial: ++this.#seq });
    c.owner = { lease, before };
    this.#paint(c);
    this.#reconcile();
    return c.disabled ? null : lease;
  }

  #preview(c: Channel, lease: PerceptionLease, value: number): boolean {
    if (c.disabled || !c.owner || c.owner.lease !== lease) return false;
    this.#snap(c, this.#value(c, value));
    return !c.disabled;
  }

  #release(c: Channel, lease: PerceptionLease, { cancel = false, value }: { cancel?: boolean; value?: number } = {}): boolean {
    if (!c.owner || c.owner.lease !== lease) return false;
    const prior = c.owner.before;
    const pending = c.pending;
    const next = pending?.value ?? (cancel ? prior : value === undefined ? c.p : this.#value(c, value));
    c.owner = null;
    c.pending = null;
    return this.#move(c, next, { immediate: pending?.immediate ?? false, interactive: false });
  }

  #reconcile(): void {
    if (this.#closed || this.#paused || !this.#active.size) {
      if (this.#frame !== null) { this.scheduler.cancel(this.#frame); this.#frame = null; }
      return;
    }
    if (this.#frame === null) {
      this.#frame = this.scheduler.request(now => {
        this.#frame = null;
        for (const c of [...this.#active]) {
          if (!this.#active.has(c) || c.host.closed) continue;
          this.#advance(c, now);
          this.#paint(c);
        }
        this.#reconcile();
      });
    }
  }

  #disposeHost(h: Host): void {
    if (h.closed) return;
    h.closed = true;
    for (const c of h.channels.values()) { this.#stop(c); c.owner = null; c.pending = null; }
    this.#hosts.delete(h.id);
    this.#reconcile();
  }

  setReducedMotion(on: boolean): void {
    this.#reduced = !!on;
    if (on) for (const c of [...this.#active]) this.#snap(c, c.t);
  }

  setPaused(on: boolean): void {
    if (this.#closed) return;
    this.#paused = !!on;
    if (on) {
      for (const h of [...this.#hosts.values()]) {
        for (const c of h.channels.values()) {
          if (c.owner) this.#release(c, c.owner.lease, { cancel: true });
          else if (this.#active.has(c)) this.#snap(c, c.t);
        }
      }
    }
    this.#reconcile();
  }

  dispose(): void {
    if (this.#closed) return;
    this.#closed = true;
    for (const h of [...this.#hosts.values()]) this.#disposeHost(h);
    this.#reconcile();
  }
}

/** 可信宿主拥有唯一 scheduler 实例与观察者生命周期；关闭顺序：off() → core.dispose() → 才关共享时钟。 */
export function bindEnvironment(core: Perception, doc: Document = globalThis.document): () => void {
  const mq = doc.defaultView!.matchMedia('(prefers-reduced-motion: reduce)');
  const motion = () => core.setReducedMotion(mq.matches);
  const visible = () => core.setPaused(doc.hidden);
  mq.addEventListener('change', motion);
  doc.addEventListener('visibilitychange', visible);
  motion();
  visible();
  return () => {
    mq.removeEventListener('change', motion);
    doc.removeEventListener('visibilitychange', visible);
  };
}

/** U04 ClockHub 的结构面（生产未接，不得假设已接；正式接入须宿主明确帧权属）。 */
export interface ClockHubLike {
  now(): number;
  start(key: string, channel: {
    interval: number;
    sample: () => { time: number; done: boolean };
    emit: (t: number) => boolean;
    onStop: (reason: string) => void;
  }): void;
  stop(key: string, reason: string): void;
}

/** U04 ClockHub 适配器：复用既有帧循环，绝不另起平行 RAF；key 为宿主保留通道，不得他用。 */
export function clockHubScheduler(hub: ClockHubLike, key = 'host.perception.frame'): PerceptionScheduler {
  let serial = 0;
  let pending: { token: number; fn: (now: number) => void } | null = null;
  return {
    now: () => hub.now(),
    request(fn) {
      if (pending) throw Error('one pending perception frame allowed');
      const token = ++serial;
      pending = { token, fn };
      hub.start(key, {
        interval: 0,
        sample: () => ({ time: Math.max(0, hub.now()), done: true }),
        emit: t => {
          const item = pending;
          if (item?.token !== token) return false;
          pending = null;
          item.fn(t);
          return true;
        },
        onStop: reason => {
          if (pending?.token === token) {
            const item = pending;
            pending = null;
            if (reason === 'clock-gap') item.fn(hub.now());
          }
        },
      });
      return token;
    },
    cancel(token) {
      if (pending?.token !== token) return;
      pending = null;
      hub.stop(key, 'cancelled');
    },
  };
}

// ---- 关系图线衔接（M4 属性关系图的最小桥，实验层）----
// 关系图节点数值属性（如好感 val）作视觉通道：图是事实层，感知只驱动
// 表现，业务提交不等动画。hostKey 仍由宿主身份提供；paint 由可信渲染器
// 提供（外壳解冻后接），本桥不碰 DOM、不发明 ID、不改图。

/** 把图节点数值属性绑成感知通道；非数值属性不绑。返回 binding 与已绑属性名。 */
export function bindGraphNode(
  core: Perception,
  hostKey: string,
  node: GraphNode,
  paintFor: (attr: string) => ((value: number) => void) | undefined,
  rangeFor?: (attr: string) => { min?: number; max?: number } | undefined,
): { binding: PerceptionBinding; attrs: string[] } {
  const specs: Record<string, ChannelSpec> = {};
  for (const [attr, value] of Object.entries(node.attrs)) {
    if (typeof value !== 'number' || !finite(value)) continue;
    const paint = paintFor(attr);
    if (!paint) continue;
    specs[attr] = { initial: value, paint, ...rangeFor?.(attr) };
  }
  return { binding: core.bind(hostKey, specs), attrs: Object.keys(specs) };
}

/** 图节点新修订落到已绑通道：只推已绑数值属性，revision 单调由宿主保证。 */
export function applyGraphNodeRevision(
  binding: PerceptionBinding,
  attrs: readonly string[],
  node: GraphNode,
  revision: number,
  options?: TargetOptions,
): number {
  let applied = 0;
  for (const attr of attrs) {
    const value = node.attrs[attr];
    if (typeof value !== 'number' || !finite(value)) continue;
    if (binding.target(attr, value, revision, options)) applied++;
  }
  return applied;
}
