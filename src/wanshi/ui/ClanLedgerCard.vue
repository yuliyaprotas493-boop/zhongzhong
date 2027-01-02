<script setup lang="ts">
import { computed, ref } from 'vue'
import type { GameState } from '../types'
import { defaultCurrencyFor, ledgerCurrencyNames, readLedgerAccount } from '../core/ledger'
import {
  convertXianxiaCurrency,
  presetForIdentity,
  type PowerNode,
  type XianxiaUnit,
} from '../core/xianxiaEconomy'

const props = defineProps<{ state: GameState }>()

const power = computed(() => props.state.powerMap ?? presetForIdentity(props.state.identityDraw).power)

const balances = computed(() => {
  const entries = props.state.ledger?.entries ?? []
  const fallback = defaultCurrencyFor(props.state)
  const names = ledgerCurrencyNames(props.state)
  const allNames = [...new Set([...names, ...entries.map(e => e.currency).filter(Boolean)])]
  return allNames
    .map(name => {
      const acc = readLedgerAccount(entries, name, fallback)
      return { name, balance: acc.balance, debt: acc.debt }
    })
    .filter(row => row.balance !== undefined || row.debt > 0)
})

const aboveNodes = computed(() => power.value.nodes.filter(n => n.authority === 'above'))
const midNodes = computed(() => power.value.nodes.filter(n => n.authority === 'restricted' || n.authority === 'self'))
const directNodes = computed(() => power.value.nodes.filter(n => n.authority === 'direct'))

function authorityLabel(a: PowerNode['authority']) {
  if (a === 'above') return '掌印'
  if (a === 'self') return '当前'
  if (a === 'direct') return '可直调'
  return '须请示'
}

const unitOptions: { key: XianxiaUnit; label: string }[] = [
  { key: 'upper', label: '上品灵石' },
  { key: 'mid', label: '中品灵石' },
  { key: 'lower', label: '下品灵石' },
  { key: 'silver', label: '碎银（两）' },
  { key: 'copper', label: '铜钱' },
]

const inputAmount = ref('1')
const inputUnit = ref<XianxiaUnit>('lower')

const converted = computed(() => {
  const num = Number(inputAmount.value)
  return convertXianxiaCurrency(Number.isFinite(num) && num >= 0 ? num : 0, inputUnit.value)
})

function fmt(n: number) {
  if (n === 0) return '0'
  if (Number.isInteger(n)) return n.toLocaleString('en-US')
  if (n < 0.001) return n.toFixed(6).replace(/0+$/, '')
  return n.toFixed(4).replace(/\.?0+$/, '')
}
</script>

<template>
  <section class="clan-card" aria-label="宗族权力与账房汇率">
    <header class="clan-head">
      <h3 class="clan-title">{{ power.orgLabel }}</h3>
      <span v-if="power.allowance" class="clan-pill">{{ power.allowance }}</span>
    </header>

    <div class="clan-block">
      <div class="clan-label">权力与下放</div>
      <div class="power-tree">
        <div v-if="aboveNodes.length" class="power-tier">
          <div v-for="node in aboveNodes" :key="node.id" class="power-node is-above">
            <span class="node-name">{{ node.label }}</span>
            <span class="node-role">{{ node.role }}</span>
            <span class="node-tag">{{ authorityLabel(node.authority) }}</span>
          </div>
        </div>

        <div v-if="midNodes.length" class="power-link-row" aria-hidden="true">
          <span class="power-stem is-dashed" />
        </div>

        <div v-if="midNodes.length" class="power-tier">
          <div
            v-for="node in midNodes"
            :key="node.id"
            class="power-node"
            :class="node.authority === 'self' ? 'is-self' : 'is-restricted'"
          >
            <span class="node-name">{{ node.label }}</span>
            <span class="node-role">{{ node.role }}</span>
            <span class="node-tag">{{ authorityLabel(node.authority) }}</span>
          </div>
        </div>

        <div v-if="directNodes.length" class="power-link-row" aria-hidden="true">
          <span class="power-stem is-solid" />
        </div>

        <div v-if="directNodes.length" class="power-tier">
          <div v-for="node in directNodes" :key="node.id" class="power-node is-direct">
            <span class="node-name">{{ node.label }}</span>
            <span class="node-role">{{ node.role }}</span>
            <span class="node-tag">{{ authorityLabel(node.authority) }}</span>
          </div>
        </div>
      </div>

      <dl class="scope-list">
        <div>
          <dt>可直调</dt>
          <dd>{{ power.directScope }}</dd>
        </div>
        <div>
          <dt>受限</dt>
          <dd>{{ power.restrictedScope }}</dd>
        </div>
      </dl>
    </div>

    <div class="clan-block">
      <div class="clan-label">随身家当</div>
      <div v-if="balances.length" class="balance-row">
        <div v-for="row in balances" :key="row.name" class="balance-chip">
          <span class="balance-name">{{ row.name }}</span>
          <strong class="balance-val">{{ row.balance ?? '—' }}</strong>
          <span v-if="row.debt > 0" class="balance-debt">欠 {{ row.debt }}</span>
        </div>
      </div>
      <p v-else class="clan-empty">账上暂无已记入的收支</p>
    </div>

    <div class="clan-block">
      <div class="clan-label">汇率换算</div>
      <div class="conv-controls">
        <input
          v-model="inputAmount"
          type="number"
          min="0"
          step="any"
          inputmode="decimal"
          class="conv-input"
          aria-label="输入换算数量"
        />
        <select v-model="inputUnit" class="conv-select" aria-label="选择币种">
          <option v-for="u in unitOptions" :key="u.key" :value="u.key">{{ u.label }}</option>
        </select>
      </div>
      <div class="conv-grid">
        <div v-for="u in unitOptions" :key="u.key" class="conv-cell" :class="{ 'is-active': u.key === inputUnit }">
          <span>{{ u.label }}</span>
          <strong>{{ fmt(converted[u.key]) }}</strong>
        </div>
      </div>
      <p class="clan-note">灵石硬汇率 1上 = 100中 = 10000下；凡俗碎银为参考折算（1下品 ≈ 10两碎银）。</p>
    </div>
  </section>
</template>

<style scoped>
.clan-card {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 16px;
  border-radius: 16px;
  background: var(--bg-surface, #fffefb);
  border: 1px solid rgba(36, 33, 28, 0.1);
  color: var(--text-primary, #24211c);
  font-size: 13px;
  line-height: 1.5;
}
.clan-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.clan-title {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  letter-spacing: 0.01em;
}
.clan-pill {
  padding: 3px 10px;
  border-radius: 999px;
  background: rgba(36, 33, 28, 0.05);
  color: var(--text-secondary, #5f594f);
  font-size: 12px;
}
.clan-block {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-top: 12px;
  border-top: 1px solid rgba(36, 33, 28, 0.08);
}
.clan-label {
  font-size: 11px;
  font-weight: 600;
  color: var(--text-secondary, #6e675d);
  letter-spacing: 0.06em;
}
.power-tree {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
}
.power-tier {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
  width: 100%;
}
.power-link-row {
  display: flex;
  justify-content: center;
  height: 14px;
}
.power-stem {
  width: 0;
  height: 100%;
  border-left: 1px solid rgba(36, 33, 28, 0.25);
}
.power-stem.is-dashed {
  border-left-style: dashed;
}
.power-node {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  min-width: 92px;
  padding: 8px 10px;
  border-radius: 12px;
  border: 1px solid rgba(36, 33, 28, 0.12);
  background: #faf8f3;
}
.power-node.is-self {
  border-color: #24211c;
  background: #fffefb;
}
.power-node.is-restricted {
  border-style: dashed;
  background: rgba(36, 33, 28, 0.02);
}
.node-name {
  font-size: 12px;
  font-weight: 600;
}
.node-role {
  font-size: 11px;
  color: var(--text-secondary, #6e675d);
}
.node-tag {
  margin-top: 2px;
  padding: 1px 7px;
  border-radius: 999px;
  font-size: 10px;
  background: rgba(36, 33, 28, 0.06);
  color: var(--text-secondary, #5f594f);
}
.power-node.is-self .node-tag {
  background: #24211c;
  color: #fffefb;
}
.scope-list {
  display: grid;
  gap: 6px;
  margin: 4px 0 0;
}
.scope-list > div {
  display: flex;
  gap: 8px;
  font-size: 12px;
}
.scope-list dt {
  flex-shrink: 0;
  width: 42px;
  color: var(--text-secondary, #6e675d);
  font-weight: 500;
}
.scope-list dd {
  margin: 0;
  color: var(--text-primary, #24211c);
}
.balance-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.balance-chip {
  display: inline-flex;
  align-items: baseline;
  gap: 6px;
  padding: 6px 12px;
  border-radius: 999px;
  background: rgba(36, 33, 28, 0.05);
}
.balance-name {
  font-size: 12px;
  color: var(--text-secondary, #5f594f);
}
.balance-val {
  font-size: 14px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.balance-debt {
  font-size: 11px;
  color: #8a4b2b;
}
.clan-empty,
.clan-note {
  margin: 0;
  font-size: 11px;
  color: var(--text-secondary, #6e675d);
}
.conv-controls {
  display: flex;
  gap: 8px;
}
.conv-input,
.conv-select {
  height: 34px;
  padding: 0 10px;
  border-radius: 10px;
  border: 1px solid rgba(36, 33, 28, 0.14);
  background: #fffefb;
  color: inherit;
  font-size: 13px;
}
.conv-input {
  flex: 1;
  min-width: 0;
  font-variant-numeric: tabular-nums;
}
.conv-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(84px, 1fr));
  gap: 6px;
}
.conv-cell {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 6px 8px;
  border-radius: 10px;
  background: #faf8f3;
  font-size: 11px;
  color: var(--text-secondary, #6e675d);
}
.conv-cell.is-active {
  background: rgba(36, 33, 28, 0.08);
  color: var(--text-primary, #24211c);
}
.conv-cell strong {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-primary, #24211c);
  font-variant-numeric: tabular-nums;
}
</style>
