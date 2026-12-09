import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readChapters } from '../src/wanshi/core/chapters';
import { Engine } from '../src/wanshi/core/engine';
import { buildExportPayload, parseImportText } from '../src/wanshi/core/saveIo';
import { activeSlot, captureTurnHead, loadApis, loadSaves, loadState, saveState, saveTurnCandidate } from '../src/wanshi/core/storage';
import { execTool, getTools, openingDraw } from '../src/wanshi/core/tools';
import { BlockParser, newCtx } from '../src/wanshi/protocol/parser';
import { CORE_RULES } from '../src/wanshi/text/coreRules';
import { creationRequest } from '../src/wanshi/text/genreHost';
import { GENRES, genreGroups } from '../src/wanshi/text/genres';
import { newGameState, type GameState } from '../src/wanshi/types';

const sse = (content: string) => new Response(`data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`);

const selectedIds = process.env.WANSHI_GENRES?.split(',');
for (const genre of Object.values(GENRES).filter(genre => !selectedIds || selectedIds.includes(genre.id))) {
  test(`${genre.label}创角、首幕、首个决定及导入导出`, async ({ mock }) => {
    const disk = new Map<string, string>();
    const localStorage = { getItem: (key: string) => disk.get(key) ?? null, setItem: (key: string, value: string) => disk.set(key, value) };
    const savedStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: localStorage });
    try {
      loadSaves();
      loadApis({ url: 'https://example.invalid/v1', key: 'mock', model: 'mock' });
      let state = newGameState(genre.id);
      assert.ok(saveState(state));
      const opening = genre.openings[0];
      state.openingDraws = [opening.name];
      const responses = [new Response(null, { status: 400 }), sse('先留下姓名。\n[输入] 姓名 :: 你的名字\n[定] 落笔定命'),
        sse('[章] 1 :: 一封书\n局中人将信推到案边。\n[角色] 姓名 :: 苏青\n[选] 询问 :: 先问清来路'),
        sse('苏青只问来路。来人把抄件收回袖中，答是昨晚送到的。\n[卷宗] 大事记 :: 苏青已问清信件送达时间。'),
        sse('苏青付了五十灵石，买下那把剑。\n[选] 离开 :: 先离开坊市')];
      const requests: { tools?: { function: { name: string } }[]; messages: { content: string }[] }[] = [];
      mock.method(globalThis, 'fetch', async (_url: unknown, init: RequestInit) => {
        requests.push(JSON.parse(String(init.body)));
        return responses.shift()!;
      });
      const turn = async (text: string, choice = false) => {
        const head = captureTurnHead(state)!;
        const candidate = JSON.parse(head.baseline) as GameState;
        const ctx = newCtx(candidate);
        const parser = new BlockParser(ctx);
        const noop = () => {};
        const engine = new Engine({ onDelta: t => parser.push(t), onStatus: noop, onThinking: noop, onThinkToken: noop,
          onClearThinking: noop, onPhase: noop, onError: error => assert.fail(error), onNotice: noop,
          async onDone(_raw, complete) {
            assert.ok(complete);
            parser.push('', true);
            assert.equal(await saveTurnCandidate(head, state, candidate), 'saved');
            parser.commitTx();
            state = candidate;
          } });
        await engine.send(candidate, text, choice ? { choice: { sourceIndex: state.messages.length - 1,
          selected: [{ title: '询问', detail: '先问清来路' }], freeText: '', advanceOnly: false } } : {});
        return ctx.blocks;
      };
      const creation = await turn(creationRequest(genre.id));
      assert.ok(creation.some(block => block.type === 'form' && block.kind === 'finalize'));
      state = { ...state, phase: 'life' };
      assert.ok((await turn('姓名：苏青')).some(block => block.type === 'choices'));
      await turn('询问', true);
      assert.equal(readChapters(state).chapters[0].title, '一封书');
      // 154：再走一轮交易（“买一把剑”带交易信号），[账] 格式行只在这一轮出现。
      await turn('买一把剑');
      assert.equal(requests[1].tools, undefined);
      for (const request of requests) assert.ok(request.messages[0].content.includes(genre.rules));
      assert.ok(requests[1].messages[0].content.includes(opening.text));
      if (genre.id !== 'xianxia') {
        // 统一合同里的修仙专属写法只留在“（修仙局：……）”括注里，括注以外不许出现修仙词
        for (const request of requests) assert.doesNotMatch(request.messages[0].content.replace(/（修仙局[^）]*）/g, ''), /自由修仙导演合同|起始灵石|境界战力|测灵台/);
        // 154：[货币] 声明行在 [账] 格式行里，随交易记账规则按需加载。
        // 走完整门控合同的轮次：无交易信号的不出现（index 0 创角首试、index 3 选择轮），
        // 有交易信号的出现（最后一轮交易轮）。
        // 158：三份合同的 [账] 行已拆出按需加载，无信号的轮次不再带 [账] 行——
        // index 1（创角 400 后的无工具降级轮，走 FALLBACK_PROMPT）不再带 [货币] 行，
        // 因为 FALLBACK 里 [货币] 的两处出处都在被删的 [账] 行里；
        // index 2（人生首轮，走 OPENING_CONTRACT）仍带 [货币] 行，
        // 那是独立的货币声明行（不是账行，openingContract13124 锁着它），与 [账] 按需加载无关。
        assert.doesNotMatch(requests[0].messages[0].content, /\[货币\] 名字 :: 汇率与说明/);
        assert.doesNotMatch(requests[1].messages[0].content, /\[货币\] 名字 :: 汇率与说明/);
        assert.ok(requests[1].messages[0].content.includes('# 本轮无工具'));
        assert.match(requests[2].messages[0].content, /\[货币\] 名字 :: 汇率与说明/);
        assert.ok(requests[2].messages[0].content.includes('写本局第 1 章正文'));
        assert.doesNotMatch(requests[3].messages[0].content, /\[货币\] 名字 :: 汇率与说明/);
        assert.match(requests[requests.length - 1].messages[0].content, /\[货币\] 名字 :: 汇率与说明/);
        // 158：无信号的降级/首轮不带 [账] 格式行，有交易信号的交易轮带完整的 154 [账] 行。
        assert.doesNotMatch(requests[1].messages[0].content, /\[账\] @操作号/);
        assert.doesNotMatch(requests[2].messages[0].content, /\[账\] @操作号/);
        assert.match(requests[requests.length - 1].messages[0].content, /\[账\] @操作号 类型 金额 币种 :: 依据/);
        assert.ok(creationRequest(genre.id).includes(genre.fields.join('、')));
        if (genre.id === 'wuxia' || genre.id === 'palace') assert.doesNotMatch(creationRequest(genre.id), /灵根|灵石|宗门/);
        if (genre.id === 'wuxia' || genre.id === 'palace') assert.doesNotMatch(CORE_RULES, /灵石/);
        assert.ok(!getTools(undefined, genre.id).some(tool => tool.function.name === 'read_story'));
        assert.match(execTool(state, 'read_story', { section: '创角' }), /不提供/);
        assert.ok(execTool(state, 'read_world_logic', { section: '本局世界规则' }).includes(genre.rules));
      }
      const exported = buildExportPayload(activeSlot()!);
      assert.equal(parseImportText(exported).state?.genre, genre.id);
      loadSaves();
      assert.equal(loadState()?.genre, genre.id);
      assert.equal(loadState()?.chronicle.大事记, '苏青已问清信件送达时间。');
    } finally {
      if (savedStorage) Object.defineProperty(globalThis, 'localStorage', savedStorage);
      else Reflect.deleteProperty(globalThis, 'localStorage');
    }
  });
}

test('未知 ID 经导入、迁移和再导出保持原样', () => {
  const state = newGameState('future-edition-genre');
  const imported = parseImportText(JSON.stringify(state));
  assert.ok(imported.ok);
  assert.ok(imported.warnings.some(warning => warning.includes('future-edition-genre')));
  assert.equal(imported.state?.genre, state.genre);
  const exported = buildExportPayload({ id: 'test', name: '测试', savedAt: '', state: imported.state });
  assert.equal(JSON.parse(exported).state.genre, state.genre);
  assert.ok(!genreGroups('future-edition-genre').length);
});

test('旧档默认仙侠，小牌池抽完可安全续用', () => {
  const legacy = newGameState();
  delete legacy.genre;
  assert.equal(parseImportText(JSON.stringify(legacy)).state?.genre, 'xianxia');
  const palace = newGameState('palace');
  for (let count = 0; count < 6; count++) openingDraw(palace);
  assert.equal(new Set(palace.openingDraws).size, 3); // 开局抽卡上限 3 次（首抽 + 2 次重抽），抽满后沿用最后一张
});
