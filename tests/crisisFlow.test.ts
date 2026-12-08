import assert from 'node:assert/strict';
import { test } from 'node:test';
import { crisisFingerprint, readCrisis, settleCrisis, RULING_LABEL, type Approach } from '../src/wanshi/core/crisis';
import { Engine, type TurnAttempt, type TurnOptions } from '../src/wanshi/core/engine';
import { activeSlot, captureTurnHead, loadApis, loadSaves, loadState, saveState, saveTurnCandidate } from '../src/wanshi/core/storage';
import { BlockParser, newCtx } from '../src/wanshi/protocol/parser';
import { KEY } from '../src/wanshi/text/storageKeys';
import { newGameState, type GameState } from '../src/wanshi/types';

const clue = '闸门已经封死，河水漫过了第三截木桩。';
const preparation = '苇汊的旧篷船还系在浅水处。';
const scene = { goals: '救段砚与送盐册出城，最后一班船只等片刻', clue, danger: 'lethal', retreat: 'closed',
  opposition: '巡丁要截住盐册和知道账目来路的人', preparation } as const;
const route = (mode: Approach['mode'], entersDanger = false, preparesRetreat = false): Approach =>
  ({ mode, entersDanger, preparesRetreat, usesLeverage: false, pursuesIndependent: false, position: 'even' });
const record = (kind: string, summary: string, entities: string[]) => `[果] ${JSON.stringify({ kind, summary, entities })}`;
const choices = ['公开护送证人', '匿名把证物送上船', '独自撤走'];
const retreat = '台阶小路还开着，但进了水门就只能走船。';
const injuryClue = '沈衡的旧伤裂开，握不住撑船的篙。';
const fatalApproach = (noRetreat: string, danger = clue): Approach => ({
  ...route('contest', true), fatalEvidence: { danger, noRetreat },
});
const retreatCases = [
  '闸门已封死，身后只剩一面石壁。',
  '闸门并未封死，身后的退路仍然畅通。',
  '据说闸门已封死，谁也没去核实。',
  '前门已经封死。你来时已把侧门撑开，回头仍能看见门外的灯。',
] as const;
const flood = '洪水淹没了最上一级台阶。';
const noRetreat = retreatCases[0];
const start = (health = 51, ready = false, lines = [
  clue, preparation, health <= 25 && !ready ? noRetreat : retreat,
  ...(ready ? ['沈衡已把篷船挪到水门内侧，篷船撑开即可下水。'] : []),
], citedClue = clue) => {
  const state = newGameState('wuxia');
  state.phase = 'life';
  state.stats.health = health;
  state.character.姓名 = '沈衡';
  state.messages = [{ role: 'assistant', content: [
    '[章] 1 :: 最后一声铃', '段砚认出沈衡，把盐册塞进他的怀里。末班船的艄公只举了一根手指。',
    health <= 25 ? injuryClue : '沈衡肋边有伤，还能扶人。',
    ...lines,
    `[险] ${JSON.stringify({ ...scene, clue: citedClue, retreat: ready ? 'prepared' : 'closed', ...(health <= 25 ? { injuryClue } : {}) })}`,
    ...choices.map(title => `[选] ${title} :: 听见末班铃就来不及换路 :: steady`),
    '[选] 自由行动 :: 可先做准备 :: steady :: input',
  ].join('\n') }];
  return state;
};

const publicFacts = [
  ['relief', '段砚由沈衡扶上末班船，生还。', ['段砚', '沈衡']],
  ['item_transfer', '段砚收回盐册，由本人带去灯城。', ['段砚', '盐册']],
  ['world', '巡丁当面听见段砚呼喊沈衡全名并看见他的脸。', ['巡丁', '沈衡']],
  ['world', '沈衡随末班船抵灯城，渡口水门回路已封。', ['沈衡', '灯城']],
] as const;
const anonymousFacts = [
  ['item_transfer', '不知递件人姓名的艄公把留在船舷里的盐册带去灯城。', ['艄公', '盐册']],
  ['world', '段砚活着留在渡口，巡丁未见递件人，段砚仍认识沈衡。', ['段砚', '巡丁', '沈衡']],
  ['world', '沈衡走台阶小路绕向灯城，末班船不再靠岸。', ['沈衡', '灯城']],
] as const;
const retreatFacts = [
  ['world', '沈衡走台阶小路避开巡丁；段砚仍活着，仍是唯一认得沈衡的在场人。', ['沈衡', '段砚']],
  ['item_transfer', '沈衡归还盐册，段砚留在岸上。', ['沈衡', '段砚', '盐册']],
] as const;
const preparedFacts = [
  ['relief', '沈衡先解篷船再回去扶段砚，两人一起乘旧篷船离开。', ['沈衡', '段砚']],
  ['item_transfer', '两人保住盐册，由沈衡保管。', ['沈衡', '盐册']],
  ['world', '巡丁只见旧篷船，段砚仍是唯一认得沈衡的在场人。', ['沈衡', '段砚', '巡丁']],
] as const;
const publicArrival = '段砚在灯城药铺给沈衡留了一床被子，自己带盐册去找能验印的裴娘子。';
const publicHearing = '裴娘子把药铺的后门敞开，只够一个人过。\n“段砚说你是扶他上船的人，他肯跟你一起验原册。”她把门朝里推了半尺。街上有人挨家问沈衡的名字。';
const anonymousArrival = '灯城的艄公把湿盐册交给裴娘子，只说它是在船舷夹缝里发现的。沈衡从台阶小路绕到灯城，没人来接。';
const anonymousHearing = '裴娘子把抄件从门缝递出来，原册仍压在砚台底下。\n“送册的人我都没见过。你要借原册，先领个认得账上字迹的人来。”她关上门。街上查的是一册纸，没人问沈衡的名字。';
const packed = (prose: string, facts: readonly (readonly [string, string, readonly string[]])[]) =>
  [prose, ...facts.map(([kind, summary, entities]) => record(kind, summary, [...entities]))].join('\n');
const frame = (choice: object) => `data: ${JSON.stringify({ choices: [choice] })}\n\n`;
const stream = (content: string, complete = true) => new Response(frame({ delta: { content }, ...(complete ? { finish_reason: 'stop' } : {}) }));
const answer = (approach: Approach) => Response.json({ choices: [{ message: { content: JSON.stringify(approach) }, finish_reason: 'stop' }] });

function harness(initial: GameState) {
  let state = initial;
  let parser: BlockParser;
  let candidate: GameState;
  let head: NonNullable<ReturnType<typeof captureTurnHead>>;
  const errors: string[] = [];
  const attempts: TurnAttempt[] = [];
  const noop = () => {};
  const engine = new Engine({ onDelta: t => parser.push(t), onStatus: noop, onThinking: noop, onThinkToken: noop,
    onClearThinking: noop, onPhase: noop, onError: text => errors.push(text), onNotice: noop,
    onDiscardDraft() { parser.rollbackTx(); parser = new BlockParser(newCtx(candidate)); },
    async onDone(_raw, complete, _index, _noteSaved, attempt) {
      attempts.push(attempt!);
      if (!complete) return;
      parser.push('', true);
      assert.equal(await saveTurnCandidate(head, state, candidate), 'saved');
      parser.commitTx();
      state = candidate;
    } });
  return { get state() { return state; }, errors, attempts, async send(text: string, options: TurnOptions = {}, retry = false) {
    head = captureTurnHead(state)!;
    candidate = JSON.parse(head.baseline) as GameState;
    parser = new BlockParser(newCtx(candidate));
    await (retry ? engine.retry(candidate, text, options) : engine.send(candidate, text, options));
  } };
}

test('只有已展示的条件可裁决，重伤、断路和充分准备改变结局', () => {
  const crisis = readCrisis(start(20).messages[0].content)!;
  assert.equal(settleCrisis(crisis, 20, route('routine')), 'clear');
  const fatal = fatalApproach(noRetreat);
  assert.equal(settleCrisis(crisis, 20, route('contest', true)), 'setback');
  assert.equal(settleCrisis(crisis, 20, fatal), 'fatal');
  assert.equal(settleCrisis(crisis, 20, { ...fatal, preparesRetreat: true }), 'costly');
  assert.equal(settleCrisis({ ...crisis, retreat: 'open' }, 20, fatal), 'setback');
  assert.equal(settleCrisis(crisis, 55, route('contest', true)), 'costly');
  assert.equal(settleCrisis(crisis, 55, { ...route('contest', true), position: 'outmatched' }), 'setback');
  const hiddenInjury = readCrisis(start(20).messages[0].content.replace(injuryClue + '\n', ''))!;
  assert.equal(settleCrisis(hiddenInjury, 20, route('contest', true)), 'setback');
  assert.equal(readCrisis(start().messages[0].content.replace(clue + '\n', '')), undefined);
});

test('致死依据须覆盖可见正文的退路、时序和把握程度', () => {
  const settle = (reference: string, lines: string[], retreatQuote = reference, dangerQuote = flood) => {
    const crisis = readCrisis(start(20, false, lines, reference).messages[0].content)!;
    return settleCrisis(crisis, 20, fatalApproach(retreatQuote, dangerQuote));
  };
  assert.deepEqual(retreatCases.map((text, i) => settle(text, [flood, text], i === 3 ? '前门已经封死。' : text)),
    ['fatal', 'setback', 'setback', 'setback']);
  // 主入口的封闭是真的，另一条路和后续状态仍要计入。
  const alternate = '墙根的偏门还留着一道缝，你可以侧身出去。';
  assert.equal(settle(noRetreat, [flood, noRetreat, alternate]), 'setback');
  assert.equal(settle(noRetreat, [flood, noRetreat, '随后闸门又打开了。']), 'setback');
  assert.equal(settle(noRetreat, [flood, '侧门原先敞开。', '随后侧门被堵死。', noRetreat]), 'fatal');
  assert.equal(settle(noRetreat, [flood, alternate, '据说侧门也被堵死。', noRetreat]), 'setback');
  assert.equal(settle(noRetreat, [flood, noRetreat, '先前断路的消息有误。']), 'setback');
  assert.equal(settle(noRetreat, [flood, noRetreat, '洪水已经退去。']), 'setback');
  assert.equal(settle(noRetreat, [noRetreat], noRetreat, noRetreat), 'setback');
});

test('固定验收：同档四路、两路各两幕、断流与重试、死亡后刷新', async context => {
  const { mock } = context;
  const data = new Map<string, string>();
  const storage = { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => data.set(key, value) };
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage });
  try {
    loadSaves();
    loadApis({ url: 'https://example.invalid/v1', key: 'mock', model: 'mock' });
    const requests: { stream: boolean; messages: { content: string }[] }[] = [];
    let responses: Response[] = [];
    mock.method(globalThis, 'fetch', async (_url: unknown, init: RequestInit) => {
      requests.push(JSON.parse(String(init.body)));
      const response = responses.shift();
      assert.ok(response, 'unexpected HTTP call');
      return response;
    });
    const baseline = JSON.stringify(start());
    const submitChoice = (title: string, sourceIndex = 0): TurnOptions => ({ choice: { sourceIndex,
      selected: [{ title, detail: '听见末班铃就来不及换路' }], advanceOnly: false, freeText: '' } });
    const branch = async (text: string, approach: Approach, prose: string, facts: typeof publicFacts | typeof anonymousFacts | typeof retreatFacts | typeof preparedFacts,
      outcome: keyof typeof RULING_LABEL, button: boolean) => {
      const state = JSON.parse(baseline) as GameState;
      assert.ok(saveState(state));
      const play = harness(state);
      responses = [answer(approach), ...(button ? [] : [new Response(null, { status: 400 })]), stream(packed(prose, facts))];
      const firstRequestIndex = requests.length;
      await play.send(text, button ? submitChoice(text) : {});
      const classification = JSON.parse(requests[firstRequestIndex].messages[1].content);
      const authorization = JSON.parse(classification.authorization);
      assert.equal(authorization.玩家输入, text);
      if (button) assert.equal(authorization.本轮已确认选择[0].方向, text);
      else assert.equal(authorization.本轮已确认选择, undefined);
      assert.deepEqual(play.errors, []);
      assert.equal(play.state.ended, false);
      assert.ok(requests.at(-1)!.messages[0].content.includes(RULING_LABEL[outcome]));
      assert.deepEqual(play.state.eventLog?.events.map(event => event.summary), facts.map(fact => fact[1]));
      return play;
    };
    const publicPlay = await branch(choices[0], route('contest', true), '沈衡把段砚扶过跳板。段砚唤了他一声，巡丁把灯打在沈衡脸上。', publicFacts, 'costly', true);
    const advance = async (play: ReturnType<typeof harness>, first: string, second: string, expected: string, absent: string) => {
      responses = [stream(first), stream(second)];
      await play.send('先在灯城歇脚');
      await play.send('我去问能否验原册');
      assert.deepEqual(play.errors, []);
      const request = requests.at(-1)!.messages[0].content;
      assert.ok(request.includes(expected), request);
      assert.ok(!request.includes(absent), request);
      assert.equal(play.state.messages.at(-1)?.content, second);
    };
    await advance(publicPlay, publicArrival, publicHearing, publicFacts[2][1], anonymousFacts[0][1]);
    const anonymous = await branch(choices[1], route('contest'), '沈衡把盐册压进船舷缝，沿台阶走了。段砚扶着栏杆，还没等到援手。', anonymousFacts, 'costly', true);
    await advance(anonymous, anonymousArrival, anonymousHearing, anonymousFacts[0][1], publicFacts[2][1]);
    const escape = await branch(choices[2], route('withdraw'), '沈衡把盐册还给段砚，从还没关上的台阶离开。', retreatFacts, 'withdrawn', true);
    assert.equal(escape.state.ended, false);
    await branch('我先解开旧篷船，再回来救段砚', route('contest', true, true), '沈衡先去松开苇边的篷船，撑到水门边，才转身接段砚。', preparedFacts, 'costly', false);

    const inquiry = start(20);
    assert.ok(saveState(inquiry));
    const ask = harness(inquiry);
    responses = [answer(route('routine')), stream('沈衡只问价。艄公伸出三根手指，沈衡没有付钱，盐册仍在他怀里。')];
    await ask.send('我只问价');
    assert.equal(ask.state.lastCrisis?.ruling, 'clear');
    assert.equal(ask.state.ended, false);
    assert.equal(ask.state.ledger?.entries.length ?? 0, 0);

    const wounded = start(20);
    assert.ok(saveState(wounded));
    const play = harness(wounded);
    const options: TurnOptions = { ...submitChoice(choices[0]), slotId: activeSlot()!.id, logicalId: Symbol(), allowRetry: true };
    const fatal = packed('沈衡撑住段砚时，旧伤又裂开。背后的闸门已封，末班船的铃声隔着水往下游去了。沈衡松开篙头，沉入水里，再没浮上来。', [
      ['world', '段砚被留在岸边，末班船已离开。', ['段砚']],
    ]) + '\n[终] 铃过水门 :: 重伤再入水门，末班船离岸后已无退路。';
    const diskBefore = data.get(KEY.saves);
    responses = [answer(fatalApproach(noRetreat)), stream(fatal, false)];
    await play.send(choices[0], options);
    assert.equal(data.get(KEY.saves), diskBefore);
    assert.ok(play.attempts[0].canRetry);
    const firstRuling = requests.at(-1)!.messages[0].content.split('\n\n')[0];
    loadSaves();
    const refreshed = harness(loadState()!);
    responses = [stream(fatal, false)];
    await refreshed.send(choices[0], options);
    assert.equal(data.get(KEY.saves), diskBefore);
    responses = [stream(fatal)];
    await refreshed.send(choices[0], options, true);
    assert.equal(requests.at(-1)!.messages[0].content.split('\n\n')[0], firstRuling);
    assert.equal(refreshed.state.phase, 'ended');
    assert.equal(refreshed.state.eventLog?.events.filter(event => event.kind === 'death').length, 1);
    assert.equal(refreshed.state.messages.length, 3);
    const count = requests.length;
    loadSaves();
    assert.ok(loadState()?.ended);
    assert.equal(loadState()?.lastCrisis?.ruling, 'fatal');
    assert.equal(loadState()?.lastCrisis?.turn, 2);
    const closedSave = loadState()!;
    context.diagnostic(`A 断流后重试，刷新读档 ${JSON.stringify({ ended: closedSave.ended, phase: closedSave.phase,
      deaths: closedSave.eventLog?.events.filter(event => event.kind === 'death' && event.entities?.includes('沈衡')).length })}`);
    await harness(closedSave).send('我再试一次');
    assert.equal(requests.length, count);

    assert.ok(saveState(start(20, true)));
    const withBoat = harness(loadState()!);
    responses = [answer(route('contest', true)), stream(packed('沈衡一手拖住段砚，一手拽着早已备好的篷船。', preparedFacts))];
    await withBoat.send(choices[0], submitChoice(choices[0]));
    assert.deepEqual(withBoat.errors, []);
    assert.equal(withBoat.state.ended, false);
    assert.ok(requests.at(-1)!.messages[0].content.includes(RULING_LABEL.costly));
    context.diagnostic(`同城第三幕（固定接口响应）\n公开路线：${publicPlay.state.messages.at(-1)?.content}\n匿名路线：${anonymous.state.messages.at(-1)?.content}`);
  } finally {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});


test('险境错误终局不会落盘，普通故事终局仍能刷新读取', async context => {
  const disk = new Map<string, string>();
  const old = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => disk.get(key) ?? null,
    setItem: (key: string, value: string) => disk.set(key, value),
  } });
  try {
    loadSaves();
    loadApis({ url: 'https://example.invalid/v1', key: 'mock', model: 'mock' });
    let responses: Response[] = [];
    context.mock.method(globalThis, 'fetch', async () => {
      const response = responses.shift();
      assert.ok(response, 'unexpected HTTP request');
      return response;
    });
    const readDiskLife = () => {
      loadSaves();
      const saved = loadState()!;
      return { ended: saved.ended, phase: saved.phase, deaths: saved.eventLog?.events.filter(
        event => event.kind === 'death' && event.entities?.includes('沈衡'),
      ).length };
    };
    const falseEnding = packed('沈衡沉入水里，再没有回来。', [['death', '沈衡死在渡口。', ['沈衡']]])
      + '\n[终] 铃过水门 :: 沈衡未能生还。\n'; // 让流式解析器也确实读到终局
    const savedLife = { ended: false, phase: 'life', deaths: 0 };
    const submit = '我进水门救段砚。';
    const escaped = packed('沈衡从侧门退了回来，只来得及瞧见证人被抬走。', [['world', '沈衡从侧门撤回，错过救下段砚的机会。', ['沈衡', '段砚']]]);
    for (const invalidDeclaration of [false, true]) {
      const alternate = retreatCases[3];
      const state = start(20, false, [flood, alternate], invalidDeclaration ? '正文没有这条线索。' : alternate);
      assert.ok(saveState(state));
      const play = harness(state);
      const before = disk.get(KEY.saves);
      responses = invalidDeclaration ? [stream(falseEnding)] : [answer(fatalApproach('前门已经封死。', flood)), stream(falseEnding)];
      const opts = { slotId: activeSlot()!.id, logicalId: Symbol(), allowRetry: true };
      await play.send(submit, opts);
      assert.match(play.errors[0], /终局与本轮裁决不一致/);
      assert.equal(responses.length, 0);
      assert.equal(disk.get(KEY.saves), before);
      assert.ok(play.attempts[0].canRetry);
      if (invalidDeclaration) {
        responses = [stream(escaped)];
        await play.send(submit, opts, true);
        assert.equal(responses.length, 0);
        assert.equal(play.state.eventLog?.events.length, 1);
      }
      assert.deepEqual(readDiskLife(), savedLife);
    }

    const alternate = retreatCases[3];
    const wounded = start(20, false, [flood, alternate], alternate);
    assert.ok(saveState(wounded));
    const slotId = activeSlot()!.id;
    const head = await crisisFingerprint([wounded.updatedAt, wounded.messages.length + 1, wounded.stats.health, wounded.messages[0].content]);
    const action = await crisisFingerprint([submit, null, false, []]);
    disk.set(`wanshi_crisis:${slotId}`, JSON.stringify({ head, entries: { [action]: { approach: route('contest', true), ruling: 'fatal' } } }));
    const play = harness(loadState()!);
    const opts = { slotId, logicalId: Symbol(), allowRetry: true };
    const before = disk.get(KEY.saves);
    responses = [stream(escaped, false)];
    await play.send(submit, opts);
    assert.equal(disk.get(KEY.saves), before);
    assert.ok(play.attempts[0].canRetry);
    const refreshed = harness(loadStateAfterRefresh());
    responses = [stream(falseEnding)];
    await refreshed.send(submit, opts);
    assert.match(refreshed.errors[0], /终局与本轮裁决不一致/);
    assert.equal(disk.get(KEY.saves), before);
    responses = [stream(escaped)];
    await refreshed.send(submit, opts, true);
    await refreshed.send(submit, opts, true);
    const saved = loadStateAfterRefresh();
    assert.equal(saved.lastCrisis?.ruling, 'setback');
    assert.equal(saved.messages.length, 3);
    assert.equal(saved.eventLog?.events.length, 1);
    const rescued = readDiskLife();
    assert.deepEqual(rescued, savedLife);
    context.diagnostic(`D 拒绝错误终局后重试，刷新读档 ${JSON.stringify(rescued)}`);

    const quiet = newGameState('wuxia');
    quiet.phase = 'life';
    quiet.character.姓名 = '沈衡';
    quiet.messages = [{ role: 'assistant', content: '渡口重开了。沈衡想起远处尚有一间屋子可住。' }];
    assert.ok(saveState(quiet));
    const ordinary = harness(quiet);
    responses = [stream('沈衡辞别旧识，在河对岸定居。\n[终] 平安归家 :: 从此不再涉足旧事。\n')];
    await ordinary.send('我回家定居。');
    assert.deepEqual(ordinary.errors, []);
    assert.deepEqual(readDiskLife(), { ended: true, phase: 'ended', deaths: 0 });
  } finally {
    if (old) Object.defineProperty(globalThis, 'localStorage', old);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});

function loadStateAfterRefresh() {
  loadSaves();
  return loadState()!;
}

test('同一准备的使用、缺失和独立障碍均随回合兑现', async ({ mock }) => {
  const disk = new Map<string, string>();
  const old = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key: string) => disk.get(key) ?? null, setItem: (key: string, value: string) => disk.set(key, value) } });
  try {
    loadSaves();
    loadApis({ url: 'https://example.invalid/v1', key: 'mock', model: 'mock' });
    let responses: Response[] = [];
    mock.method(globalThis, 'fetch', async () => responses.shift()!);
    for (const genre of ['wuxia', 'business']) {
      const office = genre === 'business';
      const item = office ? '签批授权' : '约定信物';
      const condition = office ? '验收员当众说明，展示签批授权和原始记录即可复核。' : '证人早已答应，持约定信物者可取原册。';
      const other = office ? '另一批的温控质量问题仍未复核。' : '另一方守住了出口。';
      const goal = office ? '验收' : '领取原册';
      for (const [has, ask, blocked, expected] of [[false, false, false, 'setback'], [true, true, false, 'clear'], [true, false, false, 'success'], [true, false, true, 'partial']] as const) {
        const state = newGameState(genre);
        state.phase = 'life';
        state.messages.push({ role: 'assistant', content: [condition, ...(blocked ? [other] : []), '[险] ' + JSON.stringify({ goals: goal, clue: condition, opposition: '保管人要核验资格', danger: 'ordinary', retreat: 'open', leverage: condition, leverageItem: item, ...(blocked ? { independent: other } : {}) }), '[选] 争取 :: 依权限行动'].join(String.fromCharCode(10)) });
        if (has) state.dash.items.push({ name: item, qty: 1, desc: '前幕已交付' });
        saveState(state);
        const play = harness(state);
        const fact = expected === 'success' || expected === 'partial'
          ? office ? blocked ? '验收员确认权限和原始记录，因温控问题暂停签字。' : '验收员确认授权和原始记录，验收通过。'
            : blocked ? '证人将原册交给主角，守门人仍未放行。' : '证人将原册交给主角。'
          : ask ? '对方答价，未交付。' : '主角未能出示所需物品，仍可另约复核。';
        responses = [answer({ ...route(ask ? 'routine' : 'contest'), usesLeverage: !ask, position: 'secure', pursuesIndependent: blocked }), stream(packed(fact, ask ? [] : [[office ? 'quest' : expected === 'setback' ? 'world' : 'item_transfer', fact, [item]]]))];
        await play.send(ask ? '我只问价' : office ? '我出示签批授权和原始记录，请复核并签字。' : '我出示信物取原册并离开。');
        assert.deepEqual(play.errors, []);
        assert.equal(loadState()?.lastCrisis?.ruling, expected);
        assert.equal(play.state.eventLog?.events.filter(event => event.kind === 'item_transfer').length ?? 0, !office && (expected === 'success' || expected === 'partial') ? 1 : 0);
        assert.equal(play.state.ended, false);
      }
    }
  } finally {
    if (old) Object.defineProperty(globalThis, 'localStorage', old);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});

test('断路证据适用于主角，退路状态跟随跨句指代与最终状态', () => {
  const otherPerson = '守门人被困在对岸的塔里，已经无路可退。';
  const cases = [
    { evidence: noRetreat, after: [], expected: 'fatal' },
    { evidence: '沈衡的退路已经断绝。', after: [], expected: 'fatal' },
    { evidence: noRetreat, after: ['侧门就在你手边。你已推开它，沿石阶便可回到岸上。'], expected: 'setback' },
    { evidence: otherPerson, after: ['沈衡仍站在这一岸。'], expected: 'setback' },
    { evidence: noRetreat, after: ['侧门就在你手边。你已推开它。', '随后同一扇侧门被彻底封死。'], expected: 'fatal' },
    { evidence: noRetreat, after: ['甬道在沈衡右手边。沈衡已打通它。'], expected: 'setback' },
    { evidence: '对岸塔里所有退路都已堵死。', after: ['沈衡仍站在这一岸。'], expected: 'setback' },
  ] as const;
  for (const { evidence, after, expected } of cases) {
    const crisis = readCrisis(start(20, false, [flood, evidence, ...after], evidence).messages[0].content)!;
    assert.equal(settleCrisis(crisis, 20, fatalApproach(evidence, flood), [], ['沈衡']), expected, [evidence, ...after].join(' '));
  }
  const otherBank = readCrisis(start(20, false, [
    flood, '守门人被困在对岸的塔里。', noRetreat, '沈衡仍站在这一岸。',
  ], noRetreat).messages[0].content)!;
  assert.equal(settleCrisis(otherBank, 20, fatalApproach(noRetreat, flood), [], ['沈衡']), 'setback');
});

const toolDeath = (summary: string, entities: string[]) => new Response(frame({
  delta: { tool_calls: [{ index: 0, id: 'death-event', type: 'function',
    function: { name: 'ev_record', arguments: JSON.stringify({ kind: 'death', summary, entities }) } }] },
  finish_reason: 'tool_calls',
}));

// v1.3.65：direct 工具须先搜后调；死亡事件先搜 ev_record，下一圈再登记。
const searchTool = (query: string) => new Response(frame({
  delta: { tool_calls: [{ index: 0, id: 'search-tool', type: 'function',
    function: { name: 'tool_search', arguments: JSON.stringify({ query }) } }] },
  finish_reason: 'tool_calls',
}));

for (const testCase of [
  { label: '侧门可用时拒绝错误终局', ending: true, viaTool: false, npc: false },
  { label: '存活裁决拒绝错误死亡事件（后果块）', ending: false, viaTool: false, npc: false },
  { label: '存活裁决拒绝错误死亡事件（工具）', ending: false, viaTool: true, npc: false },
  { label: 'NPC 死亡而主角继续（后果块）', ending: false, viaTool: false, npc: true },
  { label: 'NPC 死亡而主角继续（工具）', ending: false, viaTool: true, npc: true },
  { label: '合法主角死亡由工具与后果块重复报告', ending: true, viaTool: true, npc: false, fatal: true },
]) test(testCase.label, async context => {
  const disk = new Map<string, string>();
  const old = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => disk.get(key) ?? null,
    setItem: (key: string, value: string) => disk.set(key, value),
  } });
  try {
    loadSaves();
    loadApis({ url: 'https://example.invalid/v1', key: 'mock', model: 'mock' });
    const sideDoor = testCase.ending
      ? '侧门就在你手边。你已推开它，沿石阶便可回到岸上。'
      : '侧门还开着。';
    const state = start(20, false, [flood, noRetreat, ...(testCase.fatal ? [] : [sideDoor])], noRetreat);
    assert.ok(saveState(state));
    const before = disk.get(KEY.saves);
    const play = harness(state);
    const deathSummary = testCase.npc ? (testCase.viaTool ? '沈衡在场目睹段砚死亡。' : '段砚死亡，沈衡在场。')
      : (testCase.viaTool ? '沈衡已死。' : '沈衡死在水门边。');
    const entities = testCase.npc ? ['段砚', '沈衡'] : ['沈衡'];
    const prose = testCase.ending ? '沈衡沉入水中，再也没能回来。'
      : '沈衡从侧门脱身，只是证人已被带走。' + (testCase.npc ? '后来他亲眼看见段砚在渡口断气。' : '');
    const facts: (readonly [string, string, readonly string[]])[] = testCase.viaTool ? [['world', '水门没有再打开。', ['水门']] as const]
      : [['death', deathSummary, entities] as const];
    if (testCase.fatal) facts.push(['death', '沈衡溺亡，未到对岸。', ['沈衡']]);
    const raw = packed(prose, facts) + (testCase.ending ? '\n[终] 铃过水门 :: 沈衡未能生还。\n' : '');
    const toolSummary = testCase.viaTool && !testCase.npc && !testCase.fatal ? '段砚亲眼看见沈衡在水门边溺亡。' : deathSummary;
    const toolEntities = toolSummary === deathSummary ? entities : ['段砚', ...entities];
    const replies = [answer(fatalApproach(noRetreat, flood)), ...(testCase.viaTool ? [searchTool('ev_record'), toolDeath(toolSummary, toolEntities)] : []), stream(raw)];
    context.mock.method(globalThis, 'fetch', async () => {
      const response = replies.shift();
      assert.ok(response, 'unexpected HTTP request');
      return response;
    });

    await play.send('我进水门接应段砚。', { slotId: activeSlot()!.id, logicalId: Symbol(), allowRetry: true });
    assert.equal(replies.length, 0);
    if (testCase.npc || testCase.fatal) {
      assert.deepEqual(play.errors, []);
    } else {
      assert.match(play.errors[0] ?? '', /终局与本轮裁决不一致|主角死亡.*本轮未保存/);
      assert.equal(disk.get(KEY.saves), before);
    }
    const saved = loadStateAfterRefresh();
    const deaths = saved.eventLog?.events.filter(event => event.kind === 'death') ?? [];
    const readBack = {
      ended: saved.ended,
      phase: saved.phase,
      protagonistDeaths: deaths.filter(event => event.entities?.includes('沈衡')).length,
      npcDeaths: deaths.filter(event => event.entities?.includes('段砚')).length,
    };
    context.diagnostic(JSON.stringify(readBack));
    assert.deepEqual(readBack, { ended: !!testCase.fatal, phase: testCase.fatal ? 'ended' : 'life',
      protagonistDeaths: testCase.fatal ? 1 : 0, npcDeaths: testCase.npc ? 1 : 0 });
    assert.equal(deaths.length, Number(!!testCase.fatal || testCase.npc));
  } finally {
    if (old) Object.defineProperty(globalThis, 'localStorage', old);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});
