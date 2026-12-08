<script setup lang="ts">
// 万世修真 · Vue 3 版：流式对话 + 存档 + 设置（本轮全链路接通）
import { reactive, ref, nextTick, computed, onMounted } from 'vue';
import { newGameState, type GameBlock, type GameState } from './types';
import { BlockParser, newCtx, type ParseCtx } from './protocol/parser';
import BlockRenderer from './protocol/BlockRenderer.vue';
import SettingsDrawer from './ui/SettingsDrawer.vue';
import SavesDrawer from './ui/SavesDrawer.vue';
import UStack from './ui/UStack.vue';
import { STAT_META, BASE_STATS } from './text/statsMeta';
import { STEPS } from './text/steps';
import { collectForm } from './protocol/forms';
import { Engine } from './core/engine';
import { loadSaves, loadState, saveState, getSaves, activeSlot, newSlot, loadSettings, getWorlds, safeParse } from './core/storage';

const state = ref<GameState>(newGameState());
const feedInner = ref<HTMLElement | null>(null);
const input = ref('');
const inputEl = ref<HTMLTextAreaElement | null>(null);
const settingsOpen = ref(false);
const savesOpen = ref(false);
const transport = ref<'running' | 'paused' | 'idle'>('idle');
const toast = ref('');
const menuOpen = ref(false);
const screen = ref<'home' | 'game'>('home');
let toastTimer: ReturnType<typeof setTimeout> | null = null;

interface Group { id: number; blocks: GameBlock[]; userText: string | null; userImages: string[]; thinking: { el: HTMLElement } | null }
const groups = reactive<Group[]>([]);
let groupSeq = 0;
const pendingImages = ref<string[]>([]);

const statChips = computed(() => Object.entries(STAT_META).map(([key, [label, color]]) => ({
  key, label, color, value: state.value.stats[key] ?? (BASE_STATS as Record<string, number>)[key] ?? 0,
})));

// 顶栏阶段文案：对齐 v59 updatePhase
const phaseLabel = computed(() => {
  if (screen.value === 'home') return '一段尚未落笔的人生';
  const st = state.value;
  return st.ended ? '此生已定' : st.phase === 'character' ? `创角 · ${STEPS[st.step]?.title || '选择人生'}` : '人生 · 自由修仙';
});
const hasAnySave = computed(() => getSaves().slots.some(s => s.state?.messages?.length));

/* —— 仪表盘状态栏（行囊与人物关系，对齐 v49 renderDash） —— */
const dashItems = computed(() => state.value.dash?.items || []);
const dashPeople = computed(() => state.value.dash?.people || []);
const dashPopFor = ref<'行囊' | '人物' | null>(null);
const dashPopPos = ref({ left: '8px', top: '0px' });
function toggleDash(key: '行囊' | '人物', ev: MouseEvent) {
  if (dashPopFor.value === key) { dashPopFor.value = null; return; }
  dashPopFor.value = key;
  const chip = ev.currentTarget as HTMLElement | null;
  nextTick(() => {
    const pop = document.querySelector('.dash-pop') as HTMLElement | null;
    if (!chip || !pop) return;
    const r = chip.getBoundingClientRect(), pw = pop.offsetWidth, ph = pop.offsetHeight;
    let left = Math.min(Math.max(8, r.left), window.innerWidth - pw - 8);
    let top = r.bottom + 8;
    if (top + ph > window.innerHeight - 8) top = Math.max(8, r.top - ph - 8);
    dashPopPos.value = { left: left + 'px', top: top + 'px' };
  });
}

function goGame() { screen.value = 'game'; }

function notify(text: string) {
  toast.value = text;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.value = ''; }, 2400);
}

/* —— 智能吸底 + 回到底部（对齐 v59：距底<64px 视为贴底，上翻浮出按钮） —— */
const autoStick = ref(true);
const showJump = ref(false);
let sticking = false, stickT: ReturnType<typeof setTimeout> | undefined;
function nearBottom() {
  const feed = feedInner.value?.closest('.feed') as HTMLElement | null;
  return !!feed && feed.scrollHeight - feed.scrollTop - feed.clientHeight < 64;
}
function onFeedScroll() {
  if (sticking) return;
  autoStick.value = nearBottom();
  showJump.value = !autoStick.value;
}
function jumpToBottom() { scrollBottom(true); }
function scrollBottom(force = false) {
  if (force) { autoStick.value = true; showJump.value = false; }
  if (!autoStick.value) return;
  sticking = true;
  clearTimeout(stickT);
  stickT = setTimeout(() => { sticking = false; autoStick.value = nearBottom(); showJump.value = !autoStick.value; }, 700);
  nextTick(() => {
    const feed = feedInner.value?.closest('.feed');
    if (feed) feed.scrollTop = feed.scrollHeight;
  });
}

function ensureGroup(userText?: string, userImages: string[] = []): Group {
  const g: Group = { id: ++groupSeq, blocks: [], userText: userText ?? null, userImages, thinking: null };
  groups.push(g);
  return g;
}

/* —— 思考状态（计时 + 骨架） —— */
function addThinking(g: Group) {
  if (g.thinking) return;
  g.thinking = { el: document.createElement('div') };
  const t0 = Date.now();
  const tm = setInterval(() => {
    if (!g.thinking) { clearInterval(tm); return; }
    const s = Math.floor((Date.now() - t0) / 1000);
    g.thinking.el.textContent = String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
  }, 1000);
  (g.thinking as any).tm = tm;
}
function clearThinking(g: Group) {
  if (!g.thinking) return;
  clearInterval((g.thinking as any).tm);
  g.thinking = null;
}

/* —— 引擎 —— */
let curParser: BlockParser | null = null;
let curGroup: Group | null = null;

const engine = new Engine({
  onDelta(t) { curParser?.push(t); scrollBottom(); },
  onStatus(mode) { transport.value = mode; },
  onThinking() { if (curGroup) addThinking(curGroup); scrollBottom(); },
  onClearThinking() { if (curGroup) clearThinking(curGroup); },
  onError(text) {
    if (!curParser || !curGroup) { notify(text); return; }
    curParser.push('[错误] ' + text, true);
    syncGroup();
    scrollBottom();
  },
  onNotice: notify,
  onDone(raw) {
    if (curGroup) clearThinking(curGroup);
    saveState(state.value);
    curParser = null; curGroup = null;
    scrollBottom();
  },
});
engine.getWorlds = () => getWorlds().items;
engine.lockStaleForms = () => {
  for (const g of groups) {
    if (g === curGroup) continue;
    for (const b of g.blocks) {
      if ((b.type === 'choices' || b.type === 'proposal' || b.type === 'form') && !(b as { done?: boolean }).done) (b as { done?: boolean }).done = true;
    }
  }
};

function syncGroup() {
  // 解析器持有的 ctx 与 group.blocks 是同一数组引用，无需拷贝
}

// 表单提交遇流式中：等本轮结束再发（对齐 v59 submitForm 的等待）
function sendWhenIdle(text: string) {
  if (!engine.streaming) { send(text); return; }
  const w = setInterval(() => { if (!engine.streaming) { clearInterval(w); send(text); } }, 300);
}

// 落笔定命：收齐同组未交表单，一次发出（对齐 v59 finalize）
function onFinalize(block: GameBlock) {
  if ((block as { done?: boolean }).done) return;
  const g = groups.find(gr => gr.blocks.includes(block));
  if (!g) return;
  const parts: string[] = [];
  for (const b of g.blocks) {
    if (b.type === 'form' && !(b as { done?: boolean }).done) {
      const v = collectForm(b);
      if (v) parts.push(v);
    }
  }
  if (!parts.length) { notify('先把创角内容填完再定案'); return; }
  for (const b of g.blocks) if (b.type === 'form') (b as { done?: boolean }).done = true;
  if (state.value.phase === 'character') { state.value.phase = 'life'; state.value.step = STEPS.length; }
  sendWhenIdle(parts.join('\n'));
}

function send(text: string, opts: { images?: string[]; silent?: boolean } = {}) {
  const t = text.trim();
  if (engine.streaming) { engine.paused ? engine.resume() : engine.pause(); return; }
  const imgs = (opts.images || []).filter(u => typeof u === 'string' && u.startsWith('data:image/'));
  if (!t && !imgs.length) return;
  if (state.value.ended) { notify('此生已终。点「重新开始」或到存档管理开新人生'); return; }
  // 无文字仅附图：并入上一条带图消息（对齐 v59）
  if (!t && imgs.length && !opts.silent) {
    const lastUser = [...state.value.messages].reverse().find(m => m.role === 'user' && !m.silent && (m.images?.length || m.image));
    if (lastUser) {
      lastUser.images = [...imgs, ...(lastUser.images || (lastUser.image ? [lastUser.image] : []))];
      delete lastUser.image;
      saveState(state.value);
      rebuildFeed();
      pendingImages.value = [];
      notify('已并入上一条消息的图片');
      return;
    }
  }
  if (!opts.silent) ensureGroup(t, imgs);
  curGroup = ensureGroup();
  const ctx: ParseCtx = newCtx(state.value);
  curParser = new BlockParser(ctx);
  curGroup.blocks = ctx.blocks;
  engine.send(state.value, t, { ...opts, images: imgs });
  input.value = '';
  pendingImages.value = [];
  scrollBottom(true);
}

/* —— 附图（压缩到 800px JPEG，对齐 v59 compressImage） —— */
function compressImage(file: File): Promise<string> {
  return new Promise((res, rej) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      try {
        const MAX = 800;
        let w = img.width, h = img.height;
        const sc = Math.min(1, MAX / Math.max(w, h));
        w = Math.max(1, Math.round(w * sc)); h = Math.max(1, Math.round(h * sc));
        const cv = document.createElement('canvas');
        cv.width = w; cv.height = h;
        cv.getContext('2d')!.drawImage(img, 0, 0, w, h);
        URL.revokeObjectURL(url);
        res(cv.toDataURL('image/jpeg', 0.8));
      } catch (e) { URL.revokeObjectURL(url); rej(e as Error); }
    };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('decode failed')); };
    img.src = url;
  });
}

async function onImgPick(e: Event) {
  const inp = e.target as HTMLInputElement;
  const files = [...(inp.files || [])];
  inp.value = '';
  if (!files.length) return;
  if (engine.streaming) { notify('生成中，稍后再附图'); return; }
  if (files.some(f => !f.type || !f.type.startsWith('image/'))) { notify('请选择图片文件'); return; }
  try {
    const ds = await Promise.all(files.slice(0, 9).map(compressImage));
    pendingImages.value = pendingImages.value.concat(ds).slice(0, 9);
  } catch { notify('图片处理失败'); }
}
function removeImg(i: number) { pendingImages.value.splice(i, 1); }

function onSend() {
  // 空框点箭头＝继续剧情（静默，不发可见消息，对齐 v59 composerSend）
  if (!input.value.trim() && !pendingImages.value.length) {
    if (!state.value.messages.length) { notify('先载入存档或点「开始新的人生」'); return; }
    if (state.value.ended) { notify('此生已终。点「重新开始」或到存档管理开新人生'); return; }
    send('继续', { silent: true });
    return;
  }
  send(input.value, { images: pendingImages.value });
}

/* —— 存档与开局 —— */
function boot() {
  loadSaves();
  const loaded = loadState();
  state.value = loaded || newGameState();
  screen.value = state.value.messages.length ? 'game' : 'home';
  rebuildFeed();
}

function rebuildFeed() {
  groups.length = 0;
  // 存档恢复：从消息历史重建界面（对齐 v59 renderAll：解析玩家输入原文，主持文本重走块解析）
  for (const m of state.value.messages) {
    if (m.role === 'user' && !m.silent) {
      let text = m.content;
      const parsed = safeParse<any>(m.content);
      if (parsed && typeof parsed === 'object' && parsed.玩家输入) text = parsed.玩家输入;
      if (text === '（见图）') text = '';
      const imgs = [...(m.images || (m.image ? [m.image] : []))];
      ensureGroup(text, imgs);
    } else if (m.role === 'assistant') {
      const g = ensureGroup();
      const parser = new BlockParser(newCtx(state.value));
      parser.push(m.content, true);
      g.blocks = (parser as unknown as { ctx: ParseCtx }).ctx.blocks;
    }
  }
  scrollBottom(true);
}

function startNew() {
  if (engine.streaming) { notify('生成中，请等这轮结束或先停止再开新局'); return; }
  const slot = activeSlot() || newSlot('存档一');
  slot.state = newGameState();
  state.value = slot.state;
  saveState(state.value);
  groups.length = 0;
  screen.value = 'game';
  const opening = '我想开始一段新的人生。请按创角一幕定案：先用两三行正文介绍世界，然后在同一幕一次性给出全部创角交互块（出身、灵根、天赋、姓名、性别、年龄、容貌特征），幕末用 [定] 让我一次填完统一提交。';
  send(opening);
}

function continueGame() {
  const slot = activeSlot();
  if (slot?.state?.messages?.length) {
    state.value = slot.state;
    rebuildFeed();
    screen.value = 'game';
    notify('已接续前缘');
  } else {
    notify('暂无可接续的存档');
  }
}

function importSave(ev: Event) {
  const inp = ev.target as HTMLInputElement;
  const file = inp.files?.[0];
  inp.value = '';
  if (!file) return;
  file.text().then(txt => {
    try {
      const data = JSON.parse(txt);
      const st = data?.state || data;
      if (!st || !Array.isArray(st.messages)) { notify('不是有效的存档文件'); return; }
      const slot = activeSlot() || newSlot('存档一');
      slot.state = st;
      saveState(st);
      state.value = st;
      rebuildFeed();
      screen.value = 'game';
      notify('存档已导入');
    } catch { notify('存档文件解析失败'); }
  });
}

function clearSave() {
  if (engine.streaming) { notify('生成中，暂不能清空存档'); return; }
  if (!confirm('确认清空当前存档？此操作不可恢复。')) return;
  const slot = activeSlot();
  if (slot) slot.state = newGameState();
  state.value = newGameState();
  saveState(state.value);
  groups.length = 0;
  screen.value = 'home';
  notify('存档已清空');
}

function exportSave() {
  const slot = activeSlot();
  if (!slot?.state) { notify('暂无可导出的存档'); return; }
  const payload = { format: 'wanshi-xiuzhen-save', version: 1, exportedAt: new Date().toISOString(), state: slot.state };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = '万世修真-' + slot.name + '-' + new Date().toISOString().slice(0, 10) + '.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  notify('存档已导出');
}

function onSavesLoad() {
  const loaded = loadState();
  state.value = loaded || newGameState();
  rebuildFeed();
}

onMounted(boot);

const sendIconPath = computed(() => {
  if (transport.value === 'running') return 'M8 5h3v14H8zM13 5h3v14h-3z';
  if (transport.value === 'paused') return 'M7 5l12 7-12 7z';
  return input.value.trim() ? 'M5 12h14M12 5l7 7-7 7' : 'M8 5v14l11-7z';
});
const sendLabel = computed(() => transport.value === 'running' ? '暂停' : transport.value === 'paused' ? '继续' : '发送');
</script>

<template>
  <div class="app" data-wanshi="vue3" @click="menuOpen = false; dashPopFor = null">
    <div class="grain" aria-hidden="true"></div>
    <header class="topbar">
      <div class="brand-mini">
        <div class="seal" aria-hidden="true">道</div>
        <span class="brand-name">万世修真</span>
        <span class="phase">{{ phaseLabel }}</span>
      </div>
      <div class="top-menu-wrap" @click.stop>
        <button type="button" class="icon-btn" aria-label="更多操作" title="更多" @click="menuOpen = !menuOpen">
          <svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.7"></circle><circle cx="12" cy="12" r="1.7"></circle><circle cx="19" cy="12" r="1.7"></circle></svg>
        </button>
        <div class="top-menu" :class="{ open: menuOpen }">
          <button type="button" @click="menuOpen = false; savesOpen = true">存档管理</button>
          <button type="button" @click="menuOpen = false; exportSave()">导出存档</button>
          <button type="button" @click="menuOpen = false; settingsOpen = true">设置</button>
        </div>
      </div>
    </header>

    <main v-if="screen === 'home'" class="home">
      <div class="home-content">
        <div class="home-seal" aria-hidden="true">道</div>
        <h1 class="home-title">万世修真</h1>
        <p class="home-subtitle">自由修仙人生</p>
        <div class="home-rule"></div>
        <div class="home-actions">
          <button class="home-btn primary" @click="startNew">开始新的人生</button>
          <button class="home-btn" :disabled="!hasAnySave" @click="continueGame">续接前缘</button>
          <button class="home-btn" @click="savesOpen = true">存档管理</button>
          <button class="home-btn" @click="settingsOpen = true">设置</button>
        </div>
        <p class="home-note">山中岁月长，去处由你定。<br>你的故事，只由你自己决定。</p>
      </div>
    </main>

    <section v-else class="game-shell active" aria-label="修仙人生">
      <div class="status-strip" role="list">
        <div v-for="chip in statChips" :key="chip.key" class="stat-chip" :style="{ '--stat-color': chip.color }" role="listitem">
          <i class="stat-dot"></i>
          <span class="stat-label">{{ chip.label }}</span>
          <span class="stat-value">{{ chip.value }}</span>
        </div>
      </div>
      <div class="dash-strip">
        <button v-if="dashItems.length || dashPeople.length" type="button" class="dash-chip" @click.stop="toggleDash('行囊', $event)"><b>行囊</b> {{ dashItems.length }}</button>
        <button v-if="dashItems.length || dashPeople.length" type="button" class="dash-chip" @click.stop="toggleDash('人物', $event)"><b>人物</b> {{ dashPeople.length }}</button>
      </div>
      <div class="dash-pop" :class="{ open: !!dashPopFor }" :style="dashPopPos" @click.stop>
        <template v-if="dashPopFor === '行囊'">
          <h4>行囊 · {{ dashItems.length }}</h4>
          <div v-if="dashItems.length">
            <div v-for="(it, i) in dashItems" :key="i" class="dash-item"><span>{{ it.name }}{{ it.qty > 1 ? ' ×' + it.qty : '' }}</span><span>{{ it.desc || '' }}</span></div>
          </div>
          <div v-else>空空如也。</div>
        </template>
        <template v-else-if="dashPopFor === '人物'">
          <h4>人物 · {{ dashPeople.length }}</h4>
          <div v-if="dashPeople.length">
            <div v-for="(p, i) in dashPeople" :key="i">
              <div class="dash-item"><span>{{ p.name }}{{ p.role ? ' · ' + p.role : '' }}</span><span>{{ p.val || '' }}</span></div>
              <div v-if="p.note" class="dash-note">{{ p.note }}</div>
            </div>
          </div>
          <div v-else>尚无往来。</div>
        </template>
      </div>
      <div class="feed" @scroll.passive="onFeedScroll">
        <div ref="feedInner" class="feed-inner">
          <template v-for="g in groups" :key="g.id">
            <div v-if="g.userText || g.userImages.length" class="message user-message" :class="{ 'has-stack': g.userImages.length }">
              <UStack v-if="g.userImages.length" :images="g.userImages" />
              <template v-if="g.userText">{{ g.userText }}</template>
            </div>
            <div class="assistant-group message" :class="{ 'has-final': g.blocks.some(b => b.type === 'form' && b.kind === 'finalize') }">
              <template v-for="b in g.blocks" :key="b.id">
                <BlockRenderer :block="b" :state="state" @send="sendWhenIdle" @finalize="onFinalize" />
              </template>
              <div v-if="g.thinking" class="generation-status block">
                <span class="typing-indicator"><i></i><i></i><i></i></span>
                <span>正在思索</span>
                <span class="status-timer">{{ g.thinking.el.textContent || '00:00' }}</span>
              </div>
              <div v-if="g.thinking" class="skel-lines block" aria-hidden="true">
                <span class="skel-line"></span><span class="skel-line"></span><span class="skel-line"></span>
              </div>
            </div>
          </template>
        </div>
      </div>
      <button type="button" class="jump-bottom" :class="{ show: showJump }" @click="jumpToBottom">回到底部 ↓</button>
      <div class="composer-wrap">
        <div class="img-preview" v-show="pendingImages.length">
          <div v-for="(src, i) in pendingImages" :key="i" class="img-thumb">
            <img :src="src" alt="待发送图片" />
            <button type="button" aria-label="移除图片" @click="removeImg(i)">×</button>
          </div>
        </div>
        <form class="composer" @submit.prevent="onSend">
          <label class="icon-btn img-btn" aria-label="添加图片" title="添加图片">
            <input type="file" accept="image/*" multiple hidden @change="onImgPick" />
            <svg viewBox="0 0 24 24"><rect x="3.5" y="5.5" width="17" height="13" rx="2.5"></rect><circle cx="9" cy="10.5" r="1.6"></circle><path d="M5.5 17l4.2-4.6a1.2 1.2 0 0 1 1.8 0l2 2.2 1.6-1.7a1.2 1.2 0 0 1 1.8 0l2.6 2.8"></path></svg>
          </label>
          <textarea
            ref="inputEl" v-model="input" rows="1" maxlength="2000"
            placeholder="说说你想做什么……" aria-label="输入行动" @keydown.enter.exact.prevent="onSend"
          ></textarea>
          <button v-show="transport === 'running'" type="button" class="stop-btn" aria-label="停止生成" @click="engine.pause()">
            <svg viewBox="0 0 24 24"><rect x="6.5" y="6.5" width="11" height="11" rx="2"></rect></svg>
          </button>
          <button type="submit" class="send-btn" :class="transport" :aria-label="sendLabel">
            <svg viewBox="0 0 24 24"><path :d="sendIconPath" /></svg>
          </button>
        </form>
        <div class="composer-caption">回形针可附图 · 空框点箭头＝继续剧情 · 生成中可暂停或停止</div>
      </div>
    </section>

    <div class="toast" :class="{ show: !!toast }">{{ toast }}</div>
    <SettingsDrawer :open="settingsOpen" @close="settingsOpen = false" @notice="notify" @open-saves="settingsOpen = false; savesOpen = true" @export="exportSave()" @import="importSave($event)" @clear="clearSave()" />
    <SavesDrawer :open="savesOpen" :streaming="engine.streaming" @close="savesOpen = false" @load="onSavesLoad" @notice="notify" />
  </div>
</template>
