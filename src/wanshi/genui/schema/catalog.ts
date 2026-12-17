import type { ComponentType } from './composition';

/** 旧组件隔离（2026-12-12 绽令）：新原语内容够用的旧组件从模型目录下线，
 * 不再让模型选旧的；注册表与渲染器保留，旧存档已有旧组件照常渲染（兼容不删）。
 * 值是替代新原语。2026-12-12 第二批补齐等价物后，Table/Popup/Icon/StatusBadge/
 * List/Progress/Collapse 一并隔离；未隔离的只剩 A 地基等价的布局/文本/输入原语
 * （本身就是新库）与尚无新等价物的件。
 * 模型可见签名只走唯一表达内核 text/egiProtocol.ts 的 renderEgiSignatures；
 * 旧目录渲染器（renderComponentCatalog/COMPACT_COMPONENT_TYPES）无生产引用，
 * 2026-12-15 签名单源防漂移时删除，不再维护第二套目录文本。 */
const ISOLATED_LEGACY = {
  Chart: 'FChart', Value: 'Metric', Carousel: 'Switcher', Segmented: 'Radio',
  Card: 'Container/Column', Shape: 'Scene/Motif', Image: 'Media',
  Table: 'DataGrid', Popup: 'Overlay', Icon: 'Glyph', StatusBadge: 'Mark',
  List: 'Sequence', Progress: 'Gauge', Collapse: 'Disclosure',
} as const satisfies Partial<Record<ComponentType, string>>;
/** 隔离键的字面量联合：供给名单用 Exclude 排除，隔离件回潮编译期就报。 */
export type IsolatedLegacyType = keyof typeof ISOLATED_LEGACY;
export const ISOLATED_LEGACY_TYPES: Readonly<Partial<Record<ComponentType, string>>> = ISOLATED_LEGACY;
