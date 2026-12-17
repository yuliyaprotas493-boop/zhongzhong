// 交互守卫纯判定：App.vue 模板与输入框共用，测试直接导入这里，不在测试里重实现。
// 模型无关 / 题材无关：只认宿主固定意图与 state「行动」这一宿主契约，不认具体题材内容。
import { isWritableType } from './genui/streamRegistry';

/** IME 组字判定：组件状态、事件原生 isComposing、keyCode 229 三路任一命中即组字中。 */
export function isImeComposing(composingState: boolean, event?: { isComposing?: boolean; keyCode?: number } | null): boolean {
  return composingState || event?.isComposing === true || event?.keyCode === 229;
}

export interface CompositionReceiptLike { validated?: boolean; submitted?: unknown; settlement?: unknown }

/** 回执里有 submitted 即已提交（含刷新回放恢复的回执），与创角/人生轮无关。 */
export function compositionSubmitted(receipt: CompositionReceiptLike | undefined | null): boolean {
  return !!receipt?.submitted;
}

/** 回执带 settlement:'uncertain' 且未落账 = 结果不确定，恢复后仍阻断重提交。 */
export function compositionUncertain(receipt: CompositionReceiptLike | undefined | null): boolean {
  return receipt?.settlement === 'uncertain' && !receipt?.submitted;
}

type CreationMessages = readonly { compositions?: readonly (CompositionReceiptLike | null | undefined)[] }[];
type CreationBlock = { index: number; fenceIndex: number; status: 'submitted' | 'uncertain' };

/** A character can only be created once per save. A later model reply must
 * not obscure an earlier settlement, or grant a second creation attempt. */
export function creationBlocker(messages: CreationMessages): CreationBlock | undefined {
  let pending: CreationBlock | undefined;
  for (let index = messages.length - 1; index >= 0; index--) {
    const receipts = messages[index]?.compositions;
    if (!receipts) continue;
    for (let fenceIndex = 0; fenceIndex < receipts.length; fenceIndex++) {
      const receipt = receipts[fenceIndex];
      if (compositionSubmitted(receipt)) return { index, fenceIndex, status: 'submitted' };
      if (!pending && compositionUncertain(receipt)) pending = { index, fenceIndex, status: 'uncertain' };
    }
  }
  return pending;
}

/** No new authority is granted here: this only offers an explicit new request.
 * Silent interrupted replies, meta replies and old display-only menus cannot
 * permanently trap a character save. Actual committed/uncertain receipts can. */
export function canRequestCreationRecovery(input: {
  phase: string; ended: boolean; idle: boolean; hasPanel: boolean;
  messages: CreationMessages;
}): boolean {
  return input.phase === 'character' && !input.ended && input.idle && !input.hasPanel
    && !creationBlocker(input.messages);
}

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => v !== null && typeof v === 'object' && !Array.isArray(v);

// 能把值写回 state 的输入类组件单源：streamRegistry.isWritableType；
// 展示类组件的 bind 只读，不算提交路径。

export interface CompositionSubmitAnalysis {
  /** 树里有没有 submitIntent 按钮（任意意图）。 */
  hasSubmitButton: boolean;
  /** 人生轮合法提交路径：确认行动按钮 + 能写进 state「行动」的入口（或预置非空行动）。 */
  hasActionPath: boolean;
  /** 现在能不能提交（有路径且行动已填）。 */
  canSubmit: boolean;
  /** 缺的项（就地提示用）。 */
  missing: string[];
  /** 就地说明；空串表示不用提示。 */
  notice: string;
  /** 提交按钮应禁用：无路径时整卡 inert，按钮不可聚焦不可点。 */
  disableSubmit: boolean;
}

/**
 * 人生轮 composition 提交路径分析。
 * 合法路径三选一：①输入控件 bind 到 state「行动」；②按钮 updateLocalState 写「行动」；
 * ③state「行动」预置非空（规范化层把未知意图方向写进来那种）。
 * 前两条还要求「行动」声明在根 state（信封 state 或根节点 state），
 * 否则提交时 root snapshot 里根本没有这个键，点击必然失败。
 */
export function analyzeLifeCompositionSubmit(
  spec: unknown,
  snapshot?: Record<string, unknown> | null,
): CompositionSubmitAnalysis {
  let hasSubmitButton = false;
  let hasConfirmButton = false;
  let directSubmit = false;
  let writableAction = false;
  const rootState: Rec = isRec(spec) && isRec(spec.state) ? spec.state : {};
  const rootNode: Rec = isRec(spec) && isRec(spec.root) ? spec.root : {};
  const rootNodeState: Rec = isRec(rootNode.state) ? rootNode.state : {};
  const actionDeclared = '行动' in rootState || '行动' in rootNodeState;
  const preset = typeof rootState['行动'] === 'string' ? rootState['行动'].trim()
    : typeof rootNodeState['行动'] === 'string' ? (rootNodeState['行动'] as string).trim() : '';

  const walk = (node: unknown): void => {
    if (!isRec(node)) return;
    const type = typeof node.type === 'string' ? node.type : '';
    const props: Rec = isRec(node.props) ? node.props : {};
    const action: Rec = isRec(props.action) ? props.action : {};
    if (type === 'Button' && action.type === 'submitIntent') {
      hasSubmitButton = true;
      if (action.value === '确认行动') hasConfirmButton = true;
      // 方向按钮：set 含「行动」非空值，或意图名本身就是自拟方向——点击即提交。
      const sets = Array.isArray(action.set) ? action.set : action.set !== undefined ? [action.set] : [];
      if (sets.some(x => isRec(x) && x.key === '行动' && typeof x.value === 'string' && x.value.trim())) directSubmit = true;
      if (typeof action.value === 'string' && action.value.trim()
        && !['确认行动', '落笔定命'].includes(action.value)) directSubmit = true;
    }
    if (type === 'Button' && action.type === 'updateLocalState' && action.key === '行动'
      && typeof action.value === 'string' && action.value.trim()) writableAction = true;
    if (isWritableType(type) && isRec(node.bind)) {
      for (const binding of Object.values(node.bind)) {
        if (isRec(binding) && binding.state === '行动') writableAction = true;
      }
    }
    if (Array.isArray(node.children)) for (const child of node.children) walk(child);
  };
  walk(rootNode);

  const hasActionPath = directSubmit || (hasConfirmButton && (preset !== '' || (writableAction && actionDeclared)));
  if (!hasSubmitButton) {
    return { hasSubmitButton, hasActionPath: false, canSubmit: false, missing: [], notice: '', disableSubmit: false };
  }
  if (!hasActionPath) {
    return {
      hasSubmitButton, hasActionPath, canSubmit: false, missing: ['行动'],
      notice: '此卡没有可提交的行动选择，请在下方输入框写下你的行动。',
      disableSubmit: true,
    };
  }
  if (directSubmit) {
    return { hasSubmitButton, hasActionPath, canSubmit: true, missing: [], notice: '', disableSubmit: false };
  }
  const current = snapshot && typeof snapshot['行动'] === 'string' ? (snapshot['行动'] as string).trim()
    : snapshot && Array.isArray(snapshot['行动']) ? (snapshot['行动'] as unknown[]).join('').trim() : preset;
  if (!current) {
    return {
      hasSubmitButton, hasActionPath, canSubmit: false, missing: ['行动'],
      notice: '还差：行动。先选一项，再确认。',
      disableSubmit: false,
    };
  }
  return { hasSubmitButton, hasActionPath, canSubmit: true, missing: [], notice: '', disableSubmit: false };
}

export interface CompositionLockInput {
  phase: string;
  submitted: boolean;
  /** 结果不确定（uncertain 落盘恢复）：inert 阻断，不许当没提交过重提。 */
  uncertain?: boolean;
  /** 是否当前可行动的最后一张卡（缺项提示只对它有意义）。 */
  live: boolean;
  analysis: CompositionSubmitAnalysis;
}

/**
 * composition 锁定判定（App 模板 inert 与就地标记共用同一口径）：
 * 已提交 → inert + 明示「已提交」；人生轮无提交路径 → inert + 就地说明；
 * 有路径没填全且是当前卡 → 只就地提示缺项，不锁控件（玩家还要选）。
 */
export function compositionLock(input: CompositionLockInput): { inert: boolean; marker: string; notice: string } {
  if (input.submitted) return { inert: true, marker: '已提交', notice: '' };
  if (input.uncertain) return { inert: true, marker: '结果不确定', notice: '此操作结果不确定，已暂停重复提交。请先核对账目、行囊与状态，再在下方确认已生效或未生效；拿不准就先不要确认。' };
  if (input.phase === 'life' && input.analysis.disableSubmit) {
    return { inert: true, marker: '', notice: input.analysis.notice };
  }
  if (input.phase === 'life' && input.live && input.analysis.missing.length) {
    return { inert: false, marker: '', notice: input.analysis.notice };
  }
  return { inert: false, marker: '', notice: '' };
}

/* —— E1 无选项兜底（v1.3.146 体验复验）：模型本轮漏给编号选项时，
   程序保障一个可见的「继续」入口，不让玩家只剩自填输入框。
   模型有创作权、程序有保障权：已有可操作交互（选项/表单/提议/可提交
   composition）时绝不抢；结果不确定待核对时也不抢，先核对。
   模型无关 / 题材无关：只认块类型与宿主状态，不认具体内容。 —— */
export interface NoChoiceFallbackBlock {
  type: string;
  kind?: string;
  done?: boolean;
  items?: unknown[];
}

export interface NoChoiceFallbackInput {
  phase: string;
  ended: boolean;
  /** 生成落定且可发送：transport idle、无保存中、无待重试轮、题材受支持、存档未损坏。 */
  idle: boolean;
  /** 最后一组就是最后一条主持消息（非场外、非静默、非失败组）。 */
  latestIsAssistant: boolean;
  thinking: boolean;
  blocks: readonly NoChoiceFallbackBlock[];
  /** 最新轮有可提交的 composition（有合法行动路径、未提交、已校验）。 */
  hasActionableComposition: boolean;
  /** 最新轮有结果不确定的 composition，核对按钮已在卡下。 */
  hasUncertainComposition: boolean;
}

export function showNoChoiceFallback(input: NoChoiceFallbackInput): boolean {
  if (input.phase !== 'life' || input.ended || !input.idle || !input.latestIsAssistant || input.thinking) return false;
  if (input.hasActionableComposition || input.hasUncertainComposition) return false;
  for (const block of input.blocks) {
    // 失败轮走重试、终局走重新开始，都不叠推演入口。
    if (block.type === 'error' || block.type === 'ending') return false;
    if (block.done) continue;
    // 旧 [选] 编号文本不算交还入口，不挡兜底；表单、提议仍是入口。
    // These legacy panels are display-only in BlockRenderer, not decision gates.
    if (block.type === 'form' && ['relations', 'inventory', 'quests'].includes(block.kind ?? '')) continue;
    if (block.type === 'form' || block.type === 'proposal') return false;
  }
  return true;
}
