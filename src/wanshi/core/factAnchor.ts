// v1.3.132 P0 事实锚定（绽定）：首轮和重试轮必须具备可靠的事实输入。
// 从 GameState 程序化拼一份事实锚点：主角身份、年龄、关系、能力、持有物、实际资产。
// 位置在存档里没有可靠来源，写“未知”，不编；不知道的一律写“未知”，不许模型补造。
// 锚点只列程序已存的事实（创角定案、抽定身份、修行状态、结构账、行囊、已登记人物），
// 不读正文、不推测。回放幂等不受影响：锚点只进提示词，不写存档、不新增写入路径。
import type { GameState } from '../types';
import { characterCoreRows, peekTujian } from './tujian';
import { defaultCurrencyFor, ledgerCurrencyNames, readLedgerAccount } from './ledger';
import { readSceneAnchor } from './sceneAnchor';
import { knownUnitPrice, visibleDesc } from './itemPrice';
import { omittedNote, truncExcerpt } from './mind/omittedNote';
import { buildPowerEconomyAnchor } from './xianxiaEconomy';
import { buildOpeningDiversityHint, buildNameReserveHint } from './openingDiversity';

function charValue(st: GameState, key: string): string {
  const value = st.character?.[key];
  return typeof value === 'string' && value.trim() ? value.trim() : '';
}

export function buildFactAnchor(st: GameState): string {
  if (st.phase !== 'life') return '';
  const innerNature = charValue(st, '内在性格');
  const outerNature = charValue(st, '外在性格');
  const voiceLine = charValue(st, '声口');
  const reputation = charValue(st, '风评');
  const identityEntries = Object.entries(st.character ?? {})
    .filter(([key, value]) => key !== '内在性格' && key !== '外在性格' && key !== '声口' && key !== '风评' && typeof value === 'string' && value.trim())
    .slice(0, 12)
    .map(([key, value]) => `${key}：${String(value).trim()}`);
  const identity = identityEntries.length ? identityEntries.join('，') : '未记录';
  const natureParts = [
    ...(innerNature ? [`内在=${innerNature}`] : []),
    ...(outerNature ? [`外在=${outerNature}`] : []),
    ...(voiceLine ? [`声口=${voiceLine}`] : []),
    ...(reputation ? [`风评=${reputation}`] : []),
  ];
  const natureHint = !voiceLine && (innerNature || outerNature)
    ? '；首幕须据内在／外在拟定一句主角说话习惯与底线，写入 [角色] 声口 :: …'
    : '';
  const natureLine = natureParts.length
    ? `性格底色：${natureParts.join('｜')}（每一轮主角的念头、语气、手段、[选] 选项及在场者投机／对立反应须紧扣此项；若风评与内在性格有反差，旁人须有所察觉或点破，严禁漂回温吞模板${natureHint}）`
    : '';
  const auditNudge = st.natureAudit?.nudge?.trim()
    ? `性格纠偏（上幕巡检）：${st.natureAudit.nudge.trim()}`
    : '';
  const openingDiversity = buildOpeningDiversityHint(st);
  const nameReserve = buildNameReserveHint(st);
  const draw = st.identityDraw ? `；抽定身份：${st.identityDraw}` : '';
  const realm = st.cultivation?.realm
    ? `${st.cultivation.realm}${st.cultivation.realmTier ?? ''}${st.cultivation.status ? `（${st.cultivation.status}）` : ''}`
    : '未记录';
  const accounts = ledgerCurrencyNames(st).map(currency => {
    const account = readLedgerAccount(st.ledger?.entries ?? [], currency, defaultCurrencyFor(st));
    return account.balance !== undefined ? `${currency}：余额 ${account.balance}；欠账 ${account.debt}` : '';
  }).filter(Boolean);
  // 持有物带 desc 与已知单价进上下文（真实存档算总价）：desc 经 hidden 过滤、
  // 压成一行并截断；单价字段优先、旧档从 desc 派生，没有就不写、不编。
  const allItems = st.dash?.items ?? [];
  const items = allItems.slice(0, 8).map(item => {
    const known = knownUnitPrice(item);
    // desc 里的单价短语已单列，剥掉防重复，其余说明保留。
    const descFull = visibleDesc(item.desc)
      .replace(/(?:单价|每件|每份|每斤|每株|每枚|每颗|每瓶|每张|收购价|售价|市价)\s*[:：]?\s*(?:约|大约)?\s*\d+(?:\.\d+)?\s*[\u4e00-\u9fff]{0,4}/, '')
      .replace(/^[，,；;、。\s]+|[，,；;、。\s]+$/g, '');
    // REPORT-209/222：说明截 40 字报未列字数，不静默截断。
    const desc = truncExcerpt(descFull, 40);
    const parts = [
      ...(known ? [`单价${known.price}${known.priceCurrency ?? ''}`] : []),
      ...(desc ? [desc] : []),
    ];
    return parts.length ? `${item.name}×${item.qty}（${parts.join('；')}）` : `${item.name}×${item.qty}`;
  });
  // 102：已抵押的物品单独列出来——押物还在行囊里，但卖不得、再押不得，模型别再拿它成交。
  const pledges = (st.pledges ?? [])
    .filter(p => p.qty - (p.releasedQty ?? 0) > 0)
    .map(p => `${p.item}×${p.qty - (p.releasedQty ?? 0)}（押给${p.party}）`);
  const allDashPeople = st.dash?.people ?? [];
  const dashPeople = allDashPeople.slice(0, 6).map(person => `${person.name}（${person.role || '关系未记'}）`);
  const allBookPeople = Object.values(peekTujian(st).entries)
    .filter(entry => entry.kind === '人物' && !dashPeople.some(p => p.startsWith(entry.name)));
  const bookPeople = allBookPeople
    .slice(0, 6).map(entry => {
      const rows = characterCoreRows(entry.core?.known);
      const known = rows.slice(0, 2).map(([, value]) => value).join('，');
      // REPORT-211：每人已知帽 2 之外明说，不静默截断。
      const note = rows.length > 2 ? omittedNote(rows.length - 2) : '';
      return known ? `${entry.name}（${known}${note}）` : entry.name;
    });
  const people = [...dashPeople, ...bookPeople];
  // 171 4c：近期相关人物只是弱线索（不代表在场），没有就不列；位置仍无可靠来源，写未知、不编，
  // 不再要求模型“按本轮正文实际地点写”（空指，已删）。
  const scene = readSceneAnchor(st);
  const recentPeople = scene.recentPeople;
  return [
    '# 本轮事实锚点（程序核对的事实，不许改写；不知道的写“未知”，不许补造）',
    `人物事实：${identity}${draw}`,
    ...(natureLine ? [natureLine] : []),
    ...(auditNudge ? [auditNudge] : []),
    ...(openingDiversity ? [openingDiversity] : []),
    ...(nameReserve ? [nameReserve] : []),
    ...(st.cultivation?.realm ? [`当前阶位：${realm}`] : []),
    `资产：${accounts.length ? accounts.join('；') : '未知（结构账无明确收入，不编数）'}`,
    ...buildPowerEconomyAnchor(st),
    `持有物：${items.length ? items.join('、') + (allItems.length > items.length ? omittedNote(allItems.length - items.length) : '') : '未登记'}`,
    ...(pledges.length ? [`已抵押：${pledges.join('、')}（押物卖不得、再押不得）`] : []),
    `已登记人物：${people.length ? people.join('；') + ((allDashPeople.length - dashPeople.length) + (allBookPeople.length - bookPeople.length) > 0 ? omittedNote((allDashPeople.length - dashPeople.length) + (allBookPeople.length - bookPeople.length)) : '') : '未登记（只用玩家输入与创角定案里提到的关系，不编）'}`,
    ...(recentPeople.length ? [`近期相关人物（不代表在场）：${recentPeople.join('、')}${scene.recentPeopleOmitted > 0 ? omittedNote(scene.recentPeopleOmitted) : ''}`] : []),
    '位置：未知（不编）',
  ].join('\n');
}
