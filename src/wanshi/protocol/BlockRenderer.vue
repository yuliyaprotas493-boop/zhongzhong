<script setup lang="ts">
import { readingText } from '../core/storyDetails';
// 块渲染：按类型分发（静态块 + 选项卡 + 提议卡；表单块下一轮接入交互）
import { computed, defineAsyncComponent, nextTick, ref, shallowRef, useId } from 'vue';
import { vSelectionGlide } from '../ui/selectionGlide';
import { optionMeasure } from '../genui/art-policy/presentation';
import type { ChoiceSubmission, GameBlock, GameState } from '../types';
import { legacyDraftOptions } from './compatDraft';
import { planChoices } from './choicePlanner';
import { collectForm, decisionSummary, hasLaterAssistant, interactiveOrdinal, isInteractiveBlock, isLatestReceipt, receiptOf, restoreDecision } from './forms';
import StoryGallery from '../ui/StoryGallery.vue';
import WidgetReceipt from './WidgetReceipt.vue'
const WidgetBlock = defineAsyncComponent(() => import('./WidgetBlock.vue'));
import { vLocalRail } from '../genui/primitives/localRail';
import { isQuantity } from '../genui/art-policy/measure';
import Tooltip, { resolveGrade } from '../ui/Tooltip.vue';
import ChapterMark from '../ui/edition/ChapterMark.vue';
import ClosingLeaf from '../ui/edition/ClosingLeaf.vue';
import {speechRanges, voiceParts} from '../ui/edition/storyType';
import '../ui/theme/pages/story-type.css';
import { type SpiritRootSelection } from './spiritRoot';
import { scanProse, parseProse, indexSnapshot } from './tujianScan';
import { publicEntryTip, visibleGrade, displayKind } from '../core/entryPresentation'
import { resolveCategoryForKind } from '../core/worldSchema';
import { registryGrades, findGrade, type TujianRegistry, type TujianEntry } from '../core/tujian';
import { splitProse, createStreamSplitter } from '../ui/prose';
import { ttsReady, speakingId, speakTts, stopTts } from '../core/tts';
import { onBeforeUnmount, onMounted, watch } from 'vue';
import { createChoiceGuard, type ChoiceWriter } from '../ui/choiceWriter';
import { playSound } from '../core/sound';
import { registrationNoticesEnabled } from '../ui/registrationNotices';
import { kindLabel, signedAmount } from '../ui/ledgerView';
import { splitClocks, clockContext } from '../core/storyIndex';
import { reportCells } from './parser';
import { richLine } from '../ui/richText';
import { motionClock, prefersReducedMotion, revealTargetRate, smoothRevealRate, graphemeBoundaries, sliceGraphemes, recordRevealHandoff, registerReveal, unregisterReveal, revealBaseline, REVEAL_FADE_MS, REVEAL_SETTLE_MS, REVEAL_TAIL_GRAPHEMES, streamGlowStyle } from '../ui/streamReveal';

const props = defineProps<{ block: GameBlock; state: GameState; proseTujian?: TujianRegistry; streaming?: boolean; spiritForm?: SpiritRootSelection; choiceActive?: boolean; compatibilityDraft?: boolean; choiceWriter?: ChoiceWriter; assistantIndex?: number; groupBlocks?: readonly GameBlock[]; canRevise?: boolean; deferWrite?: (run: () => void, snapshot: () => unknown) => boolean }>();
// D2：本轮记录/账目行里的协议分隔符 :: 只在展示层换成中文冒号，解析数据与账目原文不动。
const ledgerRowText = (row: string) => row.replace(/\s*::\s*/g, '：');
function readableNotice(raw:string) {
  // v1.3.163：引擎 friendlyError 已给出分类人话与出路，这里原样透传，不再二次吞成
  // 无信息的「这次没能写完。」（真机故障根子：403 分组停用的人话被正则吞掉）。
  // 只有非中文/带 JSON 原文的未知错误才归类兜底，绝不把原始报错甩给玩家。
  const text = String(raw || '').trim()
  if (/^[\u4e00-\u9fff]/.test(text) && !text.includes('{') && text.length <= 220) return text
  if (/GROUP_DISABLED|分组已停用/.test(text)) return '当前预置渠道的密钥分组已被停用。本轮未保存。可点「重新发送」重试，或到设置里切换备用预置 / 自加接口。'
  if (/401|403/.test(text)) return '接口拒绝了请求，请到设置里核对 API Key 与接口地址，或切换备用预置后再发。本轮未保存。'
  if (/429|限流/.test(text)) return '请求太频繁或额度不足，稍等一会儿再点「重新发送」。本轮未保存。'
  if (/超时|网络|连接|fetch/i.test(text)) return '连不上接口，请检查网络后点「重新发送」。本轮未保存。'
  return '这次没能写完，本轮未保存。可点「重新发送」重试，或到设置里切换备用预置。'
}
const singleEntry = computed(() => {
  const b = props.block;
  if (b.type !== 'ledger' || b.mixed || b.rows.length !== 1) return;
  return props.state.ledger?.entries.find(e => e.raw === b.rows[0]);
});
// Keep closed historical inserts in the first, synchronous layout. Merely
// reading an old page does not create sandboxes, observers or WASM work.
// A restored preview cannot know the user's final choice. Don't present a
// newly initialized control as that choice, or mount old iframes on load.
const widgetOpen = ref(false)
const historicalWidget = computed(() => props.state.phase !== 'life' || hasLaterAssistant(props.state,props.assistantIndex))
const ledgerLines = computed(() => props.block.type === 'ledger'
  ? props.block.rows.map(row => reportCells(row)?.join(' · ') ?? row) : []);
const isSpiritRoot = computed(() => props.spiritForm?.root === props.block);
const isSpiritCustom = computed(() => props.spiritForm?.custom === props.block);
const showCustomInput = computed(() => isSpiritRoot.value && props.spiritForm?.usesCustom && !props.spiritForm.custom);
const spiritControlId = useId();
const ttsId = useId();
onBeforeUnmount(() => { if (speakingId.value.startsWith(ttsId + ':')) stopTts(); });

const EMPTY_REG = indexSnapshot({ ladders: {}, entries: {} });
const gradeTable = computed(() => (props.proseTujian ? registryGrades(props.proseTujian) : undefined));
/* 小说级纯净排版：正文整块先智能分段，每段独立渲染；段内词条解析照旧 */
const streamSplitter = createStreamSplitter();
// Stream append doesn't need to re-run typography, ledger and tuple parsing
// over paragraphs that have not changed; the cache is bounded to this block.
function paragraphCopy(p: string, reg: TujianRegistry, tail: boolean) {
  const line = richLine(p);
  let visible = line.text;
  if (tail) {
    visible = visible.replace(/(?<!\*)\*$/, '');
    if ((visible.match(/\*\*/g)?.length ?? 0) % 2) {
      visible = visible.endsWith('**') ? visible.slice(0,-2) : visible + '**';
    }
  }
  if (line.label) visible = '**' + line.label + '**' + visible.slice(line.label.length);
  const parsed = parseProse(visible, reg, mapGrade);
  const prior = !props.streaming && props.assistantIndex !== undefined && props.state.mechanism==='time-loop'
    ? clockContext(props.state.messages[props.assistantIndex],p) : undefined;
  const segs: Array<(typeof parsed)[number] & {moment?: string}> =
    !props.streaming && props.assistantIndex !== undefined && props.state.mechanism==='time-loop'
      ? parsed.flatMap(s=>s.entry||s.grade||s.color ? [s] : splitClocks(s,prior)) : parsed;
  const text = segs.map(s => s.t).join('');
  const ranges = !props.state.chat && line.kind === 'body' ? speechRanges(text) : [];
  return { ...line, text, cells: reportCells(p), speech: ranges.length > 0,
    segs: voiceParts(segs, ranges, seg=>seg.t, (seg,t)=>({...seg,t}),
      seg=>!!(seg.entry || seg.grade || seg.color || seg.moment)) };
}
let priorParagraphs: {raw:string; tail:boolean; output:ReturnType<typeof paragraphCopy>}[] = [];
let priorRegistry: TujianRegistry | undefined;
let priorText: string | undefined;
let priorStreaming: boolean | undefined;
let priorOutput: ReturnType<typeof paragraphCopy>[] = [];
const proseParas = computed(() => {
  const text = (props.block as { text: string }).text || '';
  const reg = props.streaming ? EMPTY_REG : props.proseTujian || EMPTY_REG;
  // 文本没变就原样返回上次结果：block 包装对象每轮渲染都换新（liveBlock /
  // optionalProse），不能因此把已定型段落整块重解析。品级表变化也不再冲掉
  // 流式段落缓存——流式期注册表恒为空，品级段在落定重解析时自然刷新。
  if (text === priorText && reg === priorRegistry && !!props.streaming === priorStreaming) return priorOutput;
  const paras = props.streaming ? streamSplitter(text) : splitProse(readingText(text));
  const prior = props.streaming && reg === priorRegistry ? priorParagraphs : [];
  priorRegistry = reg; priorText = text; priorStreaming = !!props.streaming;
  priorParagraphs = paras.map((raw, i) => {
    const tail = !!props.streaming && i === paras.length - 1;
    const cached = prior[i];
    return cached?.raw === raw && cached.tail === tail ? cached : { raw, tail, output: paragraphCopy(raw, reg, tail) };
  });
  priorOutput = priorParagraphs.map(item => item.output);
  return priorOutput;
});
const tipGrades = gradeTable;

/* —— 流式逐字淡入（呈现层）：整字以 grapheme 为单位出现、0.45s 淡入，
   节奏约 46ms/字、积压自适应追赶、流结束快速收完；全部帧工作跑
   motionClock 单时钟，空闲 20 秒 / hidden / reduced-motion 停帧。
   只对新近尾部（淡入窗口内）建 span，已定型段落走 v-memo 不重排；
   显字进度不进 proseParas，推进帧不触发重解析。 —— */
type Para = ReturnType<typeof paragraphCopy>;
const paraBoundaries = new WeakMap<Para, number[]>();
function boundariesOf(para: Para): number[] {
  let b = paraBoundaries.get(para);
  if (!b) { b = graphemeBoundaries(para.text); paraBoundaries.set(para, b); }
  return b;
}
const paraRanges = computed(() => {
  if (props.block.type !== 'prose') return { ranges: [] as [number, number][], total: 0 };
  let at = 0;
  const ranges = proseParas.value.map(para => {
    const n = boundariesOf(para).length;
    const range: [number, number] = [at, at + n];
    at += n;
    return range;
  });
  return { ranges, total: at };
});
const shownCount = ref(0); // 已显字形簇数（整数，模板读）
const fadeFrom = ref(0); // 此前的字已淡完、合并成普通文本，不再建 span
let shownFloat = 0;
let finishing = false;
let baseline = -1; // 流开始前已在画面上的字数（本组件非流式时记录）
const revealId = Symbol('reveal');
let lastFrameAt = 0;
let lastRevealAt = 0;
let revealHistory: { at: number; shown: number }[] = [];
let bornFloor = 0; // 此数之前的字流开始前已在画面上，视为早已沉实
let revealRateNow = 90; // 缓冲平滑当前速率（字/秒），向水位目标指数平滑
const frameTick = ref(0); // 尾巴流光逐帧时钟（只在尾巴未沉实时推进，触发 live 段重渲染）
let unsubscribeClock: (() => void) | null = null;
const revealing = computed(() => !!props.streaming || finishing || shownCount.value < paraRanges.value.total);

function syncShown() {
  const shown = Math.floor(shownFloat);
  if (shown !== shownCount.value) { shownCount.value = shown; registerReveal(revealId, shown); }
}
/** 第 g 个字形簇显出的时刻（流开始前已在画面上的返回 -Infinity）。 */
function bornAt(g: number): number {
  if (g < bornFloor) return -Infinity;
  let lo = 0, hi = revealHistory.length - 1, ans = -Infinity;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (revealHistory[mid].shown > g) { ans = revealHistory[mid].at; hi = mid - 1; }
    else lo = mid + 1;
  }
  return ans === -Infinity ? performance.now() : ans;
}
function frame(now: number): boolean {
  const dt = Math.min(100, Math.max(0, now - lastFrameAt));
  lastFrameAt = now;
  const total = paraRanges.value.total;
  // 缓冲平滑：到达进缓冲池，显字按水位自适应速率连续累积取字，
  // 速率指数平滑不跳帧，治模型阵发的快一下慢一下。
  const backlog = total - shownFloat;
  revealRateNow = smoothRevealRate(revealRateNow, revealTargetRate(backlog, finishing), dt);
  if (backlog > 0) {
    shownFloat = Math.min(total, shownFloat + revealRateNow * dt / 1000);
    lastRevealAt = now;
    revealHistory.push({ at: now, shown: shownFloat });
    syncShown();
  }
  // 尾巴窗口：只保留最新约 44 字且未满 1.4 秒沉实的字逐字 span，
  // 尾巴外合并回普通文本（零逐帧成本）；流光随年龄渐变回墨色。
  let aged = fadeFrom.value;
  while (aged < shownCount.value && bornAt(aged) <= now - REVEAL_SETTLE_MS) aged++;
  const faded = Math.min(shownCount.value, Math.max(shownCount.value - REVEAL_TAIL_GRAPHEMES, aged));
  if (faded !== fadeFrom.value) fadeFrom.value = faded;
  // 修剪沉实前的历史，bornAt 只需尾巴范围
  while (revealHistory.length > 2 && revealHistory[1].shown <= fadeFrom.value) revealHistory.shift();
  const tailActive = fadeFrom.value < shownCount.value;
  if (tailActive || backlog > 0) frameTick.value = now;
  const busy = shownFloat < total || tailActive;
  if (!busy && !props.streaming) { finishing = false; unregisterReveal(revealId); unsubscribeClock?.(); unsubscribeClock = null; }
  return busy || !!props.streaming;
}
function ensureClock() {
  if (prefersReducedMotion()) return;
  if (!unsubscribeClock) { lastFrameAt = performance.now(); unsubscribeClock = motionClock.subscribe(frame); }
  else motionClock.wake();
}
function snapShown(to: number) {
  shownFloat = to;
  shownCount.value = to;
  fadeFrom.value = to;
  revealHistory = [];
  bornFloor = to;
}
watch([() => !!props.streaming, () => paraRanges.value.total], ([streaming, total], prev) => {
  if (props.block.type !== 'prose') return;
  const wasStreaming = prev?.[0] ?? false;
  if (prefersReducedMotion()) { snapShown(total); finishing = false; return; }
  if (streaming && !wasStreaming) {
    // 流开始：已在画面上的字不重播；首块还短时从零逐字淡入；
    // 尾行提交换组件时接住旧组件的积压，接着往下显不一把全显
    finishing = false;
    const handed = revealBaseline(revealId);
    snapShown(handed >= 0 ? Math.min(handed, total)
      : baseline >= 0 ? Math.min(baseline, total)
      : total <= 24 ? 0 : total);
    lastRevealAt = performance.now();
    revealRateNow = 90;
    registerReveal(revealId, shownCount.value);
    ensureClock();
  } else if (streaming) {
    if (total < shownFloat) snapShown(total); // 文本被替换/回滚：直接对齐，不倒播
    ensureClock(); // 新字到达 = 有动静，刷新单时钟空闲计时
  } else if (wasStreaming) {
    finishing = shownFloat < total; // 流结束：剩余字快速收完，不让玩家等动画
    if (finishing || performance.now() - lastRevealAt <= REVEAL_FADE_MS) ensureClock();
  } else if (!finishing) {
    if (shownFloat < total) snapShown(total); // 非流式挂载（历史回放等）：整块直接显示
    baseline = total;
  }
}, { immediate: true });
onBeforeUnmount(() => {
  if (props.block.type === 'prose' && (props.streaming || finishing)) {
    recordRevealHandoff(shownCount.value);
  }
  unregisterReveal(revealId);
  unsubscribeClock?.(); unsubscribeClock = null;
});

/** 段落与显字进度的关系：hidden 还没轮到 / settled 已定型 / live 尾部淡入中。
    v-memo 只让 live 段随帧重渲染，settled 段依赖恒定、不重排。 */
function paraState(pi: number): 'hidden' | 'settled' | 'live' {
  if (!revealing.value) return 'settled';
  const range = paraRanges.value.ranges[pi];
  if (!range) return 'settled';
  if (range[0] >= shownCount.value && range[1] > range[0]) return 'hidden';
  if (range[1] <= fadeFrom.value) return 'settled';
  return 'live';
}
type TailItem = { key: string; t: string; bold?: boolean; color?: string; grade?: string; entry?: Para['segs'][number]['entry']; fade: boolean; style?: Record<string,string> };
const segBoundaries = new WeakMap<object, number[]>();
/** 尾部段落的渲染项：淡入窗口前的字合并成整段文本，窗口内逐字形簇 span。 */
function tailItems(para: Para, pi: number): TailItem[] {
  const [start] = paraRanges.value.ranges[pi] ?? [0, 0];
  const shownInPara = Math.max(0, Math.min(shownCount.value - start, boundariesOf(para).length));
  const fadeInPara = Math.max(0, Math.min(fadeFrom.value - start, shownInPara));
  const now = frameTick.value || performance.now(); // 读 frameTick：尾巴流光逐帧重算
  const items: TailItem[] = [];
  let at = 0; // 当前 seg 在段内的字形簇偏移
  for (const seg of para.segs) {
    let bounds = segBoundaries.get(seg);
    if (!bounds) { bounds = graphemeBoundaries(seg.t); segBoundaries.set(seg, bounds); }
    const segEnd = at + bounds.length;
    const visibleEnd = Math.min(segEnd, shownInPara);
    if (visibleEnd > at) {
      const plainEnd = Math.min(visibleEnd, fadeInPara);
      if (plainEnd > at) {
        items.push({ key: `p${at}`, t: sliceGraphemes(seg.t, bounds, 0, plainEnd - at), bold: seg.bold, color: seg.color, grade: seg.grade, entry: seg.entry, fade: false });
      }
      for (let g = Math.max(at, fadeInPara); g < visibleEnd; g++) {
        items.push({ key: `g${g}`, t: sliceGraphemes(seg.t, bounds, g - at, g - at + 1), bold: seg.bold, color: seg.color, grade: seg.grade, entry: seg.entry, fade: true, style: streamGlowStyle(now - bornAt(start + g), start + g - fadeFrom.value, now) });
      }
    }
    at = segEnd;
    if (at >= shownInPara) break;
  }
  return items;
}
/* —— 图鉴详情卡（[卡片] 块）：按注册表实时解析；未收录给体面空态 —— */
const card = computed(() => {
  if (props.block.type !== 'card') return null;
  const reg = props.state.tujian || EMPTY_REG;
  const want = (props.block as { name: string }).name || '';
  const wN = want.replace(/\s+/g, '');
  const key = Object.keys(reg.entries).find(k => k === want || k.trim() === want || k.replace(/\s+/g, '') === wN);
  const e = key ? reg.entries[key] : null;
  if (!e) return { miss: want };
  const color = findGrade(reg, resolveCategoryForKind(reg, e.kind), e.grade)?.color || '';
  return { entry: e, color, segs: parseProse(e.desc || '', reg, mapGrade) };
});
/* 标记里的品级写法 → 档位颜色（详情卡内高亮用） */
function gradeColor(g: string): string {
  const reg = props.state.tujian;
  if (!reg) return '';
  for (const c of Object.keys(reg.ladders)) { const hit = reg.ladders[c].find(x => x.name === g); if (hit) return hit.color; }
  return '';
}
/* 详情卡属性值 → 文字：文字原样，层数/刻度拼「当前 / 上限」 */
function statText(v: unknown): string {
  if (v == null) return '';
  if (typeof v === 'string' || typeof v === 'number') return String(v);
  if (Array.isArray(v)) return v.join('、');
  const o = v as Record<string, unknown>;
  if (o.level != null) return String(o.level) + (o.max != null ? ' / ' + o.max : '');
  if (o.value != null) return String(o.value) + (o.max != null ? ' / ' + o.max : '');
  return JSON.stringify(v);
}
/* 标记里的品级写法 → 规范化写法：resolveGrade 认得就原样放行；
   认不出再查注册表档位名兜底（如旧写法按 label 命中），仍不行返回 null 当纯文本。 */
function mapGrade(g: string): string | null {
  if (resolveGrade(g, gradeTable.value as never)) return g;
  const tiers = gradeTable.value?.tiers as { key?: unknown; label?: unknown }[] | undefined;
  if (Array.isArray(tiers) && tiers.some(t => t && (t.key === g || t.label === g))) return g;
  return null;
}

const emit = defineEmits<{
  (e: 'send', text: string, block?: GameBlock): void;
  (e: 'clock', time: string): void;
  (e: 'quote', text: string): void;
  (e: 'compatibility-draft', option: number): void;
  (e: 'choice', text: string, submission: ChoiceSubmission, block?: GameBlock): void;
  // [定] finalize emit 已删（U05-FAST 迁移，图纸 §8.1）：App.vue 从无消费者，
  // 旧块只作只读历史呈现，不再发出任何可执行事件。
  (e: 'revise', text: string, block: GameBlock): void;
}>();

/* —— 交互组件生命周期：提交过的块折叠成一行决定，回执从主持消息里读（回放同样生效） —— */
const editingDecision = ref(false);
const interactiveSlot = computed(() => isInteractiveBlock(props.block) && props.groupBlocks
  ? interactiveOrdinal(props.groupBlocks, props.block) : -1);
const receipt = computed(() => receiptOf(props.state, props.assistantIndex, interactiveSlot.value));
const decided = computed(() => {
  if (!isInteractiveBlock(props.block) || editingDecision.value) return false;
  // 人物关系 / 任务是信息卡，不是要作答的组件，不参与折叠。
  if (props.block.type === 'form' && (props.block.kind === 'relations' || props.block.kind === 'quests')) return false;
  if (receipt.value) return true;
  if ((props.block as { done?: boolean }).done) return true;
  // 旧档没有回执：只要后面已经有主持正文，就当它已经翻篇（不再占着可交互的位置）。
  return hasLaterAssistant(props.state, props.assistantIndex);
});
const decisionText = computed(() => {
  const raw = receipt.value?.sent || (props.block as { sent?: string | null }).sent || collectForm(props.block) || '';
  return raw ? decisionSummary(raw) : '已跳过';
});
const decisionRevised = computed(() => !!receipt.value?.revised);
const canEditDecision = computed(() => {
  if (!props.canRevise || !decided.value || !receipt.value) return false;
  if (props.state.phase !== 'life') return false;
  // 创角轮（组里有 finalize）是一次性定命，不开放改上一轮；改的是人生里的决定。
  if (props.groupBlocks?.some(item => item.type === 'form' && item.kind === 'finalize')) return false;
  if (props.block.type === 'form' && ['finalize', 'actionbtn', 'relations', 'quests'].includes(props.block.kind)) return false;
  return isLatestReceipt(props.state, props.assistantIndex, interactiveSlot.value);
});
const locked = computed(() => !!(props.block as { done?: boolean }).done && !editingDecision.value);
function startDecisionEdit() {
  if (!canEditDecision.value) return;
  restoreDecision(props.block, receipt.value?.sent || (props.block as { sent?: string | null }).sent || '');
  editingDecision.value = true;
  if (props.block.type === 'choices' && props.block.freeText) writeChoice();
}
function cancelDecisionEdit() { editingDecision.value = false; }


/* —— 五维雷达图（终局）：共用 StatRadar（A05 抽取） —— */

/* —— 选项卡交互 —— */
const CN_NUM = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];
const writeButton = ref<HTMLButtonElement>();
const recoveredOptions = computed(() => legacyDraftOptions(props.block));
const plannedChoices = computed(() => props.block.type === 'choices' ? planChoices(props.block.items) : []);
const openItem = computed(() => props.block.type === 'choices' ? props.block.items.find(item => item.opens) : undefined);
const choiceLocked = computed(() => locked.value || (!editingDecision.value && props.state.phase === 'life' && !props.choiceActive));
// 允许原有的留空推进，但「继续剧情」本身不是发送授权。确认只属于当前这张卡。
const advanceIntent = shallowRef<GameBlock>();
const choiceReady = computed(() => props.block.type === 'choices' && (!!props.block.picked.length || !!props.block.freeText.trim()));
const writing = computed(() => props.choiceWriter?.active.value?.block === props.block);
function writeChoice(restore = false) {
  const b = props.block;
  const edit = editingDecision.value || (restore && canEditDecision.value);
  if (b.type !== 'choices' || (!edit && (choiceLocked.value || decided.value))) return;
  const opened = props.choiceWriter?.open({
    block:b, index:props.assistantIndex ?? -1, ordinal:interactiveSlot.value, editing:edit,
    trigger:writeButton.value ?? null, submit:() => commitChoices(),
    cancel:() => {
      if (!editingDecision.value) return;
      restoreDecision(b, receipt.value?.sent || b.sent || '');
      cancelDecisionEdit();
    },
  }, restore);
  if (opened) { advanceIntent.value = undefined; if (edit) editingDecision.value = true; }
}
if (props.choiceWriter) {
  onMounted(() => writeChoice(true));
  watch(() => props.block, () => writeChoice(true), { flush:'post' });
}
onBeforeUnmount(() => { if (writing.value) props.choiceWriter?.close('detach'); });
function cancelChoice(event: Event) {
  if (event instanceof KeyboardEvent && (event.isComposing || event.keyCode === 229)) return;
  const b = props.block;
  if (b.type !== 'choices' || choiceLocked.value || (!editingDecision.value && !b.picked.length && !advanceIntent.value && !writing.value)) return;
  const group = (event.target as Element).closest('.choice-list');
  const back = group?.querySelector<HTMLButtonElement>('.choice.on');
  advanceIntent.value = undefined;
  if (editingDecision.value) {
    if (writing.value) props.choiceWriter?.close('discard');
    restoreDecision(b, receipt.value?.sent || b.sent || '');
    cancelDecisionEdit();
    nextTick(() => group?.querySelector<HTMLButtonElement>('.decision-edit')?.focus({ preventScroll: true }));
  } else {
    b.picked = [];
    if (writing.value) props.choiceWriter?.close();
    nextTick(() => (back ?? group?.querySelector<HTMLButtonElement>('.choice-go'))?.focus({ preventScroll: true }));
  }
}

const choiceGuard = createChoiceGuard();
function guardChoiceKey(e: KeyboardEvent) {
  if (e.target instanceof HTMLButtonElement && (e.repeat || e.isComposing || e.keyCode === 229)) e.preventDefault();
}
// D2：表单选项原文可能是“名字 :: 描述”，展示拆开、分隔符不露；提交值仍用原文。
function optLabel(opt: string): string { const at = opt.indexOf('::'); return (at >= 0 ? opt.slice(0, at) : opt).trim() || opt; }
function optDetail(opt: string): string { const at = opt.indexOf('::'); return at >= 0 ? opt.slice(at + 2).trim() : ''; }
function toggleChoice(i: number) {
  const b = props.block as Extract<GameBlock, { type: 'choices' }>;
  if (choiceLocked.value) return;
  advanceIntent.value = undefined;
  const at = b.picked.indexOf(i);
  if (at >= 0) b.picked.splice(at, 1);
  else { b.picked.push(i); playSound('select'); }
}
// Wait before marking done or writing a receipt. A recycled, changed or closed
// editor must never commit the previous block after its module arrives.
let mounted = true;
onBeforeUnmount(() => { mounted = false; });
function deferCommit(b: GameBlock, commit: () => void) {
  return props.deferWrite?.(commit, () => [mounted, b === props.block, b, writing.value, editingDecision.value, advanceIntent.value === b]);
}
function commitChoices(event?: MouseEvent, confirmEmpty = false) {
  const b = props.block as Extract<GameBlock, { type: 'choices' }>;
  if (choiceLocked.value) return;
  if (confirmEmpty && (choiceReady.value || advanceIntent.value !== b)) return;
  if (!choiceReady.value && !confirmEmpty) {
    if (!event) return;
    advanceIntent.value = b;
    // 不让空推进的确认键落在第一次点击的热区内，也不让键盘长按自动确认。
    const foot = (event.currentTarget as Element).parentElement;
    nextTick(() => foot?.querySelector<HTMLButtonElement>('.choice-cancel')?.focus({ preventScroll: true }));
    return;
  }
  if (deferCommit(b, () => commitChoices(event, confirmEmpty))) return;
  advanceIntent.value = undefined;
  const on = b.picked.map(i => b.items[i]?.title).filter(Boolean);
  const v = b.freeText.trim();
  const title = openItem.value?.title || '自由输入';
  const text = [on.join('；'), v && `【输入】${title}：${v}`].filter(Boolean).join('\n')
    || `【输入】${title}：（留空，由你酌情安排）`;
  if (writing.value) props.choiceWriter?.close('discard');
  b.done = true; b.sent = text;
  // 回执由 App 统一写入主持消息并立即存盘（这里只改运行时的 done/sent）。
  const revising = editingDecision.value;
  editingDecision.value = false;
  if (props.state.phase !== 'life') { emit('send', text, b); return; }
  const selected = b.picked.flatMap(index => {
    const item = b.items[index];
    return item && !item.opens ? [{ title: item.title, detail: item.detail }] : [];
  });
  if (revising) { emit('revise', text, b); return; }
  emit('choice', text, { selected, freeText: v, advanceOnly: !selected.length && !v }, b);
}

/* —— 表单块交互（作答写进 payload，收集逻辑在 forms.ts，对齐 v59 _collect） —— */
type FormBlockT = Extract<GameBlock, { type: 'form' }>;
const fb = computed(() => props.block as FormBlockT);

function submitForm(text: string) {
  const b = fb.value;
  if (locked.value || deferCommit(b, () => submitForm(text))) return;
  b.done = true;
  b.sent = text;
  // 回执由 App 统一写入主持消息并立即存盘（这里只改运行时的 done/sent）。
  const revising = editingDecision.value;
  editingDecision.value = false;
  if (revising) emit('revise', text, b);
  else emit('send', text, b);
}
/* —— 状态变更提议：采纳 / 驳回同样写回执，消散后只留一行决定 —— */
function submitProposal(verdict: 'accept' | 'reject') {
  const b = props.block as Extract<GameBlock, { type: 'proposal' }>;
  if (locked.value || deferCommit(b, () => submitProposal(verdict))) return;
  const text = verdict === 'accept' ? `【采纳】${b.text}` : `【驳回】${b.text}（未采纳）`;
  b.done = true;
  (b as { sent?: string | null }).sent = text;
  const revising = editingDecision.value;
  editingDecision.value = false;
  if (revising) emit('revise', text, b);
  else emit('send', text, b);
}
function submitInput() {
  const b = fb.value;
  if (locked.value || isSpiritCustom.value) return;
  const v = (b.payload.val || '').trim();
  submitForm(v ? `【输入】${b.title}：${v}` : `【输入】${b.title}：（留空，由你酌情安排）`);
}
function toggleMchoice(opt: string) {
  const b = fb.value;
  if (locked.value) return;
  const picked: string[] = b.payload.picked || (b.payload.picked = []);
  const at = picked.indexOf(opt);
  if (at >= 0) picked.splice(at, 1);
  else { picked.push(opt); playSound('select'); }
}
// 拆分已有章号与题名，不改原文；无编号的旧题头保持整行。
function chapterParts(title: string) {
  const match = /^(第 [1-9]\d* 章) · (.+)$/.exec(title);
  return { folio: match?.[1], title: match?.[2] ?? title };
}
function pickItem(it: { name: string; qty: number }) {
  const b = fb.value;
  if (locked.value) return;
  b.payload.picked = it;
}
function pickStage(opt: string) {
  const b = fb.value;
  if (locked.value) return;
  const step = b.payload.step || 0;
  const answers: (string | null)[] = b.payload.answers || (b.payload.answers = []);
  if (answers[step] === opt) return;
  answers[step] = opt;
  playSound('select');
}
function stageNext() {
  const b = fb.value;
  if (locked.value) return;
  const step = b.payload.step || 0;
  const answers: (string | null)[] = b.payload.answers || (b.payload.answers = []);
  if (!answers[step]) return;
  if (step < b.payload.steps.length - 1) { b.payload.step = step + 1; return; }
  const parts = b.payload.steps.map((st: { q: string }, i: number) => `${st.q}→${answers[i]}`);
  submitForm(`【抉择】${b.title}：${parts.join('；')}`);
}
function stageBack() {
  const b = fb.value;
  if (locked.value) return;
  const step = b.payload.step || 0;
  if (step > 0) b.payload.step = step - 1;
}


// 滑块/抉择等需要默认字段，渲染前补齐（幂等）
{
  const b = props.block;
  if (b.type === 'form') {
    if (b.kind === 'mchoice' && !b.payload.picked) b.payload.picked = [];
    if (b.kind === 'staged') {
      if (!b.payload.step) b.payload.step = 0;
      if (!b.payload.answers) b.payload.answers = b.payload.steps.map(() => null);
    }
  }
}
</script>

<template>
  <!-- 幕头 -->
  <h2 v-if="block.type === 'chapter'" class="chapter block">
    <ChapterMark v-if="!state.chat" v-bind="chapterParts(block.title)"/>
    <span v-else>{{ block.title }}</span>
  </h2>

  <!-- 思考：雷总令完全不显示，解析保留、渲染整体移除，主持推演只在后台 -->

  <!-- 正文（非流式时按图鉴注册词条切段，命中段包气泡） -->
  <div v-else-if="block.type === 'prose'" class="prose block" :class="{writing: streaming}"><template v-if="proseParas"><template v-for="(para, pi) in proseParas" :key="pi" v-memo="[para, paraState(pi), paraState(pi) === 'live' ? shownCount : 0, paraState(pi) === 'live' ? fadeFrom : 0, ttsReady, speakingId, streaming ? null : tipGrades]"><template v-if="paraState(pi) !== 'hidden'"><div v-if="para.cells" class="report-line">
      <span v-for="(cell, index) in para.cells" :key="index">{{ cell }}</span>
    </div><hr v-else-if="/^[-*_—]{3,}$/.test(para.text.trim())" class="prose-rule" aria-hidden="true" /><p v-else class="prose-para" :class="['rich-'+para.kind,{'is-speech':para.speech}]" :data-marker="para.marker" :role="para.kind==='heading'?'heading':undefined" :aria-level="para.kind==='heading'?3:undefined"><template v-if="paraState(pi) === 'live'"><template v-for="item in tailItems(para, pi)" :key="item.key"><Tooltip v-if="item.entry" :content="publicEntryTip(item.entry,state)" :grades="tipGrades"><strong v-if="item.bold" :class="{'stream-fade': item.fade}" :style="item.color ? { ...item.style, color: item.color } : item.style">{{ item.t }}</strong><span v-else :class="{'stream-fade': item.fade}" :style="item.color ? { ...item.style, color: item.color } : item.style">{{ item.t }}</span></Tooltip><Tooltip v-else-if="item.grade" :content="{ name: item.t, grade: item.grade }" :grades="tipGrades"><strong v-if="item.bold" :class="{'stream-fade': item.fade}" :style="item.color ? { ...item.style, color: item.color } : item.style">{{ item.t }}</strong><span v-else :class="{'stream-fade': item.fade}" :style="item.color ? { ...item.style, color: item.color } : item.style">{{ item.t }}</span></Tooltip><span v-else-if="item.color" :class="{'stream-fade': item.fade}" :style="{ ...item.style, color: item.color }">{{ item.t }}</span><strong v-else-if="item.bold" :class="{'stream-fade': item.fade}" :style="item.color ? { ...item.style, color: item.color } : item.style">{{ item.t }}</strong><span v-else :class="{'stream-fade': item.fade}" :style="item.color ? { ...item.style, color: item.color } : item.style">{{ item.t }}</span></template></template><template v-else><template v-for="(seg, i) in para.segs" :key="i"><Tooltip v-if="seg.entry" :content="publicEntryTip(seg.entry,state)" :grades="tipGrades"><strong v-if="seg.bold">{{ seg.t }}</strong><template v-else>{{ seg.t }}</template></Tooltip><Tooltip v-else-if="seg.grade" :content="{ name: seg.t, grade: seg.grade }" :grades="tipGrades"><strong v-if="seg.bold">{{ seg.t }}</strong><template v-else>{{ seg.t }}</template></Tooltip><button v-else-if="seg.moment" type="button" class="ed-clock-link" :aria-label="'核对时刻 '+seg.moment" @click.stop="emit('clock',seg.moment)">{{seg.t}}</button><span v-else-if="seg.color" :style="{ color: seg.color }">{{ seg.t }}</span><strong v-else-if="seg.bold" :class="{'spoken-words':seg.spoken}">{{ seg.t }}</strong><span v-else-if="seg.spoken" class="spoken-words">{{ seg.t }}</span><template v-else>{{ seg.t }}</template></template></template><button v-if="ttsReady && paraState(pi) === 'settled'" type="button" class="tts-button" :class="{ 'is-speaking': speakingId === ttsId + ':' + pi }" :aria-label="speakingId === ttsId + ':' + pi ? '停止朗读' : '朗读本段'" :data-peek-label="speakingId === ttsId + ':' + pi ? '停止' : '朗读'" @click="speakTts(ttsId + ':' + pi, para.text)"><svg v-if="speakingId === ttsId + ':' + pi" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2.5"/></svg><svg v-else viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.8 5.2a9.5 9.5 0 0 1 0 13.6"/></svg></button></p></template></template></template><template v-else>{{ block.text }}</template></div>

  <!-- 图鉴详情卡（[卡片] 块）：按注册表实时解析，未收录给体面空态 -->
  <div v-else-if="block.type === 'card'" class="tj-card block story-record">
    <template v-if="card && card.entry">
      <div class="tj-card-head">
        <span v-if="visibleGrade(card.entry, state)" class="tj-card-grade" :style="card.color ? { '--gc': card.color } : null">{{ card.entry.grade }}</span>
        <span class="tj-card-name">{{ card.entry.name }}</span>
        <span class="tj-card-kind">{{ displayKind(card.entry.kind, state) }}</span>
      </div>
      <p class="tj-card-desc"><template v-for="(seg, i) in card.segs" :key="i"><Tooltip v-if="seg.entry" :content="publicEntryTip(seg.entry,state)" :grades="tipGrades"><strong v-if="seg.bold">{{ seg.t }}</strong><template v-else>{{ seg.t }}</template></Tooltip><span v-else-if="seg.grade" class="tj-card-hl" :style="gradeColor(seg.grade) ? { color: gradeColor(seg.grade) } : null">{{ seg.t }}</span><span v-else-if="seg.color" :style="{ color: seg.color }">{{ seg.t }}</span><strong v-else-if="seg.bold">{{ seg.t }}</strong><template v-else>{{ seg.t }}</template></template></p>
      <div v-if="card.entry.tags && card.entry.tags.length" class="tj-card-tags"><span v-for="tg in card.entry.tags" :key="tg" class="tj-card-tag">{{ tg }}</span></div>
      <div v-if="card.entry.stats && card.entry.stats.length" class="tj-card-stats"><div v-for="(s, i) in card.entry.stats" :key="i" class="tj-card-stat"><span class="tj-card-k">{{ s[0] }}</span><span class="tj-card-v">{{ statText(s[1]) }}</span></div></div>
      <div v-if="card.entry.quote" class="tj-card-quote">{{ card.entry.quote }}</div>
      <div v-if="card.entry.note" class="tj-card-note">{{ card.entry.note }}</div>
    </template>
    <div v-else class="tj-card-miss">{{ card?.miss }}</div>
  </div>

  <StoryGallery v-else-if="block.type === 'gallery'" :names="block.names" :registry="state.tujian" />

  <!-- 状态结算 -->
  <div v-else-if="block.type === 'state'" class="state-note block">{{ block.text }}</div>
  <template v-else-if="block.type === 'registration'">
    <details v-if="registrationNoticesEnabled" class="ed-ledger block">
      <summary>人物有了变化</summary>
      <p v-for="(detail,i) in [...block.character, ...block.cultivation]" :key="i">{{ detail }}</p>
    </details>
  </template>

  <div v-else-if="block.type === 'ledger' && singleEntry" class="account-single block">
    <span>{{ kindLabel(singleEntry.kind) }}</span><span>{{ ledgerRowText(singleEntry.desc) }}</span>
    <strong>{{ signedAmount(singleEntry) }} {{ singleEntry.currency }}</strong>
  </div>
  <!-- 账目折叠组 -->
  <div v-else-if="block.type === 'ledger'" class="ledger-acc block" :class="{ open: block.open }">
    <button type="button" class="ledger-acc-head" :aria-expanded="!!block.open" @click="block.open = !block.open">
      <span class="ledger-acc-count">账目 · {{ block.rows.length }} 条</span>
      <span class="chev">▾</span>
    </button>
    <div class="ledger-acc-body">
      <div v-for="(row, i) in ledgerLines" :key="i" class="ledger-row">{{ ledgerRowText(row) }}</div>
    </div>
  </div>

  <!-- 错误 -->
  <div v-else-if="block.type === 'error'" class="error-note block">{{ readableNotice(block.text) }}</div>

  <!-- 终局 -->
  <ClosingLeaf v-else-if="block.type === 'ending'" :state="state" :title="block.title" :verdict="block.verdict"
    @restart="$emit('send', '【重新开始】')"/>

  <!-- 状态变更提议卡 -->
  <div v-else-if="block.type === 'proposal'" class="proposal block" :class="{ 'form-done': block.done, decided }">
    <div v-if="decided" class="decision-line">
      <span class="decision-mark" aria-hidden="true">✓</span>
      <span class="decision-text">{{ decisionText }}</span>
      <span v-if="decisionRevised" class="decision-revised">已修改</span>
      <button v-if="canEditDecision" type="button" class="decision-edit" @click="startDecisionEdit">修改</button>
    </div>
    <div v-if="editingDecision" class="decision-editing">
      <span>改完点「采纳 / 驳回」，会作为新的决定继续。</span>
      <button type="button" class="decision-cancel" @click="cancelDecisionEdit">取消</button>
    </div>
    <template v-if="!decided">
      <div class="proposal-title">状态变更提议</div>
      <div class="proposal-list">
        <div v-for="(item, i) in block.text.split('·').map(x => x.trim()).filter(Boolean)" :key="i" class="proposal-item">{{ item }}</div>
      </div>
      <div v-if="block.note" class="proposal-note">{{ block.note }}</div>
      <div class="proposal-actions">
        <button type="button" class="u-btn u-btn-primary" :disabled="locked" @click="submitProposal('accept')"><span>采纳</span></button>
        <button type="button" class="u-btn u-btn-secondary" :disabled="locked" @click="submitProposal('reject')"><span>驳回</span></button>
      </div>
    </template>
  </div>

  <!-- 选项卡（统一极简多选单 + 自定义补充栏） -->
  <div v-if="block.type === 'choices'" class="zz-choices block" :class="{ 'is-decided': decided, 'is-ready': choiceReady }">
    <div v-if="decided" class="decision-line">
      <span class="decision-mark" aria-hidden="true">✓</span>
      <span class="decision-text">{{ decisionText }}</span>
      <span v-if="decisionRevised" class="decision-revised">已修改</span>
      <button v-if="canEditDecision" type="button" class="decision-edit" @click="startDecisionEdit">修改</button>
    </div>
    <template v-else>
      <div v-if="editingDecision" class="decision-editing">
        <span>修改本轮决定</span>
        <button type="button" class="decision-cancel" @click="cancelDecisionEdit">取消</button>
      </div>
      <div class="zz-choices-head">
        <span>行动抉择</span>
        <span class="zz-choices-meta" :class="{ 'has-pick': block.picked.length }">{{ block.picked.length ? '已选 ' + block.picked.length + ' 项' : '可多选 · 可补充' }}</span>
      </div>
      <div class="zz-choices-rows" role="group" aria-label="行动选项">
        <button
          v-for="opt in plannedChoices"
          :key="opt.sourceIndex"
          type="button"
          class="zz-choice-row"
          :class="{ 'is-on': block.picked.includes(opt.sourceIndex) }"
          :aria-pressed="block.picked.includes(opt.sourceIndex)"
          :disabled="choiceLocked"
          @click="toggleChoice(opt.sourceIndex)"
        >
          <span class="zz-choice-box" aria-hidden="true">
            <svg v-if="block.picked.includes(opt.sourceIndex)" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12l5 5 10-10"/></svg>
          </span>
          <span class="zz-choice-body">
            <span class="zz-choice-top">
              <span class="zz-choice-title">{{ opt.title }}</span>
              <span v-if="opt.tag" class="zz-choice-tag">{{ opt.tag }}</span>
            </span>
            <span v-if="opt.detail" class="zz-choice-desc">{{ opt.detail }}</span>
          </span>
        </button>
      </div>
      <div class="zz-choice-bar">
        <input
          v-model="block.freeText"
          type="text"
          class="zz-choice-input"
          placeholder="补充说明，或直接输入其他打算…"
          :aria-label="openItem?.title || '补充说明'"
          :disabled="choiceLocked"
          @keydown.enter.prevent="!choiceLocked && choiceReady && commitChoices($event as unknown as MouseEvent)"
        />
        <button
          v-if="!choiceLocked && (block.picked.length || block.freeText.trim())"
          type="button"
          class="zz-choice-clear"
          @click="cancelChoice"
        >清空</button>
        <button
          type="button"
          class="zz-choice-send"
          :disabled="choiceLocked || !choiceReady"
          @click="commitChoices($event)"
        >{{ block.picked.length ? '发送 · ' + block.picked.length : '发送' }}</button>
      </div>
    </template>
  </div>
  <!-- 动态表格 -->
  <div v-else-if="block.type === 'dtable'" class="dtable block composition-rail" data-rail-kind="comparison">
    <div v-local-rail="{ hideFocus: false }" class="legacy-table-scroll" :class="{ 'g-comparison-tall': block.rows.length >= 16 }" role="region" :aria-label="block.head.join('、') || '数据表格'">
      <table>
        <thead v-if="block.head.length"><tr><th v-for="(h, i) in block.head" :key="i" scope="col">{{ h }}</th></tr></thead>
        <tbody><tr v-for="(r, ri) in block.rows" :key="ri"><td v-for="(c, ci) in r" :key="ci" :data-number="isQuantity(c) ? '' : undefined">{{ c }}</td></tr></tbody>
      </table>
    </div>
  </div>

  <!-- Preserve explicit option values and action text even on unsupported legacy forms. -->
  <div v-else-if="block.type === 'form' && !['inventory','relations','quests'].includes(block.kind)" class="legacy-form prose block">
    <p v-if="block.title">{{ block.title }}</p>
    <div v-for="(item, i) in recoveredOptions" :key="i" class="compat-option">
      <button v-if="compatibilityDraft && item.draft" type="button" class="u-btn u-btn-secondary compat-draft" @click="emit('compatibility-draft', i)">{{ item.label }}</button>
      <span v-else>{{ item.label }}</span><span v-if="item.detail"> —— {{ item.detail }}</span>
    </div>
    <small v-if="compatibilityDraft && recoveredOptions.some(item => item.draft)">点选填入输入栏，发送前可编辑。</small>
  </div>
  <div
    v-else-if="block.type === 'form'" v-show="!isSpiritCustom || spiritForm?.usesCustom"
    class="form-block block" :class="{ 'form-done': block.done, decided, 'story-record': block.kind === 'inventory' || block.kind === 'quests' }"
  >
    <div v-if="decided" class="decision-line">
      <span class="decision-mark" aria-hidden="true">✓</span>
      <span class="decision-text">{{ decisionText }}</span>
      <span v-if="decisionRevised" class="decision-revised">已修改</span>
      <button v-if="canEditDecision" type="button" class="decision-edit" @click="startDecisionEdit">修改</button>
    </div>
    <div v-if="editingDecision" class="decision-editing">
      <span>改完点确认，会作为新的决定继续。</span>
      <button type="button" class="decision-cancel" @click="cancelDecisionEdit">取消</button>
    </div>
    <template v-if="!decided">
    <template v-if="block.kind === 'mchoice'">
      <div class="form-title">{{ block.payload.title }}</div>
      <div class="form-opts" v-selection-glide="'multi'" role="group" :aria-label="block.payload.title || '多选'">
        <label v-for="opt in block.payload.options" :key="opt" class="u-option">
          <input type="checkbox" :checked="(block.payload.picked || []).includes(opt)" :disabled="locked" @change="toggleMchoice(opt)" />
          <span>{{ optLabel(opt) }}<small v-if="optDetail(opt)" class="opt-detail">{{ optDetail(opt) }}</small></span>
        </label>
      </div>
      <button type="button" class="form-submit" :disabled="locked || !(block.payload.picked || []).length"
        @click="submitForm(`【多选】${block.title}：${(block.payload.picked || []).join('、')}`)"><span>确认选择</span></button>
    </template>

    <template v-else-if="block.kind === 'schoice'">
      <div v-if="!isSpiritRoot" class="form-title">{{ block.payload.title }}</div>
      <div class="form-opts" v-selection-glide :class="{ 'spirit-root-options': isSpiritRoot }"
        role="radiogroup" :aria-label="isSpiritRoot ? '灵根' : block.payload.title || '单选'">
        <label v-for="opt in block.payload.options" :key="opt" class="u-option" :class="{ selected: block.payload.picked === opt }">
          <input type="radio" :name="spiritControlId" :value="opt" :disabled="locked" :checked="block.payload.picked === opt" @change="block.payload.picked = opt" />
          <span>{{ optLabel(opt) }}<small v-if="optDetail(opt)" class="opt-detail">{{ optDetail(opt) }}</small></span>
        </label>
      </div>
      <button type="button" class="form-submit" :disabled="locked || !block.payload.picked"
        @click="submitForm(`【单选】${block.title}：${block.payload.picked}`)"><span>确认</span></button>
    </template>

    <template v-else-if="block.kind === 'dropdown'">
      <div v-if="!isSpiritRoot" class="form-title">{{ block.payload.title }}</div>
      <select v-model="block.payload.val" class="form-select" :disabled="locked" :aria-label="block.payload.title">
        <option value="" disabled>请选择</option>
        <option v-for="opt in block.payload.options" :key="opt" :value="opt">{{ optLabel(opt) }}{{ optDetail(opt) ? ' · ' + optDetail(opt) : '' }}</option>
      </select>
      <button type="button" class="form-submit" :disabled="locked || !block.payload.val"
        @click="submitForm(`【下拉】${block.title}：${block.payload.val}`)"><span>确认</span></button>
    </template>

    <template v-else-if="block.kind === 'inputline'">
      <div class="form-title">{{ block.payload.title }}</div>
      <input v-model="block.payload.val" type="text" class="form-input"
        :placeholder="block.payload.ph || ''" :disabled="locked"
        :aria-label="isSpiritCustom ? '自定义灵根名称' : undefined"
        :aria-invalid="isSpiritCustom ? !spiritForm?.label : undefined" @keydown.enter.prevent="submitInput" />
      <button type="button" class="form-submit" :disabled="locked" @click="submitInput"><span>发送</span></button>
      <p v-if="isSpiritCustom && !spiritForm?.label" class="spirit-form-hint">填写自定义灵根名称后即可定命。</p>
      <div class="form-hint">可留空直接发送，由主持安排</div>
    </template>

    <template v-else-if="block.kind === 'sliderpick'">
      <div class="form-title">{{ block.payload.title }}</div>
      <div class="form-row">
        <input v-model.number="block.payload.val" type="range" class="form-slider" :min="block.payload.min"
          :max="block.payload.max" :step="block.payload.step" :disabled="locked" />
        <span class="form-val">{{ block.payload.val }}</span>
      </div>
      <button type="button" class="form-submit" :disabled="locked"
        @click="submitForm(`【滑块】${block.title}：${block.payload.val}`)"><span>确认</span></button>
    </template>

    <template v-else-if="block.kind === 'actionbtn'">
      <button type="button" class="u-btn u-btn-primary block" :disabled="locked"
        @click="submitForm(block.payload.send || block.payload.label || '继续')"><span>{{ block.payload.label || '继续' }}</span></button>
    </template>

    <template v-else-if="block.kind === 'finalize'">
      <!-- [定] 旧块只读历史呈现（图纸 §8.1 A-3）：不可点、不发事件、不复活权限 -->
      <div class="legacy-finalize-readonly" role="note" aria-disabled="true" data-legacy-readonly="finalize">
        <span>{{ block.payload.label || '落笔定命' }}</span>
      </div>
    </template>

    <template v-else-if="block.kind === 'inventory'">
      <div class="form-title">{{ block.payload.title || '行囊' }}</div>
      <div class="form-opts" role="radiogroup" :aria-label="block.payload.title || '行囊'">
        <label v-for="(it, i) in block.payload.items" :key="i" class="inv-item" :class="{ on: block.payload.picked === it }">
          <span class="inv-name">{{ it.name }}<span v-if="it.desc" class="inv-desc">{{ it.desc }}</span></span>
          <span class="inv-qty">×{{ it.qty }}</span>
          <input type="radio" :name="spiritControlId" :disabled="locked" :checked="block.payload.picked === it" @change="pickItem(it)" />
        </label>
      </div>
      <button type="button" class="form-submit" :disabled="locked || !block.payload.picked"
        @click="submitForm(`【背包】${block.title ? block.title + '：' : ''}${block.payload.picked.name} ×${block.payload.picked.qty}`)"><span>取出</span></button>
    </template>

    <template v-else-if="block.kind === 'staged'">
      <div class="form-title">{{ block.payload.title || '抉择' }}</div>
      <div class="stage-prog">第 {{ (block.payload.step || 0) + 1 }} 步 · 共 {{ block.payload.steps.length }} 步</div>
      <div class="stage-q">{{ block.payload.steps[block.payload.step || 0].q }}</div>
      <div class="stage-opts">
        <button v-for="opt in block.payload.steps[block.payload.step || 0].opts" :key="opt" type="button" class="stage-opt"
          :class="{ on: (block.payload.answers || [])[block.payload.step || 0] === opt }" :disabled="locked"
          @click="pickStage(opt)"><span>{{ opt }}</span></button>
      </div>
      <div class="stage-recap">
        <span v-for="(a, i) in block.payload.answers || []" :key="i" v-show="a">{{ block.payload.steps[i].q }}→{{ a }}</span>
      </div>
      <button type="button" class="stage-back" @click="stageBack">← 上一步</button>
      <button type="button" class="form-submit" :disabled="locked || !(block.payload.answers || [])[block.payload.step || 0]"
        @click="stageNext"><span>{{ (block.payload.step || 0) === block.payload.steps.length - 1 ? '确认提交' : '下一步' }}</span></button>
    </template>

    <template v-else-if="block.kind === 'relations'">
      <div class="form-title">人物关系</div>
      <div class="attr-rows">
        <div v-for="(p, i) in block.payload" :key="i" class="rel-row">
          <div class="rel-head">
            <span class="rel-name">{{ p.name }}</span>
            <span class="rel-role">{{ p.role }}</span>
            <span class="rel-meter"><i class="rel-fill" :style="{ width: p.val + '%' }"></i></span>
          </div>
          <div v-if="p.note" class="rel-note">{{ p.note }}</div>
        </div>
      </div>
    </template>

    <template v-else-if="block.kind === 'quests'">
      <div class="form-title">任务</div>
      <div class="attr-rows">
        <div v-for="(q, i) in block.payload" :key="i" class="quest-row">
          <span class="quest-copy">
            <span class="quest-title">{{ q.name }}</span>
            <span v-if="q.desc" class="quest-desc">{{ q.desc }}</span>
          </span>
          <span class="quest-tag" :style="{ '--qc': q.status.startsWith('完成') ? 'var(--green)' : q.status.startsWith('失') ? 'var(--red)' : 'var(--amber)' }">{{ q.status }}</span>
        </div>
      </div>
    </template>

    <div v-else class="form-hint">暂不支持此表单类型 · {{ block.kind }}</div>

    <label v-if="showCustomInput" class="spirit-custom">
      <span>自定义灵根名称</span>
      <input v-model="block.payload.spiritRootDraft" class="form-input" placeholder="写下你的灵根"
        :aria-invalid="!spiritForm?.label" :aria-describedby="!spiritForm?.label ? spiritControlId : undefined"
        :disabled="locked" />
      <span v-if="!spiritForm?.label" :id="spiritControlId" class="spirit-form-hint">填写名称后即可定命。</span>
    </label>
    </template>
  </div>

  <!-- 自由生成的流式交互组件（<<<widget>>> / ```widget） -->
  <template v-else-if="block.type === 'widget'">
    <WidgetReceipt v-if="historicalWidget && !widgetOpen" :title="block.title || '交互物件'" @open="widgetOpen=true"/>
    <WidgetBlock v-else :historical="historicalWidget" :reveal="widgetOpen" :can-submit="choiceActive"
      :block="block" :state="state" @collapse="widgetOpen=false" @quote="t=>emit('quote',t)"
      @send="(t: string) => emit('send', t, block)" />
  </template>
</template>

<style scoped>
@layer components {
.choice-entry { min-width: 0; }
.choice-foot .choice-go { display: inline-flex; align-items: center; justify-content: center; text-align: center; }
.choice-write { flex: 1 1 auto; min-width: 0; min-height: 44px; padding: 0; border: 0; background: none; color: var(--ink); font: inherit; text-align: start; overflow-wrap: anywhere; cursor: pointer; }
.choice-write span { color: var(--muted); }
.choice-write:focus-visible { outline: 2px solid var(--ink); outline-offset: 2px; }
.choice-cancel { flex: none; min-width: 48px; min-height: 44px; padding: 0; border: 0; border-radius: var(--corner-control); background: none; color: var(--ink); font: inherit; cursor: pointer; }
.choice-cancel:active { background: var(--line); }
.choice-cancel:focus-visible { outline: 2px solid var(--ink); outline-offset: 2px; }


.registration-note { display: flex; gap: .4em; align-items: baseline; min-width: 0; max-width: 100%; white-space: nowrap; }
.opt-detail { display: block; font-size: var(--t-mini); opacity: .72; line-height: 1.4; }
.registration-detail { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.spirit-custom { display: grid; gap: .5rem; margin-top: .75rem; font-size: .85rem; }
.spirit-form-hint { margin: .25rem 0 0; color: var(--grey-7); font-size: .82rem; }
/* 图集轮播（[图集] 块）：自适应图片轮播，每张图按真实比例展示，不裁剪 */
.gallery { width: 100%; overflow: hidden; color: var(--ink); }
.gallery-header, .gallery-footer { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.gallery-header h3 { font-size: var(--t-reading); margin: 0; }
.gallery-header p, .gallery-slide .content p { color: var(--muted); font-size: var(--t-cap); margin: 6px 0 0; }
.gallery .controls { display: flex; gap: 8px; }
.gallery .controls button { width: 32px; height: 32px; border: 1px solid var(--line); border-radius: 50%; background: transparent; cursor: pointer; font-size: var(--t-body); color: var(--ink); }
.gallery .controls button:disabled { opacity: .3; cursor: default; }
.gallery-track { display: flex; align-items: flex-start; gap: 14px; overflow-x: auto; scroll-snap-type: x mandatory; scroll-behavior: smooth; scrollbar-width: none; padding: 14px 0; }
.gallery-track::-webkit-scrollbar { display: none; }
.gallery-slide { flex: 0 0 auto; width: 280px; min-width: 0; scroll-snap-align: start; }
.gallery-slide.ratio-landscape { width: 280px; }
.gallery-slide.ratio-square { width: 220px; }
.gallery-slide.ratio-portrait { width: 180px; }
.gallery-slide.ratio-portrait-tall { width: 150px; }
.gallery-slide .image-wrap { width: 100%; overflow: hidden; border-radius: 12px; background: #eee; }
.gallery-slide .image-wrap img { width: 100%; height: auto; display: block; object-fit: contain; }
.gallery-slide .content { padding-top: 10px; }
.gallery-slide .content h4 { font-size: 14px; margin: 0; }
.gallery-footer { color: var(--muted); font-size: var(--t-mini); }
.gallery-footer .progress { flex: 1; height: 2px; background: var(--line); overflow: hidden; }
.gallery-footer .progress span { display: block; height: 100%; background: currentColor; transition: transform .25s ease; }
.gallery-empty { color: var(--muted); font-size: var(--t-sub); padding: 8px 0; }
@media (max-width: 600px) {
  .gallery-slide.ratio-landscape { width: 78vw; }
  .gallery-slide.ratio-square { width: 58vw; }
  .gallery-slide.ratio-portrait { width: 46vw; }
  .gallery-slide.ratio-portrait-tall { width: 42vw; }
}

}
</style>

<style scoped>
.compat-option { overflow-wrap: anywhere; margin-block: .35em; }
.compat-draft { max-inline-size: 100%; white-space: normal; text-align: start; min-block-size: 2.5rem; }
.zz-choices {
  margin-top: 10px;
  border-radius: 14px;
  border: 1px solid var(--chat-frame, var(--zz-line));
  background: var(--chat-lift, var(--zz-canvas));
  box-shadow: var(--zz-elev-card);
  overflow: hidden;
}
.zz-choices.is-decided {
  border: 0;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
  overflow: visible;
}
.zz-choices-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 9px 16px;
  border-bottom: 1px solid var(--chat-rim, rgba(0,0,0,.06));
  font: 500 12px/1.3 var(--sans);
  letter-spacing: .04em;
  color: var(--chat-quiet, var(--zz-ink-soft));
}
.zz-choices-meta.has-pick {
  color: var(--chat-leaf, #B4532A);
  font-weight: 560;
}
.zz-choices-rows {
  display: flex;
  flex-direction: column;
}
.zz-choice-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.zz-choice-tag {
  flex: none;
  padding: 2px 7px;
  border-radius: 6px;
  background: var(--zz-wash);
  color: var(--chat-quiet, var(--zz-ink-soft));
  font: 500 11.5px/1.2 var(--sans);
  letter-spacing: .02em;
}
.zz-choice-row.is-on .zz-choice-tag {
  background: color-mix(in srgb, var(--chat-leaf, #B4532A) 12%, transparent);
  color: var(--chat-leaf, #B4532A);
}
.zz-choice-row {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  width: 100%;
  box-sizing: border-box;
  padding: 13px 16px;
  border: 0;
  border-bottom: 1px solid var(--chat-rim, rgba(0,0,0,.06));
  border-radius: 0;
  background: transparent;
  color: var(--chat-ink, var(--zz-ink));
  text-align: left;
  cursor: pointer;
  transition: background-color 140ms var(--zz-ease);
}
.zz-choice-row:last-child { border-bottom: 0; }
@media (hover: hover) {
  .zz-choice-row:hover:not(:disabled) { background: var(--zz-wash); }
}
.zz-choice-row.is-on {
  background: color-mix(in srgb, var(--chat-leaf, #B4532A) 5%, var(--chat-lift, #FFFFFF));
}
.zz-choice-row:active:not(:disabled) {
  background: var(--zz-wash-strong);
  transition-duration: 60ms;
}
.zz-choice-row.is-on:active:not(:disabled) {
  background: color-mix(in srgb, var(--chat-leaf, #B4532A) 10%, var(--chat-lift, #FFFFFF));
}
.zz-choice-row:disabled { opacity: .55; cursor: default; }
.zz-choice-box {
  flex: none;
  width: 16px;
  height: 16px;
  margin-top: 3px;
  border-radius: 4px;
  border: 1.5px solid var(--chat-faint, var(--zz-line-strong));
  background: var(--chat-paper, var(--zz-canvas));
  color: var(--chat-on-send, #FFFFFF);
  display: grid;
  place-items: center;
  box-sizing: border-box;
  transition: background-color 140ms var(--zz-ease), border-color 140ms var(--zz-ease);
}
.zz-choice-box svg { width: 11px; height: 11px; }
.zz-choice-row.is-on .zz-choice-box {
  background: var(--chat-send, #18181B);
  border-color: var(--chat-send, #18181B);
}
.zz-choice-body {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
  flex: 1;
}
.zz-choice-title {
  font: 500 14.5px/1.42 var(--sans);
  color: var(--chat-ink, var(--zz-ink));
}
.zz-choice-row.is-on .zz-choice-title { font-weight: 560; }
.zz-choice-desc {
  font: 400 12.5px/1.5 var(--sans);
  color: var(--chat-quiet, var(--zz-ink-soft));
}
.zz-choice-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px 8px 16px;
  border-top: 1px solid var(--chat-frame, var(--zz-line));
  background: color-mix(in srgb, var(--zz-wash) 70%, var(--chat-lift, #FFFFFF));
}
.zz-choice-input {
  flex: 1 1 auto;
  min-width: 0;
  height: 34px;
  border: 0;
  padding: 0;
  background: transparent;
  color: var(--chat-ink, var(--zz-ink));
  font: 400 13.5px/1.4 var(--sans);
  outline: none;
}
.zz-choice-input::placeholder { color: var(--chat-faint, var(--zz-ink-faint)); }
.zz-choice-clear {
  flex: none;
  height: 30px;
  padding: 0 9px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--chat-quiet, var(--zz-ink-soft));
  font: 450 12.5px/1 var(--sans);
  cursor: pointer;
}
.zz-choice-clear:hover { color: var(--chat-ink); background: var(--zz-wash-strong); }
.zz-choice-clear:active { background: var(--zz-wash-strong); }
.zz-choice-send {
  flex: none;
  height: 32px;
  padding: 0 14px;
  border: 0;
  border-radius: 9px;
  background: var(--chat-send, #18181B);
  color: var(--chat-on-send, #FFFFFF);
  box-shadow: var(--zz-elev-keycap);
  font: 520 13px/1 var(--sans);
  cursor: pointer;
  transition: transform 140ms var(--zz-ease), box-shadow 140ms var(--zz-ease), opacity 140ms var(--zz-ease);
}
.zz-choice-send:hover:not(:disabled) { transform: translateY(-0.5px); }
.zz-choice-send:active:not(:disabled) { transform: translateY(1px); box-shadow: var(--zz-elev-keycap-pressed); }
.zz-choice-send:disabled {
  background: transparent;
  color: var(--chat-faint, var(--zz-ink-faint));
  border: 1px solid var(--chat-frame, var(--zz-line));
  box-shadow: var(--zz-elev-recessed);
  cursor: default;
}
</style>
