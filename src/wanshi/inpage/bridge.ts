// U05-FAST kernel · Vue↔K3 Runtime 桥：宿主挂载组合的统一入口。
// 挂载 = 建 InpageSession（Canonical 投影+校验+授权）→ 走正式 renderComposition；
// 卸载 = 销毁会话（清授权断回调）；历史挂载强制 replay 零授权。
// 桥不复制渲染/状态语义：唯一正式链路仍是 genui/renderer。
import { renderComposition, type RendererRuntime, type RenderResult } from '../genui/renderer';
import { InpageSession } from './session';
import { toCanonicalDocument, validateCanonicalDocument } from './canonical';

export interface MountedComposition {
  result: RenderResult;
  /** 渲染成功时的会话；失败为 undefined（坏文档不产生会话）。 */
  session?: InpageSession;
  /** 卸载：销毁会话，之后任何意图不可达宿主。幂等。 */
  unmount: () => void;
}

/** 只做 K3 侧校验（投影+结构+意图清单），不渲染、不授权。 */
export function validateCompositionDocument(value: unknown): { ok: true; nodeCount: number; intents: readonly string[] } | { ok: false; errors: string[] } {
  try {
    const v = validateCanonicalDocument(toCanonicalDocument(value));
    return { ok: true, nodeCount: v.count, intents: v.intents };
  } catch (error) {
    return { ok: false, errors: [error instanceof Error ? error.message : 'invalid canonical document'] };
  }
}

/** 挂载组合（live/replay 由 runtime.mode 定；replay 时宿主传的授权与回调被剥离）。 */
export function mountComposition(value: unknown, rawText: string, runtime: RendererRuntime): MountedComposition {
  const safeRuntime: RendererRuntime = runtime.mode === 'live'
    ? runtime
    : { ...runtime, allowedIntents: [], onIntent: undefined };
  const result = renderComposition(value, rawText, safeRuntime);
  const session = result.ok ? result.session : undefined;
  return { result, session, unmount: () => session?.destroy() };
}

/** 历史回看挂载：只读、零授权，旧意图永不复活。 */
export function mountHistoryComposition(value: unknown, rawText: string, runtime?: Omit<RendererRuntime, 'mode' | 'allowedIntents' | 'onIntent'>): MountedComposition {
  return mountComposition(value, rawText, { ...runtime, mode: 'replay' });
}
