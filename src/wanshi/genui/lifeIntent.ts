import type { StateValue } from './schema/composition';
export function lifeIntentText(snapshot: Record<string, StateValue>): string {
  const format = (v: StateValue | undefined) => Array.isArray(v) ? v.join('、').trim() : v == null ? '' : String(v).trim();
  const rest = Object.entries(snapshot).filter(([key]) => key !== '行动').map(([key, value]) => [key, format(value)] as const).filter(([, value]) => !!value).map(([key, value]) => `${key}：${value}`);
  if (Object.hasOwn(snapshot, '行动')) {
    const action = format(snapshot['行动']);
    if (!action) return '';
    return [action, ...rest].join('\n');
  }
  return rest.join('\n');
}
