// 模型自拟字段只从可操作的绑定控件收集；题材字段用于参考及旧手填入口。
// 不渲染、不写盘、不调用模型；补齐确认控件不授予提交权限。
import { findGenreMeta } from '../text/genreMeta';
import { getIdentityPool } from '../text/identityPools';
import { ruleForField } from './creationRegistry';
import { categoriesForGenre, isSpiritRootOption } from './host/categories';
import type { CompositionNode, CompositionSpec, Option } from './schema';
import { COMPONENT_REGISTRY } from './schema/registry';
import { COMPOSITION_LIMITS, STATE_KEY_PATTERN } from './schema/composition';
import type { CreationPlan } from './creationPlan';
import { repairFenceJson, completeFenceJson } from './fenceRepair';
import { isCompositionFenceTag, looksLikeEnvelopeBody, scanFences } from './fenceAlias';
import { prunedOf } from './pruneComposition';

export const CREATION_INTENT = '落笔定命';
export const CUSTOM_SPIRIT = '灵根自定义';
export const isCustomSpirit = (value: string) => /^(?:自定义|其他|自设)/u.test(value);
/** 只匹配完整意图词及尾随标点，避免误伤含这些字的真实姓名或描述。 */
export function isPlaceholderValue(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const normalized = value.trim().replace(/[\s\p{P}\p{S}]+$/gu, '');
  return /^(?:随便|待定|你定|随机|都可以|任意|无所谓|看着办|你看着办|你决定|由你决定|由你定|你来定|随意|随你|任选|随便填|随机生成|暂定|不知道|没想好|未定|主持代填|代填)$/u.test(normalized);
}

export function normalizeCreationAge(value: string): string | undefined {
  const text = value.trim().replace(/岁$/u, '');
  if (/^[0-9]+$/u.test(text)) return String(Number(text));
  if (!/^[零〇一二两三四五六七八九十百]+$/u.test(text)) return undefined;
  const digits: Record<string, number> = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  if (!/[十百]/u.test(text)) return String(Number([...text].map(c => digits[c]).join('')));
  if (!/^(?:[一二两]百)?(?:[一二三四五六七八九]?十)?[零〇]?[一二两三四五六七八九]?$/u.test(text)) return undefined;
  let total = 0, current = 0;
  for (const c of text) {
    if (c === '百' || c === '十') { total += (current || 1) * (c === '百' ? 100 : 10); current = 0; }
    else current = digits[c];
  }
  return String(total + current);
}

export function creationValueError(field: string, value: string): string | undefined {
  if (isPlaceholderValue(value)) return `「${field}」不能填写占位词，请改填`;
  if ((field === '年龄' || field === '年岁') && (normalizeCreationAge(value) === undefined || Number(normalizeCreationAge(value)) < 1 || Number(normalizeCreationAge(value)) > 200)) return `「${field}」须填写 1 至 200 的整数`;
  return undefined;
}
/** 仅供题材键参考及手动恢复。模型信封不必包含这些键。 */
export const CREATION_SKELETON = ['姓名', '性别', '年龄'] as const;
export function creationFields(genreId: string | undefined): string[] {
  const genre = findGenreMeta(genreId);
  if (!genre) return [];
  const drawnField = genre.id === 'xianxia' ? undefined : getIdentityPool(genre.id)?.field;
  const fields = [...new Set(genre.fields)].filter(field => field !== drawnField);
  // 已有骨架字段位置不动（仙侠/武侠原序不变）；缺的插到前一个骨架字段之后，
  // 使姓名/性别/年龄相邻，其余世界字段原序保留在后。
  CREATION_SKELETON.forEach((field, i) => {
    if (fields.includes(field)) return;
    const prev = i > 0 ? fields.indexOf(CREATION_SKELETON[i - 1]) : -1;
    fields.splice(prev + 1, 0, field);
  });
  return fields;
}
export function creationKeys(genreId: string | undefined): string[] {
  const fields = creationFields(genreId);
  return fields.includes('灵根') ? [...fields, CUSTOM_SPIRIT] : fields;
}
export interface CreationControl { field: string; kind: 'inputline' | 'schoice' | 'dropdown' | 'mchoice' | 'sliderpick'; options: Option[]; placeholder: string; min?: number; max?: number; step?: number }
export interface CreationCoverage { complete: boolean; missing: string[]; errors: string[]; controls: Map<string, CreationControl> }
const controls = new Set(['Input', 'Textarea', 'Radio', 'Select', 'Segmented', 'Checkbox', 'Slider']);
const interactive = controls;
// 可达父容器由注册表派生：layout 类 children 容器（翻页类 Carousel/
// Switcher/Levels 除外，控件藏在未翻页里不可达）+ Disclosure/Collapse
// （可展开）+ 旧档 Card/List。此前手写名单漏了供给内的 Stack/Disclosure，
// 模型照供给排版控件被判不可用——名单与供给同源后不再漂移。
const pagingParents = new Set(['Carousel', 'Switcher', 'Levels']);
const safeParents = new Set([
  ...COMPONENT_REGISTRY.filter(e => e.children && e.category === 'layout' && !pagingParents.has(e.type)).map(e => e.type),
  'Disclosure', 'Collapse', 'Card', 'List',
]);
const own = (obj: object, key: PropertyKey) => Object.hasOwn(obj, key);
const validCreationKey = (key: string) => key.length <= 40 && new RegExp(STATE_KEY_PATTERN).test(key) && !['__proto__', 'prototype', 'constructor'].includes(key);
const allowedCreationKey = (key: string, genre: string) => validCreationKey(key) && (genre === 'xianxia' || key !== getIdentityPool(genre)?.field);
function legalOption(field: string, value: string, genre: string): boolean {
  if (creationValueError(field, value)) return false;
  const categories = categoriesForGenre(genre);
  const allowed = own(categories, field) ? categories[field] : undefined;
  return !allowed || (field === '灵根' ? isSpiritRootOption(value) && (!/(?:自定义|自设|其他)/u.test(value) || isCustomSpirit(value)) : allowed.includes(value));
}
export function inspectCreation(spec: CompositionSpec, genre: string): CreationCoverage {
  const declared = spec.state ?? {};
  const keys = new Set(Object.keys(declared));
  const found = new Map<string, CreationControl>(), duplicates = new Set<string>();
  const errors: string[] = [];
  let submits = 0;
  // 本轮只支持一个创角草稿（根 state）。不能在不同房间里悄悄重复字段。
  for (const [key, value] of Object.entries(declared)) {
    const okType = typeof value === 'string' || typeof value === 'number'
      || (Array.isArray(value) && value.every(v => typeof v === 'string'));
    if (!okType) errors.push(`创角字段状态类型无效：${key}`);
  }
  function visit(node: CompositionNode, reachable: boolean, depth: number) {
    if (!node || depth > COMPOSITION_LIMITS.maxDepth) { errors.push('创角树超出安全范围'); return; }
    const p = node.props ?? {}, b = node.bind ?? {};
    const nodeState = (node as CompositionNode & { state?: unknown }).state;
    if (nodeState !== undefined) errors.push('创角字段不能使用独立房间状态');
    // A conditional subtree can vanish before confirmation. The same
    // predicate gates both the recovery UI and the final field snapshot:
    // no invisible answers and no panel with an unreachable submit.
    // Conditional explanatory text remains valid; only controls depend on it.
    const visible = reachable && node.when === undefined && node.repeat === undefined &&
      p.disabled !== true && !own(b, 'disabled') && nodeState === undefined;
    if (interactive.has(node.type)) {
      const key = typeof p.name === 'string' ? p.name : '';
      const valueBinding = b.value;
      const declaredOk = node.type === 'Checkbox' ? Array.isArray(declared[key])
        : node.type === 'Slider' ? typeof declared[key] === 'number'
        : typeof declared[key] === 'string';
      if (!visible || !controls.has(node.type) || !allowedCreationKey(key, genre) || !keys.has(key) || !valueBinding || !('state' in valueBinding) || valueBinding.state !== key || !own(declared, key) || !declaredOk || own(b, 'name') || own(b, 'options') || own(b, 'type') || own(b, 'maxLength') || p.type === 'number') {
        errors.push(`不可用创角控件：${key || node.type}`);
      } else if (found.has(key) || duplicates.has(key)) {
        found.delete(key); duplicates.add(key); errors.push(`重复创角控件：${key}`);
      } else {
        const choice = ['Radio', 'Select', 'Segmented', 'Checkbox'].includes(node.type);
        const opts = choice && Array.isArray(p.options) ? (p.options as Option[]).filter(o => !!o && typeof o.value === 'string' && typeof o.label === 'string' && o.value.trim() && o.disabled !== true && legalOption(key, o.value, genre)) : [];
        if (choice && (opts.length !== (Array.isArray(p.options) ? (p.options as Option[]).filter(o => o && o.disabled !== true).length : 0) || new Set(opts.map(o => o.value)).size !== opts.length)) errors.push(`选项不足或非法：${key}`);
        if (choice && (opts.length < (node.type === 'Checkbox' ? 1 : 2) || new Set(opts.map(o => o.value)).size !== opts.length)) errors.push(`选项不足或非法：${key}`);
        else if (key === CUSTOM_SPIRIT && choice) errors.push('自定义灵根须为文本输入');
        else if (node.type === 'Slider' && !(typeof p.min === 'number' && typeof p.max === 'number' && typeof p.step === 'number'
          && [p.min, p.max, p.step].every(Number.isFinite) && p.min < p.max && p.step > 0)) errors.push(`滑块范围无效：${key}`);
        else found.set(key, {
          field: key,
          kind: node.type === 'Slider' ? 'sliderpick' : node.type === 'Checkbox' ? 'mchoice'
            : choice ? (node.type === 'Select' ? 'dropdown' : 'schoice') : 'inputline',
          options: opts, placeholder: typeof p.placeholder === 'string' ? p.placeholder : '',
          ...(node.type === 'Slider' ? { min: p.min as number, max: p.max as number, step: p.step as number } : {}),
        });
      }
    }
    if (node.type === 'Button') {
      const action = p.action as { type?: unknown; value?: unknown } | undefined;
      // Generic life actions may set state before dispatch. In creation,
      // confirmation must take the player's snapshot without mutating it.
      if (visible && !own(b, 'action') && action?.type === 'submitIntent' && action.value === CREATION_INTENT &&
          own(action, 'type') && own(action, 'value') && !own(action, 'set') && Object.keys(action).length === 2) submits++;
      else errors.push('创角按钮未获授权或不可达');
    }
    for (const child of node.children ?? []) visit(child, visible && safeParents.has(node.type), depth + 1);
  }
  visit(spec.root, true, 1);
  const missing: string[] = [];
  if (submits !== 1) errors.push('创角须有且仅有一个有效提交按钮');
  return { complete: found.size > 0 && !errors.length, missing, errors, controls: found };
}

/** Only for a completed live creation envelope before host validation.
 * An unambiguous set of blank bound controls is useful even if the model
 * forgot the submit button. Never turn a broken or gated action into a grant.
 * Keep the original envelope intact for replay, revalidation and diagnosis. */
export function completeCreationSubmit(spec: CompositionSpec, genre: string): CompositionSpec {
  const initial = spec.state;
  if (!initial || !Object.keys(initial).length || !findGenreMeta(genre) || prunedOf(spec).length) return spec;
  function plain(node: CompositionNode, depth: number): boolean {
    if (!node || depth > COMPOSITION_LIMITS.maxDepth || node.type === 'Button' || node.when !== undefined ||
        node.repeat !== undefined || node.derived !== undefined || own(node, 'state') ||
        node.props?.action !== undefined || node.props?.disabled === true || node.bind?.disabled !== undefined ||
        node.type === 'Disclosure' || node.type === 'Collapse') return false;
    return !node.children || (Array.isArray(node.children) && node.children.every(child => plain(child, depth + 1)));
  }
  if (!plain(spec.root, 1)) return spec;
  const confirm: CompositionNode = { type: 'Button', props: {
    label: '确认人物，进入故事', action: { type: 'submitIntent', value: CREATION_INTENT },
  } };
  const root: CompositionNode = spec.root.type === 'Column'
    ? { ...spec.root, children: [...(spec.root.children ?? []), confirm] }
    : { type: 'Column', children: [spec.root, confirm] };
  const candidate = { ...spec, root };
  const checked = inspectCreation(candidate, genre);
  if (!checked.complete || checked.controls.size !== Object.keys(initial).length) return spec;
  for (const [name, control] of checked.controls) {
    const value = initial[name];
    if (control.kind === 'sliderpick' ? value !== control.min
      : control.kind === 'mchoice' ? !Array.isArray(value) || value.length !== 0 : value !== '') return spec;
  }
  return candidate;
}

/** 恢复表单保留已校验的模型选项；不从 Markdown 猜测选项，不复制未经校验的默认值。 */
/** D2：模型常把选项写成“名字 :: 描述”塞进 value/label；展示与提交只认名字，描述进 detail，分隔符不露给玩家。 */
function splitOptionText(raw: string): { label: string; detail: string } {
  const at = raw.indexOf('::');
  if (at < 0) return { label: raw.trim(), detail: '' };
  return { label: raw.slice(0, at).trim() || raw.trim(), detail: raw.slice(at + 2).trim() };
}
export function enrichCreationPlan(base: CreationPlan, specs: readonly CompositionSpec[], genre: string): CreationPlan {
  const candidates = specs.map(spec => inspectCreation(spec, genre).controls);
  const fields = base.fields.map(field => {
    const matches = candidates.flatMap(c => c.has(field.key) ? [c.get(field.key)!] : []);
    if (matches.length !== 1) return field;
    const model = matches[0];
    return { ...field, kind: model.kind, options: model.options.map(o => { const v = splitOptionText(o.value); const l = splitOptionText(o.label); const detail = l.detail || v.detail || (l.label !== v.label ? l.label : ''); return { label: v.label, detail, raw: o.value, ...(isCustomSpirit(v.label) && field.key === '灵根' ? { custom: true } : {}) }; }), placeholder: model.placeholder || field.placeholder, minOptions: model.kind === 'inputline' || model.kind === 'sliderpick' ? 0 : 2, ...(model.kind === 'sliderpick' ? { min: model.min, max: model.max, step: model.step } : {}), origin: 'model' as const, initial: '' };
  });
  const modelFields = fields.filter(field => field.origin === 'model').length;
  return { ...base, fields, modelFields, fallbackFields: fields.length - modelFields };
}

/** 从合法 JSON 的失败围栏提取可校验的选项；不采信默认值或执行模型动作。 */
export function recoverCreationOptions(base: CreationPlan, content: string, genre: string): CreationPlan {
  const specs: CompositionSpec[] = [];
  // 别名/疑似信封围栏（wanshi-composition、json、无标签等）与裸信封 JSON
  // 同样提取世界选项：拦截不进正文，但模型给的选项不丢（D1）。
  const bodies: string[] = [];
  for (const fence of scanFences(content.split(/\r?\n/))) {
    if (isCompositionFenceTag(fence.tag) || looksLikeEnvelopeBody(fence.body)) bodies.push(fence.body);
  }
  const bare = content.trim();
  if (!bodies.length && bare.startsWith('{') && looksLikeEnvelopeBody(bare)) bodies.push(bare);
  for (const fenceBody of bodies) {
    let value: unknown;
    try { value = JSON.parse(fenceBody); } catch {
      const repaired = repairFenceJson(fenceBody) ?? completeFenceJson(fenceBody);
      if (!repaired) continue;
      try { value = JSON.parse(repaired.text); } catch { continue; }
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
    const root = (value as Record<string, unknown>).root;
    const children: CompositionNode[] = [];
    const state: Record<string, string> = {};
    const visit = (node: unknown, depth: number) => {
      if (!node || typeof node !== 'object' || Array.isArray(node) || depth > 8) return;
      const n = node as Record<string, unknown>;
      const p = n.props && typeof n.props === 'object' && !Array.isArray(n.props) ? n.props as Record<string, unknown> : {};
      const name = p.name;
      if (typeof name === 'string' && creationFields(genre).includes(name) && ['Radio', 'Select', 'Segmented'].includes(String(n.type)) && Array.isArray(p.options)) {
        const options = p.options.filter((o): o is Option => !!o && typeof o === 'object' && !Array.isArray(o) && typeof o.value === 'string' && typeof o.label === 'string' && (o.disabled === undefined || typeof o.disabled === 'boolean'));
        if (options.length === p.options.length) {
          state[name] = '';
          children.push({ type: n.type, props: { name, options }, bind: { value: { state: name } } } as CompositionNode);
        }
      }
      if (typeof name === 'string' && creationFields(genre).includes(name) && ['Input', 'Textarea'].includes(String(n.type)) && p.disabled !== true && p.type !== 'number') {
        state[name] = '';
        children.push({ type: n.type, props: { name, ...(typeof p.placeholder === 'string' ? { placeholder: p.placeholder } : {}) }, bind: { value: { state: name } } } as CompositionNode);
      }
      if (Array.isArray(n.children)) for (const child of n.children.slice(0, 100)) visit(child, depth + 1);
    };
    visit(root, 1);
    specs.push({ schema: 'wanshi-composition', version: 1, state, root: { type: 'Column', children } } as CompositionSpec);
  }
  // Only read clearly labelled numbered lists outside code fences. Never infer a selection.
  const plain = content.replace(/^[ \t]*```[^\n]*\n[\s\S]*?(?:^[ \t]*```[ \t]*$|(?![\s\S]))/gim, '');
  let current = '';
  const lists = new Map<string, string[]>();
  for (const line of plain.split(/\r?\n/)) {
    const heading = line.match(/^\s*(?:#{1,6}\s*)?(?:\*\*)?(?:[【\[])?(?:[一二三四五六七八九十]+[、.．]\s*)?([^】\]：:*\n]+)(?:[】\]])?(?:\*\*)?\s*[：:]?\s*(.*)$/u);
    const key = heading?.[1]?.trim();
    let tail = line;
    if (key && creationFields(genre).includes(key)) { current = key; tail = heading?.[2] ?? ''; }
    else if (!current) continue;
    const matches = [...tail.matchAll(/(?:^|\s)(?:\d+[.、．)]|[（(]\d+[）)])\s*([^\n]+?)(?=\s+\d+[.、．)]|\s+[（(]\d+[）)]|$)/gu)];
    if (matches.length) lists.set(current, [...(lists.get(current) ?? []), ...matches.map(m => m[1].replace(/\*\*/g, '').trim())]);
    else if (tail.trim() && key !== current) current = '';
  }
  for (const [name, values] of lists) {
    const options = values.map(value => splitOptionText(value)).filter(o => o.label && legalOption(name, o.label, genre)).map(o => ({ value: o.label, label: o.detail ? `${o.label} :: ${o.detail}` : o.label }));
    if (options.length < 2 || new Set(options.map(o => o.value)).size !== options.length) continue;
    specs.push({ schema: 'wanshi-composition', version: 1, state: { [name]: '' }, root: { type: 'Column', children: [{ type: 'Radio', props: { name, options }, bind: { value: { state: name } } }] } } as CompositionSpec);
  }
  const recovered = enrichCreationPlan(base, specs, genre);
  const fields = recovered.fields.map((field, i) => base.fields[i].origin === 'model' ? base.fields[i] : field);
  const modelFields = fields.filter(field => field.origin === 'model').length;
  return { ...base, fields, modelFields, fallbackFields: fields.length - modelFields };
}

export interface CreationValidationContext {
  /** Explicit click on the authorized creation submit permits omitted answers. */
  allowEmpty?: boolean;
  customFields?: readonly string[];
  options?: Readonly<Record<string, readonly string[]>>;
}

/** 最终宿主入口：只接受本局字段、完整必填值，禁止模型把额外键写入角色档。 */
export function validateCreationFieldValues(genre: string, values: Readonly<Record<string, unknown>>, context?: CreationValidationContext): { ok: boolean; errors: string[]; answers: Record<string, string>; text: string } {
  const errors: string[] = [], answers: Record<string, string> = Object.create(null);
  for (const [key, value] of Object.entries(values)) {
    if (!allowedCreationKey(key, genre)) { errors.push(`字段名无效：${key}`); continue; }
    if (typeof value !== 'string') { errors.push(`字段值无效：${key}`); continue; }
    if (value.length > 200) { errors.push(`「${key}」最多 200 字，请删减 ${value.length - 200} 字后再确认`); continue; }
    const trimmed = value.trim();
    if (!trimmed || isPlaceholderValue(trimmed)) continue;
    const error = creationValueError(key, trimmed);
    if (error) { errors.push(error); continue; }
    if (key === '灵根' && genre === 'xianxia' && !context?.customFields?.includes(key) && (/(?:自定义|自设|其他)/u.test(trimmed) || !isSpiritRootOption(trimmed))) { errors.push('「灵根」不符合合法分类，请选择合法灵根'); continue; }
    const options = context?.options && own(context.options, key) ? context.options[key] : undefined;
    if (options?.length && !options.includes(trimmed) && !context?.customFields?.includes(key)) { errors.push(`「${key}」不在本局选项中`); continue; }
    answers[key] = trimmed;
  }
  const delegated = Object.values(values).some(value => typeof value === 'string' && isPlaceholderValue(value));
  if (!Object.keys(answers).length && !errors.length && !delegated && !context?.allowEmpty) errors.push('至少填写一项创角内容，或写随便交由主持补齐');
  const text = Object.keys(answers).length
    ? Object.keys(answers).map(field => `${field}：${answers[field].replace(/[\r\n\u2028\u2029]+/gu, ' ')}`).join('\n')
    : '创角内容：玩家留空或说随便，请按本局世界判断补齐，并在正文里自然交代。';
  return { ok: !errors.length, errors, answers, text };
}

/** 从实际绑定值提取答案，不将未绑定、装饰性或私有 state 当作玩家作答。 */
export function collectCreationComposition(spec: CompositionSpec, values: Readonly<Record<string, unknown>>, genre: string) {
  const coverage = inspectCreation(spec, genre);
  const errors = [...coverage.errors];
  if (!coverage.complete && !errors.length) errors.push('创角缺少可用输入控件');
  const answers: Record<string, string> = Object.create(null);
  for (const key of coverage.controls.keys()) {
    const control = coverage.controls.get(key);
    const raw = values[key];
    if (!control) { errors.push(`字段值无效：${key}`); continue; }
    if (control.kind === 'mchoice') {
      if (!Array.isArray(raw) || !raw.every(v => typeof v === 'string')) { errors.push(`字段值无效：${key}`); continue; }
      const picked = [...new Set(raw.map(v => v.trim()).filter(Boolean))];
      if (!picked.length) continue;
      if (picked.some(v => !control.options.some(o => o.value === v))) { errors.push(`选项无效：${key}`); continue; }
      answers[key] = picked.join('、');
      continue;
    }
    if (control.kind === 'sliderpick') {
      if (typeof raw !== 'number' || !Number.isFinite(raw)) { errors.push(`字段值无效：${key}`); continue; }
      const min = control.min ?? 0, max = control.max ?? raw;
      // 未触摸停在最小档与故意选最小档暂时无法区分：停在 min 视为未答、交模型补齐（供给已明说）。
      if (raw <= min) continue;
      answers[key] = String(Math.min(max, Math.max(min, raw)));
      continue;
    }
    if (typeof raw !== 'string') { errors.push(`字段值无效：${key}`); continue; }
    const value = raw.trim();
    if (!value) continue;
    if (control.options.length && !control.options.some(o => o.value === raw)) { errors.push(`选项无效：${key}`); continue; }
    if (key === '灵根' && control.options.length && isCustomSpirit(value)) {
      const custom = values[CUSTOM_SPIRIT];
      if (typeof custom !== 'string' || !custom.trim()) errors.push('请填写「灵根自定义」');
      else answers[key] = custom.trim();
    } else answers[key] = value;
  }
  const context: CreationValidationContext = { customFields: [], options: {}, allowEmpty: coverage.complete };
  for (const [key, control] of coverage.controls) {
    // 多选答案是拼串、已在上面逐项验过，不进单选选项表二次误判。
    if (control.options.length && control.kind !== 'mchoice') (context.options as Record<string, string[]>)[key] = control.options.map(o => o.value);
  }
  if (typeof values['灵根'] === 'string' && isCustomSpirit(values['灵根']) && typeof values[CUSTOM_SPIRIT] === 'string' && values[CUSTOM_SPIRIT].trim()) (context.customFields as string[]).push('灵根');
  const checked = validateCreationFieldValues(genre, answers, context);
  return { ...checked, context, errors: [...errors, ...checked.errors], ok: !errors.length && checked.ok };
}
