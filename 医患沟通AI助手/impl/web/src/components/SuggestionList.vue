<template>
  <div class="suggestion-list card">
    <div class="sug-head">
      <h3>本轮建议</h3>
      <span v-if="items.length" class="count">{{ items.length }} 条</span>
    </div>

    <ul v-if="items.length" class="sug-list">
      <li v-for="(item, index) in items" :key="`sug-${index}`" class="sug-item">
        <p class="sug-text">{{ item.text }}</p>
        <div class="sug-meta">
          <span class="tag-pill tag-pill--muted">{{ sourceTypeLabel(item.source) }}</span>
          <span v-if="item.source && item.source.id" class="source-id">{{ item.source.id }}</span>
          <span v-if="item.source && item.source.level" class="tag-pill tag-pill--primary">
            等级 {{ item.source.level }}
          </span>
          <span v-if="item.risk" class="risk" :class="`tone-${riskTone(item.risk)}`">
            风险 · {{ riskLabel(item.risk) }}
          </span>
        </div>
      </li>
    </ul>

    <p v-if="showEmpty" class="empty">本轮无建议</p>

    <div v-if="showDowngrade" class="downgrade">
      <div class="downgrade-title">降级话头（{{ downgradeKind }}）</div>
      <p class="downgrade-text">{{ downgrade.text }}</p>
    </div>

    <details v-if="rejected.length" class="rejected">
      <summary>已过滤 {{ rejected.length }} 条素材外引用</summary>
      <ul>
        <li v-for="(reason, index) in rejected" :key="`r-${index}`">{{ reason }}</li>
      </ul>
    </details>
  </div>
</template>

<script setup>
import { computed } from 'vue'
import {
  RISK_LABELS,
  RISK_TONES,
  SOURCE_TYPE_LABELS,
  labelOf
} from '../api/labels.js'

const props = defineProps({
  suggestions: { type: Object, default: null }
})

const items = computed(() => {
  const value = props.suggestions && props.suggestions.items
  return Array.isArray(value) ? value : []
})

const downgrade = computed(() => {
  const value = props.suggestions && props.suggestions.downgrade
  return value && typeof value === 'object' ? value : null
})

const downgradeKind = computed(() => (downgrade.value ? downgrade.value.kind : ''))
const showDowngrade = computed(
  () =>
    !!downgrade.value &&
    downgradeKind.value !== '无' &&
    !!String(downgrade.value.text || '').trim()
)

const showEmpty = computed(() => items.value.length === 0 && !showDowngrade.value)

const rejected = computed(() => {
  const value = props.suggestions && props.suggestions.rejected
  return Array.isArray(value) ? value : []
})

function sourceTypeLabel(source) {
  if (!source || !source.type) return '来源未知'
  return labelOf(SOURCE_TYPE_LABELS, source.type, source.type)
}

function riskTone(risk) {
  return RISK_TONES[risk] || 'muted'
}

function riskLabel(risk) {
  return labelOf(RISK_LABELS, risk, String(risk))
}
</script>

<style scoped>
.suggestion-list {
  margin-top: 14px;
  padding: 16px;
}

.sug-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  padding-bottom: 10px;
  border-bottom: 1px solid var(--border);
}

.sug-head h3 {
  font-size: 15px;
  font-weight: 600;
}

.count {
  font-size: 12px;
  color: var(--muted);
}

.sug-list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.sug-item {
  padding: 12px 0;
  border-bottom: 1px dashed var(--border);
}

.sug-item:last-child {
  border-bottom: none;
  padding-bottom: 4px;
}

.sug-text {
  font-size: 14px;
  line-height: 1.7;
  word-break: break-word;
}

.sug-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-top: 7px;
  font-size: 12px;
}

.source-id {
  color: var(--muted);
  font-family: Consolas, 'Courier New', monospace;
}

.risk {
  font-size: 12px;
  font-weight: 600;
}

.empty {
  padding-top: 12px;
  font-size: 13px;
  color: var(--muted);
}

.downgrade {
  margin-top: 12px;
  padding: 10px 12px;
  border-radius: 8px;
  background: var(--warn-soft);
  border: 1px solid #f6dbab;
}

.downgrade-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--warn);
  margin-bottom: 4px;
}

.downgrade-text {
  font-size: 14px;
  line-height: 1.7;
  color: #6b4a10;
  word-break: break-word;
}

.rejected {
  margin-top: 12px;
  font-size: 12px;
  color: var(--muted);
}

.rejected summary {
  cursor: pointer;
  color: var(--muted);
}

.rejected ul {
  margin: 6px 0 0;
  padding-left: 18px;
}

.rejected li {
  word-break: break-word;
}
</style>
