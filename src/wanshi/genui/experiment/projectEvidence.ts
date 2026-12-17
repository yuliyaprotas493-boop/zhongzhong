// [实验] 第二阶段最小架构实验：证据投影器。
// 只用现有运行时（parseAssistantV2Compositions / parseCompositionMessage /
// checkComposition / renderComposition / prepareCompositionSubmission /
// dispatchAction / dispatchBindingUpdate）的输出拼 CreationEvidence。
// 绝不直接反序列化模型自报的对象、不按组件数量判定、不构造 editable:true 假通过。
// 已知局限（实验结论的一部分，不是 bug 待修）：
//  - 现有运行时以整棵组合为单位 fail-closed：一处绑定/提交非法，整棵树退回原文，
//    投影器只能报“全部缺失”，无法说清是哪几个字段仍可操作（见 E6）。
//  - ValidatedControl 的 editable 只在整棵树通过 live 校验 + 渲染时才为 true；
//    这是按树授予的，不是按节点授予的。
import { parseAssistantV2Compositions, type CompositionHost } from '../messageKernel';
import { isWritableType } from '../streamRegistry';
import { newCtx } from '../../protocol/parser';
import { newGameState } from '../../types';
import {
  inspectCreation,
  type CreationContract,
  type CreationCoverage,
  type CreationEvidence,
  type CreationScope,
  type ValidatedControl,
  type ValidatedSubmit,
} from './creationCore';

export const CREATION_FIELDS: readonly string[] = ['灵根', '姓名', '性别', '年龄'];

/** 实验用固定 scope：与录制夹具的 generationId/turnId 对齐写法，值本身是实验构造的。 */
export const EXPERIMENT_SCOPE: CreationScope = {
  saveId: 'slot-1',
  turnId: 'turn-0',
  generationId: 'gen-0',
  draftId: 'draft-0',
};

// 可编辑判定单源：streamRegistry.isWritableType。

type AnyNode = { type?: string; id?: string; props?: Record<string, unknown>; bind?: Record<string, unknown>; children?: AnyNode[] };

function walk(node: unknown, visit: (node: AnyNode) => void): void {
  if (!node || typeof node !== 'object') return;
  const n = node as AnyNode;
  visit(n);
  for (const child of n.children ?? []) walk(child, visit);
}

export interface ProjectedRun {
  /** parseAssistantV2Compositions 的原始返回（blocks / compositions / failed）。 */
  blocks: unknown[];
  compositions: unknown[];
  failed: boolean;
  /** 组合是否走通 live 校验 + 渲染（有 vnode 即通过，退回原文即不通过）。 */
  validated: boolean;
  /** live 校验失败时，运行时给出的失败原因（整棵树共享）。 */
  checkErrors: string[];
  evidence: CreationEvidence;
  coverage: CreationCoverage;
}

/**
 * 把一条模型输出（围栏文本）过真实生产管线：parseAssistantV2Compositions（live host）→
 * checkComposition（host 上下文）→ renderComposition（scope 状态），再投影成 CreationEvidence。
 * host 是实验构造的可信宿主（phase character、protocol 2 的 assistant 消息、slot-1 存档）。
 */
export function projectModelOutput(content: string, fields: readonly string[] = CREATION_FIELDS): ProjectedRun {
  const st = newGameState('xianxia');
  st.phase = 'character';
  (st.messages as unknown[]).push({ role: 'assistant', content, protocol: 2 });
  const save = { id: 'slot-1', name: '实验', state: st, savedAt: '' } as unknown as CompositionHost['save'];
  const host: CompositionHost = { save, genre: 'xianxia', messageId: '0', mode: 'live', isVisible: () => true };
  const ctx = newCtx(st);
  const out = parseAssistantV2Compositions(content, ctx, host);
  const comp = out.compositions.find((part) => (part as { kind?: string }).kind === 'composition') as
    | { kind: 'composition'; spec?: { root?: unknown }; vnode?: unknown }
    | undefined;
  const validated = Boolean(comp?.vnode);
  const checkErrors: string[] = validated
    ? []
    : out.compositions
        .filter((part) => (part as { kind?: string }).kind === 'text')
        .flatMap((part) => ((part as { errors?: string[] }).errors ?? []));
  const controls: ValidatedControl[] = [];
  const submits: ValidatedSubmit[] = [];
  if (validated && comp?.spec) {
    walk(comp.spec.root, (node) => {
      const bindState = (node.bind as { value?: { state?: unknown } } | undefined)?.value?.state;
      if (typeof bindState === 'string' && isWritableType(node.type)) {
        controls.push({ nodeId: String(node.id ?? node.type ?? ''), field: bindState, draftId: EXPERIMENT_SCOPE.draftId, editable: true });
      }
      if (node.type === 'Button') {
        const action = (node.props as { action?: { type?: string; value?: unknown } } | undefined)?.action;
        if (action?.type === 'submitIntent' && typeof action.value === 'string') {
          submits.push({
            nodeId: String(node.id ?? 'submit'),
            draftId: EXPERIMENT_SCOPE.draftId,
            route: action.value === '落笔定命' ? 'creation.submit' : 'other',
            usable: action.value === '落笔定命',
          });
        }
      }
    });
  }
  const evidence: CreationEvidence = { scope: EXPERIMENT_SCOPE, controls, submits };
  const contract: CreationContract = { scope: EXPERIMENT_SCOPE, fields };
  return {
    blocks: out.blocks as unknown[],
    compositions: out.compositions as unknown[],
    failed: out.failed,
    validated,
    checkErrors,
    evidence,
    coverage: inspectCreation(contract, evidence),
  };
}
