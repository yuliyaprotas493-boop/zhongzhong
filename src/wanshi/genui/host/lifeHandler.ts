/**
 * U05-FAST 人生轮通用 handler（P3：第一个非创角能力）
 *
 * 设计要点：
 * - 通用 handler：validate 要求快照含非空「行动」，不写死题材字段
 * - execute 只返回 {text}，不直接改世界（发送/存档仍归 App 现有链路）
 * - 创角 handler 提供注册工厂（execute 由宿主注入，避免循环导入）
 */

import { IntentRouter, type IntentHandler, type IntentErrorCode, type IntentRouterImpl } from './intentRouter';
import { lifeIntentText } from '../lifeIntent';
import { LIFE_INTENT } from './context';
import type { StateValue } from '../schema/composition';

interface LifeIntentParams {
  snapshot: Record<string, StateValue>;
}

interface LifeIntentResult {
  text: string;
}

/**
 * 人生轮「确认行动」handler
 *
 * validate：快照含非空「行动」（复用 genui/lifeIntent.ts 的 lifeIntentText，只读导入）
 * execute：只返回 {text}，不直接改世界
 */
export function registerLifeHandler(router: IntentRouterImpl = IntentRouter): void {
  const handler: IntentHandler<LifeIntentParams, LifeIntentResult> = {
    id: LIFE_INTENT,
    validate: (params) => {
      // 快照含非空「行动」
      const snapshot = params.snapshot;
      if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
        return { valid: false, code: 'INVALID_PARAMS' as IntentErrorCode, message: '快照必须是对象。' };
      }

      const text = lifeIntentText(snapshot);
      if (!text) {
        return { valid: false, code: 'INVALID_PARAMS' as IntentErrorCode, message: '请先选择行动。' };
      }

      return { valid: true };
    },
    execute: (params) => {
      const text = lifeIntentText(params.snapshot);
      return { text };
    },
  };

  router.register(handler);
}

/**
 * 创角 handler 注册工厂（execute 由宿主注入，避免与 submit.ts 循环导入）
 *
 * 证明创角是第一个 handler 而非特例通道：
 * - 创角提供 execute 注入点（真实业务逻辑在外层，handler 只负责路由）
 * - 人生轮 execute 也是外层决定（返回 text 给 App 现有链路发送）
 */
export function createCreationHandlerFactory<TParams, TResult>(
  intentId: string,
  validate: (params: TParams) => { valid: true } | { valid: false; code: IntentErrorCode; message: string },
  execute: (params: TParams, state: unknown) => TResult,
): IntentHandler<TParams, TResult> {
  return {
    id: intentId,
    validate,
    execute,
  };
}
