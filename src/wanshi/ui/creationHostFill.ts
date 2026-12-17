import { creationFields, collectCreationComposition, isPlaceholderValue, validateCreationFieldValues, type CreationValidationContext } from '../genui/creationContract';
import type { CompositionSpec } from '../genui/schema';

export function hostFillCandidate(genre: string, spec: CompositionSpec, preserved: Record<string, string>, preservedContext?: CreationValidationContext) {
  if (!spec.state) return null;
  const model = collectCreationComposition(spec, spec.state, genre);
  if (model.errors.length) return null;
  const answers = { ...model.answers };
  const customFields = new Set(model.context.customFields ?? []);
  const options: Record<string, readonly string[]> = { ...model.context.options };
  for (const field of creationFields(genre)) {
    const value = preserved[field];
    if (!value || isPlaceholderValue(value)) continue;
    answers[field] = value;
    customFields.delete(field);
    if (preservedContext?.customFields?.includes(field)) customFields.add(field);
    if (preservedContext?.options?.[field]) options[field] = preservedContext.options[field];
    else delete options[field];
  }
  if (creationFields(genre).some(field => !answers[field]?.trim() || isPlaceholderValue(answers[field]))) return null;
  const context: CreationValidationContext = { customFields: [...customFields], options };
  const checked = validateCreationFieldValues(genre, answers, context);
  return checked.ok ? { ...checked, context } : null;
}
