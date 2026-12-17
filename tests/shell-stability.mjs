import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = rel => readFileSync(join(root, rel), 'utf8');
let cases = 0;
const has = (rel, needle, why) => { assert(read(rel).includes(needle), `${rel} 缺少 ${why}: ${needle}`); cases++; };
const lacks = (rel, needle, why) => { assert(!read(rel).includes(needle), `${rel} 仍有 ${why}: ${needle}`); cases++; };

// 懒加载页签：加载态 + 重试 + 失败卸载回叙事，不能永久空白
has('src/wanshi/App.vue', 'function asyncShellPage', '异步页签统一恢复');
has('src/wanshi/App.vue', 'visited.delete(tab)', '失败页签卸载');
has('src/wanshi/App.vue', "activeTab.value = 'story'", '失败回叙事');
has('src/wanshi/App.vue', 'genrePickerMounted.value = false', '题材目录失败卸载');
has('src/wanshi/App.vue', '}, 12000);', '设置看门狗慢网不误杀');
lacks('src/wanshi/App.vue', 'defineAsyncComponent(loadXiuxianPage)', '裸异步页签');
has('src/wanshi/App.vue', 'boot().catch', 'boot 失败明示');
has('src/wanshi/App.vue', 'if (drawerOpen.value) return;', '抽屉重复打开守卫');

// 题材目录 chunk 慢时挂载即 open 必须 showModal
has('src/wanshi/ui/GenrePicker.vue', '{ immediate: true }', 'GenrePicker immediate watch');
has('src/wanshi/ui/GenrePicker.vue', 'activateModal(dialog.value)', 'GenrePicker modal 兜底');
has('src/wanshi/ui/StartPage.vue', 'activateModal(menu.value)', '首页菜单 modal 兜底');

// 全局错误恢复接线
has('src/runtime.ts', 'installShellRecovery(app)', 'runtime 错误恢复');
has('src/home.ts', 'installShellRecovery(start)', 'home 错误恢复');
has('src/wanshi/ui/shellRecovery.ts', 'unhandledrejection', 'chunk 拒绝恢复');
has('src/wanshi/ui/shellRecovery.ts', 'ResizeObserver loop', '良性错误过滤');

// 皮肤连切定时器竞态 / 按压双系统 / 滑出释放
has('src/wanshi/ui/theme/appearance.ts', 'skinSwitchSeq', '皮肤切换序号');
lacks('src/wanshi/ui/theme/motion.css', 'button:active:not(:disabled){transform:scale(.97)', 'CSS 与 JS 双重按压缩放');
has('src/wanshi/ui/motion.ts', "addEventListener('pointermove'", '滑出按钮释放按压');
has('src/wanshi/ui/motion.ts', 'entry.center.value', '接触点重算');

// 全局快捷键不能被隐藏控件/弹层吞掉；横滚不能双滚
has('src/wanshi/enhancements.ts', "closest('[inert],[hidden]')", 'Esc 只点可见关闭键');
has('src/wanshi/enhancements.ts', 'modalOpen', '弹层开时不切页签');
has('src/wanshi/enhancements.ts', 'e.preventDefault();\n      scrollable.scrollLeft', '横滚接管不双滚');
lacks('src/wanshi/enhancements.ts', 'cs.overflowX', '滚轮祖先样式遍历');


// 挂起型失败与入口兜底
has('index.html', '入口 chunk 本身', 'index 内联看门狗');
has('src/wanshi/ui/MessagePartBoundary.vue', '#runtime-(1|13)', '生产 info 匹配');
has('src/wanshi/App.vue', 'loaderWithTimeout', 'loader 超时竞速');
has('src/main.ts', 'entering ??=', 'enter 单飞');
has('src/main.ts', 'withTimeout(indexedDB.databases(), 3000)', 'databases 超时');
has('src/wanshi/ui/shellRecovery.ts', "addEventListener('error', onError, true)", '资源错误捕获');
has('src/wanshi/ui/theme/appearance.ts', "skin: 'original' as const", '雾面失败回原皮肤');
has('src/wanshi/App.vue', 'bootSettled', 'boot 门控');

console.log(`PASS shell-stability ${cases} assertions`);

// 交互/状态审计第二批
assert.match(read('src/wanshi/ui/SettingsPage.vue'), /pageVisibility\.value = Object\.fromEntries/, 'settings reopen resets page visibility');
assert.match(read('src/wanshi/ui/SettingsPage.vue'), /document\.querySelector\('\.overlay\.open'\)/, 'settings key checks teleported confirm');
assert.doesNotMatch(read('src/wanshi/App.vue'), /(?<!open\))msgDialog\.value\?\.showModal/, 'msgDialog showModal guarded');
assert.match(read('src/wanshi/App.vue'), /restoreToken/, 'viewport restore generation token');
assert.match(read('src/wanshi/enhancements.ts'), /story-drawer-layer\.open/, 'number keys blocked while drawer open');
assert.match(read('src/wanshi/core/storage.ts'), /corruptSavesRaw/, 'corrupt raw kept in memory');
assert.match(read('src/wanshi/core/storage.ts'), /slotsValid/, 'slot shape validated');
assert.match(read('src/wanshi/core/storage.ts'), /\.corrupt`/, 'apis/worlds corrupt backed up');
assert.match(read('src/wanshi/core/transaction/index.ts'), /listRecoveryInventory/, 'recovery inventory enumerable');
assert.match(read('src/wanshi/ui/pages/SavesPage.vue'), /reconcileOutboxDraft/, 'saves page reconciles outbox');
assert.match(read('src/wanshi/viewport/positionStorage.ts'), /try \{ raw = localStorage\.getItem/, 'position storage guarded');
console.log('shell stability batch2 ok');
