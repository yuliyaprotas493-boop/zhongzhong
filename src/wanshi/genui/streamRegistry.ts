/**
 * 流式注册表 · 核心架构单源（2026-12-15）
 *
 * 静态 COMPONENT_REGISTRY 只回答「模型能用什么」；流式层还要回答：
 * 这一帧每个槽位是什么、是否闭合、骨架长什么样、上一帧是谁。
 * 以前这些答案散在 messageKernel 的 Set、incrementalCompiler 的 switch
 * 和各处 category 判断里，新增原语必然漏一处（骨架退化成通用灰条、
 * 未知类型判定与目录漂移）。本模块把它们收成一处派生 + 一处逐帧登记：
 *
 * - STREAM_COMPONENTS：由 COMPONENT_REGISTRY 一次派生的不可变元数据
 *   （类目 / 子节点 / 动作 / 可交互 / 文本叶 / 骨架轮廓），O(1) 查表。
 *   新增原语只登记静态目录，流式元数据自动跟上，不再改 switch。
 * - StreamNodeRegistry：单围栏逐帧登记表。槽位以路径为身份，跨帧保持
 *   slotId 不变；pending→closed、骨架类型→真实类型都是同一槽位的
 *   状态迁移，宿主据此 morph 而不重挂载。帧里消失的槽位立即修剪，
 *   长流不累积；未知类型只登记不授权（known=false），不毒化整帧登记。
 *
 * 纯数据层：不碰 DOM、不调模型、不改世界事实；partial 只观察不授权。
 * 真实授权门在宿主侧：messageKernel 预览恒 committed:false、renderer
 * PREVIEW 白名单为空且无 scope/storage、App 整棵 inert；落定只认完整
 * 重解析的回执，预览状态永不提升。
 */
import { COMPONENT_REGISTRY } from './schema/registry';
import type { StreamSkeleton } from './streamPartial';

export type SkeletonProfile =
  | 'field'    // 单行输入：Input/Textarea/Slider
  | 'choice'   // 多行选项：Radio/Checkbox/Select/Segmented
  | 'table'    // 表头+行：DataGrid/Table
  | 'chart'    // 高矩形：FChart/Chart/Scene/Media/Image/Inspect
  | 'card'     // 带内边距的框：Container/Card/Overlay/Popup
  | 'button'   // 单行窄条：Button
  | 'layout'   // 两行灰条：纯布局容器
  | 'leaf';    // 单行灰条：其余叶子

export type StreamPurpose = 'reading' | 'input' | 'comparison' | 'progress' | 'group';

export interface StreamComponentDefinition {
  readonly type: string;
  readonly category: string;
  readonly children: boolean;
  readonly actions: readonly string[];
  /** 有动作或属 input 类：流式预览期必须 inert，落定才可交互。 */
  readonly interactive: boolean;
  /** 能把值写回 state（input 类且带 value）：提交路径判定只认这一份。 */
  readonly writable: boolean;
  /** 纯只读展示：宿主可放松 inert（仍须无 bind/when/action/repeat）。 */
  readonly readonly: boolean;
  /** 宿主排版用途：data-purpose 与阅读列判定只认这一份。 */
  readonly purpose: StreamPurpose;
  /** 纯文本叶（typography + text:string + 无子无动作）：坏值可就地修复。 */
  readonly textLeaf: boolean;
  readonly skeleton: SkeletonProfile;
}

const PROFILE_BY_TYPE: Readonly<Record<string, SkeletonProfile>> = {
  Input: 'field', Textarea: 'field', Slider: 'field',
  Radio: 'choice', Checkbox: 'choice', Select: 'choice', Segmented: 'choice',
  DataGrid: 'table', Table: 'table',
  FChart: 'chart', Chart: 'chart', Scene: 'chart', Media: 'chart', Image: 'chart', Inspect: 'chart',
  Container: 'card', Card: 'card', Overlay: 'card', Popup: 'card',
  Button: 'button',
};

// 宿主用途/只读的点名表只留这一处：以前 storyPresentation 各记一份，
// 新增原语漏一处就静默降级。未点名按类目推导，不退化成错误用途。
const PURPOSE_BY_TYPE: Readonly<Record<string, StreamPurpose>> = {
  Chart: 'comparison', FChart: 'comparison', Table: 'comparison', DataGrid: 'comparison',
  Progress: 'progress', Metric: 'progress', Value: 'progress', Gauge: 'progress',
  Card: 'group', Inspect: 'group', Disclosure: 'group',
};
const READONLY_TYPES: ReadonlySet<string> = new Set([
  'Container', 'Column', 'Row', 'Stack', 'Grid', 'Flow', 'ScrollArea', 'AspectRatio', 'Divider', 'Spacer',
  'Text', 'Title', 'Caption', 'Label', 'Quote', 'Emphasis', 'Value', 'Metric', 'DataGrid', 'Table', 'FChart', 'Chart', 'Gauge', 'Progress',
  'Glyph', 'Mark', 'StatusBadge', 'Image', 'Sequence', 'List', 'Card', 'Scene', 'Motif', 'Collapse', 'Disclosure', 'Inspect', 'Material', 'Swatch',
]);

function profileFor(entry: typeof COMPONENT_REGISTRY[number]): SkeletonProfile {
  const named = PROFILE_BY_TYPE[entry.type];
  if (named) return named;
  // 未点名的按结构推导：带子节点的布局/组织类占两行，其余叶子占一行。
  // 新原语不点名也不会退化成错误轮廓，只是不如点名精确。
  return entry.children ? 'layout' : 'leaf';
}

export const STREAM_COMPONENTS: ReadonlyMap<string, StreamComponentDefinition> = new Map(
  COMPONENT_REGISTRY.map(entry => [entry.type, Object.freeze({
    type: entry.type,
    category: entry.category,
    children: entry.children,
    actions: Object.freeze([...entry.actions]),
    interactive: entry.category === 'input' || entry.actions.length > 0,
    writable: entry.category === 'input' && 'value' in entry.props,
    readonly: READONLY_TYPES.has(entry.type),
    purpose: entry.category === 'input' ? 'input' : PURPOSE_BY_TYPE[entry.type] ?? 'reading',
    textLeaf: entry.category === 'typography' && !entry.children && entry.actions.length === 0
      && 'text' in entry.props && entry.props.text === 'string',
    skeleton: profileFor(entry),
  })]),
);

export function streamComponent(type: string | null | undefined): StreamComponentDefinition | undefined {
  return type ? STREAM_COMPONENTS.get(type) : undefined;
}
export function isRegisteredType(type: unknown): type is string {
  return typeof type === 'string' && STREAM_COMPONENTS.has(type);
}
export function skeletonProfileFor(type: string | null | undefined): SkeletonProfile {
  return streamComponent(type)?.skeleton ?? 'layout';
}

/** 骨架轮廓→宿主呈现（CSS 类 + 行数）单源：App 不再维护类型 switch，
 *  Textarea/Segmented/Scene/Media 等此前漏网类型自动有正确轮廓。 */
// minHeight 对齐真组件几何（控件 48 / 图表 192 / 正文一行 29），
// 骨架闭合成长时不再把下文顶走一大截；选项数等未知残差靠入场过渡抹平。
const SKELETON_PRESENTATION: Readonly<Record<SkeletonProfile, { cls: string; rows: number; minHeight: number }>> = {
  field: { cls: 'sk-track', rows: 1, minHeight: 48 },
  button: { cls: 'sk-track', rows: 1, minHeight: 48 },
  choice: { cls: 'sk-rows', rows: 3, minHeight: 168 },
  table: { cls: 'sk-table', rows: 3, minHeight: 120 },
  chart: { cls: 'sk-chart', rows: 1, minHeight: 192 },
  card: { cls: 'sk-card', rows: 2, minHeight: 96 },
  layout: { cls: 'sk-rows', rows: 2, minHeight: 64 },
  leaf: { cls: 'sk-rows', rows: 1, minHeight: 29 },
};
export function skeletonPresentationFor(type: string | null | undefined): { cls: string; rows: number; minHeight: number } {
  return SKELETON_PRESENTATION[skeletonProfileFor(type)];
}
export function isWritableType(type: unknown): boolean {
  return typeof type === 'string' && streamComponent(type)?.writable === true;
}
export function isReadonlyType(type: unknown): boolean {
  return typeof type === 'string' && streamComponent(type)?.readonly === true;
}
export function purposeOfType(type: unknown): StreamPurpose {
  return (typeof type === 'string' ? streamComponent(type)?.purpose : undefined) ?? 'reading';
}

/** 预览树里出现未注册节点类型 = 坏帧。只看 children 里的组件节点，
 *  props.action.type 是动作判别式不是组件。 */
export function hasUnknownNodeType(node: unknown): boolean {
  if (!node || typeof node !== 'object') return false;
  if (Array.isArray(node)) return node.some(hasUnknownNodeType);
  const record = node as Record<string, unknown>;
  if (typeof record.type === 'string' && !STREAM_COMPONENTS.has(record.type)) return true;
  return Array.isArray(record.children) ? record.children.some(hasUnknownNodeType) : hasUnknownNodeType(record.children);
}

export type StreamNodeStatus = 'pending' | 'closed' | 'unknown';

export interface StreamNodeEntry {
  /** 槽位身份：同一围栏同一路径跨帧不变，骨架→真组件共用。 */
  readonly slotId: string;
  readonly path: string;
  /** 当前类型；骨架期为骨架提示类型，未知为 null。 */
  readonly type: string | null;
  readonly known: boolean;
  readonly status: StreamNodeStatus;
  readonly skeleton: SkeletonProfile;
  readonly firstSeenFrame: number;
  readonly lastSeenFrame: number;
  /** 类型或状态在本帧发生迁移（pending→closed / 骨架→真实 / 换类型）。 */
  readonly transitioned: boolean;
}

export interface StreamFrameReport {
  readonly frame: number;
  readonly entries: readonly StreamNodeEntry[];
  /** 本帧新出现或迁移的槽位（宿主只需为这些做 morph/入场）。 */
  readonly changed: readonly StreamNodeEntry[];
  /** 本帧消失并已修剪的槽位路径。 */
  readonly pruned: readonly string[];
  readonly pendingCount: number;
  readonly closedCount: number;
  readonly unknownCount: number;
  /** 本帧骨架槽位（路径+提示类型）：renderer 据此把骨架注入父节点原位，
   *  而不是挂在整棵树尾巴。落定报告为空。 */
  readonly skeletons: readonly StreamSkeleton[];
}

/** 登记路径（root.children[i].children[j]）→ renderer 渲染路径（root/i/j）的槽位键表。
 * 宿主 morph 只认这一份映射：同一槽位跨帧同 slotId，真组件据此保 DOM/实例，
 * 不再靠每帧新 Symbol 强制重挂。形状不合的路径不进表，调用方退回路径键。 */
export function slotKeysByRenderPath(report: StreamFrameReport): Map<string, string> {
  const keys = new Map<string, string>();
  for (const entry of report.entries) {
    if (!/^root(?:\.children\[\d+\])*$/.test(entry.path)) continue;
    const renderPath = 'root' + entry.path.slice(4).replace(/\.children\[(\d+)\]/g, '/$1');
    keys.set(renderPath, entry.slotId);
  }
  return keys;
}

const MAX_ENTRIES = 512;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * 单围栏逐帧登记表。observe 一帧观察值（partial value 的 root +
 * pendingPaths + skeletons），返回本帧全量条目与增量。
 * 同一帧重复 observe 幂等：条目不变、changed 为空、帧号不虚增。
 */
export class StreamNodeRegistry {
  private entries = new Map<string, StreamNodeEntry>();
  private frame = 0;
  private lastSignature = '';
  private lastSkeletons: readonly StreamSkeleton[] = [];

  private readonly scope: string;
  constructor(scope: string) { this.scope = scope; }

  get size(): number { return this.entries.size; }
  get frameCount(): number { return this.frame; }
  get(path: string): StreamNodeEntry | undefined { return this.entries.get(path); }
  snapshot(): readonly StreamNodeEntry[] { return [...this.entries.values()]; }

  reset(): void {
    this.entries.clear();
    this.frame = 0;
    this.lastSignature = '';
    this.lastSkeletons = [];
  }

  /** 发布前检查点：帧渲染失败/未发布时回滚，changed 不被未发布帧吞掉，
   * 下一已发布帧仍能报出新出现与迁移。条目对象不可变，浅引用即安全。 */
  checkpoint(): { entries: Map<string, StreamNodeEntry>; frame: number; lastSignature: string; lastSkeletons: readonly StreamSkeleton[] } {
    return { entries: this.entries, frame: this.frame, lastSignature: this.lastSignature, lastSkeletons: this.lastSkeletons };
  }
  restore(checkpoint: { entries: Map<string, StreamNodeEntry>; frame: number; lastSignature: string; lastSkeletons: readonly StreamSkeleton[] }): void {
    this.entries = checkpoint.entries;
    this.frame = checkpoint.frame;
    this.lastSignature = checkpoint.lastSignature;
    this.lastSkeletons = checkpoint.lastSkeletons;
  }

  observe(
    root: unknown,
    pendingPaths: readonly string[] = [],
    skeletons: readonly StreamSkeleton[] = [],
  ): StreamFrameReport {
    const pending = new Set(pendingPaths);
    const skeletonByPath = new Map(skeletons.map(s => [s.path, s.nodeType]));
    const seen = new Map<string, { type: string | null; status: StreamNodeStatus }>();

    const visit = (node: unknown, path: string): void => {
      if (seen.size >= MAX_ENTRIES) return;
      if (!isRecord(node)) return;
      const type = typeof node.type === 'string' ? node.type : skeletonByPath.get(path) ?? null;
      const known = isRegisteredType(type);
      const status: StreamNodeStatus = !known && type !== null ? 'unknown'
        : pending.has(path) || skeletonByPath.has(path) ? 'pending' : 'closed';
      seen.set(path, { type, status });
      if (Array.isArray(node.children)) {
        node.children.forEach((child, i) => visit(child, `${path}.children[${i}]`));
      }
    };
    if (isRecord(root)) visit(root, 'root');
    // 骨架槽位可能还没进观察值（root 未闭合）：单独登记，身份先占住，
    // 真节点长出来时同路径同槽位，不换 key。
    for (const s of skeletons) {
      if (!seen.has(s.path) && seen.size < MAX_ENTRIES) {
        seen.set(s.path, { type: s.nodeType, status: isRegisteredType(s.nodeType) || s.nodeType === null ? 'pending' : 'unknown' });
      }
    }

    this.lastSkeletons = skeletons;
    const signature = JSON.stringify([...seen].map(([p, v]) => [p, v.type, v.status]));
    if (signature === this.lastSignature && this.frame > 0) {
      return this.report([]);
    }
    this.lastSignature = signature;
    this.frame++;

    const changed: StreamNodeEntry[] = [];
    const next = new Map<string, StreamNodeEntry>();
    for (const [path, { type, status }] of seen) {
      const prior = this.entries.get(path);
      const transitioned = !prior || prior.type !== type || prior.status !== status;
      const entry: StreamNodeEntry = prior && !transitioned
        ? { ...prior, lastSeenFrame: this.frame, transitioned: false }
        : {
            slotId: prior?.slotId ?? `${this.scope}:${path}`,
            path,
            type,
            known: isRegisteredType(type),
            status,
            skeleton: skeletonProfileFor(type),
            firstSeenFrame: prior?.firstSeenFrame ?? this.frame,
            lastSeenFrame: this.frame,
            transitioned,
          };
      next.set(path, entry);
      if (transitioned) changed.push(entry);
    }
    const pruned = [...this.entries.keys()].filter(path => !next.has(path));
    this.entries = next;
    return this.report(changed, pruned);
  }

  private report(changed: readonly StreamNodeEntry[], pruned: readonly string[] = []): StreamFrameReport {
    const entries = [...this.entries.values()];
    return {
      frame: this.frame,
      entries,
      changed,
      pruned,
      pendingCount: entries.filter(e => e.status === 'pending').length,
      closedCount: entries.filter(e => e.status === 'closed').length,
      unknownCount: entries.filter(e => e.status === 'unknown').length,
      skeletons: this.lastSkeletons,
    };
  }
}
