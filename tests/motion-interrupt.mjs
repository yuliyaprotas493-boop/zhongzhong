// 动画打断/跟手防回潮：硬切、时长拆配、级联重复定义、死类不得复活。
import { readFileSync } from 'node:fs';
import assert from 'node:assert';
const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const genre = read('src/wanshi/ui/GenrePicker.vue');
const start = read('src/wanshi/ui/StartPage.vue');
const version = read('src/wanshi/ui/VersionNotice.vue');
const tooltip = read('src/wanshi/ui/Tooltip.vue');
const layout = read('src/wanshi/ui/theme/layout.css');
const motion = read('src/wanshi/ui/theme/motion.css');
const system = read('src/wanshi/ui/theme/system.css');
const styles = read('src/wanshi/styles.css');
const more = read('src/wanshi/ui/theme/pages/more.css');
const app = read('src/wanshi/App.vue');
const settings = read('src/wanshi/ui/SettingsPage.vue') + read('src/wanshi/ui/useSettingsMotion.ts');
const tujian = read('src/wanshi/ui/TujianBoard.vue');

// 原生 dialog 进出对称（allow-discrete + starting-style），不硬切
for (const [name, src] of [['GenrePicker', genre], ['StartPage', start]]) {
  assert(src.includes('allow-discrete') && src.includes('@starting-style'), `${name} dialog 对称过渡`);
}
assert(!version.includes('2147483647') && version.includes('leaving'), 'VersionNotice z 收回体系+退场');
assert(!tooltip.includes('480ms'), 'Tooltip stagger 封顶');
assert(tooltip.includes('transition: clip-path 180ms'), 'Tooltip clip 进出对称');
assert(!system.includes('transform .5s'), '底栏滑块/图标 ≤260ms');
assert(!layout.includes('letter-spacing .18s') && !layout.includes('folio-pane-in'), '字距重排/folio 死代码已删');
assert(!layout.includes('padding-right var(--dur-modal)'), '侧记不逐帧重排');
assert(!more.includes('.tabbar-immersive-hidden {'), 'more.css 不重复定义底栏退场');
assert(styles.includes('.tabbar.tabbar-recessed') && styles.includes('body.dock-morphing .tabbar'), '底栏退场单一出处+FLIP 期停 CSS 过渡');
assert(!motion.includes('.toast-enter') && !motion.includes('.pop-enter') && !motion.includes('.hover-lift'), '动效死类已删');
assert(motion.includes('nth-child(n+7)') && motion.includes('backwards'), 'stagger 封顶+backwards');
assert(!read('src/wanshi/ui/theme/universal-tokens.css').includes('transition: all'), 'transition:all 已删');
// 弹簧时长不拆配 ease-out（570ms 拖尾）
for (const rel of ['src/wanshi/ui/Tooltip.vue', 'src/wanshi/ui/pages/SavesPage.vue', 'src/wanshi/ui/TujianBoard.vue', 'src/wanshi/ui/pages/ReaderPage.vue']) {
  assert(!read(rel).includes('var(--dur-pop) var(--ease-out)'), `${rel} dur-pop 不拆配`);
}
// 跟手手势存在
assert(settings.includes('edgePointerMove') && settings.includes('dragOffset'), '设置边缘右滑跟手');
assert(tujian.includes('panelPointerMove') && tujian.includes('@starting-style'), '图鉴面板跟手+推入');
assert(start.includes('node.style.transform'), '题材轮播连续插值');
assert(app.includes('target = Math.max(0, feed.scrollHeight'), '回到底部逐帧重算落点');
assert(!app.includes('Math.min(760'), '回到底部时长封顶');
console.log('motion-interrupt PASS');
// 第二批审计（弹层/一致性）
assert(read('src/wanshi/ui/theme/shell.css').includes('.message-dialog[open]'), '消息 dialog 对称过渡');
assert(read('src/wanshi/ui/theme/measure-flow.css').includes('dialog.g-native-modal[open] .g-popup-content'), 'GenUI 弹层对称过渡');
assert(app.includes('<Transition name="pr-menu">') && !styles.includes('prMenuIn'), 'pr-menu transition 接上');
assert(app.includes('先量先定位再显形'), 'ctx 先定位后显形');
assert(styles.includes('animation-delay:0ms!important'), 'reduced-motion delay 清零');
assert(!read('src/wanshi/ui/theme/pages/xiuxian.css').includes('transition: width'), '能力条 scaleX 不动 width');
console.log('motion-interrupt batch2 PASS');
