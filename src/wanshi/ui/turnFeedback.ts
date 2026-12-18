/** The visible status describes signals actually received during this attempt. */
export type TurnFeedback = 'waiting' | 'reasoning' | 'receiving' | 'visible';
export type TurnFeedbackEvent = 'attempt' | 'reasoning' | 'receiving' | 'visible';
export function updateTurnFeedback(current: TurnFeedback, event: TurnFeedbackEvent): TurnFeedback {
  if (event === 'attempt') return 'waiting';
  if (event === 'visible') return 'visible';
  if (current === 'visible') return current;
  if (event === 'receiving') return 'receiving';
  return current === 'receiving' ? current : 'reasoning';
}
export function visibleTurnStatus(
  phase: TurnFeedback, paused: boolean, tools: boolean, retry: boolean,
): { code: string; label: string; moves: boolean } | undefined {
  if (paused) return { code: 'paused', label: '已暂停', moves: false };
  if (retry) return { code: 'retry', label: '正在自动重试', moves: true };
  if (tools) return { code: 'tools', label: '正在使用工具', moves: true };
  if (phase === 'visible') return;
  return { code: phase, label: phase === 'reasoning' ? '正在思考' : phase === 'receiving' ? '正在接收回复' : '正在等待回复', moves: true };
}
