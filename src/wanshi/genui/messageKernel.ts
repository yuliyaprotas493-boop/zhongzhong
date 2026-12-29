import { observeGenui, warmGenui, compiledFrame, closedFrame } from './genuiCompiler';
import { PendingProse } from './pendingProse';
import { storyLine } from '../protocol/proseMarker';
import { completeCreationSubmit } from './creationContract';
import { viewingOnly } from './storyPresentation';
import { equal } from './validation/data';
import { LiveEnvelope } from './liveEnvelope';
import { incrementalCompile, skeletonForType } from './incrementalCompiler';
import { isPlainRecord } from './objects';
import { type StreamSkeleton } from './streamPartial';
// GenUI 内核 · 消息层（围栏识别 + 双轨分流）
//
// 分流依据是消息上的协议版本号（GameState.messages[].protocol === 2），不是内容特征：
// - 旧消息（无 protocol）→ 只走冻结的旧行协议解析器；
// - 新消息（protocol: 2）→ 新的 JSON 围栏内核 + 旧行协议（围栏外的正文/状态行照旧）。
// 围栏标签：```wanshi-ui（别名 ```wanshi-composition 同等接住，D1）/ ```genui；疑似信封代码块拦截，围栏外仍走旧行协议。
//
// 回放幂等声明（项目规矩，先声明再动手）：
// 1. 本模块只产出界面块（chapter/prose/choices/form/ledger/dtable/card/gallery），
//    绝不写 stats / ledger / chronicle / cultivation / character / decisions / phase。
// 2. 围栏内的 JSON 不喂给旧解析器，围栏外的文本仍喂旧解析器，两边各管各的，不会重复结算。
// 3. 流式与回放对同一段原文调用同一入口，派生同一组块；id 只影响界面 key，不影响语义。
import { BlockParser, newCtx, type ParseCtx } from '../protocol/parser';
import type { GameBlock } from '../types';
import { processGenuiSpec, type GenuiProcessResult } from './guard';
import { parseGenuiSpec } from './spec';
import { genuiSpecToBlocks } from './toBlocks';
import type { GenuiDiagnostic, GenuiSpec } from './types';
import { parseCompositionMessage, type MessagePart as ParsedPart } from './parser';
import { neutralPreview, normalizeCompositionSpec } from './normalizeComposition';
import { prunedOf } from './pruneComposition';
import { PendingEdits, canAdjust } from './renderer/localEdits';
import { captureRowCarry, carryDraft, type PreviousPanel } from './renderer/carryDraft';
import { expandPanelEdit, panelEditFraming, panelEditCandidate, panelEditAttempts, panelEditClose, originalPanelGrant } from './editWire';
import { isolateOrphanSubmit, recoverLifeChoiceBinding } from './recoverLifeChoice';
import { normalizeWireEnvelopeWithReason, MAX_WIRE_FENCE_CHARS, boundedWireTree } from './wireBudget';
import { expandHostData } from './hostData';
import { checkComposition } from './validation';
import { validateCompositionFrame } from './renderer/validation';
import { renderComposition, previewSurface, type RendererRuntime } from './renderer';
import { canUndoLocalDraft } from './renderer/localUndo';
import { canReadClosedArtifact, hasAuthoredArtifacts, hasLocalDraftArtifacts, noteAuthoredArtifacts } from './artifactSource';
import { fallbackText } from './fallback';
import { recoverReadableEnvelope } from './fallback/recoverReadable';
import { repairFenceJson, completeFenceJson, describeJsonFailure } from './fenceRepair';
import { tolerantParseFenceBody } from './prefixStream';
import { recoverIslandEnvelope } from './fallback/recoverIslands';
import { RecoveryPass } from './fallback/recoveryPass';
import { isCompositionFenceTag, looksLikeEnvelopeBody, inlineEnvelopeClose, FENCE_OPEN_RE, FENCE_CLOSE_RE, startsNextEnvelope, knownEnvelopeTag, bareEnvelope, leadingWireEnvelope, changedFenceIdentity, mixedBareStart, mixedBarePrefix, hasMixedBareWork } from './fenceAlias';
import { buildPanelContext, type HostSave } from './host/context';
import { applyReceiptToState, createReceipt, readStoredReceipt, type CompositionReceipt } from './isolation/replay';
import { createLocalState, isRoomLocalState } from './state';
import { indexComposition } from './state/scope';
import { mergeEgiDiagnostics } from '../core/experiment/egiSupply';
import { clearBlockState, compositionDraftKey, defaultInteractionStorage, type InteractionStorage } from './interactionStore';
import type { VNode } from 'vue';
import type { LocalState } from './state';
import { type CompositionSpec } from './schema';
import { STREAM_COMPONENTS, StreamNodeRegistry, hasUnknownNodeType, isRegisteredType, slotKeysByRenderPath, streamComponent, type StreamFrameReport } from './streamRegistry';
import { IdentityRegistry } from './k3Kernel';

import { readEgiPresentation } from '../core/experiment/egiSupply';
import { preparePresentationDocument } from './presentation/hostDocument';

export interface CompositionHost {
  save: HostSave;
  genre: string;
  messageId: string;
  mode: 'live' | 'replay';
  /** Supplied only by the host rebuilding saved messages, never by a model. */
  reopening?: boolean;
  isVisible?: RendererRuntime['isVisible'];
  onIntent?: RendererRuntime['onIntent'];
  /** 草稿/弹层关闭状态的存储；缺省用浏览器 localStorage。测试注入假存储走这里。 */
  storage?: InteractionStorage;
  /** H 媒体宿主（可选）：给了 Media 才能真播放；不给只有声明与文字记录。 */
  mediaHost?: RendererRuntime['mediaHost'];
}
export type MessagePart = Exclude<ParsedPart, { kind: 'composition' }> | (Extract<ParsedPart, { kind: 'composition' }> & { revisionOf?: string; vnode: VNode; fenceIndex: number; afterBlock: number; state?: LocalState; /** StreamPartial 观察层标记：committed=false 只许看、不许提交（App 据此 inert + 骨架）。 */ partial?: { committed: boolean; local?: true; /** Only the completed, passive document can be copied. */ copyOnly?: true; /** 宿主落定完成（校验+回执后）。闭合但未落定时仅允许带 local 标识的本地编辑，不能向宿主提交。 */ settled?: boolean; pendingPaths: string[]; skeletons: StreamSkeleton[]; /** 流式注册表逐帧报告：槽位身份/迁移/修剪，宿主 morph 只消费这一份。 */ stream?: StreamFrameReport }; /** S5 · 提交/挂载时的状态快照回执（state + stateHash）；扁平旧状态没有回执。 */ receipt?: CompositionReceipt; /** K3 身份：预览→落定同一 identityKey，宿主以此作 key 不重挂载。 */ identityKey?: string; /** Detached, local-only recovery; never write a validated receipt. */ isolatedRecovery?: true; /** An interrupted, passive document; never a panel receipt or a live scope. */ stoppedArtifact?: true });

/** S5 · 渲染后给组合件挂回执：房状态才有快照；超限未存时回执只有 stateHash、无 state。 */
/** 流式落定 morph 交接：预览身份 + 槽位报告。只带身份不带授权——
 * 落定仍走宿主 facts/allowedIntents 全新裁决，预览 state 永不提升。 */
export interface MorphHandoff { revisionOf?: string; identityKey: string; stream: StreamFrameReport; edits?: PendingEdits }

function receiptOf(state: LocalState | undefined): CompositionReceipt | undefined {
  if (!state || !isRoomLocalState(state)) return undefined;
  return createReceipt(state).receipt;
}

function isLegacyFence(raw: string): boolean {
  if (/^\s*```\s*genui\s*(?:\r?\n|$)/i.test(raw)) return true;
  try {
    const body = raw.replace(/^[^\n]*\n/, '').replace(/(?:\r?\n)\s*```\s*(?:\r?\n)?$/, '');
    const value: unknown = JSON.parse(body);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const record = value as Record<string, unknown>;
    return !Object.hasOwn(record, 'schema') && !Object.hasOwn(record, 'root') && (Array.isArray(record.items) || typeof record.type === 'string');
  } catch { return false; }
}

export const GENUI_PROTOCOL_VERSION = 2;
export const GENUI_FENCE_TAGS = ['wanshi-ui', 'wanshi-composition', 'genui'] as const;

/** 分流唯一依据：消息上的协议版本标记；不看正文里有没有围栏、像不像 JSON。 */
export function usesGenuiKernel(message: { protocol?: number } | null | undefined): boolean {
  return message?.protocol === GENUI_PROTOCOL_VERSION;
}

/** 新消息写入时盖章（旧消息永不补盖，双轨才能永久并存）。 */
export function stampProtocol(message: { role?: string; protocol?: number; wireFraming?: 1 | 2; wireNormalization?: 1 } | null | undefined, version = GENUI_PROTOCOL_VERSION): void {
  if (message?.role === 'assistant') {
    message.protocol = version;
    if (version === GENUI_PROTOCOL_VERSION) { message.wireFraming = 2; message.wireNormalization = 1; }
  }
}


// Only classify identifiable envelope shapes: arbitrary malformed text is also
// valid legacy failure input and must keep its existing fallback behavior.
// Reuse only this fence's strict parse. All envelope and host checks still run.
function probeComposition(tag: string, body: string): boolean | Record<string, unknown> {
  if (!isCompositionFenceTag(tag)) return looksLikeEnvelopeBody(body);
  try {
    const value: unknown = JSON.parse(body);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const record = value as Record<string, unknown>;
    return (record.schema === 'wanshi-composition' || (Object.hasOwn(record, 'root') && !Object.hasOwn(record, 'items') && !Object.hasOwn(record, 'type'))) && record;
  } catch {
    return /^\s*\{\s*"schema"\s*:\s*"wanshi-composition"/.test(body);
  }
}

let errorSeq = 2_000_000_000;
const nextErrorId = () => ++errorSeq;

export interface KernelParseResult {
  spec: GenuiSpec | null;
  blocks: GameBlock[];
  process: GenuiProcessResult | null;
  errors: string[];
  warnings: GenuiDiagnostic[];
}

/** 解析已闭合围栏：严格解析和检查，失败由调用方保留原文。 */
export function parseGenuiFenceBody(raw: string, settled = true): KernelParseResult {
  const errors: string[] = [];
  const warnings: GenuiDiagnostic[] = [];
  void settled;
  const body = raw.trim().replace(/^\uFEFF/, '');
  if (body.length > MAX_WIRE_FENCE_CHARS) return { spec: null, blocks: [], process: null, errors: ['wire size budget'], warnings };
  if (body === '') return { spec: null, blocks: [], process: null, errors: ['empty fence body'], warnings };
  const parsed = parseGenuiSpec(body);
  if (parsed !== null && !boundedWireTree(parsed)) return { spec: null, blocks: [], process: null, errors: ['wire tree budget'], warnings };
  if (parsed === null) {
    return { spec: null, blocks: [], process: null, errors: ['fence body is not a JSON spec'], warnings };
  }
  const processed = processGenuiSpec(parsed);
  const spec = processed.errors.length === 0 && processed.warnings.length === 0 ? processed.spec : null;
  errors.push(...processed.errors);
  warnings.push(...processed.warnings);
  if (spec === null) {
    return { spec: null, blocks: [], process: processed, errors, warnings };
  }
  return { spec, blocks: genuiSpecToBlocks(spec), process: processed, errors, warnings };
}

/** 一轮消息共用的解析器接口：BlockParser 与 GenuiMessageStream 都满足。 */
export interface TurnParser {
  push(text: string, final?: boolean): void;
  finishPartial(): void;
  commitTx(): void;
  rollbackTx(): void;
  readonly streamingProse: GameBlock | null;
}



// A malformed static text leaf can never pass the renderer's string check.
// Keep the same node, index and id: dropping it could readdress sibling drafts.
const TEXT_LEAVES = new Set<string>([...STREAM_COMPONENTS.values()].filter(e => e.textLeaf).map(e => e.type));
const SAFE_FALLBACK = '界面内容无法显示。';

// Two unambiguous P0 encodings, on the detached parsed tree only. Never use
// replay normalization for a live panel: it can synthesize actions or numbers.
function restoreSavedShape(root: CompositionSpec['root'], allowed: readonly string[]): boolean {
  let changed = false, unknownIntent = false;
  function visit(n: CompositionSpec['root']) {
    const p = n?.props;
    if (isPlainRecord(p)) {
      if (n.type === 'Gauge' && Number.isFinite(p.value) && !('max' in p) && !n.bind?.max) {
        p.max = 100; changed = true;
      }
      if (n.type === 'Button' && isPlainRecord(p.action) && p.action.type === 'submitIntent' &&
          (typeof p.action.value !== 'string' || !allowed.includes(p.action.value))) unknownIntent = true;
      if (n.type === 'Button' && Array.isArray(p.action) && p.action.length === 1) {
        const a: unknown = p.action[0];
        if (isPlainRecord(a) && Object.keys(a).length === 2 && a.type === 'submitIntent' &&
            typeof a.value === 'string' && allowed.includes(a.value)) {
          p.action = a; changed = true;
        }
      }
    }
    if (Array.isArray(n?.children)) n.children.forEach(visit);
  }
  visit(root);
  if (changed && unknownIntent) throw Error('unsupported historical intent');
  return changed;
}

// The live normalizer has already replaced invalid legacy nodes with captions.
// Only on a P0 reopen, read the bounded original JSON, perform the two exact
// repairs above, then re-enter normal validation. Never reparse fresh replies.
function recoverP0Panel(part: Extract<ParsedPart, { kind: 'composition' }>, allowed: readonly string[]): CompositionSpec | undefined {
  if (!prunedOf(part.spec).some(p => p.type === 'Button' || p.type === 'Gauge')) return;
  let raw: unknown;
  try { raw = JSON.parse(part.body); } catch { return; }
  if (!isPlainRecord(raw) || raw.schema !== 'wanshi-composition' || raw.version !== 1 ||
      !isPlainRecord(raw.root) || !boundedWireTree(raw) ||
      !restoreSavedShape(raw.root as unknown as CompositionSpec['root'], allowed)) return;
  const normalized = normalizeWireEnvelopeWithReason(raw);
  if (!normalized.spec || prunedOf(normalized.spec).some(p => p.type === 'Button' || p.type === 'Gauge')) {
    throw Error('ambiguous saved panel shape');
  }
  return normalized.spec;
}

const SEMANTIC_CHILDREN = new Set(['Switcher', 'Levels', 'Carousel', 'Disclosure', 'Collapse', 'Popup', 'Overlay']);
/** renderer 能否把骨架注入父节点原位（与 renderer 注入守卫同口径）。 */
function skeletonInjected(spec: CompositionSpec, sk: StreamSkeleton): boolean {
  const m = /^root((?:\.children\[\d+\])*)\.children\[(\d+)\]$/.exec(sk.path);
  if (!m) return true; // root/空路径：spec 本身是骨架或无处可挂，不叠尾巴
  let node: unknown = spec.root;
  for (const seg of m[1].matchAll(/\.children\[(\d+)\]/g)) {
    const children = (node as { children?: unknown[] })?.children;
    if (!Array.isArray(children)) return false;
    node = children[Number(seg[1])];
    if (!node || typeof node !== 'object') return false;
  }
  const parent = node as CompositionSpec['root'];
  return !!streamComponent(parent.type)?.children && !SEMANTIC_CHILDREN.has(parent.type)
    && Number(m[2]) === (parent.children?.length ?? 0);
}

/**
 * 流式消息解析器：围栏外的行原样交给旧解析器；围栏内的行先攒着，
 * 闭合后一次解析成块。流式期间不把未闭合的 JSON 当正文漏出去。
 */
export class GenuiMessageStream implements TurnParser {
  private readonly legacy: BlockParser;
  private lineBuffer = '';
  private pending?: PendingProse;
  private mode: 'text' | 'fence' = 'text';
  private fenceLines: string[] = [];
  private fenceRaw = '';
  private fenceTag = '';
  private initialLine = true;
  private bareLines?: string[];
  private mixedBare = false;
  readonly specs: GenuiSpec[] = [];
  readonly fences: KernelParseResult[] = [];
  /** 围栏解析失败时保留原文。 */
  fenceFailed = false;
  readonly failedFenceIndices = new Set<number>();
  private liveDiagnostics: string[] = [];
  get expressionDiagnostics(): string[] { return [...this.liveDiagnostics]; }
  readonly compositions: MessagePart[] = [];
  private fenceIndex = 0;
  private readonly compositionEnabled: boolean;
  private stoppedProjection = false;
  private withdrewPanel = false;

  // An interrupted turn never receives a host lease or a saved panel receipt.
  // Read the same stopped wire on initial display and replay; don't convert a
  // deliberately withdrawn editor into a spurious line of the author's prose.
  static readStoppedStory(content: string, ctx: ParseCtx, retainWorks = false) {
    const stream = new GenuiMessageStream(ctx, undefined, false, false, false, true);
    stream.stoppedProjection = ctx.state.phase === 'life';
    stream.retainStoppedWorks = retainWorks && stream.stoppedProjection;
    stream.push(content);
    stream.finishPartial();
    return { blocks: ctx.blocks, withdrewPanel: stream.withdrewPanel, compositions: stream.compositions };
  }

  private retainStoppedWorks = false;
  private stoppedPanel(body: string, source: unknown, indexInStory: number): boolean {
    if (!this.stoppedProjection || body.length > MAX_WIRE_FENCE_CHARS || !isPlainRecord(source)) return false;
    try {
      if (!originalPanelGrant(this.fenceRaw)()) return false;
      if (!boundedWireTree(source)) return false;
      // Check the original shape before any recovery could turn a broken root
      // into a valid substitute. The scope-less state only resolves bindings;
      // no rendering, storage, player input or intents are allowed.
      const spec = source as unknown as CompositionSpec;
      const index = indexComposition(spec);
      const local = createLocalState(spec.state ?? {}, undefined, undefined, { index });
      validateCompositionFrame(spec, {mode:'live'}, local, index);
      if (this.retainStoppedWorks && !this.ctx.pendingMindSecret) {
        // Restore a public authored view from the same original wire on Stop
        // and reload. No host, scope, edits, receipts, or submission handlers.
        noteAuthoredArtifacts(spec);
        if (canReadClosedArtifact(spec)) {
          const {spec: normalized} = normalizeWireEnvelopeWithReason(spec);
          if (normalized && canReadClosedArtifact(normalized)) {
            const view = renderComposition(normalized, '', {mode:'replay', artifactCopy:true});
            if (view.ok) {
              this.compositions.push({kind:'composition', raw:'', body:'', spec:normalized, vnode:view.vnode,
                fenceIndex:indexInStory, afterBlock:this.ctx.blocks.length, stoppedArtifact:true});
              return true;
            }
          }
        }
      }
      this.withdrewPanel = true;
      return true;
    } catch { return false; }
  }
  private get requiredInteractionFailed(): boolean { return this.requiredInteraction && this.ctx.state.phase === 'character'; }
  deferredComposition = false;
  private preview?: LiveEnvelope;
  private previewDelimiterPending = false;
  private surface?: ReturnType<typeof previewSurface>;
  // Exactly one active fence per parser: release both caches on close or abort.
  private compilerCache?: Parameters<typeof incrementalCompile>[2];
  private compiledChildren = -1;
  // Keep only the last detached frame and offsets of earlier safe-frame candidates.
  // The observer bounds revisions by its node budget. Never reuse a frame across fences.
  private staged?: { frame: NonNullable<ReturnType<LiveEnvelope['take']>>; ends: number[] };
  private identities = new IdentityRegistry();
  /** 流式注册表：单围栏逐帧槽位登记（骨架→真组件同槽迁移、消失即修剪）。 */
  private streamNodes?: StreamNodeRegistry;
  private ambiguousHistoricalIdentity?: boolean;
  private lastStreamReport?: StreamFrameReport;
  private publishedSkeletonSig = '';
  private readonly morphByFence = new Map<number, MorphHandoff>();
  private mayAdjust?: () => boolean;
  private previous?: PreviousPanel;
  private readWire?: (id:string)=>string|undefined;
  private editFraming?: ReturnType<typeof panelEditFraming>;
  private canonicalEditFence = false;
  private takePanelEdit?: ReturnType<typeof panelEditAttempts>;
  enableLocalEdits(current: () => boolean, previous?: PreviousPanel, readWire?: (id:string)=>string|undefined) {
    if (this.provisional && !this.host && this.ctx.state.phase === 'life') { this.mayAdjust = current; this.previous = previous; this.readWire = readWire; this.editFraming = readWire ? panelEditFraming() : undefined; }
  }
  finishLocalEdits(authorized: (index: number) => boolean): boolean {
    let all = true;
    for (const [index, slot] of this.morphByFence) {
      if (slot.edits && !slot.edits.close(authorized(index))) all = false;
      delete slot.edits;
    }
    this.mayAdjust = undefined; this.previous = undefined; this.readWire = undefined; this.editFraming = undefined;
    return all;
  }

  constructor(private ctx: ParseCtx, private host?: CompositionHost, enableCompositions = false, private deferCompositions = false, private provisional = false, private requiredInteraction = false, private morphInput?: ReadonlyMap<number, MorphHandoff>) {
    this.legacy = new BlockParser(ctx);
    if (provisional) warmGenui();
    this.compositionEnabled = enableCompositions || host !== undefined;
  }

  get streamingProse(): GameBlock | null {
    return this.legacy.streamingProse;
  }

  /** 已闭合围栏的预览身份交接（落定宿主解析传入，整树原位 morph）。 */
  morphHandoff(): ReadonlyMap<number, MorphHandoff> { return this.morphByFence; }

  // 只读投影。未换行的内容不进入块列表、提交记录或事务。
  get pendingProse(): string {
    if (this.ctx.activeWidget!=null) return '';
    if (this.bareLines || (this.lineBuffer.trimStart().startsWith('{') && (this.initialLine || mixedBarePrefix(this.lineBuffer))) || this.mode !== 'text' || this.ctx.pendingMindSecret || this.ctx.bareChoice || this.ctx.pendingForm) return '';
    if (!this.lineBuffer) return '';
    // No projection work for replay, hidden records or consumers that never
    // inspect an unfinished line. Later reads only see the new delta.
    if (!this.pending) {
      this.pending = new PendingProse();
      this.pending.feed(this.lineBuffer);
    }
    return storyLine(this.pending.value,true);
  }

  push(chunk: string, final = false, batchPreview = false): void {
    if ((final || !batchPreview) && this.staged) this.flushPreview();
    let start=0
    for(let end=chunk.indexOf('\n');end>=0;end=chunk.indexOf('\n',start)){
      const delta=chunk.slice(start,end+1)
      const rawLine=this.lineBuffer+delta
      this.lineBuffer=''
      this.pending=undefined
      const line=rawLine.slice(0,-1).replace(/\r$/,'')
      if(this.preview && !FENCE_CLOSE_RE.test(line) && inlineEnvelopeClose(line, this.fenceTag, this.fenceLines) === null && !startsNextEnvelope(line, this.fenceTag, this.fenceLines)) this.feedPreview(delta)
      this.consumeLine(line,rawLine)
      start=end+1
    }
    const rest=chunk.slice(start)
    if (rest && !final) this.pending?.feed(rest)
    this.lineBuffer+=rest
    if (!final && this.preview) {
      // A Markdown closing delimiter may span several chunks; it is not JSON.
      if (/^\s*`{1,3}\s*$/.test(this.lineBuffer)) { this.previewDelimiterPending = true; return; }
      const frame = this.feedPreview(rest, true);
      if (frame && batchPreview) {
        const ends = this.staged?.ends ?? [];
        ends.push(this.fenceRaw.length + this.lineBuffer.length);
        this.staged = { frame, ends };
      } else if (frame) this.previewFence(frame);
    }
    if (final) {
      this.pending=undefined
      if (this.lineBuffer.length) {
        const rawLine = this.lineBuffer;
        const line = rawLine.replace(/\r$/, '');
        this.lineBuffer = '';
        this.consumeLine(line, rawLine);
      }
      while (this.bareLines) this.flushBare();
      this.closeOpenFence();
      this.legacy.push('', true);
      this.recoveryPass?.close();
    }
  }

  private consumeLine(line: string, rawLine = line): void {
    // Widget code may itself contain markdown or JSON examples. Once open,
    // only the widget parser owns its lines; never promote them to new UI.
    if (this.ctx.activeWidget!=null) { this.legacy.push(line+'\n'); return; }
    if (this.bareLines) { this.bareLines.push(rawLine); return; }
    if (this.initialLine && line.trim()) {
      this.initialLine = false;
      if (line.trimStart().startsWith('{')) { this.bareLines = [rawLine]; return; }
    }
    if (this.mode === 'text' && mixedBareStart(line)) { this.bareLines = [rawLine]; this.mixedBare = true; return; }
    const startsEdit = this.editFraming?.(line) === 'open';
    if (this.mode === 'fence' && startsNextEnvelope(line, this.fenceTag, this.fenceLines)) this.closeOpenFence();
    if (this.mode === 'text') {
      const open = FENCE_OPEN_RE.exec(line);
      if (open !== null) {
        this.mode = 'fence';
        this.fenceLines = [];
        this.fenceRaw = rawLine;
        this.canonicalEditFence = startsEdit;
        this.fenceTag = (open[1] ?? '').toLowerCase();
        this.clearPreview();
        this.preview=this.provisional && isCompositionFenceTag(this.fenceTag) ? observeGenui() : undefined;
        return;
      }
      this.legacy.push(line + '\n');
      return;
    }
    this.fenceRaw += rawLine;
    if (FENCE_CLOSE_RE.test(line)) {
      this.flushFence();
      return;
    }
    const inline = inlineEnvelopeClose(line, this.fenceTag, this.fenceLines);
    if (inline !== null) { this.fenceLines.push(inline); this.flushFence(); return; }
    this.fenceLines.push(line);
  }

  // The complete-message parser already accepted exact bare JSON in life, but
  // the stream never deferred it to that parser. Stage only an initial object
  // candidate; ordinary prose still streams normally. Never activate on Stop.
  private flushBare(interrupted = false): void {
    const staged = this.bareLines;
    if (!staged) return;
    this.bareLines = undefined;
    const mixed = this.mixedBare; this.mixedBare = false;
    const raw = staged.join('');
    const leading = leadingWireEnvelope(raw);
    const bare = bareEnvelope(raw) ?? (mixed && leading && /^\s*(?:\r?\n|$)/.test(leading.rest) ? bareEnvelope(leading.prefix) : null);
    if (!bare && !leading) {
      this.replayBareRemainder(raw, interrupted);
      return;
    }
    const index = this.fenceIndex++;
    if (this.deferCompositions) this.deferredComposition = true;
    if (!interrupted && bare && this.compositionEnabled && !this.deferCompositions) {
      this.processStreamComposition((mixed && leading ? leading.prefix : raw).trim(), mixed && leading ? leading.prefix : raw, index, undefined, bare);
    } else if (interrupted || !bare || !this.deferCompositions) {
      this.fenceFailed = true;
      this.failedFenceIndices.add(index);
      this.reportLiveFenceErrors(['invalid or mixed bare envelope']);
      if (!this.requiredInteractionFailed) this.ctx.blocks.push({ id: nextErrorId(), type: 'prose', text: SAFE_FALLBACK });
    }
    this.ctx.lastProse = null; this.ctx.lastThink = null;
    if ((!bare || mixed) && leading?.rest) { this.replayBareRemainder(leading.rest, interrupted);  }
  }

  private replayBareRemainder(raw: string, interrupted: boolean): void {
    for (const line of raw.match(/[^\n]*\n|[^\n]+$/g) ?? []) {
      // The Stop tail must stay uncommitted, exactly like the ordinary stream.
      if (interrupted && !line.endsWith('\n')) { this.lineBuffer = line; break; }
      this.consumeLine(line.replace(/\r?\n$/, ''), line);
    }
  }

  private reportLiveFenceErrors(errors: string[]): void {
    if (this.provisional || this.host?.mode !== 'live' || this.host.reopening || !errors.length) return;
    // Parsing is not a committed turn. Host publishes this bounded receipt only after save succeeds.
    this.liveDiagnostics = mergeEgiDiagnostics(this.liveDiagnostics, errors);
  }

  private prepareComposition(spec: CompositionSpec, facts: unknown, strictGuards = false, archived = false): CompositionSpec {
    // Normalize and resolve host references first. Never alter the stored wire
    // message, a required creation, a conditional subtree or a state binding.
    expandHostData(spec, facts, strictGuards, archived);
    // 创角与人生同宽容：确定性叶子修复不分阶段（字段内容仍由模型定）。
    const repairLeaf = (node: CompositionSpec['root']): void => {
      if (!node || node.when !== undefined) return;
      const p = isPlainRecord(node.props) ? node.props : undefined;
      const b = isPlainRecord(node.bind) ? node.bind : undefined;
      if (TEXT_LEAVES.has(node.type) && node.bind === undefined && !Object.hasOwn(node, 'state') &&
          p && Object.hasOwn(p, 'text') && typeof p.text !== 'string') {
        p.text = '此处文字无法显示。';
      }
      if ((node.type === 'Gauge' || node.type === 'Progress') && p && !b?.value && !b?.max && typeof p.value === 'number' && Number.isFinite(p.value)) {
        if (typeof p.max !== 'number' || !Number.isFinite(p.max) || p.max <= 0) {
          p.max = Math.max(100, Math.ceil(Math.abs(p.value)) || 100);
        }
        p.value = Math.max(0, Math.min(p.max as number, p.value));
      }
      if (node.type === 'Metric' && p && !b?.label && ('value' in p || !!b?.value) && typeof p.label !== 'string') {
        p.label = '';
      }
      if (node.type === 'Mark' && p && !b?.status && typeof p.status !== 'string') {
        p.status = 'normal';
      }
      if ((node.type === 'DataGrid' || node.type === 'Table') && p && !b?.columns && !b?.rows &&
          Array.isArray(p.columns) && p.columns.length > 0 && Array.isArray(p.rows)) {
        const colKeys = p.columns.map(c => isPlainRecord(c) && typeof c.key === 'string' ? c.key : null);
        if (colKeys.every((k): k is string => k !== null)) {
          for (const row of p.rows) {
            if (!isPlainRecord(row)) continue;
            const existingKeys = Object.keys(row);
            if (existingKeys.every(k => colKeys.includes(k)) &&
                Object.values(row).every(x => typeof x === 'string' || (typeof x === 'number' && Number.isFinite(x)) || typeof x === 'boolean')) {
              for (const ck of colKeys) if (!Object.hasOwn(row, ck)) row[ck] = '';
            }
          }
        }
      }
      if ((node.type === 'Radio' || node.type === 'Select') && p && !b?.value && Array.isArray(p.options) &&
          typeof p.value === 'string' && p.value !== '') {
        const validOpts = p.options.filter((o): o is Record<string, unknown> => isPlainRecord(o) && typeof o.value === 'string' && o.disabled !== true);
        if (!validOpts.some(o => o.value === p.value)) {
          const byLabel = validOpts.find(o => o.label === p.value);
          p.value = byLabel ? (byLabel.value as string) : '';
        }
      }
    };
    function visit(parent: CompositionSpec['root']): void {
      if (!parent || parent.when !== undefined) return;
      repairLeaf(parent);
      if (!Array.isArray(parent.children)) return;
      for (const node of parent.children) {
        if (!node || node.when !== undefined) continue;
        if (Array.isArray(node.children) && node.children.length) { visit(node); continue; }
        repairLeaf(node);
      }
    }
    visit(spec.root);
    return spec; // Full structure, data, semantic and interaction gates still apply.
  }

  /** Publish at the synchronous read boundary. On a rejected newest frame,
   * replay only earlier revisions of this batch from the original wire text;
   * this preserves the last accepted preview without keeping a queue of trees. */
  flushPreview(): boolean {
    const batch = this.staged;
    if (!batch) return false;
    this.staged = undefined;
    const prior = this.compositions.at(-1);
    this.previewFence(batch.frame);
    if (this.compositions.at(-1) === prior && batch.ends.length > 1) {
      const raw = this.fenceRaw + this.lineBuffer;
      let at = raw.indexOf('\n') + 1;
      const replay = new LiveEnvelope();
      for (const end of batch.ends.slice(0, -1)) {
        replay.feed(raw.slice(at, end));
        at = end;
        const frame = replay.take();
        if (replay.invalid) { this.clearPreview(this.fenceIndex); break; }
        if (frame) this.previewFence(frame);
      }
    }
    return this.compositions.at(-1) !== prior;
  }

  // A failed observer cannot revoke a committed fence or cancel the canonical parse.
  private feedPreview(delta: string, take = false) {
    const view = this.preview;
    if (!view) return;
    if (!this.previewDelimiterPending) {
      try {
        view.feed(delta);
        const frame = take ? view.take() : null;
        if (!view.invalid) return frame;
      } catch { /* discard this observer only */ }
    }
    this.clearPreview(this.fenceIndex);
  }

  private clearPreview(index?: number, captureMorph = false): void {
    if (index !== undefined) {
      // 围栏闭合落定：先留身份交接再清预览，宿主落定解析据此原位 morph。
      if (captureMorph && this.lastStreamReport) {
        this.morphByFence.set(index, { identityKey: this.identities.issue(`fence:${index}`), stream: this.lastStreamReport });
      }
      const i = this.compositions.findIndex(p => p.kind === 'composition' && p.fenceIndex === index && p.partial?.committed === false);
      if (i >= 0) this.compositions.splice(i, 1);
    }
    this.staged = undefined;
    this.previewDelimiterPending = false;
    this.preview = this.surface = this.compilerCache = undefined;
    this.streamNodes?.reset(); this.streamNodes = undefined;
    this.compiledChildren = -1;
    this.lastStreamReport = undefined;
    this.publishedSkeletonSig = '';
  }

  private previewFence(partial: NonNullable<ReturnType<LiveEnvelope['take']>>): void {
    const value = partial.value;
    if (value && (Object.hasOwn(value, 'items') || Object.hasOwn(value, 'type'))) return; // 一期信封不预览
    if (value && 'schema' in value && value.schema !== 'wanshi-composition') return;
    if (value && 'version' in value && value.version !== 1) return;
    if (value?.root && hasUnknownNodeType(value.root)) return;
    const skeletons = partial.skeletons.map(s => s.nodeType && isRegisteredType(s.nodeType) ? s : { ...s, nodeType: null });
    const fenceIndex = this.fenceIndex;
    const publish = (spec: CompositionSpec): boolean => {
      // 逐帧登记只在真正发布时记账：未过发布门（compiled 长度未变 /
      // incremental 无变化 / 与上一帧相等）的帧不 observe，迁移不被吞；
      // 渲染失败回滚登记，下一已发布帧的 changed 仍报得出新槽位。
      // 报告随 partial 交宿主 morph：骨架 key 与真组件 key 同为 slotId。
      const registry = this.streamNodes ??= new StreamNodeRegistry(`fence:${fenceIndex}`);
      const checkpoint = registry.checkpoint();
      const stream = registry.observe(value?.root, partial.pendingPaths, skeletons);
      if (this.provisional && canAdjust(spec.root)) spec = neutralPreview(spec);
      const rendered = (this.surface ??= previewSurface())(spec, stream);
      if (!rendered.ok) { registry.restore(checkpoint); return false; }
      this.lastStreamReport = stream;
      this.publishedSkeletonSig = JSON.stringify(skeletons);
      // 骨架已由 renderer 注入父节点原位时，宿主尾巴不再重复渲染；
      // root 骨架 spec 本身就是骨架，同样不叠第二份。注入不了的
      // （语义子节点容器/父不在树里）才留给宿主尾巴兜底。
      const tailSkeletons = skeletons.filter(sk => !skeletonInjected(spec, sk));
      const meta = { committed: false, pendingPaths: partial.pendingPaths, skeletons: tailSkeletons, stream };
      const part: MessagePart = {
        kind: 'composition', raw: '', body: '', spec, vnode: rendered.vnode, fenceIndex,
        afterBlock: this.ctx.blocks.length, partial: meta, identityKey: this.identities.issue(`fence:${fenceIndex}`),
        ...(rendered.state ? { state: rendered.state } : {})
      };
      const previous = this.compositions.findIndex(p => p.kind === 'composition' && p.fenceIndex === fenceIndex);
      if (previous < 0) this.compositions.push(part);
      else this.compositions[previous] = part;
      return true;
    };

    const root = value?.root as CompositionSpec['root'] | undefined;
    if (!root || typeof root.type !== 'string') {
      const type = skeletons[0]?.nodeType;
      if (type) {
        try {
          const identityKey = this.identities.issue(`fence:${fenceIndex}`);
          const shape: CompositionSpec = { schema: 'wanshi-composition', version: 1, root: skeletonForType(type, identityKey) };
          if (publish(normalizeCompositionSpec(shape))) return;
        } catch { /* unknown shape: retain the generic placeholder below */ }
      }
      try { publish({ schema: 'wanshi-composition', version: 1, root: { type: 'Column', children: [] } }); }
      catch { /* keep the last safe frame */ }
      return;
    }

    try {
      if (compiledFrame(partial)) {
        // ABI5 admits only an append-only Column of complete direct children.
        // Nested closures do not change its published prefix (same as S1).
        const length = root.children?.length ?? 0;
        if (this.compiledChildren === length && JSON.stringify(skeletons) === this.publishedSkeletonSig) return;
        this.compiledChildren = length;
        publish(value as unknown as CompositionSpec);
      } else {
        const { spec, changed } = incrementalCompile(
          value as unknown as CompositionSpec, partial.pendingPaths, this.compilerCache ??= {}, this.identities
        );
        if (!changed && JSON.stringify(skeletons) === this.publishedSkeletonSig) return;
        const prepared = this.prepareComposition(spec, {});
        // Batch replay / native fallback enters S1 with a cold cache. Do not
        // replace the same accepted prefix with a redundant placeholder frame.
        if (this.compiledChildren >= 0) {
          const prior = this.compositions.at(-1);
          this.compiledChildren = -1;
          if (prior?.kind === 'composition' && prior.fenceIndex === fenceIndex && equal(prior.spec, prepared) && JSON.stringify(skeletons) === this.publishedSkeletonSig) return;
        }
        publish(prepared);
      }
    } catch { /* preserve the last safe frame; no preview authorizes actions */ }
  }

  private flushFence(): void {
    if (this.staged) this.flushPreview(); // retain slot identity even when the closed fence fails
    const body = this.fenceLines.join('\n');
    this.fenceLines = [];
    const literal = closedFrame(this.preview, body);
    this.mode = 'text';
    const index = this.fenceIndex++;
    if (this.provisional) this.clearPreview(index, true);
    // 普通代码块（非信封标签、body 非疑似信封）：原样回旧解析器，不占围栏序号。
    if (!isCompositionFenceTag(this.fenceTag) && this.fenceTag !== 'genui' && !looksLikeEnvelopeBody(body)) {
      this.fenceIndex--;
      const raw = this.fenceRaw; this.fenceRaw = '';
      this.legacy.push(raw.endsWith('\n') ? raw : raw + '\n');
      return;
    }
    // 疑似信封围栏（json/无标签/未知标签）：流式拦截不进正文；落定后由完整解析
    // 决定接住（人生 repair）或失败恢复（创角 strict，恢复表单保世界选项）。
    if (!isCompositionFenceTag(this.fenceTag) && this.fenceTag !== 'genui' && looksLikeEnvelopeBody(body) && this.compositionEnabled && !this.deferCompositions) {
      // 疑似信封围栏（json/无标签装信封）：与完整解析 repair 同口径接住，创角不例外。
      this.processStreamComposition(body, this.fenceRaw, index, literal, probeComposition('wanshi-ui', body));
      this.fenceRaw = '';
      return;
    }
    if (!isCompositionFenceTag(this.fenceTag) && this.fenceTag !== 'genui') {
      this.fenceFailed = true;
      this.failedFenceIndices.add(index);
      if (this.deferCompositions) this.deferredComposition = true;
      else {
        this.reportLiveFenceErrors(['suspected envelope fence (use ```wanshi-ui)']);
        if (!fallbackText(body, ['suspected envelope fence'], this.requiredInteractionFailed).restoreRequiredInteraction) this.ctx.blocks.push({ id: nextErrorId(), type: 'prose', text: '界面内容无法显示。' });
      }
      this.ctx.lastProse = null; this.ctx.lastThink = null;
      this.fenceRaw = '';
      return;
    }
    const probe = !literal && probeComposition(this.fenceTag, body);
    const newFence = !!literal || !!probe || (isCompositionFenceTag(this.fenceTag) && parseGenuiFenceBody(body, true).spec === null);
    if (this.deferCompositions && newFence) {
      this.deferredComposition = true;
      if (this.provisional) {
        this.processStreamComposition(body, this.fenceRaw, index, literal, probe);
        this.fenceRaw = '';
        return;
      }
      this.fenceRaw = '';
      this.ctx.lastProse = null; this.ctx.lastThink = null;
      return;
    }
    if (this.compositionEnabled && newFence) {
      this.processStreamComposition(body, this.fenceRaw, index, literal, probe);
      this.fenceRaw = '';
      return;
    }
    // 一期围栏保持原行为；仅明确标记的新信封在无宿主时保留完整原文。
    {
      if (newFence) {
        if (this.stoppedPanel(body, literal || probe, index)) {
          this.ctx.lastProse = null; this.ctx.lastThink = null;
          this.fenceRaw = '';
          return;
        }
        this.fenceFailed = true;
        if (!fallbackText(this.fenceRaw, ['missing host'], this.requiredInteractionFailed).restoreRequiredInteraction) this.ctx.blocks.push({ id: nextErrorId(), type: 'prose', text: '界面内容无法显示。' });
        this.ctx.lastProse = null; this.ctx.lastThink = null;
        this.fenceRaw = '';
        return;
      }
    }
    this.fenceRaw = '';
    const result = parseGenuiFenceBody(body, true);
    this.fences.push(result);
    if (result.spec !== null) {
      this.specs.push(result.spec);
      this.ctx.blocks.push(...result.blocks);
      this.ctx.lastProse = null;
      this.ctx.lastThink = null;
    } else {
      this.fenceFailed = true;
      if (!fallbackText(body, result.errors, this.requiredInteractionFailed).restoreRequiredInteraction) this.ctx.blocks.push({ id: nextErrorId(), type: 'prose', text: '这部分暂时无法显示。' });
      this.ctx.lastProse = null;
      this.ctx.lastThink = null;
    }
  }

  finishPartial(): void {
    this.pending=undefined
    if (this.bareLines || (this.lineBuffer.trimStart().startsWith('{') && (this.initialLine || mixedBarePrefix(this.lineBuffer)))) {
      const tail = this.lineBuffer; this.lineBuffer = '';
      if (tail) this.consumeLine(tail.replace(/\r$/, ''), tail);
      while (this.bareLines) this.flushBare(true);
    }
    // 中断时保留未闭合的围栏正文。
    // 旧解析器原来的语义要保住：文本模式最后那截没有换行的正文仍交给它收尾（协议行会被它自己拒掉）。
    if (this.mode === 'fence') {
      this.dropPreview();
      const rawTail = this.lineBuffer;
      const tail = rawTail.replace(/\r$/, '');
      this.lineBuffer = '';
      // 唯一例外：围栏已经写完、只差结尾没有换行——按闭合处理，别把整块界面丢掉。
      if (FENCE_CLOSE_RE.test(tail) || inlineEnvelopeClose(tail, this.fenceTag, this.fenceLines) !== null || startsNextEnvelope(tail, this.fenceTag, this.fenceLines)) {
        this.consumeLine(tail, rawTail);
        this.closeOpenFence(); // resync can open a new unfinished envelope
      } else {
        if (tail) { this.fenceLines.push(tail); this.fenceRaw += rawTail; }
        this.closeOpenFence();
      }
    } else if (this.lineBuffer) {
      const tail = this.lineBuffer;
      this.lineBuffer = '';
      this.legacy.push(tail);
    }
    this.legacy.finishPartial();
  }

  private dropPreview(): void {
    if (!this.provisional) return;
    if (this.staged) this.flushPreview();
    this.identities.rollback(`fence:${this.fenceIndex}`);
    this.clearPreview(this.fenceIndex);
  }

  // An unterminated envelope never becomes a composition or a receipt. Derive
  // the same closed, inert prefix on DONE, Stop and replay, independent of
  // network chunk boundaries. Do not feed these strings through BlockParser.
  private projectUnfinished(raw: string): void {
    if (this.ctx.state.phase !== 'life' || this.ctx.pendingMindSecret) return;
    const cut = raw.indexOf('\n');
    if (cut < 0 || raw.includes('```', cut) || !isCompositionFenceTag(FENCE_OPEN_RE.exec(raw.slice(0, cut).replace(/\r$/, ''))?.[1])) return;
    // Reconcile the stale provisional view even when the incomplete tree
    // contains controls or state and yields no safe text. No closing fence
    // exists, so the full parser cannot issue a receipt for this fragment.
    if (this.deferCompositions) this.deferredComposition = true;
    const observer = new LiveEnvelope();
    observer.feed(raw.slice(cut + 1));
    let frame;
    try { frame = observer.take(); } catch { return; }
    const spec = frame?.value;
    if (!spec || spec.schema !== 'wanshi-composition' || spec.version !== 1 ||
        Object.keys(spec).some(k => !['schema', 'version', 'state', 'root'].includes(k)) ||
        (spec.state !== undefined && (!isPlainRecord(spec.state) || Object.keys(spec.state).length))) return;
    const root = spec.root;
    if (!isPlainRecord(root) || root.type !== 'Column' || Object.keys(root).length !== 2 ||
        !Array.isArray(root.children) || !root.children.length) return;
    const lines: string[] = [];
    for (const node of root.children) {
      if (!isPlainRecord(node) || node.type !== 'Text' || Object.keys(node).length !== 2 ||
          !isPlainRecord(node.props) || Object.keys(node.props).length !== 1) return;
      const text = node.props.text;
      if (typeof text !== 'string' || !text.trim() || /[{}[\]<>|`\r\n]|wanshi-(?:ui|composition)/i.test(text)) return;
      lines.push(text);
    }
    if (!checkComposition(spec, {}).ok) return;
    for (const text of lines) this.ctx.blocks.push({ id: nextErrorId(), type: 'prose', text });
  }

  private closeOpenFence(): void {
    if (this.mode !== 'fence') return;
    this.dropPreview();
    const raw = this.fenceRaw;
    const body = this.fenceLines.join('\n');
    const envelope = knownEnvelopeTag(this.fenceTag) || looksLikeEnvelopeBody(body);
    this.fenceRaw = ''; this.fenceLines = []; this.mode = 'text';
    if (!envelope) {
      this.legacy.push(raw.endsWith('\n') ? raw : raw + '\n');
      return;
    }
    this.projectUnfinished(raw);
    const openIdx = this.fenceIndex++;
    if (this.deferCompositions) this.deferredComposition = true;
    this.fenceFailed = true;
    this.failedFenceIndices.add(openIdx);
    this.reportLiveFenceErrors(['unclosed fence']);
    if (!fallbackText(body, ['unclosed fence'], this.requiredInteractionFailed).restoreRequiredInteraction) this.ctx.blocks.push({ id: nextErrorId(), type: 'prose', text: SAFE_FALLBACK });
    this.ctx.lastProse = null; this.ctx.lastThink = null;
  }

  commitTx(): void { this.legacy.commitTx(); }
  rollbackTx(): void { this.finishLocalEdits(() => false); this.legacy.rollbackTx(); }

  private recoveryPass?: RecoveryPass;
  private recoveryEnvelope(raw:string,index:number):Record<string,unknown>|undefined {
    const host = this.host;
    if (this.provisional || !host || this.ctx.pendingMindSecret) return;
    const message = host.save.state?.messages[Number(host.messageId)];
    if (!message || message.role !== 'assistant' || message.protocol !== 2 || message.wireFraming !== 2 || message.silent || message.turnKind === 'meta') return;
    return (this.recoveryPass ??= new RecoveryPass(message.content)).read(message.content,raw,index);
  }

  private compositionFailureText(value:Record<string,unknown>|undefined):string {
    const lines = value ? recoverReadableEnvelope(value) : [];
    return lines.length ? lines.join('\n') : SAFE_FALLBACK;
  }

  private recoveryAttempts = 0;
  private recoveredIslands = 0;
  private recoverIndependentIslands(raw: string, index: number, value:Record<string,unknown>|undefined): void {
    try {
      const host = this.host;
      if (!value || !this.recoveryPass || this.recoveryPass.exhausted || this.recoveryAttempts >= 8 || this.recoveredIslands >= 16 || this.provisional || !host || !host.save.id || !/^(0|[1-9]\d*)$/.test(host.messageId) || !Number.isSafeInteger(Number(host.messageId)) || this.ctx.pendingMindSecret) return;
      const state = host.save.state;
      const message = state?.messages[Number(host.messageId)];
      if (!state || !message || message.role !== 'assistant' || message.protocol !== 2 || message.wireFraming !== 2 || message.silent || message.turnKind === 'meta' || !this.recoveryPass.matchesSource(message.content)) return;
      this.recoveryAttempts++;
      // A previously authorized/used receipt is NEVER replaced by a detached view.
      const prior = message.compositions?.[index];
      if (prior && (prior.validated !== false || Object.keys(prior).some(k=>k!=='validated'&&k!=='at'))) return;
      const originalContent=message.content, originalSaveId=host.save.id, originalMessageId=host.messageId;
      const live = host.mode === 'live' && Number(host.messageId) === state.messages.length - 1 && !state.ended;
      const supplied = buildPanelContext({save:host.save,genre:host.genre,messageId:host.messageId,fenceIndex:index});
      const result = recoverIslandEnvelope(value, supplied, id => live && host.save.id===originalSaveId && host.messageId===originalMessageId && host.save.state?.messages[Number(originalMessageId)] === message && message.content===originalContent && message.wireFraming===2 && !message.silent && message.turnKind!=='meta' && Number(originalMessageId) === (host.save.state?.messages.length ?? 0)-1 && host.save.state?.ended !== true && host.isVisible?.(id) === true, live?'live':'replay',16-this.recoveredIslands,this.recoveryPass);
      if (!result) return;
      this.recoveredIslands += result.count;
      this.compositions.push({kind:'composition',raw,body:'',spec:result.spec,vnode:result.vnode,fenceIndex:index,afterBlock:this.ctx.blocks.length,isolatedRecovery:true});
    } catch { /* Existing readable fallback remains authoritative on failure. */ }
  }

  private historicalNormalization(): boolean {
    const host = this.host;
    return host?.mode === 'replay' && host.save.state?.messages[Number(host.messageId)]?.wireNormalization !== 1;
  }

  // Stage comes from the host, not content; both parsers still demand a
  // closed, unrepaired canonical fence before applying this local text rule.
  private closedLifeDraft(): boolean {
    if (this.ctx.pendingMindSecret) return false;
    if (!this.host) return this.provisional && this.ctx.state.phase === 'life' && this.mayAdjust?.() === true;
    const save=this.host.save.state;
    return save?.phase==='life' && save.messages[Number(this.host.messageId)]?.wireFraming===2;
  }

  private processStreamComposition(body: string, raw: string, index: number, literal: CompositionSpec | undefined, probe: boolean | Record<string, unknown>): void {
    const fallback = (raw: string, errors: string[]) => {
      const value = this.recoveryEnvelope(raw,index);
      const result = fallbackText(this.compositionFailureText(value), errors, this.requiredInteractionFailed);
      if (result.kind !== 'text') return;
      this.compositions.push({ kind: 'text', text: result.text, errors: result.errors });
      if (!result.restoreRequiredInteraction) this.ctx.blocks.push({ id: nextErrorId(), type: 'prose', text: result.text });
      this.ctx.lastProse = null; this.ctx.lastThink = null;
      this.fenceFailed = true;
      this.failedFenceIndices.add(index);
      this.reportLiveFenceErrors(errors);
      this.recoverIndependentIslands(raw, index, value);
    };
    if (body.length > MAX_WIRE_FENCE_CHARS) { fallback(raw, ['wire size budget']); return; }
    if (literal && !boundedWireTree(literal)) { fallback(raw, ['wire tree budget']); return; }
    if (literal) {
      noteAuthoredArtifacts(literal); // The checked ABI tape has only direct literals, no recovered fields.
      return this.processComposition({ kind: 'composition', raw, body, spec: literal }, index, fallback);
    }
    // A tolerant fence can render normal declarations, but cannot open a
    // revision. Count malformed canonical attempts before the repair path.
    const tail = this.canonicalEditFence ? raw.trimEnd() : '';
    const edit = this.canonicalEditFence && panelEditClose(tail.slice(tail.lastIndexOf('\n')+1)) ? panelEditCandidate(body) : undefined;
    const firstEdit = edit && (this.takePanelEdit ??= panelEditAttempts())(edit);
    let value: unknown;
    let exact = isCompositionFenceTag(this.fenceTag);
    try { value = typeof probe === 'object' ? probe : JSON.parse(body); } catch {
      exact = false;
      // JSON 修复不分阶段（创角同人生）：修语法不修语义，字段内容仍由模型定。
      try {
        const repaired = repairFenceJson(body) ?? completeFenceJson(body);
        value = repaired ? JSON.parse(repaired.text) : tolerantParseFenceBody(body) ?? undefined;
      } catch { value = undefined; }
      if (value === undefined) { const detail = describeJsonFailure(body)?.match(/字符 \d+ 附近/)?.[0]; fallback(raw, [detail ? `invalid JSON: ${detail}` : 'invalid JSON']); return; }
    }
    const record = value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
    if (!record || record.schema !== 'wanshi-composition' || record.version !== 1) {
      fallback(raw, ['invalid envelope']); return;
    }
    // Resolve only an explicit edit in a closed canonical live fence. Reuse
    // the exact same structural compiler before the final host's receipt.
    let revisionOf: string | undefined;
    if (Object.hasOwn(record, 'edits')) {
      const compiled = this.provisional && firstEdit && exact && this.readWire && this.mayAdjust?.() &&
        !this.ctx.pendingMindSecret ? expandPanelEdit(body,this.readWire) : undefined;
      if (!compiled) { fallback(raw,['unavailable revision']); return; }
      body = compiled;
      value = JSON.parse(compiled);
      revisionOf = record.continueFrom as string;
    }
    const continueFrom = exact && typeof record.continueFrom === 'string' ? record.continueFrom : undefined;
    const normalized = normalizeWireEnvelopeWithReason(value, this.historicalNormalization(), exact && this.closedLifeDraft());
    if (!normalized.spec) { fallback(raw, [normalized.error ?? 'wire normalization budget']); return; }
    this.processComposition({ kind: 'composition', raw, body, spec: normalized.spec, ...(continueFrom ? {continueFrom} : {}) }, index, fallback, revisionOf);
  }

  private processComposition(part: Extract<ParsedPart, { kind: 'composition' }>, index: number, fallback: (raw: string, errors: string[]) => void, revisionOf?: string): void {
    try {
        if (this.provisional) {
          // No scope means the local state cannot read or write persisted drafts.
          this.prepareComposition(part.spec, {});
          // A closed fence is a self-contained local editor. Neither its state
          // nor any intent grant crosses the host's validation/save barrier.
          const edits = this.mayAdjust?.() && !this.ctx.pendingMindSecret && (revisionOf || canAdjust(part.spec.root))
            ? new PendingEdits(part.body, part.spec, this.mayAdjust) : undefined;
          const originalPanel = originalPanelGrant(part.raw);
          if (edits && part.continueFrom && part.continueFrom===part.spec.root.id && originalPanel()) {
            // Look at the adjacent source without claiming it, until this
            // fence actually renders. This must not consume scalar carry.
            const prior=this.previous?.(part.continueFrom,true);
            const seed=prior&&captureRowCarry(prior,part.spec);
            if(seed)edits.rememberRowSeed(seed);
          }
          const copyOnly = !edits && this.mayAdjust?.() && !this.ctx.pendingMindSecret &&
            canReadClosedArtifact(part.spec) && originalPanel();
          let morph = this.morphByFence.get(index);
          if ((edits || copyOnly) && !morph) {
            morph = {identityKey: this.identities.issue(`fence:${index}`), stream: new StreamNodeRegistry(`fence:${index}`).observe(part.spec.root)};
            this.morphByFence.set(index, morph);
          }
          const runtime: RendererRuntime = { mode: copyOnly ? 'replay' : 'live', artifactCopy: !!copyOnly, sceneExploration: !!edits, originalPanel, isVisible: () => true, allowedIntents: [], pendingEdits: edits, ...(morph ? { morphKeys: slotKeysByRenderPath(morph.stream) } : {}) };
          const rendered = renderComposition(part.spec, SAFE_FALLBACK, runtime);
          if (!rendered.ok) { fallback(part.raw, rendered.errors); return; }
          if (morph && edits) {
            morph.edits = edits;
            if (part.continueFrom && part.continueFrom === part.spec.root.id) {
              try {
                const old = this.previous?.(part.continueFrom);
                if (old) {
                  if (revisionOf) morph.revisionOf = revisionOf;
                  carryDraft(old, {spec:part.spec, state:rendered.state}, edits);
                }
              } catch { /* The new tree is independent of an unavailable local draft. */ }
            }
          }
          // A local carried preview has no receipt. The validated live
          // host constructs its own unseeded receipt before any draft transfer.
          const receipt = edits?.previewRowSeed() ? undefined : receiptOf(rendered.state);
          this.compositions.push({ ...part, ...(morph?.revisionOf ? {revisionOf:morph.revisionOf} : {}), vnode: rendered.vnode, fenceIndex: index, afterBlock: this.ctx.blocks.length, partial: { committed: true, ...(edits ? {local: true as const} : {}), ...(copyOnly ? {copyOnly: true as const} : {}), pendingPaths: [], skeletons: [], ...(morph ? { stream: morph.stream } : {}) }, identityKey: morph?.identityKey ?? this.identities.issue(`fence:${index}`), ...(rendered.state ? { state: rendered.state } : {}), ...(receipt ? { receipt } : {}) });
          this.ctx.lastProse = null; this.ctx.lastThink = null;
          return;
        }
        const host = this.host;
        if (!host || !host.save.id || !['live', 'replay'].includes(host.mode) || !/^(0|[1-9]\d*)$/.test(host.messageId) || !Number.isSafeInteger(Number(host.messageId))) throw Error('missing host context');
        const message = host.save.state?.messages[Number(host.messageId)];
        if (!message || message.role !== 'assistant' || message.protocol !== 2) throw Error('invalid host message');
        // Positional historical receipts cannot be attached to a newly recovered
        // frame if old/new framing disagree. Fail closed instead of reusing an action.
        if ((host.mode === 'replay' || host.reopening === true) && message.wireFraming !== 2 && (this.ambiguousHistoricalIdentity ??= (hasMixedBareWork(message.content) || (message.wireFraming !== 1 && changedFenceIdentity(message.content))))) { fallback(part.raw, ['ambiguous historical fence identity']); return; }
        const saved = message.compositions?.[index];
        // A missing action is repairable only on the current editable form.
        // Do not grant an old, unvalidated or already consumed panel new authority.
        if (host.mode === 'live' && host.save.state?.phase === 'character' && !host.save.state.ended &&
            Number(host.messageId) === host.save.state.messages.length-1 && !message.silent && !message.planning &&
            message.turnKind !== 'meta' && message.wireFraming === 2 && (!host.reopening || saved?.validated === true) &&
            !saved?.submitted && !saved?.settlement && !saved?.lifeRequest)
          part.spec = completeCreationSubmit(part.spec, host.genre);
        if (message.wireFraming === 2 && host.save.state?.phase === 'life') {
          recoverLifeChoiceBinding(part.spec);
          if (host.mode === 'live' && !saved?.submitted && !saved?.settlement && !saved?.lifeRequest &&
              isolateOrphanSubmit(part.spec)) this.reportLiveFenceErrors(['missing action for bare submit']);
        }
        // On reopen, a rejected or absent life receipt is not a new live grant.
        // Only detached local recovery is allowed for that fence.
        if (host.reopening === true && message.wireFraming === 2 && host.save.state?.phase === 'life' && saved?.validated !== true) { fallback(part.raw, ['missing validated receipt']); return; }
        const scope = { saveId: host.save.id, messageId: host.messageId, fenceIndex: index };
        // 草稿根因修复：live 必须给真实存储适配器。此前 live 不给 storage，
        // 节点房 persist() 按“无适配器=只存内存”拒绝写入，填什么刷新都回初值；
        // 读取走 localStorage 兜底也读不到从未写下的草稿。
        const realStorage = host.storage ?? defaultInteractionStorage();
        const runtime: RendererRuntime = { mode: host.mode, scope, liveDraftRows: host.mode === 'live' && host.save.state?.phase === 'life' && message.wireFraming === 2 && !message.silent, originalPanel: originalPanelGrant(part.raw), sceneExploration: host.mode === 'live' && host.save.state?.phase === 'life' && message.wireFraming === 2 && !message.silent, spiritStone: host.genre === 'xianxia' && host.save.state?.phase === 'character', isVisible: host.isVisible, onIntent: intent => {
          host.onIntent?.(intent, scope);
          // 提交成功（宿主已在回执上写 submitted）才清草稿；提交被拒/失败保留草稿供重试。
          // 创角的 submitted 在下一轮完成时才写，由下面挂载时的已提交检查兜底清。
          if (host.save.state?.messages[Number(host.messageId)]?.compositions?.[index]?.submitted) {
            clearBlockState(compositionDraftKey(scope.saveId, scope.messageId, scope.fenceIndex), realStorage);
          }
        } };
        const supplied = buildPanelContext({ save: host.save, genre: host.genre, messageId: host.messageId, fenceIndex: index });
        // Injected storage may run arbitrary callbacks. Keep its original snapshot timing.
        if (host.storage) supplied.readFacts();
        const stored = readStoredReceipt(saved);
        const restored = host.mode === 'live' && host.reopening === true &&
          message.wireFraming === undefined && message.wireNormalization === undefined
          ? recoverP0Panel(part, supplied.allowedIntents) : undefined;
        if (restored) {
          if (saved?.validated !== true || message.silent || saved.submitted !== undefined || saved.settlement ||
              saved.lifeRequest || !supplied.allowedIntents.length || stored.kind !== 'ok' || !stored.receipt.state) {
            fallback(part.raw, ['missing saved panel authority']); return;
          }
          part.spec = restored;
        }
        // Declare local undo before any rejected submit could be pruned out.
        runtime.undoDraft = host.mode === 'live' && host.save.state?.phase === 'life' && message.wireFraming === 2 &&
          !message.silent && (!saved?.submitted && !saved?.settlement && !saved?.lifeRequest) &&
          canUndoLocalDraft(part.spec.root) && originalPanelGrant(part.raw)();
        runtime.draftArtifactCopy=runtime.undoDraft&&hasLocalDraftArtifacts(part.spec);
        this.prepareComposition(part.spec, supplied.readFacts, host.mode === 'live', host.mode === 'replay');
        runtime.assets = supplied.assets;
        runtime.mediaHost = host.mediaHost;
        // 弹层关闭状态两种模式都读真实存储：回放历史里关掉的弹层不能复活。
        // 草稿则相反——回放只按回执走，存储置空操作，绝不读草稿（S5）。
        runtime.dismissStorage = realStorage;
        runtime.storage = host.mode === 'replay' ? { getItem: () => null, setItem: () => {}, removeItem: () => {} } : realStorage;
        // 已提交的组合不再需要草稿（创角 submitted 迟写、或上次清草稿时存储不可用）。
        if (message.compositions?.[index]?.submitted) {
          clearBlockState(compositionDraftKey(scope.saveId, scope.messageId, scope.fenceIndex), realStorage);
        }
        if (host.mode === 'live') {
          runtime.allowedIntents = supplied.allowedIntents;
          const checked = checkComposition(part.spec, supplied, runtime);
          if (!checked.ok) { fallback(part.raw, checked.errors); return; }
          // 修剪诊断进 error feedback：本轮降级展示，下轮模型知道坏在哪、改哪。
          if (checked.pruned?.length) this.reportLiveFenceErrors(checked.pruned.map(p => `pruned ${p.path} ${p.type}: ${p.reason}`));
        } else if (message.compositions?.[index]?.validated !== true) {
          fallback(part.raw, ['missing validated receipt']); return;
        }
        // S5 · 回放只按回执走：无快照字段是旧消息（走旧路）；形状损坏直接失败闭合，不猜不补。
        // live 重开以已存回执为基底，合法本地草稿优先；新面板仍从初值起步。
        if (stored.kind === 'ok') runtime.restoreReceipt = stored.receipt;
        if (stored.kind === 'corrupt') { fallback(part.raw, [`corrupt receipt: ${stored.reason}`]); return; }
        // Host-only, device-local experiment. Provisional and replay never enter.
        // The snapshot is detached from the normalized part and stored wire text.
        const morph = host.mode === 'live' ? this.morphInput?.get(index) : undefined;
        if (morph) runtime.morphKeys = slotKeysByRenderPath(morph.stream);
        if (morph?.edits && !host.reopening && !saved && host.save.state?.phase === 'life' && !host.save.state.ended &&
            message.wireFraming === 2 && morph.edits.body.trim() === part.body.trim()) runtime.acceptEdits = morph.edits;
        const localHandoff = !!runtime.acceptEdits;
        runtime.artifactCopy = host.save.state?.phase === 'life' && message.wireFraming === 2 && !message.silent && hasAuthoredArtifacts(part.spec);
        // This optional snapshot compiler makes new node objects; do not turn
        // authored-provenance marks into serialized spec or widen its trust.
        const presentation = !runtime.artifactCopy && !runtime.draftArtifactCopy && host.mode === 'live' && host.save.state?.phase === 'life' && readEgiPresentation()
          ? preparePresentationDocument(part.spec) : undefined;
        if (presentation) runtime.incrementalPresentation = true;
        const rendered = renderComposition(presentation ?? part.spec, SAFE_FALLBACK, runtime);
        if (!rendered.ok) { fallback(part.raw, rendered.errors); return; }
        if (rendered.pruned?.length) this.reportLiveFenceErrors(rendered.pruned.map(p => `pruned ${p.path} ${p.type}: ${p.reason}`));
        let receipt: CompositionReceipt | undefined;
        if (host.mode === 'live') {
          receipt = receiptOf(rendered.state);
        } else if (stored.kind === 'ok' && stored.receipt.state !== undefined) {
          if (!rendered.state || !isRoomLocalState(rendered.state)) { fallback(part.raw, ['receipt requires room state']); return; }
          let applied: ReturnType<typeof applyReceiptToState>;
          if (rendered.state.hasDraftRows) {
            const report=rendered.state.restoreReport;
            if (report.receipt==='spec-mismatch') applied={ok:true,applied:0,skipped:'spec-mismatch'};
            else {
              const expected = Object.values(stored.receipt.state).reduce((n,room)=>n+Object.keys(room).length,0);
              if (report.receipt!=='applied'||report.ignored.length||report.applied!==expected) {
                fallback(part.raw,['invalid draft rows receipt']);return;
              }
              applied={ok:true,applied:report.applied};
            }
          } else applied=applyReceiptToState(rendered.state, stored.receipt);
          if (!applied.ok) { fallback(part.raw, [`receipt apply failed: ${applied.reason ?? 'unknown'}`]); return; }
          // hash 不符/无快照时不应用、走初值（applyReceiptToState 已按回执语义闭合），不猜不补。
          if (applied.applied > 0) receipt = stored.receipt;
          // Reopening a verified, static illustration may restore its viewer,
          // never a live panel, draft, hotspot or action.
          if (host.mode === 'replay' && host.reopening === true && host.save.state?.phase === 'life' &&
              message.wireFraming === 2 && !message.silent && saved?.validated === true &&
              !saved.submitted && !saved.settlement && !saved.lifeRequest && !applied.skipped &&
              applied.applied === 0 && !rendered.pruned?.length && viewingOnly(part.spec.root)) {
            runtime.replayLens = true;
          }
        }
        // The hash checks room shape only. Fresh host authority and validation above are still mandatory.
        const verifiedState = restored && rendered.state && isRoomLocalState(rendered.state) ? rendered.state : undefined;
        if (restored && (stored.kind !== 'ok' || receipt?.stateHash !== stored.receipt.stateHash ||
            !stored.receipt.state || !receipt?.state || !verifiedState ||
            Object.entries(receipt.state).some(([room, keys]) => Object.keys(keys).some(key =>
              !Object.hasOwn(stored.receipt.state?.[room] ?? {}, key) ||
              verifiedState.roomView(room).originOf(key) === 'initial')))) {
          fallback(part.raw, ['saved panel shape mismatch']); return;
        }
        const revises = localHandoff ? morph?.revisionOf : host.reopening && saved?.validated && saved.revisionOf === part.continueFrom ? saved.revisionOf : undefined;
        this.compositions.push({ ...part, ...(revises && revises === part.spec.root.id ? {revisionOf:revises} : {}), vnode: rendered.vnode, fenceIndex: index, afterBlock: this.ctx.blocks.length, ...(morph ? { identityKey: morph.identityKey, partial: { committed: true, settled: true, ...(localHandoff ? {local:true as const} : {}), pendingPaths: [], skeletons: [], stream: morph.stream } } : {}), ...(rendered.state ? { state: rendered.state } : {}), ...(receipt ? { receipt } : {}) });
        this.ctx.lastProse = null; this.ctx.lastThink = null;
      } catch (error) { fallback(part.raw, [error instanceof Error ? error.message : 'host context failed']); }
  }

  processCompleteMessage(input: string): void {
    const parsed = parseCompositionMessage(input, true, this.historicalNormalization(), this.closedLifeDraft()); // JSON 修复不分阶段：创角与人生同宽容（修语法不修语义）
    let fenceIndex = 0;
    const old = new GenuiMessageStream(this.ctx);
    old.initialLine = false; // complete parser owns whole-message bare detection
    const flushOld = () => old.finishPartial();
    const fallback = (raw: string, errors: string[], index: number) => {
      const value = this.recoveryEnvelope(raw,index);
      const result = fallbackText(this.compositionFailureText(value), errors, this.requiredInteractionFailed);
      if (result.kind !== 'text') return;
      this.compositions.push({ kind: 'text', text: result.text, errors: result.errors });
      if (!result.restoreRequiredInteraction) this.ctx.blocks.push({ id: nextErrorId(), type: 'prose', text: result.text });
      this.ctx.lastProse = null; this.ctx.lastThink = null;
      this.fenceFailed = true;
      this.failedFenceIndices.add(index);
      this.reportLiveFenceErrors(errors);
      this.recoverIndependentIslands(raw, index, value);
    };
    for (const part of parsed.parts) {
      if (part.kind === 'text' && !part.errors) { old.push(part.text); continue; }
      flushOld();
      if (part.kind === 'legacy') {
        old.push(part.raw);
        old.finishPartial();
        fenceIndex++;
        continue;
      }
      if (part.kind === 'text') {
        if (/^\s*```\s*genui(?:\s|$)/i.test(part.text) && isLegacyFence(part.text) && !this.requiredInteractionFailed) {
          old.push(part.text); old.finishPartial();
        } else {
          if (part.errors?.includes('unclosed fence')) this.projectUnfinished(part.text);
          fallback(part.text, part.errors ?? ['invalid fence'], fenceIndex);
        }
        fenceIndex++;
        continue;
      }
      const index = fenceIndex++;
      this.processComposition(part, index, (raw,errors)=>fallback(raw,errors,index));
    }
    old.push('', true);
    this.specs.push(...old.specs); this.fences.push(...old.fences);
    this.fenceFailed ||= old.fenceFailed;
    this.recoveryPass?.close();
  }
}

/**
 * 回放重建：用协议版本 2 的通道解析一条主持消息。
 * 调用方负责传入已建好的 ctx（含 replayTurn 幕序）。
 */
export function parseAssistantV2(content: string, ctx: ParseCtx): GameBlock[] {
  const stream = new GenuiMessageStream(ctx);
  stream.push(content, true);
  return ctx.blocks;
}

export function parseAssistantV2Compositions(content: string, ctx: ParseCtx, host?: CompositionHost, requiredInteraction = false, morph?: ReadonlyMap<number, MorphHandoff>): { blocks: GameBlock[]; compositions: MessagePart[]; failed: boolean; failedIndices: number[]; expressionDiagnostics: string[] } {
  const stream = new GenuiMessageStream(ctx, host, true, false, false, requiredInteraction, morph);
  stream.processCompleteMessage(content);
  return { blocks: ctx.blocks, compositions: stream.compositions, failed: stream.fenceFailed, failedIndices: [...stream.failedFenceIndices], expressionDiagnostics: stream.expressionDiagnostics };
}

/** 便捷入口（测试/工具用）：新建一个回放 ctx 并解析。 */
export function readAssistantV2(content: string, state: ParseCtx['state'], replayTurn?: number, host?: CompositionHost): { blocks: GameBlock[]; specs: GenuiSpec[]; failed: boolean; compositions?: MessagePart[] } {
  const ctx = newCtx(state, replayTurn);
  const stream = new GenuiMessageStream(ctx, host);
  stream.push(content, true);
  return { blocks: ctx.blocks, specs: stream.specs, failed: stream.fenceFailed, ...(host ? { compositions: stream.compositions } : {}) };
}
