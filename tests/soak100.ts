import { appendFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Engine, type TurnMetrics } from '../src/wanshi/core/engine';
import type { Workflow } from '../src/wanshi/core/prompt';
import { loadApis, loadSaves, newSlot, saveState } from '../src/wanshi/core/storage';
import { BlockParser, newCtx } from '../src/wanshi/protocol/parser';
import { DEFAULT_CFG } from '../src/wanshi/text/defaultCfg';
import { STEPS } from '../src/wanshi/text/steps';
import { newGameState, type ChoiceAuthorization, type GameState } from '../src/wanshi/types';

const requestedRounds = Number(process.env.SOAK_ROUNDS ?? 100);
const rounds = Number.isSafeInteger(requestedRounds) && requestedRounds > 0 ? requestedRounds : 100;
const compare = process.env.SOAK_COMPARE === '1';
const attemptTimeoutMs = 150_000;
const logPath = fileURLToPath(new URL('../../soak100-log.md', import.meta.url));
const reportPath = fileURLToPath(new URL('../../soak100-report.md', import.meta.url));
const storyPath = fileURLToPath(new URL('../../soak100-story.md', import.meta.url));
const memory = new Map<string, string>();
const localStorage = {
  getItem: (key: string) => memory.get(key) ?? null,
  setItem: (key: string, value: string) => { memory.set(key, value); },
  removeItem: (key: string) => { memory.delete(key); },
};
Object.defineProperty(globalThis, 'localStorage', { value: localStorage, configurable: true });
Object.assign(globalThis, { window: { localStorage } });

type Input = { text: string; choice?: ChoiceAuthorization; silent?: boolean };
type Result = { ok: boolean; reason: string; metrics?: TurnMetrics; state?: GameState; next?: Input; prose?: string; retryable?: boolean };
type Row = { round: number; workflow: Workflow; result: string; attempts: number; requests: number; tools: number; seconds: string; reason: string };

const opening: Input = { text: '角色已定案。请从世界构建幕开始，依照既定名籍和出身，开启自由修仙。' };
const advance: Input = { text: '继续', silent: true };
async function attempt(checkpoint: GameState, input: Input, workflow: Workflow): Promise<Result> {
  const state = structuredClone(checkpoint);
  let ctx = newCtx(state);
  let parser = new BlockParser(ctx);
  const errors: string[] = [];
  let metrics: TurnMetrics | undefined;
  let noteSave: (() => void) | undefined;
  let finalText = '';
  let assistantIndex: number | undefined;
  let parseError = '';
  let expired = false;
  let completed = false;
  const fail = (reason: string, retryable = false): Result => ({ ok: false, reason, metrics, retryable });
  const parse = (text: string, final = false) => {
    if (parseError) return;
    try { parser.push(text, final); }
    catch (error) { parseError = String(error); }
  };
  const engine = new Engine({
    onDelta: parse, onThinkToken() {}, onStatus() {}, onPhase() {}, onThinking() {}, onClearThinking() {},
    onError: error => errors.push(error), onNotice() {}, onMetrics: value => { metrics = value; },
    onDiscardDraft() {
      parser.rollbackTx();
      ctx = newCtx(state);
      parser = new BlockParser(ctx);
    },
    onDone(raw, committed, index, noteSaved) {
      noteSave = noteSaved;
      finalText = raw;
      assistantIndex = index;
      completed = committed;
      if (committed) {
        parse('', true);
        parser.commitTx();
      } else parser.rollbackTx();
    },
  });
  const timer = setTimeout(() => { expired = true; engine.stop(); }, attemptTimeoutMs);
  try {
    await engine.send(state, input.text, { choice: input.choice, silent: input.silent, workflow });
  } catch {
    return fail('引擎或状态更新抛错');
  } finally {
    clearTimeout(timer);
  }
  if (expired) return fail(`超过 ${attemptTimeoutMs / 1000} 秒总时限，已中止`, true);
  if (parseError) return fail('块解析或状态更新抛错');
  if (errors.length) {
    const empty = errors.some(error => error.includes('没有收到可显示'));
    return fail(empty ? '没有可显示内容' : '引擎返回错误', !empty);
  }
  if (!completed) return fail('游戏未进入生成流程');
  if (!finalText.trim()) return fail('没有最终叙事文本，工具循环未交付完整一幕');
  if (state.ended || state.phase !== 'life') return fail('收到终局块，本局不能继续；已丢弃本轮并从上一有效幕恢复');
  if (state.messages.length !== checkpoint.messages.length + 2 || state.messages.at(-1)?.role !== 'assistant') {
    return fail('状态缺少本轮配对的玩家和主持消息');
  }
  const blocks = ctx.blocks;
  const protocolError = blocks.find(block => block.type === 'error');
  if (protocolError) return fail('叙事返回错误块');
  const missing: string[] = [];
  if (!blocks.some(block => block.type === 'prose' && block.text.trim())) missing.push('非空正文');
  // v1.3.109：思考块已取消，模型不再输出 > 思考行，不再要求本轮带五步回锚思考块（旧档回放仍解析）。
  if (input === opening && !Object.hasOwn(state.chronicle, '世界账')) missing.push('开局世界账');
  if (missing.length) return fail(`缺少关键块：${missing.join('、')}`);
  if (Object.values(state.stats).some(value => !Number.isFinite(value) || value < 0 || value > 100)) {
    return fail('状态更新后五维超出合法范围');
  }

  const prose = blocks.filter(block => block.type === 'prose').map(block => block.text.trim()).filter(Boolean).join('\n\n');
  if (!prose) return fail('正文块为空');

  let next = advance;
  let reason = '自然收束，无菜单，下一轮静默继续';
  const menu = blocks.find(block => block.type === 'choices');
  if (menu) {
    if (assistantIndex !== state.messages.length - 1) return fail('选项无有效主持消息索引，游戏不会受理提交');
    const item = menu.items.find(option => !option.opens);
    if (item) {
      next = { text: item.title, choice: { sourceIndex: assistantIndex, selected: [{ title: item.title, detail: item.detail }], freeText: '', advanceOnly: false } };
      reason = '菜单分支';
    } else {
      next = { text: '继续', choice: { sourceIndex: assistantIndex, selected: [], freeText: '', advanceOnly: true } };
      reason = '菜单只开放输入，下一轮按空推进提交';
    }
  } else if (blocks.some(block => block.type === 'question')) {
    next = { text: '我暂不决定，先继续观察事态。' };
    reason = '问答分支，下一轮明确暂不决定';
  }
  try { saveState(state); }
  catch { return fail('状态持久化抛错'); }
  noteSave?.();
  return { ok: true, reason, state, next, prose, metrics };
}

function writeReport(rows: Row[], problem: string) {
  const passed = rows.filter(row => row.result === '过').length;
  writeFileSync(reportPath, [
    '# 100 轮主流程报告', '',
    `**结论：实际尝试 ${rows.length}/${rounds * (compare ? 2 : 1)} 幕次；通过 ${passed}；失败 ${rows.length - passed}。**`,
    ...(problem ? [`- 提前停止：${problem}`] : []),
    ...(passed === 0 ? ['- 未形成可连续推进的剧情；本次结果不能证明后续游戏状态链路正常。'] : []),
    '', '## 测试口径', '',
    '使用同一预置叙事配置和真实流式引擎；Node 仅模拟本地存储。A/B 对照复用同一幕前状态与输入，仅 A 成功结果推进主线。',
    `单次尝试上限 ${attemptTimeoutMs / 1000} 秒，接口错误或超时重试一次；失败后丢弃候选状态和半截消息，从最近一次有效状态继续，不重开局。`,
    '每轮检查正文、消息提交和可推进性；开局另检查世界账。选项非必需，有菜单用真实选择授权，没有菜单则走继续或问答分支。',
    '每轮正文另存于 `soak100-story.md`；本次不写入工具调用、协议块原文或思考块。', '',
    '| 轮次 | 工作流 | 结果 | 尝试 | HTTP | 工具往返 | 秒 | 分类 |',
    '| ---: | :---: | :---: | ---: | ---: | ---: | ---: | --- |',
    ...rows.map(row => `| ${row.round} | ${row.workflow} | ${row.result} | ${row.attempts} | ${row.requests} | ${row.tools} | ${row.seconds} | ${row.reason} |`), '',
  ].join('\n'));
}

async function main() {
  const rows: Row[] = [];
  let problem = '';
  writeFileSync(logPath, `# 主流程预算实时日志\n\n开始：${new Date().toISOString()}\n\n`);
  writeFileSync(storyPath, '# 100 轮主流程故事全文\n\n');
  try {
    loadApis(DEFAULT_CFG);
    loadSaves();
    newSlot('100 轮主流程测试');
    let state = newGameState();
    state.phase = 'life';
    state.step = STEPS.length;
    state.character = { 姓名: '沈砚', 性别: '男', 年龄: '十六', 出身: '山村药农之子', 灵根: '木水双灵根', 天赋: ['过目不忘'] };
    saveState(state);
    let input = opening;
    for (let round = 1; round <= rounds; round++) {
      const checkpoint = state;
      const turnInput = input;
      const variants: Workflow[] = !compare ? ['A'] : round % 2 ? ['A', 'B'] : ['B', 'A'];
      for (const workflow of variants) {
        const started = performance.now();
        const first = await attempt(checkpoint, turnInput, workflow);
        const repeated = !first.ok && first.retryable ? await attempt(checkpoint, turnInput, workflow) : undefined;
        const result = repeated ?? first;
        if (workflow === 'A' && result.state && result.next) {
          state = result.state;
          input = result.next;
        }
        const reason = repeated ? `首试：${first.reason}；重试：${result.reason}` : result.reason;
        const row = { round, workflow, result: result.ok ? '过' : '挂', attempts: repeated ? 2 : 1,
          requests: (first.metrics?.httpRequests ?? 0) + (repeated?.metrics?.httpRequests ?? 0),
          tools: (first.metrics?.toolRounds ?? 0) + (repeated?.metrics?.toolRounds ?? 0),
          seconds: ((performance.now() - started) / 1000).toFixed(2), reason };
        const line = `- 第 ${round} 轮 ${workflow}｜${row.result}｜尝试 ${row.attempts} 次，HTTP ${row.requests} 次，工具往返 ${row.tools} 次，${row.seconds} 秒｜${reason}`;
        appendFileSync(logPath, `${line}\n`, { flush: true });
        if (workflow === 'A' && result.ok && result.prose) {
          appendFileSync(storyPath, `## 第 ${round} 轮\n\n${result.prose}\n\n`, { flush: true });
        }
        rows.push(row);
        console.log(line);
      }
    }
  } catch {
    problem = '本地运行或日志写入失败';
    appendFileSync(logPath, `\n停止：${problem}\n`, { flush: true });
    console.error(problem);
  } finally {
    writeReport(rows, problem);
    if (problem || rows.some(row => row.result === '挂')) process.exitCode = 1;
  }
}

await main();
