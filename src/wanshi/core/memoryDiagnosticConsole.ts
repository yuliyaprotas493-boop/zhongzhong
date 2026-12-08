// MEMORY-3.0-01 实机调试入口（非 UI，不进入剧情文本）：把既有的 setRecallDebug 单一开关
// 与统一诊断快照的读取/导出挂到浏览器控制台，便于 Owner 实机跑剧情后保存 JSON。
// 默认关闭；未安装（Node 测试环境）时全部为空操作。
import { setRecallDebug } from './factCheck';
import { exportMemoryDiagnostic, getLastMemoryDiagnostic, type MemoryDiagnosticSnapshot } from './memoryDiagnostic';

export interface MemoryDebugConsole {
  /** 开启诊断（联动 recallDebug 的 console.debug 与统一快照） */
  on(): void;
  /** 关闭诊断（清空快照，恢复默认行为） */
  off(): void;
  /** 最近一次快照（只读） */
  report(): MemoryDiagnosticSnapshot | null;
  /** 导出 JSON 字符串（可直接复制到文件） */
  export(): string;
}

/** 安装到 window.__wanshiMemory（幂等）；Node 环境无 window 时空操作 */
export function installMemoryDiagnosticConsole(): void {
  if (typeof window === 'undefined') return;
  const api: MemoryDebugConsole = {
    on: () => setRecallDebug(true),
    off: () => setRecallDebug(false),
    report: () => getLastMemoryDiagnostic(),
    export: () => exportMemoryDiagnostic(),
  };
  (window as unknown as Record<string, unknown>)['__wanshiMemory'] = api;
}
