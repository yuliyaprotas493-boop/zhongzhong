// 壳级错误恢复：渲染/同步脚本错误不能静默白屏或按钮全死。
// 只做非模态提示条（刷新 / 关闭），不自动重载、不吞错误、不碰存档。
// 流式/网络的普通 promise 拒绝不在这里报——那是引擎自己的错误面；
// 这里只接 Vue 错误、window error 与 chunk 载入类 unhandledrejection。

const BENIGN = /ResizeObserver loop|ResizeObserver loop completed/i;
const CHUNK = /chunk|dynamically imported module|loading css|failed to fetch dynamically|importing a module script failed/i;

let banner: HTMLElement | null = null;
let lastShownAt = 0;

export function showShellRecovery(message = '界面遇到问题，存档未被覆盖。可以刷新恢复，或先关闭提示继续。') {
  const now = Date.now();
  if (banner?.isConnected || now - lastShownAt < 10000) return;
  lastShownAt = now;
  banner?.remove();
  const el = document.createElement('div');
  el.className = 'shell-recovery';
  el.setAttribute('role', 'alert');
  el.style.cssText = [
    'position:fixed', 'z-index:1002', 'left:50%', 'transform:translateX(-50%)',
    'bottom:max(16px,env(safe-area-inset-bottom))', 'width:min(92vw,440px)',
    'display:flex', 'align-items:center', 'gap:10px', 'box-sizing:border-box',
    'padding:10px 12px', 'border-radius:16px', 'background:#fff', 'color:#292620',
    'border:1px solid #e7e0d2', 'box-shadow:0 8px 30px rgba(74,59,36,.18)',
    'font:14px/1.5 system-ui,sans-serif',
  ].join(';');
  const text = document.createElement('span');
  text.textContent = message;
  text.style.flex = '1';
  const reload = document.createElement('button');
  reload.type = 'button';
  reload.textContent = '刷新恢复';
  reload.style.cssText = 'min-height:44px;padding:0 16px;border-radius:999px;border:1px solid #e7e0d2;background:#f6f3ec;color:inherit;font:inherit;cursor:pointer;flex:none';
  reload.onclick = () => { const u = new URL(location.href); u.searchParams.set('_v', String(Date.now())); location.replace(u.href); };
  const close = document.createElement('button');
  close.type = 'button';
  close.textContent = '关闭';
  close.setAttribute('aria-label', '关闭提示');
  close.style.cssText = reload.style.cssText;
  close.onclick = () => { el.remove(); if (banner === el) banner = null; lastShownAt = 0; };
  el.append(text, reload, close);
  document.body.appendChild(el);
  banner = el;
}

function describe(error: unknown): string {
  if (error instanceof Error) return error.message;
  return typeof error === 'string' ? error : '';
}

export function installShellRecovery(app?: { config: { errorHandler?: unknown } }) {
  if (app) {
    const previous = app.config.errorHandler as ((...args: unknown[]) => void) | undefined;
    app.config.errorHandler = (error: unknown, instance: unknown, info: unknown) => {
      console.error('[shell] Vue error', info, error);
      if (!BENIGN.test(describe(error))) showShellRecovery();
      previous?.(error, instance, info);
    };
  }
  const onError = (event: ErrorEvent) => {
    if (BENIGN.test(event.message || '')) return;
    console.error('[shell] window error', event.error ?? event.message);
    showShellRecovery();
  };
  const onRejection = (event: PromiseRejectionEvent) => {
    const message = describe(event.reason);
    if (!CHUNK.test(message)) return;
    console.error('[shell] chunk load rejection', event.reason);
    showShellRecovery('有界面资源载入失败，存档未被覆盖。刷新后通常能恢复。');
  };
  // capture：script/css 资源错误不冒泡，只在捕获阶段接得到。
  window.addEventListener('error', onError, true);
  window.addEventListener('unhandledrejection', onRejection);
  return () => {
    window.removeEventListener('error', onError, true);
    window.removeEventListener('unhandledrejection', onRejection);
    banner?.remove();
    banner = null;
  };
}
