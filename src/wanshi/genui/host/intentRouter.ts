/**
 * U05-FAST 意图路由核心（P2：IntentRouter + IntentReceipt + 校验管线）
 *
 * 红线语义：
 * - 统一入口 dispatch；任一拒绝绝不调用 handler.execute（零未授权改世界）。
 * - 幂等不靠调用方回喂：router 内部账本登记已完成键，seed() 注入历史回执
 *   （重开页面/回放后重复提交仍 DUPLICATE）；键含 saveId，跨存档不串。
 * - maxUses 按 grant 作用域（saveId+messageId+fenceIndex+capability）计数，
 *   人生轮每条新消息是新作用域，不被上一轮误杀。
 * - 回执结算三态 settlement：committed（已落账）/ duplicate（同键已落账，
 *   取回原回执不重执行）/ uncertain（execute 抛错，世界是否已变不可知——
 *   登记不确定账本，同键再派发只回 uncertain 不重执行，直到宿主核对后
 *   release() 才可重试；崩溃恢复 seed 回 uncertain 同样阻断重结算）。
 *   执行前被拒（白名单/激活/过期/校验等）没进结算，settlement 缺省，
 *   零世界变更、修正后可重试——三态只描述结算结果，不冒充拒绝原因。
 */
import { safeClone } from '../../core/safeClone';
import type { CapabilityGrant } from './capability';

/** 结算三态（情报契约 INTEL-04）：committed / duplicate / uncertain。 */
export type IntentReceiptState = 'committed' | 'duplicate' | 'uncertain';

export interface IntentReceipt {
  capability: string;
  /** 提交参数快照（深隔离，调用方事后改 params 不篡改回执） */
  params: Record<string, unknown>;
  result?: unknown;
  /** 幂等键：saveId:messageId:fenceIndex:capabilityId */
  idempotencyKey: string;
  status: 'completed' | 'failed' | 'cancelled';
  /** 结算三态；缺省 = 执行前被拒，未进结算（见文件头）。 */
  settlement?: IntentReceiptState;
  error?: { code: string; message: string };
  at: number;
  worldVersion: string;
}

export type IntentErrorCode =
  | 'UNKNOWN_CAPABILITY'
  | 'NOT_IN_WHITELIST'
  | 'NO_USER_ACTIVATION'
  | 'DUPLICATE'
  | 'STALE_WORLD'
  | 'EXPIRED'
  | 'MAX_USES_EXHAUSTED'
  | 'INVALID_PARAMS'
  | 'UNCERTAIN'
  | 'HANDLER_FAILED';

export interface ValidationContext {
  capabilities: readonly CapabilityGrant[];
  worldVersion: string;
  /** 真实用户激活：须为真，且组件可见、未禁用（visible/disabled 缺省视为通过，显式 false/true 拒绝） */
  userInitiated: boolean;
  visible?: boolean;
  disabled?: boolean;
  /** 已完成回执（历史注入；与内部账本合并判定） */
  completedReceipts?: readonly IntentReceipt[];
  /** 注入时钟；缺省 Date.now() */
  now?: number;
}

/** execute 明确未落账时抛此错：没进结算、可直接重试（区别于抛普通错的 uncertain）。 */
export class IntentNotCommittedError extends Error {}

export interface IntentHandler<TParams = Record<string, unknown>, TResult = unknown> {
  id: string;
  validate: (params: TParams) => { valid: true } | { valid: false; code: IntentErrorCode; message: string };
  execute: (params: TParams, state: unknown) => TResult;
}

export function idempotencyKeyFor(capability: CapabilityGrant): string {
  return `${capability.saveId ?? ''}:${capability.messageId}:${capability.fenceIndex}:${capability.id}`;
}

export class IntentRouterImpl {
  private handlers = new Map<string, IntentHandler>();
  private completed = new Map<string, IntentReceipt>();
  /** 不确定账本：execute 抛错的键，核对（release）前禁止重执行。 */
  private uncertain = new Map<string, IntentReceipt>();

  register<TParams, TResult>(handler: IntentHandler<TParams, TResult>): void {
    this.handlers.set(handler.id, handler as IntentHandler);
  }

  /**
   * 注入历史回执（存档恢复时调用）：committed（或旧 status completed）登记
   * 已完成账本，uncertain 登记不确定账本——恢复后同键只能取回原回执、
   * 不得重结算（崩溃注入语义：落盘后杀页面，世界只变一次）。
   */
  seed(receipts: readonly IntentReceipt[]): void {
    for (const r of receipts) {
      if (!r.idempotencyKey) continue;
      if (r.settlement === 'uncertain') this.uncertain.set(r.idempotencyKey, r);
      else if (r.settlement === 'committed' || r.status === 'completed') this.completed.set(r.idempotencyKey, r);
    }
  }

  /** 切存档/测试隔离时清账本；生产同存档内不得调用（会复活已结算意图）。 */
  resetLedger(): void { this.completed.clear(); this.uncertain.clear(); }

  /**
   * 释放一条已完成登记（App 合流新增）：仅供「dispatch 成功但业务未落盘」的回滚
   * （人生轮存档/发送失败、创角轮次失败且回执未落盘）恢复重试语义；
   * 已落盘结算的意图绝不释放，否则重复结算。
   */
  release(idempotencyKey: string): void {
    this.completed.delete(idempotencyKey);
    this.uncertain.delete(idempotencyKey);
  }

  dispatch(intentId: string, params: Record<string, unknown>, ctx: ValidationContext, state: unknown): IntentReceipt {
    const at = ctx.now ?? Date.now();
    const snapshot = safeClone(params ?? {}) as Record<string, unknown>;
    const fail = (code: IntentErrorCode, message: string, idempotencyKey = '',
      settlement?: IntentReceiptState, result?: unknown): IntentReceipt => ({
      capability: intentId, params: snapshot, idempotencyKey, status: 'failed',
      ...(settlement ? { settlement } : {}),
      ...(result !== undefined ? { result } : {}),
      error: { code, message }, at, worldVersion: ctx.worldVersion,
    });

    // 1. 白名单：意图必须在本次 capabilities 里（模型自创意图零授权）
    const capability = ctx.capabilities.find(c => c.id === intentId);
    if (!capability) return fail('NOT_IN_WHITELIST', '此能力未获宿主授权。');
    const key = idempotencyKeyFor(capability);

    // 2. 真实用户激活
    if (capability.policy.requiresUserActivation
      && (!ctx.userInitiated || ctx.visible === false || ctx.disabled === true)) {
      return fail('NO_USER_ACTIVATION', '此能力需要真实用户激活。', key);
    }

    // 3. 幂等三态：已落账 → duplicate（取回原结果，不重执行）；
    //    不确定 → uncertain（不重执行，等宿主核对后 release）。
    const injected = ctx.completedReceipts ?? [];
    const prior = this.completed.get(key)
      ?? injected.find(r => (r.settlement === 'committed' || r.status === 'completed') && r.idempotencyKey === key);
    if (prior) {
      return fail('DUPLICATE', '此操作已提交过。', key, 'duplicate', prior.result);
    }
    if (this.uncertain.has(key) || injected.some(r => r.settlement === 'uncertain' && r.idempotencyKey === key)) {
      return fail('UNCERTAIN', '此操作结果不确定，待核对后才能重试。', key, 'uncertain');
    }

    // 4. 世界版本：授权绑定版本与当前不一致 = 历史授权复活，拒绝
    if (capability.worldVersion && capability.worldVersion !== ctx.worldVersion) {
      return fail('STALE_WORLD', '世界状态已变化，授权已失效。', key);
    }

    // 5. 过期
    if (capability.policy.expiresAt !== undefined && at > capability.policy.expiresAt) {
      return fail('EXPIRED', '授权已过期。', key);
    }

    // 6. maxUses：按本 grant 作用域计数（同键已完成数；键即作用域）
    if (capability.policy.maxUses !== undefined) {
      const used = [...this.completed.values(), ...injected]
        .filter(r => r.status === 'completed' && r.idempotencyKey === key).length;
      if (used >= capability.policy.maxUses) return fail('MAX_USES_EXHAUSTED', '授权次数已用尽。', key);
    }

    // 7. 未知 handler
    const handler = this.handlers.get(intentId);
    if (!handler) return fail('UNKNOWN_CAPABILITY', '未知能力：' + intentId, key);

    // 8. 参数校验（校验看快照，防校验后篡改）
    const validation = handler.validate(snapshot);
    if (!validation.valid) return fail(validation.code, validation.message, key);

    // 9. 执行；成功登记 committed。抛错 = uncertain：execute 可能已部分改
    //    世界，绝不假装没发生、绝不自动重结算——登记不确定账本，
    //    宿主核对（回滚业务状态）后 release() 才恢复重试语义。
    try {
      const result = handler.execute(snapshot, state);
      const receipt: IntentReceipt = {
        capability: intentId, params: snapshot, result, idempotencyKey: key,
        status: 'completed', settlement: 'committed', at, worldVersion: ctx.worldVersion,
      };
      this.completed.set(key, receipt);
      return receipt;
    } catch (error) {
      if (error instanceof IntentNotCommittedError) {
        return fail('HANDLER_FAILED', error.message, key);
      }
      const receipt = fail('HANDLER_FAILED', error instanceof Error ? error.message : String(error), key, 'uncertain');
      this.uncertain.set(key, receipt);
      return receipt;
    }
  }
}

/** 存档回执的结构形（types.CompositionReceipt 的子集，避免宿主层反向依赖）。 */
export interface CompositionSettlementLike {
  submitted?: string;
  settlement?: string;
  at?: number;
  uncertainAt?: number;
  uncertainResolution?: string;
  uncertainResolvedAt?: number;
}

/** 玩家查账核对裁决：已生效 / 未生效。仍不确定 = 不裁决，保持阻断。 */
export type UncertainResolution = 'confirmed-committed' | 'confirmed-not-committed';

/**
 * 把 uncertain 盖到存档回执上落盘（崩溃/刷新恢复阻断的唯一写点）：
 * 已 submitted（committed）绝不降级成 uncertain；返回是否真的盖了。
 * 调用方盖完必须立刻 saveState——只改内存不落盘，崩溃后阻断就丢了。
 */
export function stampUncertainSettlement(
  receipt: CompositionSettlementLike, at: number = Date.now(),
): boolean {
  if (receipt.submitted || receipt.settlement === 'uncertain') return false;
  receipt.settlement = 'uncertain';
  receipt.uncertainAt = at;
  return true;
}

/**
 * 玩家查账核对后裁决一条 uncertain 回执（核对释放的唯一写点，App 与测试共用）：
 * - confirmed-committed（已生效）：submitted 落显式标记（非伪造提交快照），
 *   此后 seed 登记 committed、永久阻断重提，绝不重复结算。
 * - confirmed-not-committed（未生效）：清 uncertain 标记释放重试，submitted
 *   保持缺席；裁决留痕保留，下次再 uncertain 会覆盖为新一轮。
 * 只裁决 settlement:'uncertain' 且未落账的回执；已落账/未 uncertain 一律不动
 * （返回 false）。调用方裁决后必须立刻 saveState 落盘，落盘失败必须回滚内存
 * 并保持阻断——只改内存不落盘，刷新后裁决丢失、阻断复活或释放复活都危险。
 * 裁决后调用方须 seedIntentLedger() 按存档回执重建账本（两种能力一并更新）。
 */
export function resolveUncertainSettlement(
  receipt: CompositionSettlementLike, resolution: UncertainResolution, at: number = Date.now(),
): boolean {
  if (receipt.submitted || receipt.settlement !== 'uncertain') return false;
  delete receipt.settlement;
  delete receipt.uncertainAt;
  receipt.uncertainResolution = resolution;
  receipt.uncertainResolvedAt = at;
  if (resolution === 'confirmed-committed') {
    receipt.submitted = JSON.stringify({ __uncertainResolution: resolution });
    receipt.at = at;
  }
  return true;
}

/**
 * 从存档 messages 的 compositions 回执重建 seed 回执（读档/切档/崩溃恢复共用）：
 * submitted → committed、settlement:'uncertain' 且未 submitted → uncertain；
 * 两种能力都登记（该围栏已结算/不确定，任一意图不得重提，与 App 原口径一致）。
 * 历史回执只阻断、永不授权：seed 进账本后 dispatch 只能 duplicate/uncertain。
 */
export function intentSeedReceipts(
  slotId: string,
  messages: readonly { compositions?: readonly (CompositionSettlementLike | null | undefined)[] }[],
  capabilities: readonly string[],
): IntentReceipt[] {
  const receipts: IntentReceipt[] = [];
  messages.forEach((message, messageIndex) => {
    message.compositions?.forEach((receipt, fenceIndex) => {
      if (!receipt) return;
      const uncertain = receipt.settlement === 'uncertain' && !receipt.submitted;
      if (!receipt.submitted && !uncertain) return;
      for (const capability of capabilities) {
        receipts.push({
          capability, params: {},
          idempotencyKey: `${slotId}:${messageIndex}:${fenceIndex}:${capability}`,
          status: uncertain ? 'failed' : 'completed',
          settlement: uncertain ? 'uncertain' : 'committed',
          at: uncertain ? (receipt.uncertainAt ?? receipt.at ?? 0) : (receipt.at ?? 0),
          worldVersion: '',
        });
      }
    });
  });
  return receipts;
}

export function createIntentRouter(): IntentRouterImpl { return new IntentRouterImpl(); }
export const IntentRouter = new IntentRouterImpl();
