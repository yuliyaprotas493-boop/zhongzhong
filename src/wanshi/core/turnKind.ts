import type { GameState } from '../types';

// 只接受开头的明确场外标记，或明确直接向模型/主持人发问的措辞；不推测剧情中的问话。
export function classifyTurnInput(input: string): 'story' | 'meta' {
  const text = (input ?? '').trim();
  return /^(?:测试模式|【测试】|\[测试\]|元问题|场外|跳出剧情|暂停剧情)/u.test(text)
    || /问你一个场外问题|作为(?:模型|主持人)[，,、 ]*你/u.test(text) ? 'meta' : 'story';
}

type Message = GameState['messages'][number];
export function isStoryMessage(message: Message): boolean { return message.turnKind !== 'meta' && message.turnKind !== 'system'; }

/** 保留本轮输入，过滤之前的场外问答；offset 与原窗口保持一致。 */
export function filterTurnHistory(messages: Message[], currentIndex: number): Message[] {
  return messages.filter((message, index) => message.turnKind !== 'meta' || index === currentIndex);
}

/** 静默续写输入（「继续」）：是上一轮的下半截，不占新轮号、不推进人生轮。 */
export function isContinueInput(message: Message): boolean {
  if (message.role !== 'user' || !message.silent) return false;
  try {
    const input = (JSON.parse(message.content) as { 玩家输入?: unknown })?.玩家输入;
    return typeof input === 'string' && /^(继续|continue)$/iu.test(input.trim());
  } catch { return /^(继续|continue)$/iu.test(message.content.trim()); }
}

/**
 * 一轮配对口径（稳定轮号的唯一判定）：user+紧跟的非空 assistant，双方剧情消息；
 * 静默续写不成新轮，planning 助手消息不成轮，partial（silent assistant）仍是本轮。
 */
export function isRoundPair(user: Message | undefined, assistant: Message | undefined): boolean {
  if (!user || !assistant) return false;
  if (user.role !== 'user' || assistant.role !== 'assistant' || !assistant.content.trim()) return false;
  if (!isStoryMessage(user) || !isStoryMessage(assistant)) return false;
  if (assistant.planning) return false;
  if (isContinueInput(user)) return false;
  return true;
}
