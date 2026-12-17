// U05-FAST kernel · K3 Session 桥接：挂载/卸载/校验/授权判定。
// 对齐 K3 语义：Session 持有不可变 Canonical Document 快照；意图只有在
// live + 宿主白名单内 + 未销毁时才可达宿主；历史（replay）零授权——
// 无论调用方传什么 allowedIntents/onIntent，历史会话一律清空，旧意图永不复活。
// 世界状态只由宿主确认：本会话不写世界、不结算，只做授权门与生命周期。
import { toCanonicalDocument, validateCanonicalDocument, type CanonicalDocument } from './canonical';

export type InpageMode = 'live' | 'replay';

export interface InpageSessionOptions {
  mode: InpageMode;
  /** 宿主白名单（生产意图名，如「落笔定命」）；replay 时强制忽略。 */
  allowedIntents?: readonly string[];
  /** 意图到达宿主的回调；replay 时强制不保存。 */
  onIntent?: (intent: string) => void;
}

export class InpageSession {
  readonly doc: CanonicalDocument;
  readonly mode: InpageMode;
  /** 文档里声明的全部意图（解码后），仅供审计，不等于授权。 */
  readonly declaredIntents: readonly string[];
  readonly nodeCount: number;
  private allowed: Set<string>;
  private onIntent?: (intent: string) => void;
  private destroyedFlag = false;

  constructor(value: unknown, options: InpageSessionOptions) {
    // 先投影+校验再建会话：坏文档不产生半成品会话（fail-closed）。
    this.doc = toCanonicalDocument(value);
    const validation = validateCanonicalDocument(this.doc);
    this.nodeCount = validation.count;
    this.declaredIntents = validation.intents;
    this.mode = options.mode;
    if (options.mode === 'live') {
      this.allowed = new Set(options.allowedIntents ?? []);
      this.onIntent = options.onIntent;
    } else {
      // 只读历史零授权：不保存白名单、不保存回调。
      this.allowed = new Set();
      this.onIntent = undefined;
    }
  }

  /** 历史回看会话：零授权构造入口，调用方无从注入权限。 */
  static history(value: unknown): InpageSession {
    return new InpageSession(value, { mode: 'replay' });
  }

  get destroyed(): boolean { return this.destroyedFlag; }
  get isLive(): boolean { return this.mode === 'live' && !this.destroyedFlag; }
  /** 当前有效授权（审计用）；历史/销毁后恒为空。 */
  get grantedIntents(): readonly string[] { return [...this.allowed]; }

  canIntent(intent: string): boolean {
    return this.isLive && this.allowed.has(intent);
  }

  /**
   * 意图派发门：未授权/历史/已销毁一律拒绝且不触达宿主回调。
   * 返回 true 仅表示已交给宿主；业务成败由宿主回执决定，本层不冒充结算。
   */
  dispatchIntent(intent: string): boolean {
    if (!this.canIntent(intent)) return false;
    this.onIntent?.(intent);
    return true;
  }

  /** 卸载：清授权、断回调，幂等。卸载后任何意图都不可达宿主。 */
  destroy(): void {
    if (this.destroyedFlag) return;
    this.destroyedFlag = true;
    this.allowed.clear();
    this.onIntent = undefined;
  }
  unmount(): void { this.destroy(); }
}
