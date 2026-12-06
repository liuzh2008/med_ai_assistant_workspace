<template>
  <aside class="state-panel card">
    <div class="panel-head">
      <h3>本场状态</h3>
      <span class="small muted">只读</span>
    </div>

    <section class="block">
      <EmotionBar :value="emotion.value" :trend="emotion.trend" />
    </section>

    <section class="block">
      <div class="block-title">
        <span>当前舞台</span>
        <span class="tag-pill tag-pill--primary">{{ stageLabel }}</span>
      </div>
    </section>

    <section class="block">
      <div class="block-title">
        <span>沟通清单</span>
        <span class="small muted">{{ emphasizedCount }} 项强调过</span>
      </div>
      <div v-if="checklistEntries.length" class="chips">
        <span
          v-for="entry in checklistEntries"
          :key="entry.key"
          class="tag-pill"
          :class="`tag-pill--${entry.tone}`"
        >
          {{ entry.key }} · {{ entry.label }}
        </span>
      </div>
      <p v-else class="empty">本轮暂无清单状态</p>
    </section>

    <section class="block">
      <div class="block-title"><span>已承诺</span></div>
      <ul v-if="promised.length" class="plain-list">
        <li v-for="(item, index) in promised" :key="`p-${index}`">{{ item }}</li>
      </ul>
      <p v-else class="empty">暂无承诺</p>
    </section>

    <section class="block">
      <div class="block-title"><span>未回应质疑</span></div>
      <ul v-if="unanswered.length" class="plain-list">
        <li v-for="(item, index) in unanswered" :key="`u-${index}`">
          <span class="question">{{ item }}</span>
          <span v-if="askedTimes[item]" class="tag-pill tag-pill--warn">已问 {{ askedTimes[item] }} 次</span>
        </li>
      </ul>
      <p v-else class="empty">暂无未回应质疑</p>
    </section>

    <section class="block block--last">
      <div class="block-title"><span>提问次数</span></div>
      <ul v-if="askedEntries.length" class="plain-list">
        <li v-for="entry in askedEntries" :key="`a-${entry.name}`">
          <span class="question">{{ entry.name }}</span>
          <span class="count">{{ entry.count }} 次</span>
        </li>
      </ul>
      <p v-else class="empty">暂无提问记录</p>
    </section>
  </aside>
</template>

<script setup>
import { computed } from 'vue'
import EmotionBar from './EmotionBar.vue'
import {
  CHECKLIST_LABELS,
  CHECKLIST_TONES,
  STAGE_LABELS,
  labelOf
} from '../api/labels.js'

const props = defineProps({
  state: { type: Object, default: () => ({}) }
})

const emotion = computed(() => ({
  value: props.state && props.state.emotion ? props.state.emotion.value : 0,
  trend: props.state && props.state.emotion ? props.state.emotion.trend : ''
}))

const stageLabel = computed(() =>
  labelOf(STAGE_LABELS, props.state && props.state.stage, '未开始')
)

const checklistEntries = computed(() => {
  const checklist = (props.state && props.state.checklist) || {}
  return Object.entries(checklist).map(([key, value]) => ({
    key,
    value,
    label: CHECKLIST_LABELS[value] || value,
    tone: CHECKLIST_TONES[value] || 'muted'
  }))
})

const emphasizedCount = computed(
  () => checklistEntries.value.filter((entry) => entry.value === 'EMPHASIZED').length
)

const promised = computed(() =>
  Array.isArray(props.state && props.state.promised) ? props.state.promised : []
)

const unanswered = computed(() =>
  Array.isArray(props.state && props.state.unanswered) ? props.state.unanswered : []
)

const askedTimes = computed(() => (props.state && props.state.askedTimes) || {})

const askedEntries = computed(() =>
  Object.entries(askedTimes.value).map(([name, count]) => ({ name, count }))
)
</script>

<style scoped>
.state-panel {
  padding: 16px;
}

.panel-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  padding-bottom: 10px;
  border-bottom: 1px solid var(--border);
}

.panel-head h3 {
  font-size: 15px;
  font-weight: 600;
}

.block {
  padding: 12px 0;
  border-bottom: 1px solid var(--border);
}

.block:last-child,
.block--last {
  border-bottom: none;
  padding-bottom: 0;
}

.block-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;
  font-size: 13px;
  font-weight: 600;
  color: var(--text);
}

.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.plain-list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.plain-list li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 4px 0;
  font-size: 13px;
  border-bottom: 1px dashed #f0f3f8;
}

.plain-list li:last-child {
  border-bottom: none;
}

.question {
  word-break: break-word;
}

.count {
  flex: none;
  color: var(--primary);
  font-weight: 600;
  font-size: 12px;
}

.empty {
  font-size: 12px;
  color: var(--muted);
}
</style>
