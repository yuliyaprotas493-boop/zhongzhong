// v1.3.132 P0 事实锚定（绽定）：首轮和重试轮必须具备可靠的事实输入。
// 从 GameState 程序化拼一份事实锚点：主角身份、年龄、关系、能力、持有物、实际资产。
// 位置在存档里没有可靠来源，写“未知”，不编；不知道的一律写“未知”，不许模型补造。
// 锚点只列程序已存的事实（创角定案、抽定身份、修行状态、结构账、行囊、已登记人物），
// 不读正文、不推测。回放幂等不受影响：锚点只进提示词，不写存档、不新增写入路径。
import type { GameState } from '../types';
import { characterCoreRows, peekTujian } from './tujian';
import { defaultCurrencyFor, ledgerCurrencyNames, readLedgerAccount } from './ledger';

function charValue(st: GameState, key: string): string {
  const value = st.character?.[key];
  return typeof value === 'string' && value.trim() ? value.trim() : '';
}

export function buildFactAnchor(st: GameState): string {
  if (st.phase !== 'life') return '';
  const age = charValue(st, '年龄') || (st.cultivation?.ageYears ? `${st.cultivation.ageYears}岁` : '');
  const identity = [
    charValue(st, '姓名') || '未知',
    charValue(st, '性别'),
    age,
    charValue(st, '灵根'),
    charValue(st, '天赋'),
    charValue(st, '出身'),
    charValue(st, '容貌特征'),
  ].filter(Boolean).join('，');
  const draw = st.identityDraw ? `；抽定身份：${st.identityDraw}` : '';
  const realm = st.cultivation?.realm
    ? `${st.cultivation.realm}${st.cultivation.realmTier ?? ''}${st.cultivation.status ? `（${st.cultivation.status}）` : ''}`
    : '未记录';
  const accounts = ledgerCurrencyNames(st).map(currency => {
    const account = readLedgerAccount(st.ledger?.entries ?? [], currency, defaultCurrencyFor(st));
    return account.balance !== undefined ? `${currency}：余额 ${account.balance}；欠账 ${account.debt}` : '';
  }).filter(Boolean);
  const items = (st.dash?.items ?? []).slice(0, 8).map(item => `${item.name}×${item.qty}`);
  // 102：已抵押的物品单独列出来——押物还在行囊里，但卖不得、再押不得，模型别再拿它成交。
  const pledges = (st.pledges ?? [])
    .filter(p => p.qty - (p.releasedQty ?? 0) > 0)
    .map(p => `${p.item}×${p.qty - (p.releasedQty ?? 0)}（押给${p.party}）`);
  const dashPeople = (st.dash?.people ?? []).slice(0, 6).map(person => `${person.name}（${person.role || '关系未记'}）`);
  const bookPeople = Object.values(peekTujian(st).entries)
    .filter(entry => entry.kind === '人物' && !dashPeople.some(p => p.startsWith(entry.name)))
    .slice(0, 6).map(entry => {
      const known = characterCoreRows(entry.core?.known).slice(0, 2).map(([, value]) => value).join('，');
      return known ? `${entry.name}（${known}）` : entry.name;
    });
  const people = [...dashPeople, ...bookPeople];
  return [
    '# 本轮事实锚点（程序核对的事实，不许改写；不知道的写“未知”，不许补造）',
    `主角：${identity}${draw}`,
    `境界：${realm}`,
    `资产：${accounts.length ? accounts.join('；') : '未知（结构账无明确收入，不编数）'}`,
    `持有物：${items.length ? items.join('、') : '未登记'}`,
    ...(pledges.length ? [`已抵押：${pledges.join('、')}（押物卖不得、再押不得）`] : []),
    `已登记人物：${people.length ? people.join('；') : '未登记（只用玩家输入与创角定案里提到的关系，不编）'}`,
    '位置：未知（按本轮正文实际地点写，不编）',
  ].join('\n');
}
