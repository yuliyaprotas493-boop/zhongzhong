/**
 * 存档格式版本单一真源：信封 saveVersion 与导出文件 version 共用。
 * 此前两常量分居 saveEnvelope/saveIo、同值纯属巧合，改一个漏一个
 * 就进出口不一致。v2（2026-12-15）：openItems 新增 void 终态、
 * messageOrigin 新增 anchorTurnId、checkpoint 身份键——旧代码读
 * 新档会隔离 void 条目丢账，故升版让旧代码走 newer 保护态拒绝硬读。
 * v3（2026-12-15）：openItems 终态容量帽真删行 + openItemsNextId
 * 单调计数器——旧代码忽略计数器按 max+1 分配，终态最大号被帽
 * 删掉后必然复用撞号，同理升版拒绝硬读。
 * v4（2026-12-15）：承诺账新增 dissolvedTurn/forgivenBy（债权人
 * 原谅消解）——旧代码白名单会隔离带新字段的承诺条目丢账，
 * 同理升版拒绝硬读。
 * v5（2026-12-15）：承诺账新增 breachCause（违约成因）——
 * 旧代码白名单会隔离带新字段的承诺条目丢账，同理升版。
 * （promiseNotices outbox、inferenceAnnotations 出处账旧代码
 * 只剥/保留未知字段不丢账，不单独升版。）
 */
export const SAVE_FORMAT_VERSION = 5;
