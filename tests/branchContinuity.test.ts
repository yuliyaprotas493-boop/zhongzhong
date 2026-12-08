import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Engine } from '../src/wanshi/core/engine';
import { loadApis } from '../src/wanshi/core/storage';
import { BlockParser, newCtx } from '../src/wanshi/protocol/parser';
import { newGameState } from '../src/wanshi/types';

const caseFacts = '底单九点五十八分封存，证人声称十点在桥头见过失主。';
const scenarios = [
  { id: 'criminal-investigation', scene: `${caseFacts}\n[卷宗] 案底 :: ${caseFacts}\n[选] 公开指出漏洞\n[选] 私下核对`, input: '我想再见那名证人',
    routes: [
      ['公开指出漏洞', '证人当面听见苏青指出九点五十八分的底单。', '苏青在站外歇了一夜。', '证人在值班室等着，只肯让工友陪同，递出一张提前写好的新说辞。'],
      ['私下核对', '苏青向记录员私下核对九点五十八分，记录员未通知证人。', '苏青在站外歇了一夜。', '证人独自来到值班室。苏青先看到了未经改写的旧票根。'],
    ] },
  { id: 'history-household-drama', scene: '宴席上，陆绮等一封回书。\n[选] 当席担保\n[选] 私下托人照看', input: '我想请她为我说句话',
    routes: [
      ['当席担保', '陆绮和席上的姑母亲耳听见苏青担保，姑母将此事写信告诉族长。', '回书送到，二人得以静坐一盏茶。', '陆绮愿当着姑母为苏青开口。族长来信，把席上那句担保算作家门欠的情。'],
      ['私下托人照看', '侍女只当面告诉陆绮，说苏青托她照看。姑母未在场，族中未收到信。', '回书送到，二人得以静坐一盏茶。', '陆绮肯把话写进私信，托侍女递出。她在姑母面前没有理由突然替苏青出头。'],
    ] },
] as const;

for (const { id, scene, input, routes } of scenarios) test(`${id} 同档分选，两幕后同样输入取得不同机会`, async context => {
  loadApis({ url: 'https://example.invalid/v1', key: 'mock', model: 'mock' });
  const base = newGameState(id);
  base.phase = 'life';
  base.messages.push({ role: 'assistant', content: scene });
  new BlockParser(newCtx(base)).push(scene, true);
  let answer = '';
  let fallback = false;
  const requests: { tools?: unknown; messages: { content: string }[] }[] = [];
  context.mock.method(globalThis, 'fetch', async (_url: unknown, init: RequestInit) => {
    requests.push(JSON.parse(String(init.body)));
    if (fallback) { fallback = false; return new Response(null, { status: 400 }); }
    return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: answer }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`);
  });
  for (const [index, [choice, fact, rest, meeting]] of routes.entries()) {
    const state = structuredClone(base);
    const run = async (text: string, response: string, selected = false) => {
      answer = response;
      const parser = new BlockParser(newCtx(state));
      const noop = () => {};
      const engine = new Engine({ onDelta: t => parser.push(t), onThinkToken: noop, onStatus: noop, onThinking: noop, onClearThinking: noop,
        onPhase: noop, onError: error => assert.fail(error), onNotice: noop, onDone(_raw, complete) { assert.ok(complete); parser.push('', true); parser.commitTx(); } });
      await engine.send(state, text, selected ? { choice: { sourceIndex: 0, selected: [{ title: choice, detail: '' }], freeText: '', advanceOnly: false } } : {});
    };
    const person = id === 'history-household-drama' ? '陆绮' : '证人';
    await run(choice, `${fact}\n[果] ${JSON.stringify({ kind: 'relationship', summary: fact, entities: [person, '苏青'] })}`, true);
    await run('我先休息一晚', rest);
    fallback = index === 1;
    await run(input, meeting);
    const prompt = requests.at(-1)!.messages[0].content;
    assert.ok(prompt.includes(fact));
    assert.ok(!prompt.includes(routes[1 - index][1]));
    assert.equal(state.eventLog?.events.filter(event => event.summary === fact).length, 1);
    // 2026-12-02：本格推理题材已删，[卷宗] 案底固定档（只写一次、不可删、进提示词）随之休眠；
    // 此处只验同档分选本身，案底那两句断言已随题材删除。
    assert.equal(state.messages.at(-1)?.content, meeting);
    context.diagnostic(`固定样本 ${choice} → ${meeting}`);
  }
});
