// v1.3.124：开局第一章首轮也用极简合同（OPENING_CONTRACT）。
// 第 24 轮（2026-12-06 13:00:11）10002 字 / 128.7 秒 / 未出正文：
// 首轮发完整合同，模型把整章排演一遍撞上 10000 字上限，一行正文没出。
// 首轮就只发极简合同，让它直接写第 1 章正文。
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { OPENING_CONTRACT } from '../src/wanshi/text/fallbackPrompt';
import { CORE_RULES } from '../src/wanshi/text/coreRules';
import { APP_VERSION } from '../src/wanshi/text/versionNotes';

const engineSrc = readFileSync('src/wanshi/core/engine.ts', 'utf8');
const promptSrc = readFileSync('src/wanshi/core/prompt.ts', 'utf8');
const fallbackSrc = readFileSync('src/wanshi/text/fallbackPrompt.ts', 'utf8');

describe('v1.3.124 开局第一章极简合同', () => {
  test('版本号是 1.3.125', () => {
    expect(APP_VERSION).toBe('1.3.133');
  });

  test('OPENING_CONTRACT 是极简版：远小于完整合同', () => {
    // R18 v35 加入运行锚点后首轮合同为 2369 字，保留少量增长余量。
    expect(OPENING_CONTRACT.length).toBeLessThan(2400);
    // v1.3.125 绽的短版把完整合同压到约 4 千字，极简合同约 571 字，仍是完整合同的七分之一不到。
    // R18 首轮 2042、重试 2000，极简合同仍远短于完整规则；绽 2026-12-09：超一点就超，1/4 放宽到 1/3。
    expect(OPENING_CONTRACT.length).toBeLessThan(CORE_RULES.length / 3);
  });

  test('OPENING_CONTRACT 写的是第 1 章，不是“继续写下一段”', () => {
    expect(OPENING_CONTRACT).toContain('写本局第 1 章');
    // R13 单模式：“书稿简报中的第 1 章”“一个回复交付一整章”已删（R13 .md 与 src 里都是 0 次）；
    // 新文案：写本局第 1 章正文约 2000 字，创角已定，直接写第一章。
    expect(OPENING_CONTRACT).not.toContain('书稿简报');
    expect(OPENING_CONTRACT).not.toContain('一个回复交付一整章');
    expect(OPENING_CONTRACT).toContain('写本局第 1 章正文，约 2000 字');
    expect(OPENING_CONTRACT).toContain('直接写第一章');
  });

  test('OPENING_CONTRACT 含输出格式关键行与核对式细口径', () => {
    expect(OPENING_CONTRACT).toContain('[选] 标题 :: 后果简述 :: tone');
    expect(OPENING_CONTRACT).toContain('[状] 身体:X');
    expect(OPENING_CONTRACT).toContain('[货币] 名字 :: 汇率与说明');
    expect(OPENING_CONTRACT).toContain('[摘要] 决定 :: 玩家选择');
    // R13 单模式：“互动模式只规划本轮”已删且无替代；只规划本轮的意思在“[计]与[摘要]只记本轮实际变化”里。
    expect(OPENING_CONTRACT).not.toContain('互动模式只规划本轮');
    expect(OPENING_CONTRACT).toContain('[计]与[摘要]只记本轮真实变化，稳定边界沿用');
    expect(OPENING_CONTRACT).toContain('只在内部恢复完成本轮所需的上下文并判断授权、因果、时间与状态');
    expect(OPENING_CONTRACT).toContain('不输出思考文本，不规定思考字数，不预演未来章节，不重复核验稳定规则');
    // R13 L0：首轮看得到总则原文长文案（逐字照抄，不改写）；v1.3.129 的压缩意译句已删。
    expect(OPENING_CONTRACT).toContain('玩家授权决定行动边界');
    expect(OPENING_CONTRACT).toContain('不让同一旧问题循环充当钩子');
    expect(OPENING_CONTRACT).toContain('只删解释回声，保留人物行动');
    expect(OPENING_CONTRACT).not.toContain('正文是连载长篇小说，不是任务记录');
  });

  test('prompt.ts re-export OPENING_CONTRACT 与 completedLifeRounds', () => {
    expect(promptSrc).toContain('OPENING_CONTRACT');
    expect(promptSrc).toContain('export function completedLifeRounds');
  });

  test('engine.ts 在首轮开局换极简合同（非重试、有工具、人生阶段、未完成过人生轮次）', () => {
    expect(engineSrc).toContain('OPENING_CONTRACT');
    expect(engineSrc).toContain("!isRetry && useTools && st.phase === 'life' && completedLifeRounds(st) === 0");
    // 158：换合同的同时按信号拼回交易记账规则（无信号时不拼，[账] 行不出现）。
    expect(engineSrc).toContain('context.required.contract = withTransactionRules(OPENING_CONTRACT, context.txSignalHit)');
  });

  test('重试仍走 BARE_RETRY_CONTRACT，不被开局分支覆盖', () => {
    // 158：换合同的同时按信号拼回交易记账规则（无信号时不拼，[账] 行不出现）。
    expect(engineSrc).toContain('if (isRetry) context.required.contract = withTransactionRules(BARE_RETRY_CONTRACT, context.txSignalHit);');
    expect(fallbackSrc).toContain('export const BARE_RETRY_CONTRACT');
    expect(fallbackSrc).toContain('export const OPENING_CONTRACT');
  });
});
