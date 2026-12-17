import { isVNode, type VNodeChild } from 'vue';
import type { LayoutProfile } from '../art-policy/compositionLayout';
// A plain list is not a collection of named records. Keep its original list semantics.
export function seriesKind(children: VNodeChild[]) {
  const nodes=children.filter(node=>isVNode(node)&&typeof node.type==='object');
  if(nodes.length>=2 && nodes.length===children.length && nodes.every(node=>isVNode(node)&&(node.props?.layoutProfile as LayoutProfile|undefined)?.record===true))return 'records';
}
