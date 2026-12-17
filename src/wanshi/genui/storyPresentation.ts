import type { CompositionNode } from './schema/composition'
import { isReadonlyType, purposeOfType, type StreamPurpose } from './streamRegistry'

// Only unstyled paragraphs can share the reading column. Authored groupings,
// titles, quotations, repeated text and user actions keep their original order.
export function storyParagraphs(root:CompositionNode,_prose:string):string[]|null {
  if(root.type!=='Text'||root.bind||root.when||root.repeat||root.children?.length)return null
  if(typeof root.props?.text!=='string'||Object.keys(root.props).some(k=>k!=='text'))return null
  return [root.props.text]
}

// Layout describes existing nodes. It never fabricates actions, data, or labels.
// 用途判定单源：streamRegistry.purposeOfType，此处只做树级优先级归并。
export function presentationOf(root:CompositionNode):StreamPurpose{
  // 不按对象引用缓存：树会被修剪 pass 原地改，旧元数据复活会误判用途/只读。
  const seen=new Set<StreamPurpose>()
  function visit(n:CompositionNode){
    seen.add(purposeOfType(n.type))
    for (const child of n.children ?? []) visit(child)
  }
  visit(root)
  const role:StreamPurpose=seen.has('input')?'input':seen.has('comparison')?'comparison':seen.has('progress')?'progress':seen.has('group')?'group':'reading'
  return role
}

// A rail in a completed or historical informational composition is a reading
// convenience, not model interaction. Never relax inert for authored fields,
// actions, conditionally active, or otherwise unknown/non-viewing nodes.
// 只读判定单源：streamRegistry.isReadonlyType。
export function viewingOnly(root: CompositionNode): boolean {
  return isReadonlyType(root.type) && !root.bind && !root.when && !root.props?.action
    && !root.repeat && (root.children ?? []).every(viewingOnly);
}
