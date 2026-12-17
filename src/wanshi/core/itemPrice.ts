// 行囊单价字段化（U05-FAST 真实存档算总价）：DashItem.price 是最近一次已知
// 成交单价（结算买/卖 amount÷quantity 写入，priceCurrency 记币种），供 GenUI
// repeat 逐项加权 multiply(数量, price) 算总价。旧档单价只写在 desc 文本里
// （如「单价10灵石」），投影层（visibleFacts/事实锚点）用本提取器派生 price，
// 不改存档、不编价：只认显式单价措辞，普通数字（年份/品级/数量）不提取。
// desc 带隐藏标记（hidden/private/secret/幕后/隐藏）整段视为不可见：不提取、
// 不进上下文（与 facts.ts hidden 过滤同口径）。

const HIDDEN_MARK = /hidden|private|secret|幕后|隐藏/i;

/** desc 是否可进模型上下文（无隐藏标记）。 */
export function visibleDesc(desc: unknown): string {
  if (typeof desc !== 'string') return '';
  const text = desc.replace(/\s+/g, ' ').trim();
  return text && !HIDDEN_MARK.test(text) ? text : '';
}

// 显式单价措辞：单价/每件/每份/每斤/每株/每枚/每颗/每瓶/收购价/售价/市价 + 数字。
// 数字可带小数；紧跟的币种词只取 1–4 个汉字且不含连接词，取不到不猜。
const UNIT_PRICE_RE = /(?:单价|每件|每份|每斤|每株|每枚|每颗|每瓶|每张|收购价|售价|市价)\s*[:：]?\s*(?:约|大约)?\s*(\d+(?:\.\d+)?)\s*([\u4e00-\u9fff]{1,4})?/;

export interface DerivedPrice { price: number; priceCurrency?: string }

export function extractUnitPrice(desc: unknown): DerivedPrice | undefined {
  const text = visibleDesc(desc);
  if (!text) return undefined;
  const m = UNIT_PRICE_RE.exec(text);
  if (!m) return undefined;
  const price = Number(m[1]);
  if (!Number.isFinite(price) || price < 0) return undefined;
  // 币种候选须像币种（含石/币/钱/金/银/铜/元/两/文/晶/玉/点/分）才收，
  // 否则是后文普通词（如「单价10，品质上乘」），不猜币种。
  const rawCur = m[2]?.replace(/一[枚件份斤株颗瓶张个].*$/, '');
  const cur = rawCur && /[石币钱金银铜元两文晶玉点分]/.test(rawCur) ? rawCur : undefined;
  return cur ? { price, priceCurrency: cur } : { price };
}

/** 物品的已知单价：字段优先，缺失时从 desc 派生；都没有返回 undefined（不编）。 */
export function knownUnitPrice(item: {
  price?: unknown; priceCurrency?: unknown; desc?: unknown;
}): DerivedPrice | undefined {
  if (typeof item.price === 'number' && Number.isFinite(item.price) && item.price >= 0) {
    return {
      price: item.price,
      ...(typeof item.priceCurrency === 'string' && item.priceCurrency
        ? { priceCurrency: item.priceCurrency } : {}),
    };
  }
  return extractUnitPrice(item.desc);
}
