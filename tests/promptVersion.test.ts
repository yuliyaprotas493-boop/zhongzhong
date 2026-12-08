import { expect, spyOn, test } from 'bun:test';
import { auditDirectorTurn } from '../src/wanshi/core/directorLog';
import { Engine } from '../src/wanshi/core/engine';
import { loadApis } from '../src/wanshi/core/storage';
import { CORE_RULES_VERSION } from '../src/wanshi/text/coreRules';
import { DIRECTOR_LOG_KEY } from '../src/wanshi/text/storageKeys';
import { newGameState } from '../src/wanshi/types';

test('导演合同版本使用语义化版本号', () => {
  expect(CORE_RULES_VERSION).toMatch(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
});

test.each([false, true])('018 审计记录实际请求参数并保留旧日志（无工具保底：%s）', async fallback => {
  const model = 'version-audit-model';
  loadApis({ url: 'https://chat.example.invalid/v1', key: 'test-placeholder', model });
  const legacy = { time: '2026-11-25T00:00:00.000Z', turnId: 'legacy', promptHash: '01234567', excerpts: [], checks: [] };
  const values = new Map([[DIRECTOR_LOG_KEY, JSON.stringify([legacy])]]);
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
  };
  const requests: { model: string; temperature?: number }[] = [];
  const fetchChat = spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
    requests.push(JSON.parse(String(init?.body)));
    if (fallback && requests.length === 1) return new Response(null, { status: 400 });
    const choice = { finish_reason: 'stop', delta: { content: '山门外的石阶覆着薄霜。' } };
    return new Response(`data: ${JSON.stringify({ choices: [choice] })}\n\ndata: [DONE]\n\n`);
  });
  const idle = () => {};
  let completed = false;
  const engine = new Engine({
    onDelta: idle, onThinkToken: idle, onStatus: idle, onThinking: idle, onClearThinking: idle,
    onPhase: idle, onError: idle, onNotice: idle,
    onDone(raw, complete, _index, _noteSaved, attempt, audit) {
      completed = complete;
      auditDirectorTurn({ turnId: attempt!.attemptId, raw, blocks: null, audit }, storage);
    },
  });
  const state = newGameState();
  state.phase = 'life';
  try {
    await engine.send(state, '入山');
  } finally {
    fetchChat.mockRestore();
  }
  expect(completed).toBe(true);
  expect(requests).toHaveLength(fallback ? 2 : 1);
  const request = requests.at(-1)!;
  expect(request.model).toBe(model);
  expect(request.temperature).toBe(fallback ? 0.9 : undefined);
  const entries = JSON.parse(storage.getItem(DIRECTOR_LOG_KEY)!);
  expect(entries).toHaveLength(2);
  expect(entries[0]).toEqual(legacy);
  expect(entries[1]).toMatchObject({ contractVersion: CORE_RULES_VERSION, model, temperature: request.temperature ?? null });
});
