// 唯一组件索引。规范化、宿主展开、渲染与语义投影查同一份注册表，不各自复制字段/子节点映射。
import { COMPONENT_REGISTRY } from './schema/registry';

type Entry = typeof COMPONENT_REGISTRY[number];
const entries = new Map<string, Entry>(COMPONENT_REGISTRY.map(entry => [entry.type, entry]));
export const component = (type: string) => entries.get(type);
export const definitions = (type: string): Record<string, unknown> | undefined => component(type)?.props;

// 权限必须显式列出，不能因某组件恰有 value 就自动授予写权。新增可写组件或拼错字段时编译失败。
// Button 写入的是显式 action 指向的房间键，仍走独立的动作授权，不是绑定。
type Writable = {
  [E in Entry as 'updateLocalState' extends E['actions'][number] ? Exclude<E['type'], 'Button'> : never]:
    keyof E['props'] & ('value' | 'index' | 'open')
};
/** 输入控件可写的 prop；表达式不允许占这些位置。 */
export const WRITABLE_PROPS: Readonly<Record<string, string>> = Object.freeze({
  Input: 'value',
  Textarea: 'value',
  Radio: 'value',
  Checkbox: 'value',
  Slider: 'value',
  Select: 'value',
  FChart: 'value',
  Segmented: 'value',
  Carousel: 'index',
  Switcher: 'index',
  Levels: 'index',
  Collapse: 'open',
  Popup: 'open',
  Disclosure: 'open',
  Overlay: 'open',
} satisfies Writable);
