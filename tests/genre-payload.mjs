// Captures a tool request and its HTTP-400 fallback without contacting a provider.
// Run against the repository at cwd, which can be a baseline worktree.
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const source = path => import(pathToFileURL(resolve(`src/wanshi/${path}.ts`)).href);
const { Engine } = await source('core/engine');
const { loadApis } = await source('core/storage');
const { newGameState } = await source('types');
loadApis({ url: 'https://example.invalid/v1', key: 'mock', model: 'fixture' });
const state = newGameState();
delete state.genre;
state.phase = 'life';
state.character.姓名 = '许澄';
state.messages.push({ role: 'assistant', content: '[章] 1 :: 听雨\n旧雨停了。' });
const requests = [];
globalThis.fetch = async (_url, init) => {
  requests.push(JSON.parse(init.body));
  if (requests.length === 1) return new Response(null, { status: 400 });
  return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: '许澄合上窗。' }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`);
};
const noop = () => {};
await new Engine({ onDelta: noop, onStatus: noop, onThinking: noop, onThinkToken: noop, onClearThinking: noop,
  onPhase: noop, onError: error => { throw Error(error); }, onNotice: noop, onDone: noop }).send(state, '我先问来意。');
console.log(JSON.stringify(requests));
