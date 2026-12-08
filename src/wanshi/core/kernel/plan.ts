// Agent 内核 Stage 1：打算清单（核心层，纯逻辑，不碰浏览器 API）
// 清单只列引擎已决定执行的动作（固定动作 ID），不冒充模型的打算，
// 不带未公开的抽牌结果或裁决。状态三态：pending / in_progress / complete。

export type PlanStatus = 'pending' | 'in_progress' | 'complete';
export interface PublicPlanItem { id: string; label: string; status: PlanStatus; }
export interface PlanChange { item: PublicPlanItem; prevStatus: PlanStatus; }
export type PlanEndStatus = 'active' | 'completed' | 'interrupted';
export interface PlanSnapshot {
  attemptId: string;
  items: readonly PublicPlanItem[];
  status: PlanEndStatus;
  /** 中断时的原因（短句，如“连续多圈没有推进”），完成时为空。 */
  endReason?: string;
  /** 模型自己列的打算（plan_update 整表替换，随存档走；空时不放进快照）。 */
  modelPlan?: readonly ModelPlanItem[];
}

export const MAX_PLAN_ITEMS = 5;

/** 模型自己列的打算（一项一句目标 + 状态；DSH todo_write 的形状：整表替换、末次为准）。 */
export type ModelPlanStatus = '待办' | '进行中' | '已完成';
export interface ModelPlanItem { content: string; status: ModelPlanStatus; }
export const MAX_MODEL_PLAN_ITEMS = 5;

/** 固定动作 ID 与公开标签。清单之外不许另造条目。 */
export const PLAN_ITEM_LABELS: Record<string, string> = {
  ruling: '核对险境裁决',
  'creation-check': '核对创角资料',
  'creation-form': '生成创角表单',
  prose: '生成正文',
  tools: '执行工具',
  save: '保存本轮',
};

export function planItem(id: string, status: PlanStatus = 'pending'): PublicPlanItem {
  return { id, label: PLAN_ITEM_LABELS[id] ?? id, status };
}

export class AttemptPlan {
  private items: PublicPlanItem[] = [];

  constructor(private attemptId: string) {}

  /** 整体换一批项（最多五项）。返回新增或变状态的项；重复设置同一状态不算变化。 */
  setItems(items: readonly PublicPlanItem[]): readonly PlanChange[] {
    const next = items.slice(0, MAX_PLAN_ITEMS).map(i => ({ ...i }));
    const prev = new Map(this.items.map(i => [i.id, i.status]));
    const changes: PlanChange[] = [];
    for (const item of next) {
      const prevStatus = prev.get(item.id);
      if (prevStatus === undefined) {
        if (item.status !== 'pending') changes.push({ item: { ...item }, prevStatus: 'pending' });
      } else if (prevStatus !== item.status) {
        changes.push({ item: { ...item }, prevStatus });
      }
    }
    this.items = next;
    return changes;
  }

  /** 在指定项之前插入新项（已存在或已满五项时返回 false）。 */
  insertBefore(id: string, beforeId: string, status: PlanStatus = 'pending'): boolean {
    if (this.items.some(i => i.id === id) || this.items.length >= MAX_PLAN_ITEMS) return false;
    const at = this.items.findIndex(i => i.id === beforeId);
    const item = planItem(id, status);
    if (at < 0) this.items.push(item);
    else this.items.splice(at, 0, item);
    return true;
  }

  /** 改一项状态。找不到、或重复设置同一状态时返回 undefined。 */
  mark(id: string, status: PlanStatus): PlanChange | undefined {
    const item = this.items.find(i => i.id === id);
    if (!item || item.status === status) return undefined;
    const prevStatus = item.status;
    item.status = status;
    return { item: { ...item }, prevStatus };
  }

  snapshot(): readonly PublicPlanItem[] {
    return this.items.map(i => ({ ...i }));
  }

  snapshotWithStatus(status: PlanEndStatus, endReason?: string, modelPlan?: readonly ModelPlanItem[]): PlanSnapshot {
    return { attemptId: this.attemptId, items: this.snapshot(), status, endReason,
      ...(modelPlan && modelPlan.length > 0 ? { modelPlan: modelPlan.map(i => ({ ...i })) } : {}) };
  }
}

/** 模型的打算转公开清单项（复用固定项的展示样式：id 按序，状态映射到三态）。 */
export function modelPlanToPublic(items: readonly ModelPlanItem[]): PublicPlanItem[] {
  return items.slice(0, MAX_MODEL_PLAN_ITEMS).map((item, index) => ({
    id: 'model-plan-' + index,
    label: item.content,
    status: item.status === '待办' ? 'pending' : item.status === '进行中' ? 'in_progress' : 'complete',
  }));
}
