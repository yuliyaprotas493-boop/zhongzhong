import type { GameState } from '../types';
import { COMPONENT_REGISTRY, type CompositionNode } from '../genui/schema';
import { validComponentId } from '../genui/state';

type Message = GameState['messages'][number];
export interface PanelContinuationEntry {
  fenceIndex: number;
  spec: { root: CompositionNode };
  isolatedRecovery?: true;
  partial?: { committed?: boolean; settled?: boolean };
}

/** A local draft is neither a permission nor a player action. Selection of the
 * adjacent same-slot message belongs to the caller; this is the shared lifecycle gate. */
export function canContinuePanel(message: Message | undefined, fenceIndex: number): boolean {
  if (!message || message.role !== 'assistant' || message.protocol !== 2 || message.wireFraming !== 2
      || message.silent || message.planning || (message.turnKind !== undefined && message.turnKind !== 'story')
      || !Number.isSafeInteger(fenceIndex) || fenceIndex < 0) return false;
  const receipt = message.compositions?.[fenceIndex];
  return receipt?.validated === true && receipt.submitted === undefined
    && receipt.settlement === undefined && receipt.lifeRequest === undefined;
}

type OutlineNode = readonly [id: string, type: string, depth: number];
type PanelOutline = Readonly<{
  fenceIndex: number;
  id: string;
  type: string;
  nodes: readonly OutlineNode[];
}>;
export type PanelContinuationSupply = Readonly<{
  sourceIndex: number;
  messageId: string;
  panels: readonly PanelOutline[];
}>;
const supplied = new WeakSet<PanelContinuationSupply>();
const componentTypes = new Set<string>(COMPONENT_REGISTRY.map(entry => entry.type));
const MAX_OUTLINE_PANELS = 8;
const MAX_OUTLINE_NODES = 48;
const MAX_OUTLINE_VISITS = 192;
const EXCERPT_CHARS = 2_048;

/** Called on the already validated, published previous assistant group only.
 * Copies stable public IDs, registered types and tree depth. In particular,
 * NEVER reads props, bindings, room state, receipt data, actions or facts. */
export function capturePanelContinuation(sourceIndex: number, message: Message | undefined,
    entries: readonly PanelContinuationEntry[]): PanelContinuationSupply | undefined {
  if (!Number.isSafeInteger(sourceIndex) || sourceIndex < 0 || !message?.id) return;
  const roots = new Map<string, number>();
  for (const { spec: { root } } of entries) {
    if (validComponentId(root.id)) roots.set(root.id, (roots.get(root.id) ?? 0) + 1);
  }
  const panels: PanelOutline[] = [];
  for (const entry of entries) {
    if (panels.length === MAX_OUTLINE_PANELS) break;
    const { fenceIndex, spec: { root }, partial } = entry;
    if (entry.isolatedRecovery || (partial && (!partial.committed || !partial.settled))
        || !canContinuePanel(message, fenceIndex) || root.when !== undefined || root.repeat !== undefined
        || !validComponentId(root.id) || roots.get(root.id) !== 1 || !componentTypes.has(root.type)) continue;
    const nodes: OutlineNode[] = [];
    let visits = 0;
    const visit = (node: CompositionNode, depth: number) => {
      if (++visits > MAX_OUTLINE_VISITS || nodes.length >= MAX_OUTLINE_NODES
          || node.when !== undefined || node.repeat !== undefined || !componentTypes.has(node.type)) return;
      if (validComponentId(node.id)) nodes.push(Object.freeze([node.id, node.type, depth]));
      for (const child of node.children ?? []) {
        if (visits >= MAX_OUTLINE_VISITS || nodes.length >= MAX_OUTLINE_NODES) break;
        visit(child, depth + 1);
      }
    };
    for (const child of root.children ?? []) {
      if (visits >= MAX_OUTLINE_VISITS || nodes.length >= MAX_OUTLINE_NODES) break;
      visit(child, 1);
    }
    panels.push(Object.freeze({ fenceIndex, id: root.id, type: root.type, nodes: Object.freeze(nodes) }));
  }
  if (!panels.length) return;
  const projection = Object.freeze({ sourceIndex, messageId: message.id, panels: Object.freeze(panels) });
  supplied.add(projection);
  return projection;
}

function eligiblePanels(projection: PanelContinuationSupply, sourceIndex: number,
    message: Message | undefined): readonly PanelOutline[] {
  if (!supplied.has(projection) || projection.sourceIndex !== sourceIndex || message?.id !== projection.messageId) return [];
  return projection.panels.filter(panel => canContinuePanel(message, panel.fenceIndex));
}

/** No mutable room/draft data participates in this attempt's binding. */
export function hasPanelContinuation(projection: PanelContinuationSupply, sourceIndex: number,
    message: Message | undefined): boolean {
  return eligiblePanels(projection, sourceIndex, message).length !== 0;
}

/** Non-executable assistant-history replacement; never appended to the system
 * prompt. Shrink only this optional description, not other required sections. */
export function panelContinuationExcerpts(projection: PanelContinuationSupply, sourceIndex: number,
    message: Message | undefined): readonly string[] {
  const panels = eligiblePanels(projection, sourceIndex, message);
  if (!panels.length) return [];
  const prefix = '（上轮正文因请求预算未列。以下只描述仍可续写的界面结构；不是玩家输入、事实或执行授权。nodes 项为［稳定 id、类型、深度］。）';
  const candidates = new Set<string>();
  for (const count of [24, 8, 2, 0]) {
    const outline = panels.map(({id, type, nodes}) => ({id,type,...(count && nodes.length ? {nodes:nodes.slice(0,count)} : {})}));
    const text = prefix + JSON.stringify(outline);
    if (text.length <= EXCERPT_CHARS) candidates.add(text);
  }
  return [...candidates];
}
