<template>
  <div class="bubble-row" :class="isDoctor ? 'is-doctor' : 'is-family'">
    <div class="avatar" :class="isDoctor ? 'avatar--doctor' : 'avatar--family'">
      {{ isDoctor ? '医' : '家' }}
    </div>
    <div class="bubble-body">
      <div class="bubble-meta">
        <span class="who">{{ who }}</span>
        <span v-if="message.seq !== undefined" class="seq">#{{ message.seq }}</span>
        <span
          v-if="isDoctor && judgmentLabel"
          class="tag-pill"
          :class="`tag-pill--${judgmentTone}`"
        >
          {{ judgmentLabel }}
        </span>
        <span
          v-for="marker in markers"
          :key="`m-${marker}`"
          class="tag-pill tag-pill--info"
        >
          标记 · {{ marker }}
        </span>
        <span v-if="message.emotionAfter !== undefined && message.emotionAfter !== null" class="emotion-mini">
          情绪 {{ message.emotionAfter }}/5
        </span>
      </div>

      <div class="bubble-text" :class="isDoctor ? 'bubble-text--doctor' : 'bubble-text--family'">
        {{ message.text }}
      </div>

      <div v-if="warnings.length" class="bubble-warnings">
        <span
          v-for="warning in warnings"
          :key="`w-${warning}`"
          class="tag-pill tag-pill--warn"
        >
          错配 · {{ warning }}
        </span>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed } from 'vue'
import { JUDGMENT_LABELS, JUDGMENT_TONES, speakerLabel } from '../api/labels.js'

const props = defineProps({
  message: { type: Object, required: true },
  personaName: { type: String, default: '' }
})

const isDoctor = computed(() => props.message.speaker === 'DOCTOR')
const who = computed(() => speakerLabel(props.message.speaker, props.personaName))
const judgmentLabel = computed(() => JUDGMENT_LABELS[props.message.judgment] || '')
const judgmentTone = computed(() => JUDGMENT_TONES[props.message.judgment] || 'muted')
const markers = computed(() =>
  Array.isArray(props.message.markers) ? props.message.markers.filter(Boolean) : []
)
const warnings = computed(() =>
  Array.isArray(props.message.warnings) ? props.message.warnings.filter(Boolean) : []
)
</script>

<style scoped>
.bubble-row {
  display: flex;
  gap: 10px;
  margin-bottom: 18px;
  align-items: flex-start;
}

.bubble-row.is-doctor {
  flex-direction: row-reverse;
}

.avatar {
  flex: none;
  width: 34px;
  height: 34px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 13px;
  font-weight: 600;
  color: #fff;
}

.avatar--doctor {
  background: var(--primary);
}

.avatar--family {
  background: #8a99ad;
}

.bubble-body {
  max-width: min(76%, 640px);
  min-width: 0;
}

.bubble-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-bottom: 5px;
  font-size: 12px;
  color: var(--muted);
}

.is-doctor .bubble-meta {
  justify-content: flex-end;
}

.who {
  color: var(--text);
  font-weight: 600;
}

.seq {
  color: var(--muted);
}

.emotion-mini {
  color: var(--muted);
}

.bubble-text {
  padding: 10px 13px;
  border-radius: 10px;
  font-size: 14px;
  line-height: 1.7;
  white-space: pre-wrap;
  word-break: break-word;
}

.bubble-text--family {
  background: #fff;
  border: 1px solid var(--border);
  border-top-left-radius: 2px;
  box-shadow: var(--shadow-sm);
}

.bubble-text--doctor {
  background: var(--primary-soft);
  border: 1px solid #cfdbff;
  border-top-right-radius: 2px;
  color: #16346b;
}

.bubble-warnings {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 6px;
}

.is-doctor .bubble-warnings {
  justify-content: flex-end;
}

@media (max-width: 560px) {
  .bubble-body {
    max-width: 84%;
  }
}
</style>
