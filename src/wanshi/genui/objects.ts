// GenUI 共享对象判定（运行时 P0 重复审计 D1 收口，2026-12-11）。
// 严格版与宽松版语义不同，绝不互换：
// - isPlainRecord：严格普通对象判定，拒绝自定义原型（Date、类实例不通过），
//   供 actions / binding / renderer 的类型守卫使用；
// - asRecord：宽松对象判断，只排除 null 与数组，返回对象本身或 undefined，
//   供 guard / diagnostics / normalize / validation/common 使用。
// 两份判定在全库各只有这一处实现；调用点只做 import，不再各自写一份。
export const isPlainRecord = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v) && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);

export const asRecord = (v: unknown): Record<string, unknown> | undefined =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
