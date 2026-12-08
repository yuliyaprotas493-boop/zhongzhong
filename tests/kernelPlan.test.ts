// Stage 1 内核：打算清单单测
import { expect, test } from 'bun:test';
import { AttemptPlan, MAX_PLAN_ITEMS, PLAN_ITEM_LABELS, planItem } from '../src/wanshi/core/kernel/plan';

test('固定动作标签：核对创角资料 / 生成创角表单 / 保存本轮', () => {
  expect(PLAN_ITEM_LABELS['creation-check']).toBe('核对创角资料');
  expect(PLAN_ITEM_LABELS['creation-form']).toBe('生成创角表单');
  expect(PLAN_ITEM_LABELS.save).toBe('保存本轮');
  expect(PLAN_ITEM_LABELS.ruling).toBe('核对险境裁决');
  expect(PLAN_ITEM_LABELS.prose).toBe('生成正文');
  expect(planItem('prose')).toEqual({ id: 'prose', label: '生成正文', status: 'pending' });
});

test('setItems / mark / snapshot：状态流转与变化返回', () => {
  const plan = new AttemptPlan('A1');
  const changes = plan.setItems([planItem('prose'), planItem('save')]);
  expect(changes).toEqual([]);
  expect(plan.snapshot()).toEqual([
    { id: 'prose', label: '生成正文', status: 'pending' },
    { id: 'save', label: '保存本轮', status: 'pending' },
  ]);
  const c1 = plan.mark('prose', 'in_progress');
  expect(c1).toEqual({ item: { id: 'prose', label: '生成正文', status: 'in_progress' }, prevStatus: 'pending' });
  expect(plan.mark('prose', 'in_progress')).toBeUndefined(); // 重复设置同一状态
  expect(plan.mark('no-such-id', 'complete')).toBeUndefined(); // 找不到
  const c2 = plan.mark('prose', 'complete');
  expect(c2?.prevStatus).toBe('in_progress');
});

test('最多五项：第六项进不来', () => {
  const plan = new AttemptPlan('A1');
  plan.setItems([planItem('ruling'), planItem('creation-check'), planItem('creation-form'), planItem('prose'), planItem('tools'), planItem('save')]);
  expect(plan.snapshot().length).toBe(MAX_PLAN_ITEMS);
  expect(MAX_PLAN_ITEMS).toBe(5);
  expect(plan.snapshot().map(i => i.id)).toEqual(['ruling', 'creation-check', 'creation-form', 'prose', 'tools']);
});

test('insertBefore：在保存项之前插执行工具；已存在时返回 false', () => {
  const plan = new AttemptPlan('A1');
  plan.setItems([planItem('prose', 'in_progress'), planItem('save')]);
  expect(plan.insertBefore('tools', 'save', 'in_progress')).toBe(true);
  expect(plan.snapshot().map(i => i.id)).toEqual(['prose', 'tools', 'save']);
  expect(plan.snapshot()[1]).toEqual({ id: 'tools', label: '执行工具', status: 'in_progress' });
  expect(plan.insertBefore('tools', 'save')).toBe(false); // 已存在
});

test('setItems 换批：状态变了才算变化', () => {
  const plan = new AttemptPlan('A1');
  plan.setItems([planItem('prose', 'in_progress'), planItem('save')]);
  const changes = plan.setItems([planItem('prose', 'complete'), planItem('save')]);
  expect(changes).toEqual([{ item: { id: 'prose', label: '生成正文', status: 'complete' }, prevStatus: 'in_progress' }]);
  expect(plan.setItems([planItem('prose', 'complete'), planItem('save')])).toEqual([]); // 原样重设无变化
});

test('snapshotWithStatus：完成与中断的快照', () => {
  const plan = new AttemptPlan('A9');
  plan.setItems([planItem('prose', 'complete'), planItem('save')]);
  const done = plan.snapshotWithStatus('completed');
  expect(done.attemptId).toBe('A9');
  expect(done.status).toBe('completed');
  expect(done.endReason).toBeUndefined();
  const cut = plan.snapshotWithStatus('interrupted', '连续多圈没有推进');
  expect(cut.status).toBe('interrupted');
  expect(cut.endReason).toBe('连续多圈没有推进');
});
