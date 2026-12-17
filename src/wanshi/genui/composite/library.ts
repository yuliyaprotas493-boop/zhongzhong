// C15 · 内置 L2 复合组件：全部由 registered L1 原语拼成，没有新的渲染逻辑。
import type { CompositeDefinition } from './types';

export const BUILTIN_COMPOSITES: readonly CompositeDefinition[] = [
  {
    name: 'fieldRow',
    version: 1,
    description: '标签 + 单行输入',
    params: [
      { name: 'label', type: 'string', required: true },
      { name: 'name', type: 'string', required: true },
      { name: 'placeholder', type: 'string' },
    ],
    template: {
      type: 'Row',
      props: { gap: 2, align: 'center' },
      children: [
        { type: 'Label', props: { text: { $param: 'label' } } },
        { type: 'Input', props: { name: { $param: 'name' }, placeholder: { $param: 'placeholder' } } },
      ],
    },
  },
  {
    name: 'statMeter',
    version: 1,
    description: '数值行 + 进度条',
    params: [
      { name: 'label', type: 'string', required: true },
      { name: 'value', type: 'number', required: true, min: 0 },
      { name: 'max', type: 'number', required: true, min: 1 },
      { name: 'unit', type: 'string' },
    ],
    template: {
      type: 'Column',
      props: { gap: 1 },
      children: [
        {
          type: 'Row',
          props: { justify: 'between', align: 'center' },
          children: [
            { type: 'Label', props: { text: { $param: 'label' } } },
            { type: 'Metric', props: { label: { $param: 'label' }, value: { $param: 'value' }, note: { $param: 'unit' } } },
          ],
        },
        {
          type: 'Gauge',
          props: { label: { $param: 'label' }, value: { $param: 'value' }, max: { $param: 'max' }, unit: { $param: 'unit' } },
        },
      ],
    },
  },
  {
    name: 'choiceField',
    version: 1,
    description: '标签 + 单选组',
    params: [
      { name: 'label', type: 'string', required: true },
      { name: 'name', type: 'string', required: true },
      { name: 'options', type: 'option[]', required: true, maxItems: 6 },
    ],
    template: {
      type: 'Column',
      props: { gap: 1 },
      children: [
        { type: 'Label', props: { text: { $param: 'label' } } },
        { type: 'Radio', props: { name: { $param: 'name' }, options: { $param: 'options' } } },
      ],
    },
  },
  {
    name: 'quoteCard',
    version: 1,
    description: '卡片里的引用',
    params: [
      { name: 'text', type: 'string', required: true },
      { name: 'source', type: 'string' },
    ],
    template: {
      type: 'Container',
      props: { padding: 2 },
      children: [{ type: 'Quote', props: { text: { $param: 'text' }, source: { $param: 'source' } } }],
    },
  },
];
