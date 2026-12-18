import { mesh3D } from './schema/mesh3d';
import { MODEL_SCORE, validShortScore } from './schema/shortScore';
import { prepareStep } from './actions/step';
import { COMPOSITION_LIMITS, activeMaxSubmitIntentSetItems, STATE_KEY_PATTERN, type ComponentType } from './schema/composition';
import { FCHART_SLICE_LIMITS } from './schema/structuralDetail';

const string = (v: unknown): v is string => typeof v === 'string' && v.length <= COMPOSITION_LIMITS.maxString;
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
export const fieldKey = (v: unknown): v is string =>
  string(v) && new RegExp(STATE_KEY_PATTERN).test(v) && !['constructor', 'prototype', '__proto__'].includes(v);
const nonempty = (v: unknown): v is string => string(v) && v.trim().length > 0;
type RecordGuard = (value: unknown) => value is Record<string, unknown>;
const only = (v: Record<string, unknown>, keys: string[]): boolean => Object.keys(v).every(k => keys.includes(k));

function optionList(v: unknown, record: RecordGuard): boolean {
  if (!Array.isArray(v) || v.length === 0 || v.length > COMPOSITION_LIMITS.maxOptions) return false;
  const seen = new Set<string>();
  return v.every(o =>
    record(o) &&
    only(o, ['value', 'label', 'disabled']) &&
    nonempty(o.value) &&
    nonempty(o.label) &&
    (o.disabled === undefined || typeof o.disabled === 'boolean') &&
    !seen.has(o.value) &&
    !!seen.add(o.value),
  );
}

export const fieldStateValue = (v: unknown): boolean =>
  v === null || typeof v === 'boolean' || string(v) || num(v) || (Array.isArray(v) && v.length <= COMPOSITION_LIMITS.maxOptions && v.every(string));

/** 逐层沿用调用方的记录判定。渲染必须逐层拒绝自定义原型；语义投影沿用宽松对象。 */
export function validField(kind: unknown, v: unknown, record: RecordGuard, projected = false): boolean {
  if (Array.isArray(kind)) return kind.includes(v);
  switch (kind) {
    case 'string':
      return string(v);
    case 'number':
      return num(v);
    case 'boolean':
      return typeof v === 'boolean';
    case 'string|number':
      return string(v) || num(v);
    case 'string[]':
      return Array.isArray(v) && v.length <= COMPOSITION_LIMITS.maxOptions && v.every(string);
    case 'ShortScore':
      return validShortScore(v);
    case 'Mesh3D':
      return mesh3D(v, record);
    case 'Option[]':
      return optionList(v, record);
    case 'Column[]':
      return (
        Array.isArray(v) &&
        v.length > 0 &&
        v.length <= COMPOSITION_LIMITS.maxColumns &&
        v.every(
          c =>
            record(c) &&
            only(c, ['key', 'label', 'align', 'width']) &&
            fieldKey(c.key) &&
            nonempty(c.label) &&
            (c.align === undefined || ['start', 'center', 'end'].includes(c.align as string)) &&
            (c.width === undefined || ['auto', 'narrow', 'wide'].includes(c.width as string)),
        ) &&
        new Set(v.map(c => c.key)).size === v.length
      );
    case 'DataRow[]':
      return (
        Array.isArray(v) &&
        v.length <= COMPOSITION_LIMITS.maxRows &&
        v.every(r => record(r) && Object.values(r).every(x => string(x) || num(x) || typeof x === 'boolean' || (projected && record(x))))
      );
    case 'Series[]':
      return (
        Array.isArray(v) &&
        v.length <= COMPOSITION_LIMITS.maxSeries &&
        v.every(
          s =>
            record(s) &&
            only(s, ['label', 'values']) &&
            string(s.label) &&
            Array.isArray(s.values) &&
            s.values.length <= COMPOSITION_LIMITS.maxOptions &&
            s.values.every(x => num(x) || (projected && record(x))),
        )
      );
    case 'Slice':
      return (
        record(v) && only(v, ['group', 'frames']) && nonempty(v.group) &&
        Array.isArray(v.frames) && v.frames.length > 0 && v.frames.length <= FCHART_SLICE_LIMITS.frames &&
        v.frames.every(f => record(f) && only(f, ['id', 'label', 'rows']) && nonempty(f.id) && string(f.label) &&
          Array.isArray(f.rows) && f.rows.length <= FCHART_SLICE_LIMITS.rows &&
          f.rows.every(r => record(r) && string(r.label) && ((Array.isArray(r.values) && r.values.every(num)) || num(r.value))))
      );
    case 'Action':
      return (
        record(v) &&
        ((v.type === 'submitIntent' && only(v, ['type', 'value', 'set']) && nonempty(v.value) &&
          (v.set === undefined || (Array.isArray(v.set) ? v.set.length > 0 && v.set.length <= activeMaxSubmitIntentSetItems() && v.set.every(x => record(x) && only(x, ['key', 'value']) && fieldKey(x.key) && fieldStateValue(x.value)) : record(v.set) && only(v.set, ['key', 'value']) && fieldKey(v.set.key) && fieldStateValue(v.set.value)))) ||
          (v.type === 'updateLocalState' && ((only(v, ['type', 'key', 'value']) && fieldKey(v.key) && fieldStateValue(v.value)) || !!prepareStep(v))))
      );
    default:
      return false;
  }
}


/** 绑定值宽容转换：模型把数值绑到文字位、数字字符串绑到数值位、"false" 绑到
 * 布尔位都是高频写法，确定性转换不整树失败；转不了的原样返回交校验拒绝。 */
export function coercePropValue(kind: unknown, v: unknown): unknown {
  if (Array.isArray(kind)) {
    if (kind.includes(v as never)) return v;
    if (typeof v === 'string') {
      const hit = kind.find(k => typeof k === 'string' && k.toLowerCase() === v.trim().toLowerCase());
      if (hit !== undefined) return hit;
    }
    if ((typeof v === 'number' || typeof v === 'boolean') && kind.includes(String(v) as never)) return String(v);
    return v;
  }
  switch (kind) {
    case 'string':
      return typeof v === 'number' || typeof v === 'boolean' ? String(v) : v === null ? '' : v;
    case 'string|number':
      return typeof v === 'boolean' ? String(v) : v === null ? '' : v;
    case 'number': {
      if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
      if (v === '') return 0;
      if (typeof v === 'boolean') return v ? 1 : 0;
      return v;
    }
    case 'boolean': {
      if (typeof v === 'string') {
        const t = v.trim().toLowerCase();
        if (['true', 'on', 'yes', '1'].includes(t)) return true;
        if (['false', 'off', 'no', '0', ''].includes(t)) return false;
      }
      if (typeof v === 'number') return v !== 0;
      return v;
    }
    case 'string[]':
      if (typeof v === 'string') return v === '' ? [] : [v];
      if (Array.isArray(v)) return v.map(x => typeof x === 'number' || typeof x === 'boolean' ? String(x) : x);
      return v;
    case 'Option[]':
      if (!Array.isArray(v)) return v;
      return v.flatMap(o => {
        if (typeof o === 'string' || typeof o === 'number') return [{ value: String(o), label: String(o) }];
        if (!o || typeof o !== 'object' || Array.isArray(o)) return [o];
        const r = o as Record<string, unknown>;
        const value = typeof r.value === 'number' || typeof r.value === 'boolean' ? String(r.value)
          : typeof r.value === 'string' && r.value.trim() ? r.value
          : typeof r.label === 'string' && r.label.trim() ? r.label : r.value;
        const baseLabel = typeof r.label === 'string' && r.label.trim() ? r.label
          : typeof value === 'string' ? value : r.label;
        const extra = typeof r.detail === 'string' && r.detail.trim() ? r.detail.trim()
          : typeof r.description === 'string' && r.description.trim() ? r.description.trim() : '';
        const label = extra && typeof baseLabel === 'string' && !baseLabel.includes(extra) ? `${baseLabel} :: ${extra}` : baseLabel;
        const disabled = typeof r.disabled === 'string' ? coercePropValue('boolean', r.disabled) : r.disabled;
        return [{ value, label, ...(disabled !== undefined ? { disabled } : {}) }];
      });
    case 'Column[]':
      if (!Array.isArray(v)) return v;
      return v.map(c => typeof c === 'string' ? { key: c, label: c }
        : c && typeof c === 'object' && !Array.isArray(c)
          ? Object.fromEntries(Object.entries(c as Record<string, unknown>).filter(([k]) => ['key', 'label', 'align', 'width'].includes(k)))
          : c);
    case 'Series[]':
      if (!Array.isArray(v)) return v;
      return v.map(row => {
        if (!row || typeof row !== 'object' || Array.isArray(row)) return row;
        const r = row as Record<string, unknown>;
        const values = Array.isArray(r.values) ? r.values.map(x => typeof x === 'string' && Number.isFinite(Number(x)) ? Number(x) : x)
          : typeof r.values === 'number' ? [r.values] : r.values;
        return { label: typeof r.label === 'string' ? r.label : '', values };
      });
    case 'DataRow[]':
      if (!Array.isArray(v)) return v;
      return v.map(row => row && typeof row === 'object' && !Array.isArray(row)
        ? Object.fromEntries(Object.entries(row as Record<string, unknown>).map(([k, x]) => [k, x === null ? '' : x]))
        : row);
    case 'Action': {
      if (!v || typeof v !== 'object' || Array.isArray(v)) return v;
      const r = v as Record<string, unknown>;
      if (r.type === 'submitIntent') return { type: r.type, value: r.value, ...(r.set !== undefined ? { set: r.set } : {}) };
      if (r.type === 'updateLocalState') return Object.hasOwn(r,'set') ? r : { type: r.type, key: r.key, value: r.value };
      return v;
    }
    default:
      return v;
  }
}

/** 控件值收敛：越界钳制、失效选择清空/过滤，不整树失败。原地改 props。 */
export function sanitizeControlProps(type: ComponentType, props: Record<string, unknown>): void {
  if (['Radio', 'Select', 'Segmented'].includes(type) && Array.isArray(props.options)) {
    const opts = props.options as Record<string, unknown>[];
    if (props.value !== undefined && props.value !== '' && !opts.some(o => o.value === props.value && !o.disabled)) props.value = '';
  }
  if (type === 'Checkbox' && Array.isArray(props.options) && Array.isArray(props.value)) {
    const opts = props.options as Record<string, unknown>[];
    props.value = [...new Set((props.value as unknown[]).filter(v => opts.some(o => o.value === v && !o.disabled)))];
  }
  if (type === 'Slider' && typeof props.value === 'number' && typeof props.min === 'number' && typeof props.max === 'number' && typeof props.step === 'number' && props.step > 0 && props.max >= props.min) {
    const clamped = Math.min(props.max, Math.max(props.min, props.value));
    props.value = props.min + Math.round((clamped - props.min) / props.step) * props.step;
    if ((props.value as number) > props.max) props.value = props.max;
  }
  if ((type === 'Progress' || type === 'Gauge') && typeof props.value === 'number' && typeof props.max === 'number' && props.max > 0) {
    props.value = Math.min(props.max, Math.max(0, props.value));
  }
}

// 返回既有渲染错误码；语义投影自行译成其原有诊断。两侧的输入类型/空单选规则有意不同。
export function controlError(type: ComponentType, props: Record<string, unknown>, mode: 'render' | 'project') {
  if (type === 'Media' && (props.asset === MODEL_SCORE || Object.hasOwn(props,'score')) &&
      (props.asset !== MODEL_SCORE || props.kind !== 'audio' || !validShortScore(props.score))) return 'invalid score source';
  if (['Radio', 'Checkbox', 'Select', 'Segmented'].includes(type)) {
    const options = props.options as Record<string, unknown>[];
    if (type === 'Segmented' && (options.length < 2 || options.length > 4)) return 'invalid options';
    if (!options.some(option => !option.disabled)) {
      // A retained, disabled single-choice field renders as an unavailable
      // caption. It must not make a value selectable or authorize projection.
      if (mode === 'render' && type !== 'Checkbox' && options.length && props.disabled === true &&
          (props.value === '' || props.value === undefined)) return;
      return 'no enabled options';
    }
    const emptyAllowed = type === 'Radio' || (mode === 'render' && type !== 'Checkbox');
    if (props.value !== undefined && !(emptyAllowed && props.value === '')) {
      const values = Array.isArray(props.value) ? props.value : [props.value];
      if (new Set(values).size !== values.length || !values.every(v => options.some(o => o.value === v && !o.disabled))) {
        return 'invalid selection';
      }
    }
  }
  if (type === 'Input' && props.value !== undefined) {
    const numeric = props.type === 'number';
    // An unanswered numeric field is blank, not zero. Both validation paths agree.
    const valid = numeric ? props.value === '' || num(props.value) : string(props.value);
    if (!valid) return 'invalid input value';
  }
  if (type === 'Slider') {
    const min = props.min as number;
    const max = props.max as number;
    const step = props.step as number;
    const value = props.value as number | undefined;
    if (min > max || step <= 0 || (value !== undefined && (value < min || value > max || Math.abs((value - min) / step - Math.round((value - min) / step)) > 1e-9))) {
      return 'invalid slider';
    }
  }
  if (type === 'Progress' || type === 'Gauge') {
    const max = props.max as number;
    const value = props.value as number;
    if (max <= 0 || value < 0 || value > max) return 'invalid progress';
  }
  if (type === 'Table' || type === 'DataGrid') {
    const columns = props.columns as Record<string, unknown>[];
    if(type==='DataGrid' && props.filterBy!==undefined && (!fieldKey(props.filterBy) || columns.length<2 ||
      !columns.some(column=>column.key===props.filterBy))) return 'invalid table filter';
    const rows = props.rows as Record<string, unknown>[];
    if (!rows.every(row => Object.keys(row).length === columns.length && columns.every(column => Object.hasOwn(row, column.key as string)))) {
      return 'invalid table rows';
    }
  }
  if (type === 'Chart') {
    const labels = props.labels as unknown[];
    const data = props.data as Record<string, unknown>[];
    if (!labels.length || !data.every(series => (series.values as unknown[]).length === labels.length)) return 'invalid chart';
  }
  return undefined;
}
