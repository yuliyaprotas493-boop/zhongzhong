// 历史与时间域（第 24 模块 P1 实现）：事件形状、热投影/归档、世界时钟、到期事项、appendEvents 候选。
// 本目录不写 eventLog/存档；权威提交只经第 33 模块 execute(batch) 的事务。
export * from './types';
export * from './canonical';
export * from './clock';
export * from './event';
export * from './archive';
export * from './due';
export * from './append';
export * from './pending';
export * from './flush';
