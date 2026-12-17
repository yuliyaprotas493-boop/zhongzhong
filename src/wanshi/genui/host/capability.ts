/**
 * U05-FAST 能力授权基础设施（P1：CapabilityGrant 类型与派生）
 *
 * 设计要点：
 * - CapabilityGrant 是宿主授权的唯一表达形式
 * - allowedIntents 由 capabilities 派生（向下兼容）
 * - worldVersion 确定性派生，授权绑定版本防历史回放错位
 */

export interface CapabilityPolicy {
  /** 最多使用次数（once=1，可选） */
  maxUses?: number;
  /** 过期时间戳（message 级授权，可选） */
  expiresAt?: number;
  /** 需要真实用户激活事件（可见、未禁用的交互） */
  requiresUserActivation: boolean;
}

export interface CapabilityGrant {
  /** 能力 id（如「落笔定命」「确认行动」） */
  id: string;
  /** 玩家可见名称 */
  label: string;
  /** 作用域 */
  scope: 'creation' | 'life' | 'chat';
  /** 能力参数（如创角字段、行动键等通用参数，不写死题材字段） */
  params?: Record<string, unknown>;
  /** 授权策略 */
  policy: CapabilityPolicy;
  /** 权威事实（供事实核验） */
  facts?: Record<string, unknown>;
  /** 存档槽 ID */
  saveId?: string;
  /** 消息索引 */
  messageId?: number;
  /** 围栏索引 */
  fenceIndex?: number;
  /** 世界版本（确定性派生，授权绑定版本防历史回放错位） */
  worldVersion?: string;
}

/**
 * 世界版本派生：从当前状态快照确定性计算（phase + messages.length + ended）
 *
 * 设计理由：
 * - phase：创角/人生轮是两个完全不同的世界状态
 * - messages.length：每条新消息都是世界的一次演进
 * - ended：终局是不可逆的世界状态变化
 *
 * 不包含 updatedAt/随机数/时间戳：这些非确定性字段会让同一世界状态产生不同版本号
 */
export function deriveWorldVersion(state: { phase: string; messages: readonly unknown[]; ended?: boolean }): string {
  return `${state.phase}:${state.messages.length}:${state.ended ? 'ended' : 'active'}`;
}
