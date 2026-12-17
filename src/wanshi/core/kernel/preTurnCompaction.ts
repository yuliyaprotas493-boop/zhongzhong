// v1.3.92 第 7 项：轮前压缩 + 初始输入保全（按 Codex session/turn.rs:1775 的 run_pre_sampling_compact
// 与 preserve_initial_input_during 搬）。
// Codex 的形状：每轮第一次采样前先算窗口状态（context_window_token_status），超限就先压再采样；
// 压缩全程用 preserve_initial_input_during 包住——先把新输入停好（park），压缩失败时
// 把还没落盘的新输入先记下来（run_hooks_and_record_input_entries）再报错返回，输入不丢。
// 我们这边：窗口用 measureUnfitted 算（不组装 probe，见 kernel/context.ts）；
// “未落盘”指本轮新输入只在候选存档里（st.messages 里的 user 消息），要到本轮完成
// onDone 的 saveTurnCandidate 才写进存档槽；轮前同步压缩失败时，先把这条新输入
// 以 turn/input-preserved 事件记进会话日志（AttemptLog 落盘键 wanshi.kernel-log.v1，
// 与存档槽分开、刷新也在），再让失败按六码往下走——本轮就算随后中断，新输入也有据可查。
// 压缩失败本身不拦游戏（v1.3.78 定下的口径：失败只记进指标与审计，本轮照常用未压缩历史发请求）。
import { measureUnfitted, type AssembleContextInput } from './context';
import type { CompactionTrigger } from './compaction';
import { getCompactionThreshold } from '../compactionSettings';
import type { ContextSize } from '../requestBudget';
import type { SessionLog } from './sessionLog';

/** 新输入保全事件（记进会话日志，落盘键与内核日志同一处）。 */
export const PRE_TURN_INPUT_PRESERVED_EVENT = 'turn/input-preserved';

/**
 * 轮前窗口：第一次采样前先算（Codex run_pre_sampling_compact 先算 token_status 再决定压不压）。
 * 触发口径与引擎内现有的一致：用量超出字数档（tier）或达到字数档的 80%（ratio），取先到者。
 */
export function computePreTurnWindow(input: {
  sections: AssembleContextInput['sections'];
  base: AssembleContextInput['base'];
  history: AssembleContextInput['history'];
  rounds: AssembleContextInput['rounds'];
  limit: number;
}): { total: ContextSize; trigger: CompactionTrigger | null } {
  const total = measureUnfitted({ sections: input.sections, base: input.base, history: input.history, rounds: input.rounds }, true);
  const trigger: CompactionTrigger | null = total.chars > input.limit ? 'tier'
    : total.chars >= Math.floor(input.limit * getCompactionThreshold()) ? 'ratio' : null;
  return { total, trigger };
}

type HistoryMessage = { role?: string; content?: unknown };

/** 本轮新输入：history 末尾的用户消息（当前玩家输入，永不在可压缩区间里）。 */
export function freshInputFromHistory(history: object[]): { role: string; content: string } | null {
  const last = history.at(-1) as HistoryMessage | undefined;
  if (!last || last.role !== 'user' || typeof last.content !== 'string' || !last.content) return null;
  return { role: 'user', content: last.content };
}

/**
 * 保全未落盘的新输入：先记下来（会话日志事件，进落盘键），再让调用方处理失败。
 * log 为 null 时无处可记，返回 null（游戏不受影响）；记成功返回记下的那条输入。
 */
export function preserveFreshInput(log: SessionLog | null, history: object[]): { role: string; content: string } | null {
  const fresh = freshInputFromHistory(history);
  if (!fresh || !log) return null;
  try {
    log.append(PRE_TURN_INPUT_PRESERVED_EVENT, { role: fresh.role, content: fresh.content, chars: fresh.content.length });
  } catch {
    return null;
  }
  return fresh;
}
