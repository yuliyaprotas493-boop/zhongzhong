/** 中文数字解析（位权算法；一至九十九，百/千/万顺带）。
 * REPORT-284 从 settlement.ts 提出共享：金额与天数同源，
 * 解析器宽容多接一种写法，不逼模型只写阿拉伯数字。 */
const CN_DIGIT: Record<string, number> = {
  一: 1, 二: 2, 三: 3, 四: 4, 五: 5,
  六: 6, 七: 7, 八: 8, 九: 9, 两: 2,
};

export function parseChineseNumber(s: string): number | undefined {
  let total = 0, section = 0, num = 0, hasNum = false, seen = false;
  for (const ch of s) {
    if (ch === '零' || ch === '〇') continue;
    const d = CN_DIGIT[ch];
    if (d !== undefined) { num = d; hasNum = true; seen = true; continue; }
    const unit = ({ 十: 10, 百: 100, 千: 1000 } as Record<string, number>)[ch];
    if (unit !== undefined) {
      section += (hasNum ? num : 1) * unit;
      num = 0; hasNum = false; seen = true; continue;
    }
    if (ch === '万') {
      total += (section + (hasNum ? num : 0)) * 10000;
      section = 0; num = 0; hasNum = false; seen = true; continue;
    }
    return undefined;
  }
  if (!seen) return undefined;
  return total + section + (hasNum ? num : 0);
}

/** 天数 token：阿拉伯（含小数/负号）/中文整数/中文小数/半。
 * 「三天半」的尾半由调用方正则拆出后加 0.5，不在此猜。
 * REPORT-285：中文小数一点五/零点五/十二点二五接住——
 * 整数部走 parseChineseNumber，小数部逐位数字（含零），
 * 一点/点五/一点十等坏小数不猜，仍回 undefined 计 invalid。 */
export function parseDayCount(token: string): number | undefined {
  const t = token.trim();
  if (t === '半') return 0.5;
  if (t === '零' || t === '〇') return 0;
  if (/^-?\d+(?:\.\d+)?$/.test(t)) return Number(t);
  // REPORT-286：负中文天数与阿拉伯负数同口径（负三=-3），
  // 调用方范围校验照旧拒负推进并计 invalid 回响。
  if (t.startsWith('负')) {
    const v = parseDayCount(t.slice(1));
    return v === undefined ? undefined : -v;
  }
  // REPORT-286：分数天数三分之二/一又三分之一/1/3 接住；
  // 分母零、缺分子分母不猜。分子可为零（三分之零=0）。
  const arabFrac = t.match(/^(\d+)\/(\d+)$/);
  if (arabFrac) {
    const den = Number(arabFrac[2]);
    return den === 0 ? undefined : Number(arabFrac[1]) / den;
  }
  const cnFrac = t.match(
    /^(?:([一二三四五六七八九十百千万两]+)又)?([一二三四五六七八九十百千万两]+)分之([一二三四五六七八九十百千万零〇两]+)$/);
  if (cnFrac) {
    const whole = cnFrac[1] === undefined
      ? 0 : parseChineseNumber(cnFrac[1]);
    const den = parseChineseNumber(cnFrac[2]);
    const num = /^[零〇]+$/.test(cnFrac[3])
      ? 0 : parseChineseNumber(cnFrac[3]);
    if (whole === undefined || den === undefined
      || num === undefined || den === 0) return undefined;
    return whole + num / den;
  }
  const dec = t.match(
    /^([一二三四五六七八九十百千万零〇两]+)点([零〇一二三四五六七八九]+)$/);
  if (dec) {
    // 零点五：整数部纯零，金额同源解析不计 seen，天数面单独接。
    const intPart = /^[零〇]+$/.test(dec[1])
      ? 0 : parseChineseNumber(dec[1]);
    if (intPart === undefined) return undefined;
    let frac = 0, scale = 1;
    for (const ch of dec[2]) {
      scale /= 10;
      frac += (ch === '零' || ch === '〇' ? 0 : CN_DIGIT[ch]) * scale;
    }
    return intPart + frac;
  }
  if (/^[一二三四五六七八九十百千万零〇两]+$/.test(t))
    return parseChineseNumber(t);
  return undefined;
}

/** 时长 token 带单位换算天数（REPORT-287）：天/日=1、
 * 周=7、旬=10 确定性换算，尾半加半个单位（一周半
 * =10.5）；月/年历法不定（大小月/闰年、题材历法各异）
 * 不猜，回 undefined 计 invalid。REPORT-288：时辰=1/12、
 * 小时=1/24 同路。无单位回 undefined，
 * 裸数字旧口径由调用方另走 parseDayCount。 */
export function parseDurationDays(token: string): number | undefined {
  const m = token.replace(/\s+/g, '')
    .match(/^(.+?)(时辰|小时|天|日|周|旬)(半)?$/);
  if (!m) return undefined;
  const factor = m[2] === '周' ? 7 : m[2] === '旬' ? 10
    : m[2] === '时辰' ? 1 / 12 : m[2] === '小时' ? 1 / 24 : 1;
  // REPORT-288：三个时辰/半个时辰/一个半小时的「个」与
  // 单位前尾半同接；刻古今两义、分钟远低于半天刻度不猜。
  let numStr = m[1], extraHalf = 0;
  if (numStr.endsWith('个半')) {
    extraHalf = 0.5; numStr = numStr.slice(0, -2);
  } else if (numStr.endsWith('个')) numStr = numStr.slice(0, -1);
  const n = parseDayCount(numStr);
  if (n === undefined) return undefined;
  return (n + extraHalf) * factor + (m[3] ? factor / 2 : 0);
}
