<template>
  <div class="emotion-bar">
    <div class="emotion-head">
      <span class="emotion-label">情绪</span>
      <span class="emotion-value" :class="valueTone">{{ displayValue }}<span class="emotion-total">/5</span></span>
      <span v-if="trendInfo" class="trend" :class="trendTone">
        {{ trendInfo.arrow }} {{ trendInfo.label }}
      </span>
    </div>
    <div class="segments" role="img" :aria-label="`情绪 ${displayValue} 分，共 5 分`">
      <span
        v-for="step in 5"
        :key="step"
        class="segment"
        :class="step <= displayValue ? `filled ${valueTone}` : ''"
      />
    </div>
    <div class="scale">
      <span>平稳</span>
      <span>激动</span>
    </div>
  </div>
</template>

<script setup>
import { computed } from 'vue'
import { TREND_LABELS } from '../api/labels.js'

const props = defineProps({
  value: { type: Number, default: 0 },
  trend: { type: String, default: '' }
})

const displayValue = computed(() => {
  const n = Number(props.value)
  if (!Number.isFinite(n)) return 0
  return Math.min(5, Math.max(0, Math.round(n)))
})

const valueTone = computed(() => {
  if (displayValue.value >= 4) return 'tone-danger'
  if (displayValue.value === 3) return 'tone-warn'
  return 'tone-ok'
})

const trendInfo = computed(() => TREND_LABELS[props.trend] || null)

const trendTone = computed(() => {
  if (props.trend === 'UP') return 'tone-danger'
  if (props.trend === 'DOWN') return 'tone-ok'
  return 'tone-muted'
})
</script>

<style scoped>
.emotion-bar {
  width: 100%;
}

.emotion-head {
  display: flex;
  align-items: baseline;
  gap: 8px;
  margin-bottom: 8px;
}

.emotion-label {
  font-size: 13px;
  color: var(--muted);
}

.emotion-value {
  font-size: 20px;
  font-weight: 700;
  line-height: 1;
}

.emotion-total {
  font-size: 12px;
  font-weight: 400;
  color: var(--muted);
  margin-left: 2px;
}

.trend {
  margin-left: auto;
  font-size: 12px;
  font-weight: 600;
}

.segments {
  display: grid;
  grid-template-columns: repeat(5, 1fr);
  gap: 4px;
}

.segment {
  height: 8px;
  border-radius: 4px;
  background: var(--muted-soft);
  transition: background-color 0.15s ease;
}

.segment.filled.tone-danger {
  background: var(--danger);
}
.segment.filled.tone-warn {
  background: var(--warn);
}
.segment.filled.tone-ok {
  background: var(--ok);
}

.scale {
  display: flex;
  justify-content: space-between;
  margin-top: 4px;
  font-size: 11px;
  color: var(--muted);
}
</style>
