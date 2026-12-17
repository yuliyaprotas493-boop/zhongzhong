// 玩家面记事（绽验收 2026-12-12）：卷宗是主持后台账，整册原文不得进玩家面。
// 只取大事记（已发生事件）最近几行；带后台/未知标记的行整行剥掉，fail-closed。
const SECRET_LINE = /仅后台|主角未知|仅主持|主持可见|未公开|hidden/i;

export function playerChronicleNotes(
  chronicle: Record<string, string> | undefined | null,
  _genre?: string,
  limit = 2,
): string[] {
  const book = chronicle?.['大事记'];
  if (typeof book !== 'string') return [];
  return book.split('\n')
    .map(line => line.trim())
    .filter(line => line && !SECRET_LINE.test(line))
    .slice(-Math.max(0, limit))
    .reverse();
}
