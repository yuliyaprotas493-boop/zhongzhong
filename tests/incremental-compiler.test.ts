// S1+S2 增量编译器测试
import { describe, it, expect } from 'vitest';
import { incrementalCompile, skeletonForType } from '../src/wanshi/genui/incrementalCompiler';

describe('S1 · 增量编译', () => {
  it('第一次编译：全量规范化', () => {
    const spec = {
      schema: 'wanshi-composition' as const,
      version: 1 as const,
      root: {
        type: 'Column',
        children: [
          { type: 'Text', props: { text: '第一行' } }
        ]
      }
    };

    const cache = {};
    const identities = { issue: (scope: string) => `${scope}-001` };

    const { spec: result, changed } = incrementalCompile(spec, [], cache, identities);

    expect(changed).toBe(true);
    expect(result.root).toBeDefined();
    expect(incrementalCompile(spec, [], cache, identities).spec.root).toBe(result.root);
  });

  it('无变化时返回缓存', () => {
    const spec = {
      schema: 'wanshi-composition' as const,
      version: 1 as const,
      root: {
        type: 'Column',
        children: [
          { type: 'Text', props: { text: '已闭合' } }
        ]
      }
    };

    const cache = {};
    const identities = { issue: (scope: string) => `${scope}-001` };

    // 第一次编译
    const first = incrementalCompile(spec, [], cache, identities);
    expect(first.changed).toBe(true);

    // 第二次：无 pending，整树闭合，直接返回缓存
    const second = incrementalCompile(spec, [], cache, identities);
    expect(second.changed).toBe(false);
  });

  it('只重编译脊柱节点', () => {
    const spec = {
      schema: 'wanshi-composition' as const,
      version: 1 as const,
      root: {
        type: 'Column',
        children: [
          { type: 'Text', props: { text: '已闭合' } },
          { type: 'Text', props: { text: '未闭合' } }
        ]
      }
    };

    const cache = {};
    const identities = { issue: (scope: string) => `${scope}-${Math.random()}` };

    // 第一次：children[1] pending
    const first = incrementalCompile(spec, ['root.children[1]'], cache, identities);
    expect(first.changed).toBe(true);

    // 第二次：同一 pending 路径，应该重用已闭合的 children[0]
    const secondSpec = {
      ...spec,
      root: {
        ...spec.root,
        children: [
          ...spec.root.children,
          { type: 'Text', props: { text: '第三行' } }
        ]
      }
    };

    const second = incrementalCompile(secondSpec, ['root.children[2]'], cache, identities);
    expect(second.changed).toBe(true);
    // 已闭合的首两项保持对象身份；仍要真正生成新增内容。
    expect(second.spec.root.children).toHaveLength(3);
    expect(second.spec.root.children?.[0]).toBe(first.spec.root.children?.[0]);
    expect(second.spec.root.children?.[1]).toBe(first.spec.root.children?.[1]);
    expect(second.spec.root.children?.[2]?.props?.text).toBe('第三行');
  });

  it('空 value 返回空骨架', () => {
    const cache = {};
    const identities = { issue: (scope: string) => `${scope}-001` };

    const { spec, changed } = incrementalCompile(null, [], cache, identities);

    expect(changed).toBe(false);
    expect(spec.root.type).toBe('Column');
    expect(spec.root.children).toEqual([]);
  });
});

describe('S2 · 占位同构骨架', () => {
  it('Input/Slider: 单行灰条', () => {
    const skeleton = skeletonForType('Input', 'test-001');

    expect(skeleton.type).toBe('Container');
    expect(skeleton.id).toBe('skeleton-test-001');
    expect(skeleton.props?.surface).toBe('muted');
  });

  it('Radio/Checkbox: 多行形', () => {
    const skeleton = skeletonForType('Radio', 'test-002');

    expect(skeleton.type).toBe('Column');
    expect(Array.isArray(skeleton.children)).toBe(true);
    expect(skeleton.children?.length).toBe(3);
  });

  it('DataGrid/Table: 表头+行形', () => {
    const skeleton = skeletonForType('DataGrid', 'test-003');

    expect(skeleton.type).toBe('Column');
    expect(Array.isArray(skeleton.children)).toBe(true);
    expect(skeleton.children?.length).toBe(3);
  });

  it('FChart/Chart: 高矩形', () => {
    const skeleton = skeletonForType('FChart', 'test-004');

    expect(skeleton.type).toBe('Container');
    expect(skeleton.props?.padding).toBe(4);
  });

  it('Container/Card: 卡片形', () => {
    const skeleton = skeletonForType('Container', 'test-005');

    expect(skeleton.type).toBe('Container');
    expect(skeleton.props?.padding).toBe(3);
    expect(skeleton.props?.surface).toBe('surface');
  });

  it('Button: 按钮形', () => {
    const skeleton = skeletonForType('Button', 'test-006');

    expect(skeleton.type).toBe('Container');
    expect(skeleton.props?.padding).toBe(2);
  });

  it('未知类型: 通用两行', () => {
    const skeleton = skeletonForType(null, 'test-007');

    expect(skeleton.type).toBe('Column');
    expect(Array.isArray(skeleton.children)).toBe(true);
    expect(skeleton.children?.length).toBe(2);
  });

  it('其他类型: 单行灰条', () => {
    const skeleton = skeletonForType('Text', 'test-008');

    expect(skeleton.type).toBe('Container');
    expect(skeleton.props?.padding).toBe(2);
  });
});

describe('性能基准', () => {
  it('大树编译成本 <5ms (桌面)', () => {
    // 生成 151 节点树（与 K3 审计同规模）
    const children = [];
    for (let i = 0; i < 50; i++) {
      children.push({
        type: 'Container',
        props: { padding: 2 },
        children: [
          { type: 'Text', props: { text: `项目 ${i}` } },
          { type: 'Text', props: { text: `${i * 10}` } }
        ]
      });
    }

    const spec = {
      schema: 'wanshi-composition' as const,
      version: 1 as const,
      root: { type: 'Column', props: { gap: 1 }, children }
    };

    const cache = {};
    const identities = { issue: (scope: string) => `${scope}-${Math.random()}` };

    const start = performance.now();
    incrementalCompile(spec, ['root.children[49]'], cache, identities);
    const end = performance.now();

    const elapsed = end - start;
    console.log(`151 节点大树单帧: ${elapsed.toFixed(3)} ms`);

    // 目标：<5ms (宽松，实际应 <1ms；这里只验证数量级)
    expect(elapsed).toBeLessThan(5);
  });
});

it('state 晚于 root 时重算绑定类型；相同状态换对象、换键序不再重编', () => {
  const cache = {};
  const ids = { issue: (scope: string) => scope };
  const root = {
    type: 'Column' as const,
    children: [{
      type: 'Checkbox' as const,
      props: { name: '席位', options: [{ label: '甲', value: '甲' }, { label: '乙', value: '乙' }] },
      bind: { value: { state: '席位' } }
    }]
  };
  const before = { schema: 'wanshi-composition' as const, version: 1 as const, root };
  const first = incrementalCompile(before, [], cache, ids);
  const after = { ...before, state: { 席位: '甲', 姓名: '许' } };
  const second = incrementalCompile(after, [], cache, ids);
  const stable = incrementalCompile({ ...after, state: { 姓名: '许', 席位: '甲' } }, [], cache, ids);
  expect(first.spec.root.children?.[0].type).toBe('Checkbox');
  expect(second.changed).toBe(true);
  expect(second.spec.root.children?.[0].type).toBe('Radio');
  expect(second.spec).toEqual(incrementalCompile(after, [], {}, ids).spec);
  expect(stable.changed).toBe(false);
  expect(stable.spec.root).toBe(second.spec.root);
  expect(stable.spec.root.children?.[0]).toBe(second.spec.root.children?.[0]);
});
