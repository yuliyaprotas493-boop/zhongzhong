// v1.3.91 思考强度 pin（Codex session/reasoning_effort.rs + state/session.rs
// ReasoningEffortPin 的移植）。核心层，纯逻辑，不碰浏览器 API。
//
// Codex 的机制：档位以历史里的 harness-authored ConfigurationUpdate 钉住，
// pin 是“当前窗口 + 当前模型”的请求基线；采样（正文轮）沿用 pin，
// 压缩（摘要）共用同一基线但不改 pin；压缩成功后 pin 退役，
// 下一次采样按当前选档重钉；换模型时旧 pin 失效、重钉。
// 我们这边没有“模型支不支持某档”的目录数据，Codex 那支
// supported_reasoning_levels 校验没有移植对象，不编。

/** 思考档位：只认低/中/高三档（storage 的 ThinkingStrength 同口径）。 */
export type ReasoningEffortLevel = 'low' | 'medium' | 'high';

export const REASONING_EFFORT_LEVELS: readonly ReasoningEffortLevel[] = ['low', 'medium', 'high'];

/** 只认三档已知值；未知/自定义值不进 durable 的 pin（Codex
 * effort_for_configuration_update 把非 "disabled" 的 Custom 值挡在 durable 更新之外）。 */
export function normalizeReasoningEffort(value: unknown): ReasoningEffortLevel | undefined {
  return typeof value === 'string' && (REASONING_EFFORT_LEVELS as readonly string[]).includes(value)
    ? (value as ReasoningEffortLevel)
    : undefined;
}

/** 请求拿档位的用途：sampling 正轮采样，compaction 压缩/摘要。 */
export type EffortRequestUsage = 'sampling' | 'compaction';

/** effortForRequest 对 pin 做了什么：none 没动，pinned 新钉，re-pinned 换模型重钉，reset 清掉。 */
export type EffortPinChange = 'none' | 'pinned' | 're-pinned' | 'reset';

/** pin 的三种状态（Codex ReasoningEffortPin 原样）：Unset 未钉，
 * Compacted 压缩成功后退役（下次采样按当前选档重钉），
 * Active 已钉住某模型某档。 */
export type ReasoningEffortPinState = 'unset' | 'compacted' | 'active';

export interface ReasoningEffortPinSnapshot {
  state: ReasoningEffortPinState;
  model: string | null;
  effort: ReasoningEffortLevel | null;
}

export class ReasoningEffortPin {
  private state: ReasoningEffortPinState = 'unset';
  private model: string | null = null;
  private effort: ReasoningEffortLevel | null = null;

  /** 只读快照，供日志与界面用。 */
  snapshot(): ReasoningEffortPinSnapshot {
    return { state: this.state, model: this.model, effort: this.effort };
  }

  /** 取当前模型钉住的档位；模型不同或没钉住时返回 undefined（Codex pin.get 原样）。 */
  get(model: string): ReasoningEffortLevel | undefined {
    return this.state === 'active' && this.model === model && this.effort !== null
      ? this.effort
      : undefined;
  }

  /** 钉住：同模型已钉住时先钉的赢，直接返回旧档（Codex pin 原样）；
   * 没钉住或钉的是别的模型时重钉并返回新档。 */
  pin(model: string, effort: ReasoningEffortLevel): ReasoningEffortLevel {
    const pinned = this.get(model);
    if (pinned !== undefined) return pinned;
    this.state = 'active';
    this.model = model;
    this.effort = effort;
    return effort;
  }

  /**
   * 本次请求用的档位（Codex reasoning_effort_for_request 原样）。
   * - sampling：有 pin 就沿用；没 pin 按当前选档钉上；选档不明时清掉 pin、返回 undefined。
   * - compaction：有 pin 就共用它，没 pin 就用当前选档——两种情况都不改 pin
   *   （失败的压缩与 fallback 模型查找也不许动 live 的 pin）。
   */
  effortForRequest(
    model: string,
    selected: unknown,
    usage: EffortRequestUsage,
  ): { effort: ReasoningEffortLevel | undefined; change: EffortPinChange } {
    const effort = normalizeReasoningEffort(selected);
    const pinned = this.get(model);
    // Codex 的顺序：压缩轮有 pin 就直接共用它，不看选档；
    // 采样轮选档不明时清掉 pin、返回 undefined（哪怕之前钉过）。
    if (pinned !== undefined && usage === 'compaction') return { effort: pinned, change: 'none' };
    if (effort === undefined) {
      if (usage === 'sampling') {
        const hadPin = this.state === 'active';
        this.state = 'unset';
        this.model = null;
        this.effort = null;
        return { effort: undefined, change: hadPin ? 'reset' : 'none' };
      }
      return { effort: undefined, change: 'none' };
    }
    if (pinned !== undefined) return { effort: pinned, change: 'none' };
    if (usage === 'compaction') return { effort, change: 'none' };
    const wasActiveOtherModel = this.state === 'active' && this.model !== null && this.model !== model;
    this.pin(model, effort);
    return { effort, change: wasActiveOtherModel ? 're-pinned' : 'pinned' };
  }

  /**
   * 压缩成功后退役 pin（Codex：Successful compaction retires the overrides
   * and allows a fresh request baseline）。只在成功时调，失败的压缩不调；
   * 已退役/未钉时返回 false，不重复记账。
   */
  markCompacted(): boolean {
    if (this.state !== 'active') return false;
    this.state = 'compacted';
    this.model = null;
    this.effort = null;
    return true;
  }
}
