// v1.3.82：切后台自动暂停、切回来自动续。
// 根子：引擎有 pause()/resume()，看门狗在 paused 时不触发，但没有任何地方在切后台时
// 自动调 pause()。切后台后浏览器挂起页面、SSE 流收不到数据，120 秒没进展看门狗就把
// 生成掐了，回来也不续。修法：监听 visibilitychange，切后台时自动暂停，切回来自动续。
// 只续切后台造成的暂停：用户自己按暂停键停下的不归这个标记管，切回来不自动续。
// 兜底不变：后台期间连接已被系统掐断时，续上后流读不到数据，按现有失败路径走（本轮未
// 保存，用户手动重发），不新加断线重连。
export interface VisibilityPauseEngine {
  readonly streaming: boolean;
  readonly paused: boolean;
  pause(): void;
  resume(): void;
}

export interface VisibilityDocument {
  readonly hidden: boolean;
  addEventListener(type: 'visibilitychange', listener: () => void): void;
  removeEventListener(type: 'visibilitychange', listener: () => void): void;
}

export function bindVisibilityAutoPause(
  engine: VisibilityPauseEngine,
  doc: VisibilityDocument = document,
): () => void {
  let pausedByVisibility = false;
  const onChange = () => {
    if (doc.hidden) {
      if (engine.streaming && !engine.paused) {
        engine.pause();
        pausedByVisibility = true;
      }
      return;
    }
    if (!pausedByVisibility) return;
    pausedByVisibility = false;
    if (engine.paused) engine.resume();
  };
  doc.addEventListener('visibilitychange', onChange);
  return () => doc.removeEventListener('visibilitychange', onChange);
}
