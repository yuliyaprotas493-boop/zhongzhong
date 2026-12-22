<script setup lang="ts">
// 前端壳 · ⌘K / Ctrl+K 命令面板（严格对齐 docs/zz-shell-spec.md 规律 7 · 图 3）
// 770px 居中双栏面板（圆角 16px）：左栏分组即时搜索（导航/人物/图鉴/正文），右栏实时预览，全程键盘可用。
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type { GameState } from '../types';

export interface PaletteItem {
  id: string;
  group: '操作与页面' | '人物' | '图鉴' | '剧情段落';
  title: string;
  subtitle?: string;
  previewTitle: string;
  previewMeta?: string;
  previewBody: string;
  action: () => void;
}

const props = defineProps<{
  state: GameState;
  currentTab: string;
}>();

const emit = defineEmits<{
  (e: 'navigate', tab: 'story' | 'xiuxian' | 'reader' | 'tujian' | 'more'): void;
  (e: 'open-settings'): void;
  (e: 'open-playground'): void;
  (e: 'new-story'): void;
  (e: 'toggle-sidebar'): void;
}>();

const open = ref(false);
const query = ref('');
const activeIndex = ref(0);
const inputRef = ref<HTMLInputElement | null>(null);

function close() {
  open.value = false;
  query.value = '';
  activeIndex.value = 0;
}

function openPalette() {
  open.value = true;
  query.value = '';
  activeIndex.value = 0;
  nextTick(() => inputRef.value?.focus());
}

const allItems = computed<PaletteItem[]>(() => {
  const items: PaletteItem[] = [
    {
      id: 'nav-story', group: '操作与页面', title: '叙事', subtitle: '回到当前对话与交互画布',
      previewTitle: '叙事页', previewMeta: '核心页面', previewBody: '继续推进当前故事，与自由流式交互组件互动。',
      action: () => emit('navigate', 'story'),
    },
    {
      id: 'nav-xiuxian', group: '操作与页面', title: '人物', subtitle: '查看名籍、五维、行囊与关系',
      previewTitle: '人物面板', previewMeta: '状态与行囊', previewBody: '查看主角名籍、五维雷达、行囊物品及人物近况。',
      action: () => emit('navigate', 'xiuxian'),
    },
    {
      id: 'nav-reader', group: '操作与页面', title: '正文', subtitle: '按章节沉浸式阅读全文',
      previewTitle: '正文阅读器', previewMeta: '章节归档', previewBody: '按章回阅读已生成的小说正文，支持目录跳章与阅读排版。',
      action: () => emit('navigate', 'reader'),
    },
    {
      id: 'nav-tujian', group: '操作与页面', title: '图鉴', subtitle: '检索已收录的人物、物品、地点与势力',
      previewTitle: '世界图鉴', previewMeta: '条目货架', previewBody: '浏览本局所有自动与手动收录的世界条目与设定卡。',
      action: () => emit('navigate', 'tujian'),
    },
    {
      id: 'nav-more', group: '操作与页面', title: '更多', subtitle: '卷宗、存档管理与扩展功能',
      previewTitle: '更多功能', previewMeta: '工具与卷宗', previewBody: '查看剧情卷宗、管理多个存档槽位与导入导出。',
      action: () => emit('navigate', 'more'),
    },
    {
      id: 'act-playground', group: '操作与页面', title: '组件测试场', subtitle: '自由对话测试流式交互组件与 3D 舞台',
      previewTitle: '组件测试场', previewMeta: '开发者工具', previewBody: '输入一句短话，观察模型自主组织 2D/3D 交互舞台并测试点击回传。',
      action: () => emit('open-playground'),
    },
    {
      id: 'act-settings', group: '操作与页面', title: '打开设置', subtitle: '模型接口、外观、阅读排版与存档管理',
      previewTitle: '设置中心', previewMeta: '快捷键可用', previewBody: '配置 AI 模型接口、界面主题、字体与数据备份。',
      action: () => emit('open-settings'),
    },
    {
      id: 'act-new', group: '操作与页面', title: '新的故事', subtitle: '挑选题材，开启全新一局人生',
      previewTitle: '开启新局', previewMeta: '题材选择', previewBody: '选择修仙、武侠、权谋、科幻、悬疑等任意题材重新开局。',
      action: () => emit('new-story'),
    },
    {
      id: 'act-sidebar', group: '操作与页面', title: '收起 / 展开侧栏', subtitle: '快捷键 Ctrl+\\ 或 ⌘\\',
      previewTitle: '专注阅读模式', previewMeta: '界面布局', previewBody: '在桌面端一键收起或展开左侧导航栏，让 680px 阅读画布更宽敞。',
      action: () => emit('toggle-sidebar'),
    },
  ];

  // 人物：dash.people + character
  const people = props.state.dash?.people ?? [];
  for (const p of people) {
    items.push({
      id: `person-${p.name}`,
      group: '人物',
      title: p.name,
      subtitle: p.role || '登场人物',
      previewTitle: p.name,
      previewMeta: [p.role, Number.isFinite(p.val) ? `关系 ${p.val}` : ''].filter(Boolean).join(' · '),
      previewBody: p.note || '暂无近况记录。',
      action: () => emit('navigate', 'xiuxian'),
    });
  }

  // 图鉴条目
  const entries = Object.values(props.state.tujian?.entries ?? {});
  for (const e of entries.slice(0, 60)) {
    const cleanDesc = (e.desc || '').replace(/\{([^{}|]+)\|[^{}]*\}/g, '$1').trim();
    items.push({
      id: `tujian-${e.name}`,
      group: '图鉴',
      title: e.name,
      subtitle: [e.kind, e.grade].filter(Boolean).join(' · '),
      previewTitle: e.name,
      previewMeta: [e.kind, e.grade].filter(Boolean).join(' · '),
      previewBody: cleanDesc || '暂无条目介绍。',
      action: () => emit('navigate', 'tujian'),
    });
  }

  // 近期剧情段落
  const msgs = props.state.messages ?? [];
  for (let i = msgs.length - 1; i >= 0 && items.length < 140; i--) {
    const m = msgs[i];
    if (m.role !== 'assistant' || !m.content) continue;
    const stripped = m.content
      .replace(/<<<widget[\s\S]*?(?:<<<end>>>|$)/gi, '')
      .replace(/```[\s\S]*?(?:```|$)/g, '')
      .replace(/<(style|script)[^>]*>[\s\S]*?<\/\1>/gi, '')
      .replace(/<[^>]+>/g, '');
    const cleanLines = stripped
      .split('\n')
      .map(l => l.trim())
      .filter(l => l && !/^(?:[\[［【]|::|#\d+\s|<{2,3}|```)/u.test(l));
    if (!cleanLines.length) continue;
    const first = cleanLines[0].slice(0, 26);
    const body = cleanLines.slice(0, 4).join('\n').slice(0, 220);
    items.push({
      id: `msg-${i}`,
      group: '剧情段落',
      title: first + (cleanLines[0].length > 26 ? '…' : ''),
      subtitle: `第 ${Math.ceil((i + 1) / 2)} 回`,
      previewTitle: `第 ${Math.ceil((i + 1) / 2)} 回正文节选`,
      previewMeta: '叙事记录',
      previewBody: body,
      action: () => emit('navigate', 'reader'),
    });
  }

  return items;
});

const filtered = computed(() => {
  const q = query.value.trim().toLowerCase();
  if (!q) return allItems.value.slice(0, 24);
  return allItems.value
    .filter(item =>
      item.title.toLowerCase().includes(q) ||
      (item.subtitle || '').toLowerCase().includes(q) ||
      item.previewBody.toLowerCase().includes(q)
    )
    .slice(0, 30);
});

const grouped = computed(() => {
  const map = new Map<string, { item: PaletteItem; index: number }[]>();
  filtered.value.forEach((item, index) => {
    const list = map.get(item.group) ?? [];
    list.push({ item, index });
    map.set(item.group, list);
  });
  return [...map.entries()];
});

const activeItem = computed(() => filtered.value[activeIndex.value] ?? filtered.value[0] ?? null);

watch(query, () => { activeIndex.value = 0; });

function runItem(item: PaletteItem | null) {
  if (!item) return;
  close();
  item.action();
}

function onGlobalKeyDown(e: KeyboardEvent) {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    if (open.value) close();
    else openPalette();
    return;
  }
  if ((e.metaKey || e.ctrlKey) && e.key === '\\') {
    e.preventDefault();
    emit('toggle-sidebar');
    return;
  }
  if (!open.value) return;
  if (e.key === 'Escape') {
    e.preventDefault();
    close();
  } else if (e.key === 'ArrowDown') {
    e.preventDefault();
    if (filtered.value.length) activeIndex.value = (activeIndex.value + 1) % filtered.value.length;
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    if (filtered.value.length) activeIndex.value = (activeIndex.value - 1 + filtered.value.length) % filtered.value.length;
  } else if (e.key === 'Enter') {
    e.preventDefault();
    runItem(activeItem.value);
  }
}

onMounted(() => window.addEventListener('keydown', onGlobalKeyDown));
onBeforeUnmount(() => window.removeEventListener('keydown', onGlobalKeyDown));

defineExpose({ openPalette, close });
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="zz-cmd-scrim" role="dialog" aria-modal="true" aria-label="命令面板" @click.self="close">
      <div class="zz-cmd-panel">
        <div class="zz-cmd-search">
          <svg class="zz-cmd-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" stroke-linecap="round" />
          </svg>
          <input
            ref="inputRef"
            v-model="query"
            type="text"
            class="zz-cmd-input"
            placeholder="搜索人物、图鉴、剧情段落或快捷操作…"
            autocomplete="off"
          />
          <kbd class="zz-cmd-kbd">Esc</kbd>
        </div>

        <div class="zz-cmd-body">
          <div class="zz-cmd-list">
            <template v-if="grouped.length">
              <div v-for="[groupName, entries] in grouped" :key="groupName" class="zz-cmd-group">
                <div class="zz-cmd-group-label">{{ groupName }}</div>
                <button
                  v-for="entry in entries"
                  :key="entry.item.id"
                  type="button"
                  class="zz-cmd-row"
                  :class="{ active: entry.index === activeIndex }"
                  @mouseenter="activeIndex = entry.index"
                  @click="runItem(entry.item)"
                >
                  <span class="zz-cmd-row-title">{{ entry.item.title }}</span>
                  <span v-if="entry.item.subtitle" class="zz-cmd-row-sub">{{ entry.item.subtitle }}</span>
                </button>
              </div>
            </template>
            <div v-else class="zz-cmd-empty">没有匹配的结果</div>
          </div>

          <aside class="zz-cmd-preview">
            <template v-if="activeItem">
              <div class="zz-cmd-preview-meta">{{ activeItem.previewMeta || activeItem.group }}</div>
              <div class="zz-cmd-preview-title">{{ activeItem.previewTitle }}</div>
              <p class="zz-cmd-preview-body">{{ activeItem.previewBody }}</p>
            </template>
            <div v-else class="zz-cmd-empty">输入关键词以检索本局内容</div>
          </aside>
        </div>

        <footer class="zz-cmd-foot">
          <span><kbd>↑</kbd> <kbd>↓</kbd> 选择</span>
          <span><kbd>Enter</kbd> 打开</span>
          <span><kbd>Ctrl</kbd>+<kbd>K</kbd> 唤起</span>
          <span><kbd>Ctrl</kbd>+<kbd>\</kbd> 侧栏</span>
        </footer>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.zz-cmd-scrim {
  position: fixed;
  inset: 0;
  z-index: 50;
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding: min(12vh, 96px) 16px 24px;
  background: rgba(28, 26, 23, 0.28);
  backdrop-filter: blur(3px);
  animation: zz-cmd-fade 150ms cubic-bezier(0.4, 0, 0.2, 1);
}
@keyframes zz-cmd-fade {
  from { opacity: 0; }
  to { opacity: 1; }
}
.zz-cmd-panel {
  width: min(770px, 100%);
  max-height: min(560px, 78vh);
  display: flex;
  flex-direction: column;
  background: var(--canvas, #FFFEFB);
  color: var(--ink, #1C1A17);
  border-radius: 16px;
  box-shadow: var(--shadow-lg, 0 0 0 1px rgba(28, 26, 23, 0.08), 0 12px 32px rgba(28, 26, 23, 0.08), 0 32px 64px rgba(28, 26, 23, 0.1));
  overflow: hidden;
  animation: zz-cmd-pop 150ms cubic-bezier(0, 0, 0.2, 1);
}
@keyframes zz-cmd-pop {
  from { opacity: 0; transform: scale(0.98) translateY(-4px); }
  to { opacity: 1; transform: scale(1) translateY(0); }
}
.zz-cmd-search {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 16px;
  border-bottom: 1px solid var(--line, rgba(28, 26, 23, 0.08));
}
.zz-cmd-icon {
  width: 18px;
  height: 18px;
  color: var(--muted, #716B64);
  flex: none;
}
.zz-cmd-input {
  flex: 1;
  min-width: 0;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--ink, #1C1A17);
  font: 400 15px/22px var(--font-ui, system-ui, sans-serif);
}
.zz-cmd-input::placeholder { color: var(--faint, #A8A39B); }
.zz-cmd-kbd, .zz-cmd-foot kbd {
  font: 500 11px/1 var(--font-mono, ui-monospace, monospace);
  padding: 3px 6px;
  border-radius: 6px;
  background: var(--surface-2, #F0EDE6);
  color: var(--muted, #716B64);
}
.zz-cmd-body {
  display: grid;
  grid-template-columns: minmax(0, 1.15fr) minmax(0, 0.85fr);
  min-height: 280px;
  flex: 1;
  overflow: hidden;
}
.zz-cmd-list {
  overflow-y: auto;
  padding: 8px;
  border-right: 1px solid var(--line, rgba(28, 26, 23, 0.08));
}
.zz-cmd-group + .zz-cmd-group { margin-top: 8px; }
.zz-cmd-group-label {
  padding: 6px 10px 4px;
  font-size: 12px;
  font-weight: 500;
  color: var(--muted, #716B64);
}
.zz-cmd-row {
  width: 100%;
  min-height: 34px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 6px 10px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--ink, #1C1A17);
  font-size: 14px;
  text-align: left;
  cursor: pointer;
  transition: background-color 150ms cubic-bezier(0.4, 0, 0.2, 1);
}
.zz-cmd-row.active {
  background: var(--fill-active, rgba(28, 26, 23, 0.07));
  font-weight: 500;
}
.zz-cmd-row-title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.zz-cmd-row-sub {
  flex: none;
  max-width: 48%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  font-weight: 400;
  color: var(--muted, #716B64);
}
.zz-cmd-preview {
  padding: 18px 20px;
  overflow-y: auto;
  background: color-mix(in srgb, var(--surface-2, #F0EDE6) 35%, var(--canvas, #FFFEFB));
}
.zz-cmd-preview-meta {
  font-size: 12px;
  color: var(--accent, #9A4B27);
  font-weight: 500;
  margin-bottom: 6px;
}
.zz-cmd-preview-title {
  font-size: 16px;
  font-weight: 600;
  line-height: 1.4;
  margin-bottom: 10px;
}
.zz-cmd-preview-body {
  margin: 0;
  font-size: 13.5px;
  line-height: 1.65;
  color: var(--ink-2, #3D3934);
  white-space: pre-wrap;
}
.zz-cmd-empty {
  padding: 28px 12px;
  text-align: center;
  font-size: 13px;
  color: var(--muted, #716B64);
}
.zz-cmd-foot {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 8px 16px;
  border-top: 1px solid var(--line, rgba(28, 26, 23, 0.08));
  font-size: 12px;
  color: var(--muted, #716B64);
}
@media (max-width: 767px) {
  .zz-cmd-scrim { padding: 0; }
  .zz-cmd-panel { width: 100%; max-height: 100dvh; height: 100dvh; border-radius: 0; }
  .zz-cmd-body { grid-template-columns: 1fr; }
  .zz-cmd-preview, .zz-cmd-foot { display: none; }
}
</style>
