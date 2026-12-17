import type { CompositionIndex } from '../state/scope';
import type { Node } from './validation';

// A state snapshot also contains drafts from pages the reader has left.
// Keep only a read capability to the actual mounted control. This is neither
// part of local state nor serializable, and IDs reused elsewhere share nothing.
export interface BranchView { read?: () => unknown }
const views = new WeakMap<CompositionIndex, WeakMap<Node, BranchView>>();
const indexed = new Set(['Switcher', 'Levels', 'Carousel']);
const folding = new Set(['Disclosure', 'Collapse', 'Popup', 'Overlay']);

export function branchView(index: CompositionIndex, node: Node) {
  if (!indexed.has(node.type) && !folding.has(node.type)) return;
  let ports = views.get(index);
  if (!ports) views.set(index, ports = new WeakMap());
  let port = ports.get(node);
  if (!port) ports.set(node, port = {});
  return port;
}

export function presentedChild(index: CompositionIndex, node: Node, child: number) {
  if (!indexed.has(node.type) && !folding.has(node.type)) return true;
  const view = views.get(index)?.get(node);
  if (!view?.read) return false;
  const value = view.read();
  if (folding.has(node.type)) return value === true;
  // Match Switcher's displayed index, including the omitted-index first page.
  const count = Math.max(node.children?.length ?? 0, Array.isArray(node.props?.labels) ? Math.min(8, node.props.labels.length) : 0);
  const i = typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : 0;
  return child === Math.min(count - 1, Math.max(0, i));
}
