import { safeClone } from '../../core/safeClone';
import { knownUnitPrice, visibleDesc } from '../../core/itemPrice';
import { STAT_META, statDataRef } from '../../text/statsMeta';

/**
 * facts 可见性过滤层（审判 R4/R5：隐藏泄露）。
 * 宿主上下文只给模型组合「玩家已知」的事实：整包 safeClone 会把
 * character 任意字段、dash 人物 note、图鉴 core.hidden 一并漏出去。
 * 规则（通用层，不写题材概念）：
 * - 递归剔除键名含 hidden/private/secret 或以「幕后」「隐藏」开头的字段；
 * - dash.people 投影掉 note（人物私记不进宿主事实）；
 * - 其余结构原样保留（校验层靠 dash 名单、ledger/tujian 条目核验事实）。
 */
const HIDDEN_KEY = /hidden|private|secret/i;
const isHiddenKey = (key: string) => HIDDEN_KEY.test(key) || key.startsWith('幕后') || key.startsWith('隐藏');

function stripHidden(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripHidden);
  if (!value || typeof value !== 'object') return value;
  const out: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
    if (isHiddenKey(key)) continue;
    out[key] = stripHidden(v);
  }
  return out;
}

export function visibleFacts(state: {
  character: unknown; dash: unknown; stats: unknown; ledger?: unknown; tujian?: unknown;
}) {
  const cloned = safeClone({
    character: state.character,
    dash: state.dash,
    stats: state.stats,
    ledger: state.ledger,
    tujian: state.tujian,
  }) as Record<string, unknown>;
  const facts = stripHidden(cloned) as typeof cloned & {
    dash?: { people?: Record<string, unknown>[]; items?: unknown[] };
  };
  // 单价字段化投影：旧档 price 只在 desc 文本里时派生 price 进可见事实
  // （不改存档）；desc 带隐藏标记不派生（knownUnitPrice 内过滤）。
  if (Array.isArray(facts.dash?.items)) {
    facts.dash.items = facts.dash.items.map(item => {
      if (!item || typeof item !== 'object') return item;
      const rec = item as Record<string, unknown>;
      const known = knownUnitPrice(rec);
      // desc 带隐藏标记整段抹掉：DataRef .desc 也读不到隐藏底细。
      const desc = typeof rec.desc === 'string' && !visibleDesc(rec.desc) && rec.desc.trim() ? '' : rec.desc;
      return { ...rec, desc, ...(known && rec.price !== known.price ? known : {}) };
    });
  }
  if (Array.isArray(facts.dash?.people)) {
    facts.dash.people = facts.dash.people.map(person => {
      if (!person || typeof person !== 'object') return person;
      const { note: _note, ...rest } = person;
      return rest;
    });
  }
  return facts as {
    character: Record<string, unknown>;
    dash: { people: Record<string, unknown>[]; items: Record<string, unknown>[] };
    stats: Record<string, unknown>;
    ledger?: { entries?: { id?: string; amount: number }[] };
    tujian?: { entries?: Record<string, Record<string, unknown>> };
  };
}

/**
 * 宿主数据形状（人生轮上下文注入）：dash.items / dash.people 的可见字段形状，
 * 让模型知道 repeat/DataRef 能引哪些字段，不靠猜。只列字段名与类型、不带值
 * （值在事实锚点里）；字段集从 visibleFacts 实际数据取并集，hidden/private/
 * secret/幕后/隐藏 与人物 note 已被 visibleFacts 剔除，形状里不会出现。
 * 集合为空时给规范字段（DashItem/DashPerson 可见部分），形状稳定不随存档漂移。
 * 加权总价教学随形状走（协议字数预算已满）：multiply 两因子都是逐项向量时
 * 宿主自动逐项加权 sum，模型只写 multiply(ref 数量, ref 单价字段名)。
 */
const CANONICAL_SHAPE: Record<'items' | 'people', [string, string][]> = {
  items: [['name', 'string'], ['qty', 'number'], ['desc', 'string'], ['price', 'number']],
  people: [['name', 'string'], ['role', 'string'], ['val', 'number']],
};
function shapeOf(rows: unknown, canonical: [string, string][]): string {
  const list = Array.isArray(rows) ? rows : [];
  const fields = new Map<string, string>();
  for (const row of list) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
    for (const [key, value] of Object.entries(row as Record<string, unknown>)) {
      if (isHiddenKey(key) || key === 'note') continue;
      const type = Array.isArray(value) ? 'array' : typeof value;
      if (type === 'string' || type === 'number' || type === 'boolean') {
        if (!fields.has(key)) fields.set(key, type);
      }
    }
  }
  const shown = fields.size ? [...fields.entries()] : canonical;
  return `[${list.length}] 每项 ${shown.map(([k, t]) => `${k}:${t}`).join(' ')}`;
}
export function hostDataShape(state: {
  character: unknown; dash: unknown; stats: unknown; ledger?: unknown; tujian?: unknown;
}): string {
  const facts = visibleFacts(state);
  const statPaths = (Object.keys(STAT_META) as (keyof typeof STAT_META)[])
    .filter(key => Number.isFinite(facts.stats?.[key]))
    .map(key => `${statDataRef(key)}=${STAT_META[key][0]}`);
  return [
    '# 宿主数据形状（GenUI repeat/DataRef 只引列出的字段；值以事实锚点与存档为准，不写死）',
    `dash.items${shapeOf(facts.dash?.items, CANONICAL_SHAPE.items)}`,
    `dash.people${shapeOf(facts.dash?.people, CANONICAL_SHAPE.people)}`,
    `可读取的五维(仅实际存在)：${statPaths.join('、') || '无'}。`,
    '逐项加权总价：树外 derived 写 multiply(ref 数量, ref 单价字段名) 或 multiply(ref 数量, {data:".单价字段名"})，宿主自动逐项乘再 sum；不要写合计×合计。',
    '逐项数量/分配只在 repeat 模板里写一个 state 键（如 {"数量":0}）并在模板内绑定它，宿主逐项克隆成 数量-0/-1/…、树外 ref 数量即逐项合计；不要按人名/货名逐个具名键。',
  ].join('\n');
}
