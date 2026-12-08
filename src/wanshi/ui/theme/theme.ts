// 新主题：在 themes.css 添加 .theme-<id> 的 token/专用规则，在 themeRegistry 注册 className、文案及可选 mount。
// mount 返回卸载函数；设置选项、默认回退、持久化和切换都由注册表驱动，无须修改组件。
import { ref, type Ref } from 'vue';
import { mountLiquidGlass } from '../liquidGlass';
import { store } from '../../core/storage';
import { KEY } from '../../text/storageKeys';

type ThemeDefinition = {
  title: string;
  desc: string;
  summary: string;
  className?: string;
  mount?: (app: HTMLElement) => () => void;
};

const themeRegistry = {
  light: { title: '纸墨朱砂', desc: '宣纸、墨色与朱砂', summary: '纸墨 · 朱砂' },
  liquid: { title: '液态玻璃', desc: '按钮带折射与高光', summary: '液态玻璃', className: 'theme-liquid', mount: mountLiquidGlass },
  scroll: { title: '青绿画卷', desc: '青绿山水', summary: '青绿画卷', className: 'theme-scroll' },
  night: { title: '夜色玉案', desc: '深绿底色与暖白墨字', summary: '夜色玉案', className: 'theme-night' },
  register: { title: '宗门卷宗', desc: '印红与卷宗线条', summary: '宗门卷宗', className: 'theme-register' },
} satisfies Record<string, ThemeDefinition>;

export type Theme = keyof typeof themeRegistry;
const defaultTheme: Theme = 'light';
const themes: Record<Theme, ThemeDefinition> = themeRegistry;
export const themeOptions = (Object.keys(themes) as Theme[]).map(value => ({ value, ...themes[value] }));
export const themeSummary = (theme: Theme) => themes[theme].summary;

function readTheme(): Theme {
  const saved = store.get(KEY.theme);
  return saved !== null && Object.prototype.hasOwnProperty.call(themes, saved) ? saved as Theme : defaultTheme;
}

export function createThemeController(appRoot: Ref<HTMLElement | null>) {
  const theme = ref<Theme>(readTheme());
  let activeTheme: Theme | undefined;
  let unmount: (() => void) | undefined;

  function disposeTheme() {
    const className = activeTheme && themes[activeTheme].className;
    if (className) document.documentElement.classList.remove(className);
    unmount?.();
    unmount = undefined;
    activeTheme = undefined;
  }

  function applyTheme() {
    const root = appRoot.value;
    if (!root || activeTheme === theme.value) return;
    disposeTheme();
    const { className, mount } = themes[theme.value];
    if (className) document.documentElement.classList.add(className);
    unmount = mount?.(root);
    activeTheme = theme.value;
  }

  function setTheme(next: Theme) {
    if (theme.value === next) return;
    theme.value = next;
    store.set(KEY.theme, next);
    applyTheme();
  }

  return { theme, applyTheme, setTheme, disposeTheme };
}
