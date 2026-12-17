/** Future composition design vocabulary. Data only; existing registered props remain unchanged. */
import { COMPONENT_REGISTRY } from './registry';
import type { ComponentType } from './composition';
import { activeCompositionLimits } from '../../core/openOutputConfig';

export const LAYOUT_PARAMETERS = {
  spacing: [0, 4, 8, 12, 16, 24, 32],
  padding: [0, 8, 12, 16, 24],
  radius: [0, 4, 8, 12, 16, 'full'],
  alignment: ['start', 'center', 'end', 'stretch'],
  width: ['auto', 'full', 'proportional'],
  gridColumns: [1, 2, 3, 4],
  fontSize: [12, 14, 16, 20, 24, 32],
  fontWeight: [400, 500, 600, 700],
  containerStyle: ['none', 'light', 'border'],
  colorSemantic: ['default', 'secondary', 'accent', 'success', 'warning', 'danger'],
} as const;
/** Legacy gap AND padding use spacing tiers, not the new padding vocabulary. */
export const LEGACY_GAP_PADDING_PX = [0, 4, 8, 12, 16] as const;

export const COMPOSITION_COMPLEXITY = {
  recommendedDepth: [2, 4], maxDepth: 8, recommendedMaxNodes: 60,
  recommendedMaxButtonsPerRow: 3, recommendedMaxCardDepth: 2,
  maxSiblingTitles: 3, recommendedMinTouchTarget: [44, 44], recommendedDecorations: 0,
} as const;

export const RESPONSIVE_RULES = [
  { id: 'wrap', behavior: 'wrap horizontal content when space is insufficient' },
  { id: 'grid-columns', behavior: 'reduce four columns to two or one' },
  { id: 'table-scroll', behavior: 'scroll large tables horizontally within their region' },
  { id: 'text-wrap', behavior: 'wrap long text naturally' },
  { id: 'image-ratio', behavior: 'preserve image aspect ratio' },
  { id: 'button-stack', behavior: 'stack buttons vertically when space is insufficient' },
  { id: 'relationship-diagram', behavior: 'scale or scroll complex relationship diagrams' },
] as const;
export const RESPONSIVE_MEASUREMENT = 'chat-content-width' as const;

const containers = ['Container', 'Row', 'Column', 'Grid', 'Stack', 'Flow', 'ScrollArea', 'AspectRatio', 'Carousel', 'Collapse', 'List', 'Popup', 'Card', 'Switcher', 'Levels', 'Disclosure', 'Sequence', 'Overlay'] as const satisfies readonly ComponentType[];
const buttonChildren = ['Text', 'Icon', 'Glyph'] as const satisfies readonly ComponentType[];
const types: readonly ComponentType[] = COMPONENT_REGISTRY.map(item => item.type);
const isContainer = (type: ComponentType): boolean => (containers as readonly ComponentType[]).includes(type);

export interface NestingRule {
  /** null denotes the root of a composition. */
  allowedParents: readonly (ComponentType | null)[];
  allowedChildren: readonly ComponentType[];
  maxChildren: number;
  /** Whether this type may occur inside itself, including through intermediate nodes. */
  recursive: boolean;
  /** Whether interactive descendants are permitted. */
  interactiveNesting: boolean;
}
/** Parent/child lists describe direct edges. The 199 ceiling follows the current 200-node tree limit. */
export const NESTING_RULES: Readonly<Record<ComponentType, NestingRule>> = Object.fromEntries(
  types.map(type => {
    const container = isContainer(type);
    const parents: (ComponentType | null)[] = [null, ...containers];
    if ((buttonChildren as readonly ComponentType[]).includes(type)) parents.push('Button');
    return [type, {
      allowedParents: parents,
      allowedChildren: container ? types : type === 'Button' ? buttonChildren : [],
      // 放开限额同步：容器子节点上限随节点预算走（严格 119 / 放开 599），不另设天花板吞节点。
      get maxChildren() { return container ? activeCompositionLimits().maxNodes - 1 : type === 'Button' ? 2 : 0; },
      recursive: container,
      interactiveNesting: container,
    }];
  }),
) as unknown as Readonly<Record<ComponentType, NestingRule>>;
