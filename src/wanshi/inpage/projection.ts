import type { VNode } from "vue";
export interface ProjectionNode {
  type: string;
  id?: string;
  props?: Record<string, unknown>;
  bind?: Record<string, unknown>;
  children?: ProjectionNode[];
}
export interface NodeProjectionContext {
  node: ProjectionNode;
  /** 整棵组合树的根（投影需要跨节点找关联节点时用）。 */
  root: ProjectionNode;
  /** 本节点已解析（含绑定读数）的 props。 */
  props: Record<string, unknown>;
  /** 本节点默认渲染出的 VNode；投影包裹它，不重造组件。 */
  vnode: VNode;
  mode: 'live' | 'replay';
  /** 经目标节点自己的状态门面读其 bind.value（草稿读数），无绑定返回 props.value。 */
  readBoundValue: (node: ProjectionNode) => unknown;
}
/** 返回包裹后的 VNode 接管该节点渲染；返回 null 走默认渲染。 */
export type NodeProjection = (ctx: NodeProjectionContext) => VNode | null;

export function findInTree(root: ProjectionNode, pred: (n: ProjectionNode) => boolean): ProjectionNode | undefined {
  if (pred(root)) return root;
  for (const child of root.children ?? []) {
    const found = findInTree(child, pred);
    if (found) return found;
  }
  return undefined;
}
