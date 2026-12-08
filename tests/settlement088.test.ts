// 088 · B 工位产品功能与兼容：待核对关闭流、决定进 decisions 数组、
// 正文金额降噪（本轮是否在谈交易）、裸 [选] 头选项解析。
// 五维口径见 work/agents/codex/088-product-report.md：E13 下除财产维随已核实交易净变 ±1 外
// 其余四维不动——没有已核实事实来源，不补机械公式；此处不立测试（无行为可钉）。
import { describe, expect, test } from 'bun:test';
import { newGameState } from '../src/wanshi/types';
import { closePendingEntry, isPendingLedgerEntry, ledgerCurrencyNames } from '../src/wanshi/core/ledger';
import { checkProseAmounts, settleTurn } from '../src/wanshi/core/settlement';
import { BlockParser, newCtx } from '../src/wanshi/protocol/parser';

const amountPending = (r: ReturnType<typeof settleTurn>) =>
  r.pending.filter(p => p.reason.startsWith('正文金额'));

describe('088 待核对关闭流', () => {
  const pendingState = () => {
    const st = newGameState();
    st.ledger = { entries: [], pending: [
      { id: 'settle:T1:0', raw: '七块下品灵石', reason: '正文金额与本轮账目不一致或账目未知' },
      { id: 'settle:T1:1', raw: '登场|老赵|守山老杂役', reason: '格式错误或事实含糊，作废并标记未知' },
    ] };
    return st;
  };
  test('关闭一条：只写 closedBy，不改 raw/reason、不删条目、不碰流水', () => {
    const st = pendingState();
    expect(closePendingEntry(st, 'settle:T1:0')).toBe(true);
    expect(st.ledger!.pending![0].closedBy).toBe('player');
    expect(st.ledger!.pending![0].raw).toBe('七块下品灵石');
    expect(st.ledger!.pending).toHaveLength(2);
    expect(st.ledger!.entries).toHaveLength(0);
    // 关闭后不再列出（pendingList / 提示词注入同款过滤口径）
    expect(st.ledger!.pending!.filter(e => !e.closedBy)).toHaveLength(1);
    expect(st.ledger!.pending!.filter(e => !e.closedBy)[0].id).toBe('settle:T1:1');
  });
  test('重复关闭返回 false，原 closedBy 不动；未知 id 返回 false，状态不动', () => {
    const st = pendingState();
    expect(closePendingEntry(st, 'settle:T1:0', 'player')).toBe(true);
    expect(closePendingEntry(st, 'settle:T1:0', 'other')).toBe(false);
    expect(st.ledger!.pending![0].closedBy).toBe('player');
    expect(closePendingEntry(st, 'settle:T9:9')).toBe(false);
    expect(st.ledger!.pending).toHaveLength(2);
  });
  test('程序侧关闭也走同一口子：closedBy 可写核销方', () => {
    const st = pendingState();
    expect(closePendingEntry(st, 'settle:T1:1', 'L2:2:!1')).toBe(true);
    expect(st.ledger!.pending![1].closedBy).toBe('L2:2:!1');
  });
  test('旧档 pending 无 closedBy：校验通过、照常列出', () => {
    const st = pendingState();
    for (const e of st.ledger!.pending!) {
      expect(isPendingLedgerEntry(e)).toBe(true);
      expect(e.closedBy).toBeUndefined();
    }
    expect(st.ledger!.pending!.filter(e => !e.closedBy)).toHaveLength(2);
  });
  test('重放不复活：同一输入两次 settleTurn，待核对内容逐项相同（engine 按 id 去重，关闭过的 id 不会重进）', () => {
    const raw = '妇人付清了药钱。\n[报]\n决定|卖出部分灵药';
    const a = settleTurn(newGameState(), raw, { turn: 1 });
    const b = settleTurn(newGameState(), raw, { turn: 1 });
    expect(b.pending).toEqual(a.pending);
    expect(a.pending).toHaveLength(1);
  });
});

describe('088 决定进 decisions 数组', () => {
  test('[报] 决定行 append 进 decisions，快照读的就是它；大事记仍同步写', () => {
    const st = newGameState();
    st.decisions = [
      { type: 'state', text: '开局决定一', at: 0 },
      { type: 'state', text: '开局决定二', at: 0 },
    ];
    const r = settleTurn(st, '正文。\n[报]\n决定|三天内把灵石凑齐', { turn: 3 });
    expect(r.candidate.decisions).toHaveLength(3);
    expect(r.candidate.decisions[2]).toEqual({ type: 'decision', text: '三天内把灵石凑齐', at: 3 });
    expect(r.candidate.chronicle['大事记']).toContain('T3·[报] 决定|三天内把灵石凑齐');
  });
  test('同一决定不重复进：同轮重报、跨轮重报都只留一条', () => {
    const first = settleTurn(newGameState(), '正文。\n[报]\n决定|三天内把灵石凑齐\n决定|三天内把灵石凑齐', { turn: 1 });
    expect(first.candidate.decisions.filter(d => d.type === 'decision')).toHaveLength(1);
    const second = settleTurn(first.candidate, '正文。\n[报]\n决定|三天内把灵石凑齐\n决定|另寻送信途径', { turn: 2 });
    const mine = second.candidate.decisions.filter(d => d.type === 'decision');
    expect(mine).toHaveLength(2);
    expect(mine.map(d => d.text)).toEqual(['三天内把灵石凑齐', '另寻送信途径']);
  });
  test('承诺/钩子不进 decisions（它们走 openItems），沉默轮不追加决定', () => {
    const r = settleTurn(newGameState(), '正文。\n[报]\n承诺|明日答复\n钩子|日落前寻找带信的人\n决定|先去送信', { turn: 1 });
    expect(r.candidate.decisions).toHaveLength(1);
    expect(r.candidate.openItems).toHaveLength(2);
    const silent = settleTurn(newGameState(), '正文。\n[报]\n决定|先去送信', { turn: 1, isSilentInput: true });
    expect(silent.candidate.decisions).toHaveLength(0);
  });
});

describe('088 正文金额降噪：本轮是否在谈交易', () => {
  // 50 轮语料里的 9 条噪音原句（082 复现数）：门槛、估值、盘算、回想、议价报价，无一笔是本轮成交。
  const NOISE = [
    '进内门要十块下品灵石。',
    '一块下品灵石，够一个凡人吃上一个月。',
    '可一块下品灵石抵得上凡人一月口粮，交出去便是交出去了，如今请大夫也要算着来。',
    '“这样，我给你一块下品灵石。”',
    '七块下品灵石，照山下的价，一块便够凡人吃一月。',
    '十块下品灵石，够一个凡人吃上十个月。',
    '张飞从凡俗来，知道一块下品灵石抵得上凡人一个月的口粮，也知道口粮吃完了，人还得接着活。',
    '山脚下有人替修士挑过水，回来跟邻居说，米铺里一块下品灵石换得的粮食，够一个人吃上一个月。',
  ];
  test('9 条噪音原句：无方向动词、不在交易轮里，一条都不进待核对', () => {
    const st = newGameState();
    for (const prose of NOISE) expect(checkProseAmounts(prose, [], st)).toEqual([]);
    // 整轮口径：同样 9 句走 settleTurn（无 [报] 交易、无流水）也是 0 条
    const r = settleTurn(newGameState(), `${NOISE.join('\n')}\n[报]\n钩子|明日再议`, { turn: 1 });
    expect(amountPending(r)).toEqual([]);
  });
  test('真成交不漏：方向动词在金额前，无账可对仍进待核对', () => {
    const st = newGameState();
    const cur = ledgerCurrencyNames(st)[0];
    expect(checkProseAmounts(`付了8${cur}`, [], st)).toHaveLength(1);
    expect(checkProseAmounts(`他花了8块${cur}买下丹药。`, [], st)).toHaveLength(1);
    expect(checkProseAmounts(`妇人付清了七块${cur}。`, [], st)).toHaveLength(1);
  });
  test('交易轮里仍对账：[报] 有交易行时，无方向动词的金额错配也捉', () => {
    const st = newGameState();
    const cur = ledgerCurrencyNames(st)[0];
    st.ledger = { entries: [{ id: 'initial', kind: 'income', amount: 100, currency: cur, desc: '初始收入', turn: 0, at: 0, raw: '初始收入' }] };
    st.dash.items = [{ name: '灵药', qty: 1, desc: '灵药' }];
    // 账上买 9，柜上摆着七块——金额对不上，仍进待核对
    const r = settleTurn(st, `七块${cur}摆在柜上。\n[报]\n交易|买|贺四|灵药|1|9|${cur}`, { turn: 1 });
    expect(amountPending(r)).toHaveLength(1);
  });
  test('成交轮里仍对账：正文有未入账成交信号时，阈值提及也不放过', () => {
    const r = settleTurn(newGameState(), '妇人付清了药钱。进内门要十块下品灵石。\n[报]\n决定|卖出部分灵药', { turn: 1 });
    expect(r.pending.some(p => p.reason.startsWith('成交已发生'))).toBe(true);
    expect(amountPending(r)).toHaveLength(1);
  });
  test('已知漏口（钉住，不悄悄放过）：金额写在动词前、[报] 又没报交易时，会漏', () => {
    const r = settleTurn(newGameState(), '七块下品灵石，他付给了贺四。\n[报]\n决定|卖出部分灵药', { turn: 1 });
    expect(amountPending(r)).toEqual([]);
  });
});

describe('088 裸 [选] 头：后面的裸选项行接进选项组', () => {
  function parseChoices(content: string) {
    const state = newGameState();
    state.messages.push({ role: 'user', content: '继续' });
    const ctx = newCtx(state);
    const parser = new BlockParser(ctx);
    parser.push(content, true);
    parser.commitTx();
    const block = ctx.blocks.find(b => b.type === 'choices') as { items: { title: string; detail: string; tone: string }[] } | undefined;
    return { items: block?.items ?? [], blocks: ctx.blocks };
  }
  test('50 轮 R1 原样：裸 [选] 头 + 4 行裸选项 → 4 个可点方向，没有“继续”占位', () => {
    const { items } = parseChoices('正文。\n[选]\n在山门等候 :: 等老赵遇见合适的人，再决定是否托信\n再问老赵 :: 弄清他打算托什么人带信\n询问守门弟子 :: 再试着问送信进门的办法\n暂且收好信 :: 日落前另寻送信的途径\n[报]\n钩子|日落前寻找带信的人');
    expect(items).toHaveLength(4);
    expect(items.map(i => i.title)).toEqual(['在山门等候', '再问老赵', '询问守门弟子', '暂且收好信']);
    expect(items[0].detail).toBe('等老赵遇见合适的人，再决定是否托信');
    expect(items.every(i => i.tone === 'warm')).toBe(true);
  });
  test('裸 [选] 头后一行选项都没有：0 个方向，不补占位按钮', () => {
    const { items } = parseChoices('正文。\n[选]\n[报]\n钩子|日落前寻找带信的人');
    expect(items).toHaveLength(0);
  });
  test('逐行 [选] 写法不受影响；[报] 之后的裸 :: 行不再接进选项', () => {
    const { items } = parseChoices('正文。\n[选] 托人带口信 :: 告知送信地点\n[选] 暂不托信 :: 让挑担人先下山\n[报]\n钩子|挑担人等待答复\n再问老赵 :: 弄清他打算托什么人');
    expect(items).toHaveLength(2);
    expect(items.map(i => i.title)).toEqual(['托人带口信', '暂不托信']);
  });
  test('没有 [选] 头的裸 :: 行仍是正文，不编选项', () => {
    const { items, blocks } = parseChoices('他想了想，低声说。\n问问价 :: 再作打算\n[报]\n钩子|明日再议');
    expect(items).toHaveLength(0);
    expect(blocks.some(b => b.type === 'prose')).toBe(true);
  });
});
