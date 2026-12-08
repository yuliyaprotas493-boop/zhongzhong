// 发请求时显式给输出上限（v1.3.84）：请求体 base 里 max_tokens: 32768。
// 根子：以前从来没传过 max_tokens，输出上限全靠中转站默认；思考 token 也占输出额度，
// 模型想得多 + 调几个工具 + 再写一章就撞上默认上限，流以 length 断掉整轮报“输出达到长度上限”。
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { Engine, type TurnAttempt, type TurnOptions } from '../src/wanshi/core/engine';
import { captureTurnHead, loadApis, loadSaves, saveState, saveTurnCandidate } from '../src/wanshi/core/storage';
import { BlockParser, newCtx } from '../src/wanshi/protocol/parser';
import { KEY } from '../src/wanshi/text/storageKeys';
import { newGameState, type GameState } from '../src/wanshi/types';

const encoder = new TextEncoder();
const frame = (packet: object | string) => `data: ${typeof packet === 'string' ? packet : JSON.stringify(packet)}\n\n`;
const content = (text: string) => frame({ choices: [{ delta: { content: text } }] });
const finish = (reason: string) => frame({ choices: [{ delta: {}, finish_reason: reason }] });
const success = content('写完了。\n[状] 心性 +2') + finish('stop');
const lengthCut = content('只写到一半。\n[状] 心性 +5') + finish('length') + frame('[DONE]');

function response(payload: string) {
  let pulled = false;
  return new Response(new ReadableStream<Uint8Array>({
    pull(controller) {
      if (!pulled) { pulled = true; controller.enqueue(encoder.encode(payload)); return; }
      controller.close();
    },
  }));
}

let disk: Map<string, string>;
let originals: { fetch: typeof fetch; storage: PropertyDescriptor | undefined };
beforeEach(() => {
  originals = { fetch: globalThis.fetch, storage: Object.getOwnPropertyDescriptor(globalThis, 'localStorage') };
  disk = new Map();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: {
    getItem: (key: string) => disk.get(key) ?? null,
    setItem: (key: string, value: string) => { disk.set(key, value); },
  } });
  loadSaves();
  loadApis({ url: 'https://api.test', key: 'key', model: 'model' });
});
afterEach(() => {
  globalThis.fetch = originals.fetch;
  if (originals.storage) Object.defineProperty(globalThis, 'localStorage', originals.storage);
  else Reflect.deleteProperty(globalThis, 'localStorage');
});

function harness() {
  let state = newGameState();
  state.phase = 'life';
  state.ledger = { entries: [] };
  state.messages = [{ role: 'assistant', content: '山门开启。\n[选] 入山' }];
  expect(saveState(state)).toBe(true);
  const head = captureTurnHead(state)!;
  let candidate: GameState;
  let parser: BlockParser;
  let savedSignals = 0;
  const attempts: TurnAttempt[] = [];
  const errors: string[] = [];
  const requests: any[] = [];
  const options: TurnOptions = { logicalId: Symbol(), allowRetry: true };
  const engine = new Engine({
    onDelta(text) { parser.push(text); },
    onThinkToken() {}, onStatus() {}, onThinking() {}, onClearThinking() {}, onPhase() {}, onNotice() {},
    onError(text) { errors.push(text); },
    onDiscardDraft() { parser.rollbackTx(); parser = new BlockParser(newCtx(candidate)); },
    async onDone(_raw, complete, _index, noteSaved, attempt) {
      attempts.push(attempt!);
      if (!complete) return;
      parser.push('', true);
      const result = await saveTurnCandidate(head, state, candidate);
      if (result === 'saved') { state = candidate; savedSignals++; noteSaved?.(); }
    },
  });
  const text = '我要入山';
  return {
    options, requests, errors,
    get savedSignals() { return savedSignals; },
    async run(responses: (() => Response)[]) {
      candidate = JSON.parse(head.baseline);
      parser = new BlockParser(newCtx(candidate));
      globalThis.fetch = (async (_url: unknown, init: RequestInit) => {
        requests.push(JSON.parse(String(init.body)));
        const next = responses.shift();
        if (!next) throw new Error('unexpected HTTP request');
        return next();
      }) as typeof fetch;
      await engine.send(candidate, text, options);
    },
  };
}

test('正常轮次：发出的流式请求体里有 max_tokens: 32768', async () => {
  const turn = harness();
  await turn.run([() => response(success)]);
  expect(turn.requests).toHaveLength(1);
  expect(turn.requests[0].stream).toBe(true);
  expect(turn.requests[0].max_tokens).toBe(32768);
  expect(turn.savedSignals).toBe(1);
});

test('撞长度上限：请求体同样带 max_tokens，仍按原口径报长度上限、本轮未保存', async () => {
  const turn = harness();
  // v1.3.110：首轮撞长度上限后自动重试一次（无工具模式），重试也撞上限才停；两次都不保存。
  await turn.run([() => response(lengthCut), () => response(lengthCut)]);
  expect(turn.requests).toHaveLength(2);
  expect(turn.requests[0].max_tokens).toBe(32768);
  expect(turn.errors[0]).toMatch(/长度上限/);
  expect(turn.savedSignals).toBe(0);
});
