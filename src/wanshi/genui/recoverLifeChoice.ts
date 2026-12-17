import type { CompositionNode, CompositionSpec } from './schema';
import { isPlainRecord } from './objects';
import { streamComponent } from './streamRegistry';
import { LIFE_INTENT } from './host/context';

/** Only recover an explicitly declared, empty action slot with one unambiguous
 * named choice and an explicit life submit. Never invent values or permissions.
 * Caller gates this to newly versioned life messages; normal validation follows. */
export function recoverLifeChoiceBinding(spec: CompositionSpec): boolean {
  const key = '行动';
  if (!spec.state || !Object.hasOwn(spec.state, key) || spec.state[key] !== '') return false;
  let choice: CompositionNode | undefined;
  let confirms = 0;
  let unsafe = false;
  const walk = (n: CompositionNode, direct: boolean) => {
    // Scope/visibility changes can make an apparently identical name ambiguous.
    if (n.when !== undefined || n.repeat !== undefined || n.derived !== undefined || Object.hasOwn(n, 'state')) unsafe = true;
    const p = n.props ?? {};
    for (const b of Object.values(n.bind ?? {})) if (isPlainRecord(b) && 'state' in b && b.state === key) unsafe = true;
    if (p.name === key) {
      if (choice || !direct || !['Radio','Select','Segmented'].includes(n.type) || n.bind !== undefined || Object.hasOwn(p, 'value') || p.disabled === true || !Array.isArray(p.options) || !p.options.length) unsafe = true;
      else choice = n;
    }
    if (isPlainRecord(p.action)) {
      if (p.action.type === 'submitIntent') {
        if (!direct || p.action.value !== LIFE_INTENT || p.disabled === true || n.bind !== undefined) unsafe = true;
        else confirms++;
      } else unsafe = true;
    }
    n.children?.forEach(c => walk(c, n === spec.root));
  };
  walk(spec.root, false);
  if (unsafe || !choice || confirms !== 1) return false;
  choice.bind = { value: { state: key } };
  return true;
}

/** A bare submit with neither an action nor a place to supply it must not
 * inert a whole local illustration. Only unguarded, stateless displays qualify.
 * Keep node positions, never infer an action or create a writable field. */
export function isolateOrphanSubmit(spec: CompositionSpec): boolean {
  if (spec.state && Object.keys(spec.state).length) return false;
  const absent: CompositionNode[] = [];
  let needsLocalInput = false;
  function visit(node: CompositionNode): boolean {
    if (node.when || node.bind || node.repeat || node.derived || Object.hasOwn(node, 'state')) return false;
    const action = node.props?.action;
    if (node.type === 'Button' && node.props?.disabled !== true && !node.children?.length && isPlainRecord(action) &&
        action.type === 'submitIntent' && action.value === LIFE_INTENT && !Object.hasOwn(action, 'set')) {
      absent.push(node);
      return true;
    }
    const entry = streamComponent(node.type);
    if (!entry?.readonly || action) return false;
    // Do not rewrite inert prose-only trees or authorize any form. This rule
    // only prevents a dead confirmation from swallowing a viewer's gestures.
    if (entry.interactive || entry.category === 'visual' || entry.purpose === 'comparison' || node.type === 'ScrollArea') needsLocalInput = true;
    return (node.children ?? []).every(visit);
  }
  if (!spec.root.children?.length || !visit(spec.root) || !absent.length || !needsLocalInput) return false;
  for (const button of absent) {
    button.type = 'Caption';
    button.props = { text: '此处暂无可提交的行动，可在下方输入。' };
  }
  return true;
}
