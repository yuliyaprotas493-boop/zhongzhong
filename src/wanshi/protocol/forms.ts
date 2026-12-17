// 表单块收集：渲染层把作答写进 block.payload，这里统一换算成发送文本（对齐 v59 _collect）
import type { GameBlock, GameState, InteractiveReceipt } from '../types';

type FormBlock = Extract<GameBlock, { type: 'form' }>;
type ChoiceBlock = Extract<GameBlock, { type: 'choices' }>;
type DecisionBlock = Extract<GameBlock, { type: 'form' | 'choices' | 'proposal' }>;


export function collectForm(b: GameBlock, selection?: string): string | null {
  if (b.type !== 'form') return null;
  const p = b.payload || {};
  const title = b.title || '';
  switch (b.kind) {
    case 'mchoice': {
      const picked: string[] = p.picked || [];
      return picked.length ? `【多选】${title}：${picked.join('、')}` : null;
    }
    case 'schoice': {
      const picked = selection ?? p.picked;
      return picked ? `【单选】${title}：${picked}` : null;
    }
    case 'dropdown': {
      const picked = selection ?? p.val;
      return picked ? `【下拉】${title}：${picked}` : null;
    }
    case 'inputline': {
      const v = (p.val || '').trim();
      return v ? `【输入】${title}：${v}` : null;
    }
    case 'sliderpick':
      return `【滑块】${title}：${p.val}`;
    case 'inventory': {
      const it = p.picked;
      return it ? `【背包】${title ? title + '：' : ''}${it.name} ×${it.qty}` : null;
    }
    case 'staged': {
      const steps = p.steps || [];
      const answers: (string | null)[] = p.answers || [];
      if (answers.some(a => !a)) return null;
      const parts = steps.map((st: { q: string }, i: number) => `${st.q}→${answers[i]}`);
      return `【抉择】${title}：${parts.join('；')}`;
    }
    default:
      return null;
  }
}

// 创角定案时字段名对齐（v1.3.26）：模型偶尔另起字段名（“年龄起点”），
// 先精确匹配题材创角字段，精确不上时只接受唯一子序列关系（字段名各字按顺序都在标题里，
// 如“年龄起点”含“年”“龄”→“年龄”；一个标题含两个字段名时不猜）。
const isSubsequence = (needle: string, hay: string) => {
  let i = 0;
  for (const ch of hay) { if (ch === needle[i]) i++; if (i === needle.length) return true; }
  return false;
};
export function matchCreationField(title: string, fields: readonly string[]): string | null {
  if (fields.includes(title)) return title;
  const cands = fields.filter(f => isSubsequence(f, title));
  return cands.length === 1 ? cands[0] : null;
}

export function markFormDone(b: GameBlock) {
  if (b.type === 'form' || b.type === 'choices' || b.type === 'proposal') (b as { done?: boolean }).done = true;
}

/* —— 交互组件生命周期（2026-12-10）：消散 / 恢复 / 反悔的统一数据层 ——
   块本身不进存档（主持原文每次重放解析），所以「已提交」这件事写在主持消息的 interactive 回执上：
   slot 只数 form/choices/proposal 的出现顺序，流式与回放同一条原文算出来的序号一致。 */

export function isInteractiveBlock(b: GameBlock): b is Extract<GameBlock, { type: 'form' | 'choices' | 'proposal' }> {
  return b.type === 'form' || b.type === 'choices' || b.type === 'proposal';
}

/** 该交互块在同组块里的序号（只数交互块；流式时夹在中间的思考块不参与计数）。 */
export function interactiveOrdinal(blocks: readonly GameBlock[], target: GameBlock): number {
  return blocks.filter(isInteractiveBlock).findIndex(b => b === target);
}

export function receiptOf(state: GameState, assistantIndex: number | undefined, slot: number): InteractiveReceipt | undefined {
  if (assistantIndex === undefined || slot < 0) return undefined;
  const list = state.messages[assistantIndex]?.interactive;
  if (!Array.isArray(list)) return undefined;
  return list.find(item => item?.slot === slot);
}

/** 提交即写回执：直接落到 state.messages[主持下标]，随下一次 saveState 立刻持久化。 */
export function writeReceipt(state: GameState, assistantIndex: number | undefined, slot: number, sent: string, revised = false): InteractiveReceipt | null {
  if (assistantIndex === undefined || slot < 0) return null;
  const message = state.messages[assistantIndex];
  if (!message || message.role !== 'assistant') return null;
  if (!Array.isArray(message.interactive)) message.interactive = [];
  const list = message.interactive;
  let receipt = list.find(item => item?.slot === slot);
  const at = Date.now();
  if (receipt) {
    receipt.sent = sent;
    receipt.at = at;
    if (revised) receipt.revised = (receipt.revised || 0) + 1;
  } else {
    receipt = { slot, sent, at, ...(revised ? { revised: 1 } : {}) };
    list.push(receipt);
  }
  return receipt;
}

/** 回放重建：按回执恢复 done/sent（直接读持久化标记，不靠运行时状态）。 */
export function applyReceipts(blocks: readonly GameBlock[], receipts?: readonly InteractiveReceipt[]): void {
  if (!Array.isArray(receipts) || !receipts.length) return;
  const interactive = blocks.filter(isInteractiveBlock);
  for (const receipt of receipts) {
    const block = interactive[receipt.slot];
    if (!block) continue;
    (block as { done?: boolean }).done = true;
    (block as { sent?: string | null }).sent = receipt.sent;
  }
}

/** 全历史里最后一条已提交的决定（「改上一轮决定」只对这条开放）。 */
export function latestReceipt(state: GameState): { assistantIndex: number; receipt: InteractiveReceipt } | null {
  let best: { assistantIndex: number; receipt: InteractiveReceipt } | null = null;
  state.messages.forEach((message, assistantIndex) => {
    if (message.role !== 'assistant' || !Array.isArray(message.interactive) || !message.interactive.length) return;
    for (const receipt of message.interactive) {
      if (!receipt || typeof receipt.at !== 'number') continue;
      if (!best || receipt.at >= best.receipt.at) best = { assistantIndex, receipt };
    }
  });
  return best;
}

export function isLatestReceipt(state: GameState, assistantIndex: number | undefined, slot: number): boolean {
  if (assistantIndex === undefined || slot < 0) return false;
  const latest = latestReceipt(state);
  return !!latest && latest.assistantIndex === assistantIndex && latest.receipt.slot === slot;
}

export function hasLaterAssistant(state: GameState, assistantIndex: number | undefined): boolean {
  if (assistantIndex === undefined) return false;
  for (let i = assistantIndex + 1; i < state.messages.length; i++) {
    if (state.messages[i]?.role === 'assistant') return true;
  }
  return false;
}

/** 协议展示分离（审计修复③）：提交载荷保留【单选】等标记供解析/回执，
 * 展示一律走本投影——逐行去标记、名值紧邻；旧存档历史用户消息同口径清洗。
 * 只动展示字符串，绝不回写载荷。非协议行原样保留。 */
export function protocolDisplayText(sent: string): string {
  if (/^我授权(?:主持代填|帮我填写)创角字段。/.test(sent)) return '请帮我起草人物资料';
  return (sent || '').split('\n').map(raw => {
    const line = raw.trim();
    const m = line.match(/^【(单选|多选|下拉|输入|滑块|背包|抉择)】\s*(.*)$/);
    if (!m) return raw;
    const body = m[2].replace(/^([^：]+)：\s*/, '$1 ').trim();
    return body;
  }).join('\n').trim();
}

/** 折叠行用的一行摘要：先走展示投影，再压成一行。 */
export function decisionSummary(sent: string, max = 120): string {
  let line = protocolDisplayText(sent).replace(/\s*\n+\s*/g, '，').replace(/[ \t]+/g, ' ').trim();
  if (!line) return '已提交';
  return line.length > max ? line.slice(0, max - 1) + '…' : line;
}

/** 提交文本 → 结构化作答（反悔时把原来填的值放回表单；解析不出来就留空让人重填）。 */
export function restoreDecision(block: GameBlock, sent: string): void {
  if (block.type === 'form') restoreFormPayload(block, sent);
  else if (block.type === 'choices') restoreChoicePayload(block, sent);
}

function valueAfterTag(sent: string, tag: string): string {
  const line = (sent || '').split('\n')[0] || '';
  const prefix = `【${tag}】`;
  const body = line.startsWith(prefix) ? line.slice(prefix.length) : line;
  const at = body.indexOf('：');
  return (at >= 0 ? body.slice(at + 1) : body).trim();
}

function restoreFormPayload(block: FormBlock, sent: string): void {
  const payload = block.payload || (block.payload = {});
  switch (block.kind) {
    case 'mchoice': {
      const picked = valueAfterTag(sent, '多选').split('、').map(item => item.trim()).filter(Boolean);
      payload.picked = (payload.options || []).filter((opt: string) => picked.includes(opt));
      break;
    }
    case 'schoice': {
      const value = valueAfterTag(sent, '单选');
      if ((payload.options || []).includes(value)) payload.picked = value;
      break;
    }
    case 'dropdown': {
      const value = valueAfterTag(sent, '下拉');
      if ((payload.options || []).includes(value)) payload.val = value;
      break;
    }
    case 'inputline': {
      payload.val = valueAfterTag(sent, '输入');
      break;
    }
    case 'sliderpick': {
      const value = Number(valueAfterTag(sent, '滑块'));
      if (Number.isFinite(value)) payload.val = value;
      break;
    }
    case 'inventory': {
      const value = valueAfterTag(sent, '背包').replace(/\s*×\d+\s*$/u, '').trim();
      const hit = (payload.items || []).find((item: { name: string }) => item.name === value);
      if (hit) payload.picked = hit;
      break;
    }
    case 'staged': {
      const body = valueAfterTag(sent, '抉择');
      const steps: { q: string }[] = payload.steps || [];
      const answers: (string | null)[] = steps.map(step => {
        const part = body.split('；').map(item => item.trim()).find(item => item.startsWith(step.q + '→'));
        return part ? part.slice(step.q.length + 1).trim() || null : null;
      });
      payload.answers = answers;
      payload.step = 0;
      break;
    }
    default:
      break;
  }
}

function restoreChoicePayload(block: ChoiceBlock, sent: string): void {
  const lines = (sent || '').split('\n');
  const head = (lines[0] || '').trim();
  const picked: number[] = [];
  if (head && !head.startsWith('【输入】')) {
    for (const title of head.split('；').map(item => item.trim()).filter(Boolean)) {
      const index = block.items.findIndex(item => item.title === title);
      if (index >= 0) picked.push(index);
    }
  }
  block.picked = picked;
  const inputLine = lines.find(line => line.startsWith('【输入】')) || '';
  const free = valueAfterTag(inputLine, '输入');
  block.freeText = free === '（留空，由你酌情安排）' ? '' : free;
}

/** 草稿丢弃（流式重试 / 工具轮 / 自动整轮重试）时保留玩家已填的交互块数据，只让 AI 生成块重来。 */
export interface InteractiveDraft {
  slot: number;
  type: 'form' | 'choices' | 'proposal';
  kind?: string;
  title?: string;
  data: unknown;
  sent?: string | null;
  done?: boolean;
}

export function snapshotInteractiveDrafts(blocks: readonly GameBlock[]): InteractiveDraft[] {
  const drafts: InteractiveDraft[] = [];
  for (const block of blocks) {
    if (!isInteractiveBlock(block)) continue;
    const plain = block as DecisionBlock & { payload?: unknown; picked?: unknown; freeText?: unknown; kind?: string; title?: string };
    let data: unknown = null;
    if (block.type === 'form') data = JSON.parse(JSON.stringify(plain.payload ?? null));
    else if (block.type === 'choices') data = { picked: [...((plain as ChoiceBlock).picked || [])], freeText: (plain as ChoiceBlock).freeText || '' };
    drafts.push({
      slot: interactiveOrdinal(blocks, block),
      type: block.type,
      kind: plain.kind,
      title: plain.title,
      data,
      sent: plain.sent ?? null,
      done: !!plain.done,
    });
  }
  return drafts;
}

export function restoreInteractiveDrafts(blocks: readonly GameBlock[], drafts: readonly InteractiveDraft[], onlyEmpty = false): void {
  if (!drafts.length) return;
  const interactive = blocks.filter(isInteractiveBlock);
  for (const draft of drafts) {
    const block = interactive[draft.slot];
    if (!block || block.type !== draft.type) continue;
    if (block.type === 'form') {
      if (draft.data == null) continue;
      if (onlyEmpty && hasFormAnswer(block)) continue;
      (block as FormBlock).payload = JSON.parse(JSON.stringify(draft.data));
    } else if (block.type === 'choices' && draft.data && typeof draft.data === 'object') {
      const target = block as ChoiceBlock;
      if (onlyEmpty && (target.picked?.length || target.freeText?.trim())) continue;
      const data = draft.data as { picked?: number[]; freeText?: string };
      target.picked = [...(data.picked || [])];
      target.freeText = data.freeText || '';
    }
    const target = block as { sent?: string | null; done?: boolean };
    if (draft.sent != null) target.sent = draft.sent;
    // 保留玩家已提交事实，但不把「已跳过」的封条带回来：新草稿重新流动时仍可作答。
    if (draft.done && draft.sent) target.done = true;
  }
}

function hasFormAnswer(block: FormBlock): boolean {
  const payload = block.payload || {};
  switch (block.kind) {
    case 'mchoice': return !!(payload.picked || []).length;
    case 'schoice': case 'dropdown': return !!payload.picked || !!payload.val;
    case 'inputline': return !!(payload.val || '').trim();
    case 'sliderpick': return payload.val !== undefined && payload.val !== null && payload.val !== '';
    case 'inventory': return !!payload.picked;
    case 'staged': return (payload.answers || []).some((answer: string | null) => !!answer);
    default: return false;
  }
}

