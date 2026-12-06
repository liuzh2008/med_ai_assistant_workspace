<template>
  <div class="page page--wide playback">
    <header class="playback-head">
      <div class="head-main">
        <el-button text class="back-btn" @click="goSession">← 返回训练</el-button>
        <div>
          <h1>回放</h1>
          <p class="small muted">
            按句定位，核对每一轮说了什么
            <span v-if="personaName">· {{ personaName }}</span>
          </p>
        </div>
      </div>
      <div class="head-actions">
        <el-button @click="goReport">报告</el-button>
      </div>
    </header>

    <div v-if="loading" class="card state-block">正在载入回放…</div>

    <div v-else-if="loadError" class="card state-block">
      <p>{{ loadError }}</p>
      <div class="state-actions">
        <el-button type="primary" @click="loadPlayback">重新加载</el-button>
        <el-button @click="goSession">返回训练</el-button>
      </div>
    </div>

    <div v-else class="playback-layout">
      <aside class="sentence-panel card">
        <div class="filter-bar">
          <el-radio-group v-model="filter" size="small">
            <el-radio-button value="ALL">全部</el-radio-button>
            <el-radio-button value="DOCTOR">医生</el-radio-button>
            <el-radio-button value="PATIENT">家属</el-radio-button>
          </el-radio-group>
          <span class="small muted">{{ filteredSegments.length }} 句</span>
        </div>
        <ul v-if="filteredSegments.length" class="sentence-list">
          <li
            v-for="segment in filteredSegments"
            :key="segmentKey(segment)"
            class="sentence-item"
            :class="{ 'is-active': segmentKey(segment) === activeKey }"
            @click="selectSegment(segment)"
          >
            <div class="sentence-meta">
              <span class="seq">#{{ segment.seq }}</span>
              <span class="speaker" :class="isDoctor(segment) ? 'speaker--doctor' : 'speaker--family'">
                {{ speakerOf(segment) }}
              </span>
              <span class="muted small">第 {{ (segment.sentenceIndex || 0) + 1 }} 句</span>
            </div>
            <p class="sentence-text">{{ segment.text }}</p>
          </li>
        </ul>
        <p v-else class="state-block">该筛选下没有句子</p>
      </aside>

      <section class="detail-panel card">
        <template v-if="activeSegment">
          <div class="detail-head">
            <div class="detail-title">
              <span class="seq">#{{ activeSegment.seq }}</span>
              <span class="speaker" :class="isDoctor(activeSegment) ? 'speaker--doctor' : 'speaker--family'">
                {{ speakerOf(activeSegment) }}
              </span>
              <span
                v-if="activeTurn && activeTurn.judgment"
                class="tag-pill"
                :class="`tag-pill--${judgmentTone(activeTurn.judgment)}`"
              >
                {{ judgmentLabel(activeTurn.judgment) }}
              </span>
              <span v-if="activeTurn && activeTurn.emotionAfter" class="muted small">
                情绪 {{ activeTurn.emotionAfter }}/5
              </span>
            </div>
            <div class="detail-nav">
              <el-button size="small" :disabled="!prevSegment" @click="selectSegment(prevSegment)">上一句</el-button>
              <el-button size="small" :disabled="!nextSegment" @click="selectSegment(nextSegment)">下一句</el-button>
            </div>
          </div>

          <div class="turn-block">
            <h3 class="turn-title">当前轮全文</h3>
            <p class="turn-text">
              <template v-for="(part, index) in turnParts" :key="`part-${index}`">
                <mark v-if="part.hit" class="turn-hit">{{ part.text }}</mark>
                <span v-else>{{ part.text }}</span>
              </template>
            </p>
          </div>

          <div v-if="activeTurn && activeTurn.markers && activeTurn.markers.length" class="detail-row">
            <span class="detail-label">标记</span>
            <span v-for="marker in activeTurn.markers" :key="`mk-${marker}`" class="tag-pill tag-pill--info">{{ marker }}</span>
          </div>

          <div v-if="activeTurn && activeTurn.warnings && activeTurn.warnings.length" class="detail-row">
            <span class="detail-label">错配</span>
            <span v-for="warning in activeTurn.warnings" :key="`wn-${warning}`" class="tag-pill tag-pill--warn">{{ warning }}</span>
          </div>

          <div class="turn-sentences">
            <h3 class="turn-title">本轮分句</h3>
            <ul>
              <li
                v-for="segment in activeTurnSegments"
                :key="`ts-${segmentKey(segment)}`"
                :class="{ 'is-active': segmentKey(segment) === activeKey }"
                @click="selectSegment(segment)"
              >
                <span class="idx">{{ (segment.sentenceIndex || 0) + 1 }}</span>
                <span class="text">{{ segment.text }}</span>
              </li>
            </ul>
          </div>
        </template>
        <p v-else class="state-block">点击左侧任意一句查看该轮全文与判定</p>
      </section>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import api from '../api/client.js'
import {
  JUDGMENT_LABELS,
  JUDGMENT_TONES,
  labelOf,
  speakerLabel
} from '../api/labels.js'

const props = defineProps({
  id: { type: String, required: true }
})

const router = useRouter()
const segments = ref([])
const transcript = ref([])
const persona = ref(null)
const filter = ref('ALL')
const activeKey = ref('')
const loading = ref(true)
const loadError = ref('')

const sessionId = computed(() => props.id)
const personaName = computed(() => (persona.value ? persona.value.name : ''))

const sortedSegments = computed(() =>
  [...segments.value].sort(
    (a, b) => (a.seq || 0) - (b.seq || 0) || (a.sentenceIndex || 0) - (b.sentenceIndex || 0)
  )
)

const filteredSegments = computed(() => {
  if (filter.value === 'ALL') return sortedSegments.value
  return sortedSegments.value.filter((segment) =>
    filter.value === 'DOCTOR' ? segment.speaker === 'DOCTOR' : segment.speaker !== 'DOCTOR'
  )
})

const activeSegment = computed(
  () => sortedSegments.value.find((segment) => segmentKey(segment) === activeKey.value) || null
)

const activeTurnSegments = computed(() =>
  activeSegment.value
    ? sortedSegments.value.filter((segment) => segment.seq === activeSegment.value.seq)
    : []
)

const activeTurn = computed(() => {
  if (!activeSegment.value) return null
  return (
    transcript.value.find((item) => item.seq === activeSegment.value.seq) ||
    transcript.value.find(
      (item) => item.speaker === activeSegment.value.speaker && item.text === activeSegment.value.text
    ) ||
    null
  )
})

const turnParts = computed(() => {
  if (!activeSegment.value) return []
  const fullText = activeTurnSegments.value.map((segment) => segment.text).join('')
  const hitText = activeSegment.value.text || ''
  if (!hitText) return [{ text: fullText, hit: false }]
  const position = fullText.indexOf(hitText)
  if (position < 0) return [{ text: fullText, hit: false }]
  const before = fullText.slice(0, position)
  const after = fullText.slice(position + hitText.length)
  return [
    { text: before, hit: false },
    { text: hitText, hit: true },
    { text: after, hit: false }
  ].filter((part) => part.text)
})

const segmentIndex = computed(() => filteredSegments.value.findIndex((s) => segmentKey(s) === activeKey.value))
const prevSegment = computed(() =>
  segmentIndex.value > 0 ? filteredSegments.value[segmentIndex.value - 1] : null
)
const nextSegment = computed(() => {
  if (segmentIndex.value < 0) return null
  return filteredSegments.value[segmentIndex.value + 1] || null
})

function segmentKey(segment) {
  if (!segment) return ''
  return `${segment.seq}:${segment.sentenceIndex}`
}

function isDoctor(segment) {
  return segment && segment.speaker === 'DOCTOR'
}

function speakerOf(segment) {
  if (!segment) return '—'
  return speakerLabel(segment.speaker, personaName.value)
}

function judgmentLabel(value) {
  return labelOf(JUDGMENT_LABELS, value, '—')
}

function judgmentTone(value) {
  return JUDGMENT_TONES[value] || 'muted'
}

function selectSegment(segment) {
  if (!segment) return
  activeKey.value = segmentKey(segment)
}

async function loadPlayback() {
  loading.value = true
  loadError.value = ''
  try {
    const [playback, session] = await Promise.all([
      api.getPlayback(sessionId.value, { silent: true }),
      api.getSession(sessionId.value, { silent: true })
    ])
    segments.value = Array.isArray(playback && playback.segments) ? playback.segments : []
    transcript.value = Array.isArray(session && session.transcript) ? session.transcript : []
    persona.value = (session && session.persona) || null
    if (!segments.value.length) {
      loadError.value = ''
    }
    if (segments.value.length) {
      selectSegment(sortedSegments.value[0])
    }
  } catch (err) {
    loadError.value = err && err.message ? err.message : '回放加载失败'
    ElMessage.error(loadError.value)
  } finally {
    loading.value = false
  }
}

function goSession() {
  router.push(`/session/${sessionId.value}`)
}

function goReport() {
  router.push(`/report/${sessionId.value}`)
}

onMounted(loadPlayback)
</script>

<style scoped>
.playback {
  padding-top: 16px;
}

.playback-head {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 16px;
}

.head-main {
  display: flex;
  align-items: center;
  gap: 8px;
}

.back-btn {
  padding-left: 0;
}

.playback-head h1 {
  font-size: 22px;
  line-height: 1.3;
}

.playback-layout {
  display: grid;
  grid-template-columns: 400px minmax(0, 1fr);
  gap: 16px;
  align-items: start;
}

.sentence-panel {
  padding: 12px;
  min-width: 0;
}

.filter-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-bottom: 10px;
  border-bottom: 1px solid var(--border);
}

.sentence-list {
  margin: 0;
  padding: 0;
  list-style: none;
  max-height: 66vh;
  overflow-y: auto;
}

.sentence-item {
  padding: 10px 8px;
  border-bottom: 1px dashed var(--border);
  cursor: pointer;
  border-radius: 6px;
}

.sentence-item:hover {
  background: #f7f9fd;
}

.sentence-item.is-active {
  background: var(--primary-soft);
  box-shadow: inset 3px 0 0 var(--primary);
}

.sentence-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: var(--muted);
}

.seq {
  font-family: Consolas, 'Courier New', monospace;
  color: var(--muted);
}

.speaker {
  font-weight: 600;
  font-size: 12px;
}

.speaker--doctor {
  color: var(--primary);
}

.speaker--family {
  color: #7a8699;
}

.sentence-text {
  margin-top: 4px;
  font-size: 13px;
  line-height: 1.65;
  word-break: break-word;
}

.detail-panel {
  padding: 18px;
  min-height: 360px;
  min-width: 0;
}

.detail-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--border);
}

.detail-title {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  font-size: 15px;
  font-weight: 600;
}

.detail-nav {
  display: flex;
  gap: 8px;
}

.turn-block {
  margin-top: 16px;
}

.turn-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--muted);
  margin-bottom: 6px;
}

.turn-text {
  font-size: 16px;
  line-height: 1.9;
  padding: 14px 16px;
  background: #fbfcfe;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  word-break: break-word;
}

.turn-hit {
  background: #ffe9a8;
  color: #6b4a00;
  padding: 0 2px;
  border-radius: 3px;
}

.detail-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-top: 12px;
  font-size: 12px;
}

.detail-label {
  color: var(--muted);
  margin-right: 2px;
}

.turn-sentences {
  margin-top: 16px;
}

.turn-sentences ul {
  margin: 0;
  padding: 0;
  list-style: none;
}

.turn-sentences li {
  display: flex;
  gap: 10px;
  padding: 7px 8px;
  border-radius: 6px;
  cursor: pointer;
  font-size: 14px;
  border-bottom: 1px dashed var(--border);
}

.turn-sentences li.is-active {
  background: var(--primary-soft);
}

.turn-sentences .idx {
  flex: none;
  width: 20px;
  color: var(--muted);
  font-size: 12px;
  text-align: right;
}

.turn-sentences .text {
  word-break: break-word;
}

@media (max-width: 900px) {
  .playback-layout {
    grid-template-columns: minmax(0, 1fr);
  }

  .sentence-list {
    max-height: 42vh;
  }

  .detail-panel {
    min-height: 0;
  }
}
</style>
