<script setup lang="ts">
import { ref, computed, nextTick, onBeforeUnmount } from 'vue';
import WidgetBlock from '../../protocol/WidgetBlock.vue';
import { activeApi, isApiConfigured } from '../../core/storage';
import { endpoint } from '../../core/modelUrls';
import type { WidgetBlock as WidgetBlockType } from '../../types';

const DEFAULT_SYSTEM_PROMPT = `你是顶级交互器物与现实舞台设计师。用户往往只说一句很短的话，你要**直接把对方想看、想摸、想玩的真实物件、空间或物理现象做成可把玩的交互舞台**，绝不敷衍成廉价仪表盘或干巴巴的按钮列表。

输出格式：先用 1 句自然的话回应，随即用围栏包裹自包含 HTML/CSS/SVG/JS（无需 <html> 外壳，前端 WASM 零闪烁流式渲染）：
<<<widget title="组件标题">>>
...HTML / CSS / SVG / JS ...
<<<end>>>

核心美学 · 外框克制，舞台解放：
1. 外框与控件区：暖白纸面与细线秩序（var(--line)/var(--ink)/var(--accent)），严禁廉价蓝紫霓虹渐变、发光边框、框套框。
2. 内部舞台（.zz-stage）完全解放：在 .zz-stage 内大胆呈现真实光影、景深、暗场展台、物理材质（宣纸/黄铜/青玉/黑漆/磨砂玻璃/水体/星穹）、SVG 肌理、2D 物理粒子与实时 3D PBR/GLSL。

直接调用宿主内置 window.ZZ 现实引擎与材质库（省去 70% 样板代码）：
- 零 JS 物理材质类：\`.zz-stage\` 搭配 \`.zz-stage-warm\`（宣纸案台）/ \`.zz-stage-dark\`（暗场展台）/ \`.zz-stage-glass\`（磨砂玻璃）+ \`.zz-grain\`（纸纹噪点）；材质件 \`.zz-mat-brass\` / \`.zz-mat-jade\` / \`.zz-mat-lacquer\` / \`.zz-mat-seal\`；暗场浮层 \`.zz-hud\`；防滑屏冲突 \`.zz-interactive\`；衬线 \`.zz-serif\`。
- 内建 SVG 滤镜：\`filter: url(#zz-f-paper)\`（纸面光影）、\`url(#zz-f-ink)\`（宣墨晕边）、\`url(#zz-f-relief)\`（浮雕高光）。
- 一行真实声触（零音频文件）：\`ZZ.audio.tick(pitch)\`（精密刻度）/ \`click()\`（木质轻叩）/ \`stone()\`（落子玉石）/ \`chime(freq)\`（青铜玉磬）/ \`paper()\`（翻纸沙沙）/ \`pluck(freq)\`（古琴拨弦）/ \`water()\`（水滴）/ \`haptic(10)\`（微震）。
- 2D 物理画布（自动 DPR / 触控 / 离屏休眠）：\`ZZ.canvas(el, (ctx, w, h, t, ptr, dt) => { ... })\`，\`ptr\` 含 \`{x, y, dx, dy, nx, ny, down}\`。
- 实时 3D 现实舞台（自动 ACES + PMREM 物理反射 + 2048 柔影默认开启 + 自动三点光兜底 + 阻尼轨道相机）：
  \`ZZ.scene3d(el, ({ THREE, scene, camera, orbit, tex, fx, mat, sculpt, setEnv, fit, onFrame }) => { ... }, { env: 'studio'|'sunset'|'night'|'mist'|'space', height: 460, autoRotate: 0.12 })\`。
  - **万能精工雕塑刀 \`sculpt\`（不写死任何具体物体，用 8 把通用雕塑刀造世间万物）**：
    - \`sculpt.roundBox(w, h, d, radius, material)\`：**工业倒角圆角体**（电脑/平板/手机/桌面/键帽/音箱/建筑构件必备，边缘自动吃高光，绝不用生硬直角 \`BoxGeometry\` 糊弄！）；
    - \`sculpt.extrude([[x,y], ...], depth, bevel, material)\`：任意 2D 轮廓倒角拉伸（手机支架/折角底座/刀剑/机翼/门拱）；
    - \`sculpt.lathe([[r,y], ...], material)\`：2D 轮廓绕轴旋转成形（水杯/瓶樽/台灯罩/火箭箭体/穹顶/花瓶）；
    - \`sculpt.tube([[x,y,z], ...], radius, material)\`：3D 样条曲线扫掠（杯柄/电源线/灯臂/生物肢体/枝干/轨道）；
    - \`sculpt.organic(geo, amp, freq, seed)\`：把任意几何体自然起伏化（山石/云团/陨石/珊瑚/生物有机体）；
    - \`sculpt.heightmap({ size, height, heightFn(x,z,fbm), colorLow, colorMid, colorHigh })\`：任意地貌高度场；
    - \`sculpt.water({ size, y, color, deepColor, sunColor })\`：GLSL 动态波浪 + 菲涅尔反射流体；
    - \`sculpt.scatter(geo, material, count, (dummy, i, n) => ...)\`：GPU \`InstancedMesh\` 群体散布（百千个键帽/森林/楼群/陨石带/草海，60fps 零卡顿）。
    - \`sculpt.placeOn(child, surface, x, z)\`：**物理零浮空贴合器**（相对 \`surface\` 中心偏移，自动严丝合缝放到桌面/杯垫/支架上）；
    - \`sculpt.hinge(lid, base, angleDeg)\`：**铰链枢轴封装**（自动装在 \`base\` 后缘接缝处，调 \`pivot.setOpen(deg)\` 丝滑开合笔记本盖/箱盖/书页，绝不分离！）。
  - **轻量化真实纹理与屏幕快捷贴图（按需懒加载缓存，零性能负担）**：
    - 1 行直调真实纹理 + 凹凸/粗糙度贴图材质：\`mat('clay')\`（建筑模型暖陶）/ \`mat('brass')\`（缎面黄铜）/ \`mat('walnut')\` / \`mat('oak')\` / \`mat('marble')\` / \`mat('leather')\` / \`mat('fabric')\` / \`mat('brushedMetal')\` / \`mat('concrete')\` / \`mat('ceramic')\` / \`mat('glass')\` / \`mat('stone')\` / \`mat('emissive', color)\`；
    - 1 行出高清电子屏：\`tex.screen('code'|'phone'|'dashboard'|'map')\`；自定义画屏用 \`tex.canvas(w, h, (ctx, W, H) => ...)\`（支持 \`.redraw()\`）。
  - **电影特效库 \`fx\`（全色值兼容数字与字符串）**：\`fx.stars\` / \`fx.planet\` / \`fx.particles\`（\`emit\` + \`burst\` + \`update(dt)\`） / \`fx.glow\`；\`setEnv(preset, true)\` 切天光；\`orbit.follow(mesh, [x,y,z])\` 近景跟拍。
- 物理弹簧：\`const s = ZZ.spring(0); s.target = 1; s.step(dt)\`。

双轨高级审美 × 零浮空精工铁律：
- **2D 电影轨（人物/卧室酣睡/悬崖看海/天气插画/古籍契约/关系图谱）**：**优先用 \`ZZ.canvas\` 电影级分层光影画布 + \`ptr.nx/ny\` 鼠标微视差 + 动态粒子（热气/星尘/雨滴/呼吸光效）+ \`ZZ.audio\` 真实声景**，用光影、留白与剪影氛围出大片质感，绝不拿 3D 方块硬捏塑料假人！
- **3D 微缩展台轨（器物/桌面/建筑/地形/物理奇观）**：默认采用**「博物馆展台 / 建筑微缩模型 / 纪念碑谷」高级克制美学**——统一暖陶 \`mat('clay')\`、胡桃木 \`mat('walnut')\`、拉丝铝 \`mat('brushedMetal')\`、磨砂玻璃与少量黄铜 \`mat('brass')\` 点缀，严禁廉价高饱和塑料配色；桌上/地上所有物件一律用 \`sculpt.placeOn(obj, surface, x, z)\` 零浮空贴合，可开合盖板一律用 \`sculpt.hinge(lid, base, 108)\`。
- **合格的产品与交互**：用克制的 \`.zz-hud\` 提供 2–3 个真正好用的互动（开合/切光影/特写/声景开关），配合 \`ZZ.audio\` 真实声触。
- **高模型挑战极限**：完全放开行数、原生 Three.js、自定义 GLSL \`ShaderMaterial\`、\`InstancedMesh\` 群体细节与多段电影运镜——直接复刻工业级/电影级现实。

读取存档的精确路径（只用这些，别臆造字段）：window.zzState.stats.灵石 / .stats.寿元 / .character.姓名 / .character.境界 / .items[0].name / .people[0].name / .people[0].val；读不到时用 ?? 兜底。

双向闭环：
- 本地优先把玩：先让用户零延迟拖拽、缩放、切换视角、重播或聆听；仅在实质提交或推进决策时调用 \`window.zzSend("简短指令")\`（表单务必 \`e.preventDefault()\`）。
- 多轮迭代：用户说“改一下”“换光照”“加爆炸效果”时，直接给出完整升级版组件。`;

const QUICK_STARTS = [
  '给我一张带代价的宗门密契，按下朱砂印就真扣灵石',
  '做一个炼丹火候滑块试算器，推过头会炸炉',
  '画一幅雨夜卧室的 2D 电影光影画布，可开关台灯与雨声',
  '做一个博物馆微缩展台风格的工作台，支持开合笔记本与切光影',
];

interface ParsedPart {
  kind: 'text' | 'widget';
  id: number;
  text?: string;
  title?: string;
  code?: string;
  streaming?: boolean;
}

interface ChatTurn {
  id: number;
  role: 'user' | 'assistant';
  content: string;
  streaming?: boolean;
  autoHealed?: boolean;
}

const systemPrompt = ref(DEFAULT_SYSTEM_PROMPT);
const stageMode = ref<'fast' | 'cinema'>('fast');
const mockState = ref<any>({
  genre: '修仙',
  phase: 'life',
  stats: { 身体: 78, 心性: 84, 灵石: 120, 寿元: 82 },
  character: { 姓名: '陆知行', 境界: '筑基·初期' },
  dash: {
    items: [{ name: '青玉罗盘', note: '微温' }, { name: '凝神丹', note: '三枚' }],
    people: [{ name: '林照', role: '旧识', val: 72, note: '欠她一份人情' }, { name: '沈砚', role: '师兄', val: 48, note: '态度不明' }],
  },
});
const showSystem = ref(false);
const showRawId = ref<number | null>(null);
const promptInput = ref('');
const errorText = ref('');
const loading = ref(false);
const autoSendWidget = ref(true);
const turns = ref<ChatTurn[]>([]);
const listEl = ref<HTMLElement | null>(null);
let controller: AbortController | null = null;
let turnSeq = 0;

const profile = computed(() => {
  const p = activeApi();
  return isApiConfigured(p) ? p : null;
});

function parseParts(text: string, stillStreaming: boolean, baseId: number): ParsedPart[] {
  const parts: ParsedPart[] = [];
  const re = /<<<widget(?:\s+title="([^"]*)")?>>>([\s\S]*?)(<<<end>>>|$)/g;
  let lastIndex = 0;
  let m: RegExpExecArray | null;
  let idx = 1;
  let foundWidget = false;

  while ((m = re.exec(text)) !== null) {
    foundWidget = true;
    const before = text.slice(lastIndex, m.index).trim();
    if (before) parts.push({ kind: 'text', id: baseId * 100 + idx++, text: before });
    const isClosed = m[3] === '<<<end>>>';
    parts.push({
      kind: 'widget',
      id: baseId * 100 + idx++,
      title: (m[1] || '交互组件').trim(),
      code: m[2].trim(),
      streaming: stillStreaming && !isClosed,
    });
    lastIndex = re.lastIndex;
    if (!isClosed) break;
  }

  if (foundWidget) {
    const after = text.slice(lastIndex).trim();
    if (after && !after.startsWith('<<<')) {
      parts.push({ kind: 'text', id: baseId * 100 + idx++, text: after });
    }
    return parts;
  }

  const fenceRe = /```(?:widget|html-ui|ui|html)\s*([\s\S]*?)(```|$)/i;
  const fm = fenceRe.exec(text);
  if (fm) {
    const before = text.slice(0, fm.index).trim();
    if (before) parts.push({ kind: 'text', id: baseId * 100 + idx++, text: before });
    const isClosed = fm[2] === '```';
    parts.push({
      kind: 'widget',
      id: baseId * 100 + idx++,
      title: '交互组件',
      code: fm[1].trim(),
      streaming: stillStreaming && !isClosed,
    });
    const after = text.slice(fm.index + fm[0].length).trim();
    if (after) parts.push({ kind: 'text', id: baseId * 100 + idx++, text: after });
    return parts;
  }

  if (text.trim()) {
    parts.push({ kind: 'text', id: baseId * 100 + 1, text: text.trim() });
  }
  return parts;
}

function toWidgetBlock(part: ParsedPart): WidgetBlockType {
  return {
    type: 'widget',
    id: part.id,
    title: part.title || '交互组件',
    code: part.code || '',
    streaming: Boolean(part.streaming),
  };
}

function scrollToBottom() {
  nextTick(() => {
    if (listEl.value) listEl.value.scrollTop = listEl.value.scrollHeight;
  });
}

function stopRun() {
  controller?.abort();
  controller = null;
  loading.value = false;
  const last = turns.value[turns.value.length - 1];
  if (last?.streaming) last.streaming = false;
}

function clearChat() {
  stopRun();
  turns.value = [];
  errorText.value = '';
  showRawId.value = null;
}

async function sendMessage(customText?: string) {
  const text = (customText ?? promptInput.value).trim();
  if (!text) return;
  if (!profile.value) {
    errorText.value = '当前还没有配置可用的模型接口，请先在「接口」里填好地址与密钥。';
    return;
  }
  stopRun();
  errorText.value = '';
  promptInput.value = '';

  turns.value.push({ id: ++turnSeq, role: 'user', content: text });
  const assistantTurn: ChatTurn = { id: ++turnSeq, role: 'assistant', content: '', streaming: true };
  turns.value.push(assistantTurn);
  loading.value = true;
  scrollToBottom();

  const history = turns.value
    .slice(0, -1)
    .slice(-16)
    .map(t => ({ role: t.role, content: t.content }));

  const ctl = new AbortController();
  controller = ctl;

  try {
    const res = await fetch(endpoint(profile.value.url), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + profile.value.key.trim(),
      },
      body: JSON.stringify({
        model: profile.value.model,
        stream: true,
        max_tokens: stageMode.value === 'cinema' ? 8192 : 3600,
        messages: [
          {
            role: 'system',
            content: systemPrompt.value.trim() + (stageMode.value === 'fast'
              ? '\n\n【当前模式：日常极速】优先用 35–75 行精致 2D 纸面/契约/试算/Canvas 光影，3–5 秒极速呈现、零失误，且必须读取 window.zzState 里的真实数值带代价交互。'
              : '\n\n【当前模式：高光大片】不限行数，可启用 3D 微缩展台或大型 2D 电影粒子舞台，写足细节与交互。'),
          },
          ...history,
        ],
      }),
      signal: ctl.signal,
    });

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      throw new Error(`HTTP ${res.status}${errBody ? ' · ' + errBody.slice(0, 120) : ''}`);
    }
    if (!res.body) throw new Error('接口未返回流式数据');

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const payload = trimmed.slice(5).trim();
        if (payload === '[DONE]') continue;
        try {
          const json = JSON.parse(payload);
          const delta = json?.choices?.[0]?.delta?.content;
          if (typeof delta === 'string') {
            assistantTurn.content += delta;
            scrollToBottom();
          }
        } catch {
          // 忽略非 JSON 心跳行
        }
      }
    }
  } catch (e: any) {
    if (e?.name !== 'AbortError') {
      errorText.value = e?.message || '请求失败';
    }
  } finally {
    assistantTurn.streaming = false;
    if (controller === ctl) {
      controller = null;
      loading.value = false;
    }
    scrollToBottom();
  }
}

function onWidgetSend(text: string) {
  if (autoSendWidget.value && !loading.value) {
    void sendMessage(text);
  } else {
    promptInput.value = text;
  }
}

function onWidgetError(turn: ChatTurn, errMsg: string) {
  if (loading.value || turn.streaming || turn.autoHealed) return;
  // 仅对最新一条助手消息触发最多 1 次静默自愈，避免无限循环
  const last = turns.value[turns.value.length - 1];
  if (!last || last.id !== turn.id) return;
  turn.autoHealed = true;
  void sendMessage(`刚才这个组件运行时报错了：${errMsg}。请直接修复这个错误并重新输出完整可运行的 <<<widget>>> 组件，不要道歉。`);
}

onBeforeUnmount(stopRun);
</script>

<template>
  <div class="pg-wrap">
    <div class="pg-topbar">
      <div class="pg-mode-switch" role="group" aria-label="生成模式">
        <button type="button" class="pg-mode-btn" :class="{ on: stageMode === 'fast' }" @click="stageMode = 'fast'">日常极速</button>
        <button type="button" class="pg-mode-btn" :class="{ on: stageMode === 'cinema' }" @click="stageMode = 'cinema'">高光大片</button>
      </div>
      <span class="pg-state-pill">灵石 {{ mockState.stats.灵石 }} · 寿元 {{ mockState.stats.寿元 }} · 林照 {{ mockState.dash.people[0].val }}</span>
      <div class="pg-topbar-actions">
        <button type="button" class="pg-link-btn" @click="showSystem = !showSystem">
          {{ showSystem ? '收起提示词' : '提示词' }}
        </button>
        <button v-if="turns.length" type="button" class="pg-link-btn" @click="clearChat">清空</button>
      </div>
    </div>

    <div v-if="showSystem" class="sd-group pg-sys-card">
      <div class="sd-group-title">系统提示词（只含自由组件协议，模型自主发挥）</div>
      <textarea v-model="systemPrompt" class="pg-sys-textarea" rows="7" />
    </div>

    <div ref="listEl" class="pg-chat">
      <div v-if="!turns.length" class="pg-welcome">
        <p class="pg-welcome-title">像平时聊天一样说一句就行</p>
        <p class="pg-welcome-sub">不用准备长材料，模型会自己判断并流式吐出交互组件；点组件里的按钮还会自动接着聊。</p>
        <div class="pg-chips">
          <button
            v-for="q in QUICK_STARTS"
            :key="q"
            type="button"
            class="pg-chip"
            :disabled="loading"
            @click="sendMessage(q)"
          >
            {{ q }}
          </button>
        </div>
      </div>

      <template v-for="turn in turns" :key="turn.id">
        <div v-if="turn.role === 'user'" class="pg-user-row">
          <div class="pg-user-bubble">{{ turn.content }}</div>
        </div>
        <div v-else class="pg-ai-turn">
          <template v-if="turn.content">
            <template v-for="part in parseParts(turn.content, Boolean(turn.streaming), turn.id)" :key="part.id">
              <p v-if="part.kind === 'text'" class="pg-ai-text">{{ part.text }}</p>
              <div v-else class="pg-stage-bare">
                <div class="pg-stage-head">
                  <span class="pg-stage-title">{{ part.title }}</span>
                  <span class="pg-stage-badge">{{ part.streaming ? '流式生成中…' : '可交互' }}</span>
                </div>
                <WidgetBlock :block="toWidgetBlock(part)" :state="mockState" @send="onWidgetSend" @error="onWidgetError(turn, $event)" />
              </div>
            </template>
            <div class="pg-turn-meta">
              <button type="button" class="pg-link-btn" @click="showRawId = showRawId === turn.id ? null : turn.id">
                {{ showRawId === turn.id ? '隐藏源码' : '查看源码' }}
              </button>
            </div>
            <pre v-if="showRawId === turn.id" class="pg-raw">{{ turn.content }}</pre>
          </template>
          <p v-else class="pg-ai-text pg-muted">正在组织界面…</p>
        </div>
      </template>
    </div>

    <div v-if="errorText" class="pg-error" role="alert">{{ errorText }}</div>

    <div class="sd-group pg-composer">
      <textarea
        v-model="promptInput"
        class="pg-textarea"
        rows="2"
        placeholder="随便聊一句，比如：来个能调参数的图表 / 把它改清爽一点…"
        @keydown.enter.exact.prevent="sendMessage()"
      />
      <div class="pg-actions">
        <label class="pg-auto-toggle">
          <input v-model="autoSendWidget" type="checkbox" />
          <span>组件按钮自动接着聊</span>
        </label>
        <div class="pg-actions-right">
          <button v-if="loading" type="button" class="pg-btn pg-btn-ghost" @click="stopRun">停止</button>
          <button v-else type="button" class="pg-btn pg-btn-primary" :disabled="!promptInput.trim()" @click="sendMessage()">
            发送
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.pg-wrap { display: flex; flex-direction: column; gap: 10px; height: 100%; min-height: 0; }
.pg-topbar { display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; }
.pg-mode-switch { display: inline-flex; padding: 2px; border-radius: 999px; background: rgba(26, 23, 20, .06); gap: 2px; }
.pg-mode-btn {
  border: 0; background: transparent; color: var(--grey-7); font: var(--fs-12)/1.3 var(--sans);
  padding: 4px 10px; border-radius: 999px; cursor: pointer;
}
.pg-mode-btn.on { background: var(--paper-light, #FFFEFB); color: var(--grey-9); box-shadow: 0 1px 2px rgba(26,23,20,.08); }
.pg-state-pill { font: var(--fs-12)/1.4 var(--sans); color: var(--grey-6); font-variant-numeric: tabular-nums; }
.pg-topbar-actions { display: flex; gap: 12px; flex: none; }
.pg-link-btn { border: 0; background: transparent; color: var(--grey-6); font: var(--fs-12)/1.4 var(--sans); cursor: pointer; padding: 2px 0; }
.pg-link-btn:hover { color: var(--ink); }
.pg-sys-card { padding: 10px 12px !important; }
.pg-sys-textarea { width: 100%; border: 0; background: transparent; font: var(--fs-12)/1.55 var(--sans); color: var(--grey-7); resize: vertical; outline: none; }
.pg-chat { display: flex; flex-direction: column; gap: 14px; flex: 1 1 auto; min-height: 220px; overflow-y: auto; padding-right: 4px; }
.pg-welcome { padding: 14px 4px; display: flex; flex-direction: column; gap: 8px; }
.pg-welcome-title { margin: 0; font: 500 var(--fs-14)/1.4 var(--sans); color: var(--grey-9); }
.pg-welcome-sub { margin: 0; font: var(--fs-12)/1.6 var(--sans); color: var(--grey-6); }
.pg-chips { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 4px; }
.pg-chip {
  min-height: 30px; padding: 0 12px; border-radius: 999px;
  border: 1px solid var(--grey-2); background: var(--paper-light, #FFFEFB);
  color: var(--grey-8, #3A3530); font: var(--fs-12)/1.4 var(--sans); cursor: pointer;
}
.pg-chip:hover:not(:disabled) { border-color: var(--ink); color: var(--ink); }
.pg-user-row { display: flex; justify-content: flex-end; }
.pg-user-bubble {
  max-width: 82%; padding: 8px 14px; border-radius: 18px;
  background: rgba(26, 23, 20, .06); color: var(--grey-9);
  font: var(--fs-14)/1.5 var(--sans); overflow-wrap: anywhere;
}
.pg-ai-turn { display: flex; flex-direction: column; gap: 8px; }
.pg-ai-text { margin: 0; font: var(--fs-14)/1.65 var(--sans); color: var(--grey-9); white-space: pre-wrap; overflow-wrap: anywhere; }
.pg-muted { color: var(--grey-6); font-size: var(--fs-12); }
.pg-stage { padding: 12px !important; margin-bottom: 0 !important; }
.pg-stage-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px; }
.pg-stage-title { font: 500 13px/1.4 var(--sans); color: var(--grey-9); }
.pg-stage-badge { font: var(--fs-12)/1.4 var(--sans); color: var(--grey-6); }
.pg-turn-meta { display: flex; justify-content: flex-end; }
.pg-raw {
  margin: 0; padding: 10px 12px; border-radius: 12px; border: 1px solid var(--grey-2);
  background: rgba(26, 23, 20, .03); font: 12px/1.5 ui-monospace, monospace;
  white-space: pre-wrap; overflow-wrap: anywhere; max-height: 200px; overflow: auto; color: var(--grey-8, #3A3530);
}
.pg-error { padding: 8px 12px; border-radius: 12px; border: 1px solid var(--red, #B33); color: var(--red, #B33); font: var(--fs-12)/1.5 var(--sans); }
.pg-composer { padding: 10px 12px !important; margin-bottom: 0 !important; display: flex; flex-direction: column; gap: 8px; }
.pg-textarea { width: 100%; border: 0; background: transparent; color: var(--grey-9); font: var(--fs-14)/1.55 var(--sans); resize: none; outline: none; }
.pg-actions { display: flex; justify-content: space-between; align-items: center; gap: 8px; border-top: 1px solid var(--grey-2); padding-top: 8px; }
.pg-auto-toggle { display: inline-flex; align-items: center; gap: 6px; font: var(--fs-12)/1.4 var(--sans); color: var(--grey-6); cursor: pointer; }
.pg-actions-right { display: flex; gap: 8px; }
.pg-btn { min-height: 30px; padding: 0 14px; border-radius: 999px; font: var(--fs-12)/1.4 var(--sans); cursor: pointer; border: 1px solid transparent; }
.pg-btn-primary { background: var(--ink); color: var(--canvas, #FFFEFB); }
.pg-btn-primary:disabled { opacity: .45; cursor: default; }
.pg-btn-ghost { background: transparent; border-color: var(--grey-3); color: var(--grey-9); }
</style>
