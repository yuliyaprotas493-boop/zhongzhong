<script setup lang="ts">
import { computed, shallowRef } from 'vue';
import { readDirectorAuditOverview } from '../../core/directorLog';
import { kernelEventStore, type AttemptSummary } from '../../core/kernel/adapters/browserEventStore';
import { readReasoningDiag, type ReasoningDiagRecord } from '../../core/kernel/adapters/reasoningDiag';
import { TURN_PROFILE_PHASE_LABELS } from '../../core/kernel/turnTiming';
import { deriveAttemptSummaries } from '../../core/kernel/sessionLog';
import { describeAttemptEnd } from '../../core/kernel/events';

const overview = shallowRef(readDirectorAuditOverview());
const rate = computed(() => overview.value.total
  ? `${(100 * overview.value.passed / overview.value.total).toFixed(1)}%`
  : '暂无数据');
const kernelAttempts = shallowRef<readonly AttemptSummary[]>([]);
const kernelHealth = shallowRef(kernelEventStore.health());
// v1.3.81 思考诊断：最近 3 轮的思考内容（临时诊断，查模型为什么想很久）；最新在前。
const reasoningDiag = shallowRef<readonly ReasoningDiagRecord[]>([]);
async function refresh() {
  overview.value = readDirectorAuditOverview();
  // 批 C（v1.3.59）：内核运行记录区从 sessionLog 派生——日志是唯一事实来源，
  // 存储层只提供原始事件，摘要由 sessionLog 的折叠算出来；显示内容与以前逐项相同。
  const events = await kernelEventStore.readAll();
  kernelAttempts.value = deriveAttemptSummaries(events, kernelEventStore.currentAttemptId(), 10);
  kernelHealth.value = kernelEventStore.health();
  reasoningDiag.value = [...readReasoningDiag()].reverse();
}
refresh();

function kernelStatus(a: AttemptSummary) {
  return a.status === 'completed' ? '已完成' : a.status === 'interrupted' ? '上次中断，结果未知' : '进行中';
}
function kernelTime(a: AttemptSummary) {
  return new Date(a.startedAt).toLocaleString();
}
function diagTime(r: ReasoningDiagRecord) {
  return new Date(r.startedAt).toLocaleString();
}
function diagSeconds(r: ReasoningDiagRecord) {
  return (r.durationMs / 1000).toFixed(1);
}

// v1.3.94 第 9 项：轮计时画像一行——各段耗时 + 首 token/首正文 + 关键路径（最耗时的那段）。
function diagTiming(r: ReasoningDiagRecord) {
  const t = r.timing;
  if (!t) return '';
  const parts = [
    `采样前 ${t.beforeFirstSamplingMs}ms`,
    `采样 ${t.samplingMs}ms`,
    `压缩 ${t.compactionMs}ms`,
    `工具阻塞 ${t.toolBlockingMs}ms`,
    `采样间空闲 ${t.betweenSamplingOverheadMs}ms`,
    `采样后空闲 ${t.afterLastSamplingMs}ms`,
  ];
  if (t.ttftMs !== null) parts.push(`首 token ${t.ttftMs}ms`);
  if (t.ttfmMs !== null) parts.push(`首正文 ${t.ttfmMs}ms`);
  if (t.criticalPath) parts.push(`关键路径：${TURN_PROFILE_PHASE_LABELS[t.criticalPath.phase]} ${t.criticalPath.ms}ms`);
  return parts.join(' · ');
}

function versionLine(entry: (typeof overview.value.entries)[number]) {
  const parts = [];
  if (entry.contractVersion) parts.push(`合同 v${entry.contractVersion}`);
  if (entry.model) parts.push(`模型 ${entry.model}`);
  // 工具轮请求本身不带温度，正文按接口默认值生成；有审计记录就明示这一点。
  if (parts.length) parts.push(typeof entry.temperature === 'number' ? `温度 ${entry.temperature}` : '温度 默认');
  return parts.join(' · ');
}
</script>

<template>
  <div class="log-content">
    <header class="log-header">
      <button type="button" class="mini-btn" @click="refresh">刷新</button>
    </header>
    <p class="log-summary" aria-live="polite">
      最近 {{ overview.total }} 条 · 合规率 {{ rate }}（{{ overview.passed }}/{{ overview.total }}） · wouldBlock {{ overview.wouldBlockCount }} 条
    </p>
    <p v-if="!overview.entries.length" class="more-empty">暂无审计记录</p>
    <section class="settings-group log-entry">
      <h3>内核运行记录</h3>
      <p v-if="!kernelHealth.ok">诊断记录写入失败：{{ kernelHealth.error }}</p>
      <p v-if="kernelHealth.pruned">诊断记录不完整（已清理最旧记录）</p>
      <p v-if="!kernelAttempts.length" class="more-empty">暂无内核运行记录</p>
    </section>
    <article v-for="a in kernelAttempts" :key="a.attemptId" class="settings-group log-entry">
      <h3>{{ kernelStatus(a) }}<span v-if="a.endReason && a.endReason !== 'completed'"> · {{ describeAttemptEnd(a.endReason) }}</span></h3>
      <p><time :datetime="kernelTime(a)">{{ kernelTime(a) }}</time> · {{ a.slotId }} · {{ a.steps }} 圈 · {{ a.toolCalls }} 次工具 · {{ a.saved ? '已保存' : '未保存' }}</p>
      <p v-if="a.lastPlanLabel">最后停在：{{ a.lastPlanLabel }}</p>
    </article>
    <section v-if="reasoningDiag.length" class="settings-group log-entry">
      <h3>思考诊断</h3>
      <p>最近 {{ reasoningDiag.length }} 轮的思考内容（临时诊断，查模型为什么想很久）</p>
    </section>
    <article v-for="r in reasoningDiag" :key="r.seq" class="settings-group log-entry">
      <h3>第 {{ r.seq }} 轮 · {{ r.reasoningChars }} 字 · {{ diagSeconds(r) }} 秒 · {{ r.proseProduced ? '已出正文' : '未出正文' }} · {{ r.toolCalls }} 次工具</h3>
      <p><time :datetime="r.startedAt">{{ diagTime(r) }}</time></p>
      <p v-if="r.timing">计时：{{ diagTiming(r) }}</p>
      <details>
        <summary>思考全文（{{ r.reasoningChars }} 字）</summary>
        <p class="diag-text">{{ r.reasoningText || '（本轮没有思考内容）' }}</p>
      </details>
    </article>
    <article v-for="entry in overview.entries" :key="entry.turnId" class="settings-group log-entry">
      <h3>{{ entry.status }}<span v-if="entry.wouldBlock"> · wouldBlock</span></h3>
      <p><time :datetime="entry.time">{{ entry.time }}</time> · {{ entry.turnId }}</p>
      <p v-if="versionLine(entry)">{{ versionLine(entry) }}</p>
      <ul v-if="entry.checks.length">
        <li v-for="check in entry.checks" :key="check.id">
          {{ check.name }} · {{ check.reason }}
          <span v-if="check.evidence"> · 证据：「{{ check.evidence }}」</span>
        </li>
      </ul>
    </article>
  </div>
</template>

<style scoped>
@layer components {

.log-content { display: flex; flex-direction: column; gap: 8px; }
.log-header { display: flex; justify-content: flex-end; }
.log-summary { margin: 0; color: var(--ink); font-size: var(--t-sub); }
.log-entry { margin: 0; padding: 12px; color: var(--ink); overflow-wrap: anywhere; }
.log-entry > :not(:first-child) { border-top: 0; }
.log-entry h3, .log-entry p, .log-entry ul { margin: 0; font-size: var(--t-sub); }
.log-entry p, .log-entry ul { margin-top: 6px; }
.log-entry ul { padding-inline-start: 18px; list-style: disc; }
.log-entry details { margin-top: 6px; font-size: var(--t-sub); }
.log-entry summary { cursor: pointer; color: var(--ink); }
.diag-text { white-space: pre-wrap; }

}
</style>
