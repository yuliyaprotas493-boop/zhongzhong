// v1.3.92 第 5 项：世界状态差量渲染（按 Codex session/world_state.rs + context/world_state/mod.rs 搬）。
// Codex 的形状：世界状态是一组带稳定 id 的 section，每个 section 有一份快照（内容指纹）；
// 每步拿当前 section 集跟窗口基线比，只发变化的 section；新窗口整量渲染一次；
// 压缩时只重置易变 section（reset_world_state_sections：从基线里删掉，下一窗口整量重发），其余基线沿用。
// 适配说明：我们走无状态 chat completions，每次请求必须把完整 system 文本发给模型——
// 模型不记得上一次请求，省掉不变 section 会丢合同/规则，游戏就没法玩。所以差量不改发出的
// system 文本本身；它做三件 Codex 同形的事：①每步算出变化的 section，记进会话日志与请求
// 指标（导演日志可见本步世界变了什么）；②压缩时只重置易变 section 的基线；③新窗口整量渲染。
// 哪天引擎换成有状态接口，render() 返回的 changed 就是要发的那份。
import type { PromptSection } from '../prompt';

/** 稳定段：内容跨轮基本不变，压缩后基线留着（合同、题材规则、适配表、创角规则、世界设定、已载入规则）。 */
export const WORLD_STATE_STABLE_SECTIONS: ReadonlySet<string> = new Set([
  'contract', 'genreRules', 'adaptation', 'creation', 'world', 'rules',
]);

/** 易变段 = 除稳定段之外的全部命名段（本轮事实：摘要、钩子、锚点、卷宗、事件……）。 */
export function isVolatileWorldStateSection(name: string): boolean {
  return !WORLD_STATE_STABLE_SECTIONS.has(name);
}

/** djb2 指纹（与 compactionHistoryDigest 同口径，便宜的变化检测器，不是密码学摘要）。 */
export function worldStateSectionHash(text: string): string {
  let hash = 5381;
  for (let i = 0; i < text.length; i++) hash = ((hash << 5) + hash + text.charCodeAt(i)) | 0;
  return (hash >>> 0).toString(16) + ':' + text.length;
}

export interface WorldStateDiff {
  /** 本次是否整量渲染（首步或新窗口）。 */
  full: boolean;
  /** 变化的 section（整量渲染时为全部）。 */
  changed: PromptSection[];
  /** 没变的 section（整量渲染时为空）。 */
  unchanged: PromptSection[];
}

/** 世界状态基线跟踪器：一次尝试一个（与 ReasoningEffortPin 同寿命）。 */
export class WorldStateTracker {
  private baseline = new Map<string, string>();
  private newWindow = true;

  /** 新窗口：下一次 render 整量渲染（压缩生效后调用，Codex 新窗口整量渲染一次）。 */
  beginWindow(): void {
    this.newWindow = true;
  }

  /**
   * 压缩时只重置易变 section（Codex reset_world_state_sections + remove_section）：
   * 从基线里删掉易变段的指纹，下一窗口它们整量重发；稳定段的基线原样留着。
   * @returns 被重置的 section id（按基线里的顺序）。
   */
  resetVolatileSections(): string[] {
    const reset: string[] = [];
    for (const id of [...this.baseline.keys()]) {
      if (isVolatileWorldStateSection(id)) {
        this.baseline.delete(id);
        reset.push(id);
      }
    }
    return reset;
  }

  /** 每步渲染差量：跟基线比，只列变化的 section；新窗口或首步整量渲染。 */
  render(sections: PromptSection[], opts?: { newWindow?: boolean }): WorldStateDiff {
    const full = this.newWindow || opts?.newWindow === true || this.baseline.size === 0;
    const changed: PromptSection[] = [];
    const unchanged: PromptSection[] = [];
    for (const section of sections) {
      const hash = worldStateSectionHash(section.text);
      if (full || this.baseline.get(section.name) !== hash) {
        changed.push(section);
        this.baseline.set(section.name, hash);
      } else {
        unchanged.push(section);
      }
    }
    this.newWindow = false;
    return { full, changed, unchanged };
  }

  /** 基线快照（测试与诊断用）：section id → 指纹。 */
  snapshot(): ReadonlyMap<string, string> {
    return new Map(this.baseline);
  }
}
