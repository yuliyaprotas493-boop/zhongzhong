// REPORT-201：投影截断明说。五块投影（信念/承诺/欲望/
// 时间/资产）超字数/条数帽时尾行明说未列条数，模型不把
// 没列当不存在。只计可见候选被帽截数：不在场/秘密/无接地
// 不计数（计数本身即泄漏面）。装得下时无尾行，文本逐字
// 不变；尾行长度预留在选取预算内，块总长仍不超帽。

/** 截断尾行文本。 */
export const omittedNote = (n: number): string =>
  `（另有${n}条未列，勿当不存在）`;

/** REPORT-212：字符截断尾行（案底/节选/上轮正文）。 */
export const excerptNote = (chars: number): string =>
  `（另有${chars}字未列，勿当不存在）`;

/** 按字符帽截断并明说未列字数；装得下逐字不变。 */
export const truncExcerpt = (text: string, cap: number): string =>
  text.length > cap ? text.slice(0, cap) + excerptNote(text.length - cap) : text;

/** REPORT-257：总长不超帽的截断明说（落档字段用）——
 * 明说尾行占帽内空间，shown+未列恒等于原文全量；
 * 装得下逐字不变。cap 须大于尾行长。 */
export function cappedExcerpt(text: string, cap: number): string {
  if (text.length <= cap) return text;
  let shown = cap;
  for (;;) {
    // REPORT-258：截断点落在代理对中间时退一字，未列计数随之补真，不留孤代理项。
    if (shown > 0 && shown < text.length
      && text.charCodeAt(shown - 1) >= 0xd800 && text.charCodeAt(shown - 1) <= 0xdbff
      && text.charCodeAt(shown) >= 0xdc00 && text.charCodeAt(shown) <= 0xdfff) shown--;
    const note = excerptNote(text.length - shown);
    if (shown + note.length <= cap) return text.slice(0, shown) + note;
    shown = cap - note.length;
  }
}

/** REPORT-258：上下文窗摘录明说——窗外前后字数都报，
 * shown+前未列+后未列恒等于原文全量；窗即全文时逐字不变。
 * 窗口边界落在代理对中间时向内收一字，计数随之补真。 */
export function windowExcerpt(text: string, start: number, end: number): string {
  let from = Math.max(0, Math.min(start, text.length));
  let to = Math.max(from, Math.min(end, text.length));
  if (from > 0 && from < text.length
    && text.charCodeAt(from) >= 0xdc00 && text.charCodeAt(from) <= 0xdfff) from++;
  if (to > from && to < text.length
    && text.charCodeAt(to - 1) >= 0xd800 && text.charCodeAt(to - 1) <= 0xdbff) to--;
  const prefix = from > 0 ? `（前有${from}字未列）` : '';
  const suffix = to < text.length ? excerptNote(text.length - to) : '';
  return prefix + text.slice(from, to) + suffix;
}

/** 选取时为尾行预留的字符数（含换行）：按候选总数位数
 * 上界预留，实际未列数位数不超候选总数。 */
export const omittedReserve = (candidateCount: number): number =>
  1 + omittedNote(Math.max(0, candidateCount)).length;

/** 行是否截断尾行（退役停双注入判定用：块带尾行说明有
 * 承诺被帽截，不算完整在场）。 */
export const isOmittedNote = (line: string): boolean =>
  /^（另有\d+条未列，勿当不存在）$/.test(line.trim());

/** REPORT-208：预截断明说——装配面先 slice 到帽再进
 * tier 的行（清账差异/账本货币/待清账预览），超帽尾行
 * 明说未列数，并带 205 尾行预留字段：总预算再裁展示行
 * 时未列数补真，shown+未列恒等于全量。装得下无尾行，
 * 逐字不变。omittedOverride 供分段预截（如 cleanup
 * 每页各截 3 行）报总未列数，lines 已是截后行。 */
export function cappedLines(
  lines: readonly string[],
  cap: number,
  omittedOverride?: number,
  nonCountableFirst = 0,
): {
  lines: string[];
  reserveTail: number;
  reserveExtra: number;
  tailRecount: (rejected: string[]) => string[];
} {
  const shown = omittedOverride === undefined
    ? lines.slice(0, Math.max(0, cap)) : [...lines];
  const omitted = omittedOverride
    ?? lines.length - shown.length;
  const out = omitted > 0
    ? [...shown, omittedNote(omitted)] : shown;
  return {
    lines: out,
    ...mindBlockTierFields(out, { nonCountableFirst }),
  };
}

const noteValue = (line: string): number =>
  Number(line.trim().match(/^（另有(\d+)条未列，勿当不存在）$/)?.[1] ?? 0);

/** REPORT-205：五块投影 tier 尾行字段——201 尾行在块内
 * 预留，但总预算 remaining 远小于块帽时 tier 按序裁行，
 * 尾行排最后被裁、未列数按块帽口径少报（204 清单同病
 * 五块版）。本字段给 budgetRequest 尾行预留与拒行重算：
 * 块尾已有尾行先占预算必进，展示行被总预算拒掉几条
 * 未列数补几条；块中尾行（如欲望块意图回响前的欲望
 * 尾行）被拒时其计数并入重算尾行、被选中时不重复计；
 * 原本无尾行被裁出未列时补上尾行（reserveExtra 预留
 * 补行空间）。nonCountableFirst 是块首不计条数的行数
 * （信念标题/时间头），被拒不进未列数。无拒行时重算
 * 返回原尾行，装得下逐字不变。 */
export function mindBlockTierFields(
  lines: readonly string[],
  opts?: { nonCountableFirst?: number },
): {
  reserveTail: number;
  reserveExtra: number;
  tailRecount: (rejected: string[]) => string[];
} {
  const trailingEmpty = lines.length && lines[lines.length - 1] === ''
    ? 1 : 0;
  const lastReal = lines[lines.length - 1 - trailingEmpty];
  const endNote = lastReal !== undefined && isOmittedNote(lastReal)
    ? noteValue(lastReal) : null;
  // 无尾行且无尾随空行时预留末行：budgetRequest 只在
  // reserveTail>0 时调 tailRecount，末行必进、补行附其后。
  const reserveTail = lines.length
    ? trailingEmpty + (endNote !== null || !trailingEmpty ? 1 : 0)
    : 0;
  const originalTail = reserveTail
    ? lines.slice(-reserveTail) : [];
  const nonCountable = new Set(
    lines.slice(0, Math.max(0, opts?.nonCountableFirst ?? 0)));
  const bodyCountable = lines.filter((l) =>
    l !== '' && !isOmittedNote(l) && !nonCountable.has(l)).length;
  const notesSum = lines.filter(isOmittedNote)
    .reduce((s, l) => s + noteValue(l), 0);
  return {
    reserveTail,
    // 尾行补行/计数变大预留空间，补行不撑爆总预算；块尾
    // 已有尾行时只预留计数位数增长的差额。
    reserveExtra: endNote !== null
      ? Math.max(0, omittedReserve(bodyCountable + notesSum)
        - omittedNote(endNote).length - 1)
      : omittedReserve(bodyCountable + notesSum),
    tailRecount: (rejected: string[]) => {
      if (!rejected.length) return [...originalTail];
      const extra = rejected.filter((l) =>
        l !== '' && !isOmittedNote(l) && !nonCountable.has(l)).length
        + rejected.filter(isOmittedNote)
          .reduce((s, l) => s + noteValue(l), 0);
      const tail = trailingEmpty ? [''] : [];
      if (endNote !== null)
        return [omittedNote(endNote + extra), ...tail];
      if (extra <= 0) return [...originalTail];
      return trailingEmpty
        ? [omittedNote(extra), ...tail]
        : [...originalTail, omittedNote(extra)];
    },
  };
}
