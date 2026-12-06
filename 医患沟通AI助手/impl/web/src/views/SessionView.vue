<template>
  <div class="page page--wide session">
    <header class="session-head card">
      <div class="head-main">
        <el-button text class="back-btn" @click="goHome">← 首页</el-button>
        <div class="head-title">
          <h1>{{ unit ? unit.title : '训练对话' }}</h1>
          <div class="head-meta small">
            <span v-if="unit" class="tag-pill tag-pill--primary">{{ unitModeLabel }}</span>
            <span v-if="persona">{{ persona.name }}<span v-if="persona.oneLine" class="muted"> · {{ persona.oneLine }}</span></span>
            <span v-if="hintLevelLabel" class="tag-pill tag-pill--muted">提示 {{ hintLevelLabel }}</span>
            <span class="muted">会话 {{ sessionId }}</span>
          </div>
          <p v-if="patient" class="muted small patient-line">
            病例：{{ patient.name || '（未命名）' }}
            <template v-if="patient.gender"> / {{ patient.gender }}</template>
            <template v-if="patient.age"> / {{ patient.age }} 岁</template>
            <template v-if="patient.diagnosis"> · {{ patient.diagnosis }}</template>
          </p>
          <p v-else-if="unit && unit.entry" class="muted small patient-line">场景：{{ unit.entry }}</p>
        </div>
      </div>
      <div class="head-actions">
        <el-button @click="goReport">报告</el-button>
        <el-button @click="goPlayback">回放</el-button>
        <el-button type="danger" plain @click="confirmExit">退出训练</el-button>
      </div>
    </header>

    <div v-if="loading" class="card state-block">正在载入本场训练…</div>

    <div v-else-if="loadError" class="card state-block">
      <p>{{ loadError }}</p>
      <div class="state-actions">
        <el-button type="primary" @click="loadSession">重新加载</el-button>
        <el-button @click="goHome">返回首页</el-button>
      </div>
    </div>

    <div v-else class="session-layout">
      <main class="main-col">
        <section class="conversation card">
          <div ref="conversationRef" class="conversation-scroll" @scroll="onScroll">
            <p v-if="!transcript.length" class="state-block">等待开场…</p>
            <ChatBubble
              v-for="message in transcript"
              :key="`msg-${message.seq}-${message.speaker}`"
              :message="message"
              :persona-name="personaName"
            />
            <div ref="bottomRef" class="scroll-anchor" />
          </div>
          <el-button
            v-if="!atBottom"
            class="jump-bottom"
            size="small"
            round
            @click="scrollToBottom(true)"
          >
            回到最新 ↓
          </el-button>
        </section>

        <section class="composer card">
          <el-input
            v-model="input"
            type="textarea"
            :rows="3"
            resize="vertical"
            maxlength="500"
            show-word-limit
            placeholder="作为医生，写下你要说的话（Ctrl+Enter 发送）"
            :disabled="sending"
            @keydown="onKeydown"
          />
          <div class="composer-actions">
            <div class="composer-tips small muted">
              <span v-if="lastJudgment" class="tag-pill" :class="`tag-pill--${lastJudgmentTone}`">
                上一轮判定 · {{ lastJudgmentLabel }}
              </span>
              <span>不追求话术，先把该说的说清楚</span>
            </div>
            <div class="composer-buttons">
              <el-button :disabled="sending" @click="sendSilent">沉默 8 秒</el-button>
              <el-button type="primary" :loading="sending" :disabled="sending" @click="sendText">
                发送
              </el-button>
            </div>
          </div>
        </section>

        <section v-if="notesRecent.length" class="notes card">
          <el-collapse v-model="notesOpen">
            <el-collapse-item name="notes">
              <template #title>
                <span class="notes-title">过程备注 <span class="muted small">（最近 {{ notesRecent.length }} 条）</span></span>
              </template>
              <ul class="notes-list">
                <li v-for="(note, index) in notesRecent" :key="`note-${index}`">
                  <span class="note-turn">第 {{ note.turn }} 轮</span>
                  <span class="note-text">{{ note.text }}</span>
                </li>
              </ul>
            </el-collapse-item>
          </el-collapse>
        </section>
      </main>

      <aside class="side-col">
        <StatePanel :state="state" />
        <SuggestionList v-if="suggestions" :suggestions="suggestions" />
        <div v-else-if="!hasTurned" class="suggestion-placeholder card">
          <h3>本轮建议</h3>
          <p class="small muted">发送第一轮后，这里会出现可用的说法、来源与风险。</p>
        </div>
      </aside>
    </div>

    <!-- 敏感单元事前提示 -->
    <el-dialog
      v-model="sensitiveVisible"
      title="开始前，先了解一下这个单元"
      width="560px"
      :close-on-click-modal="false"
      :close-on-press-escape="false"
      :show-close="false"
    >
      <div class="sensitive-body">
        <p class="sensitive-lead">本单元可能出现较强情绪与冲突场景，训练只用于练习沟通，不涉及真实患者。</p>
        <ul v-if="safetyPrompts.length" class="sensitive-list">
          <li v-for="(prompt, index) in safetyPrompts" :key="`sp-${index}`">{{ prompt }}</li>
        </ul>
        <p v-else class="small muted">本单元未提供额外事前提示。</p>
        <p v-if="safetyExit" class="sensitive-exit small"><span class="muted">退出说明：</span>{{ safetyExit }}</p>
      </div>
      <template #footer>
        <el-button @click="exitFromDialog">退出</el-button>
        <el-button type="primary" @click="sensitiveVisible = false">我了解，开始</el-button>
      </template>
    </el-dialog>

    <!-- 退出后的后续关照 -->
    <el-dialog
      v-model="aftercareVisible"
      title="训练已结束"
      width="520px"
      :close-on-click-modal="false"
      @closed="leaveToHome"
    >
      <p class="aftercare-text">{{ aftercareText || '随时可以回来继续练。' }}</p>
      <template #footer>
        <el-button type="primary" @click="leaveToHome">回到首页</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { computed, nextTick, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import api from '../api/client.js'
import ChatBubble from '../components/ChatBubble.vue'
import StatePanel from '../components/StatePanel.vue'
import SuggestionList from '../components/SuggestionList.vue'
import {
  HINT_LEVEL_LABELS,
  JUDGMENT_LABELS,
  JUDGMENT_TONES,
  MODE_LABELS,
  labelOf
} from '../api/labels.js'

const props = defineProps({
  id: { type: String, required: true }
})

const router = useRouter()
const sessionId = computed(() => props.id)

const unit = ref(null)
const patient = ref(null)
const persona = ref(null)
const state = ref({})
const transcript = ref([])
const suggestions = ref(null)
const hasTurned = ref(false)
const notes = ref([])
const notesOpen = ref([])
const safety = ref(null)
const hintLevelId = ref('')

const loading = ref(true)
const loadError = ref('')
const input = ref('')
const sending = ref(false)
const sensitiveVisible = ref(false)
const aftercareVisible = ref(false)
const aftercareText = ref('')
const atBottom = ref(true)

const conversationRef = ref(null)
const bottomRef = ref(null)

const personaName = computed(() => (persona.value ? persona.value.name : ''))
const unitModeLabel = computed(() =>
  unit.value ? unit.value.modeLabel || labelOf(MODE_LABELS, unit.value.mode, '—') : ''
)
const hintLevelLabel = computed(() =>
  hintLevelId.value ? labelOf(HINT_LEVEL_LABELS, hintLevelId.value, hintLevelId.value) : ''
)
const safetyPrompts = computed(() =>
  safety.value && Array.isArray(safety.value.prompts) ? safety.value.prompts : []
)
const safetyExit = computed(() => (safety.value ? safety.value.exitInstruction || '' : ''))

const notesRecent = computed(() => notes.value.slice(-3))

const lastTurn = computed(() => {
  for (let i = transcript.value.length - 1; i >= 0; i -= 1) {
    if (transcript.value[i].speaker === 'DOCTOR') return transcript.value[i]
  }
  return null
})
const lastJudgment = computed(() => (lastTurn.value ? lastTurn.value.judgment : ''))
const lastJudgmentLabel = computed(() => labelOf(JUDGMENT_LABELS, lastJudgment.value, ''))
const lastJudgmentTone = computed(() => JUDGMENT_TONES[lastJudgment.value] || 'muted')

function readCache() {
  try {
    const raw = sessionStorage.getItem(`med-comm-session:${sessionId.value}`)
    return raw ? JSON.parse(raw) : null
  } catch (err) {
    return null
  }
}

function maxSeq() {
  return transcript.value.reduce((max, item) => Math.max(max, item.seq || 0), 0)
}

function mergeTranscript(incoming) {
  if (!Array.isArray(incoming) || !incoming.length) return
  const merged = new Map(transcript.value.map((item) => [item.seq, item]))
  for (const item of incoming) {
    if (item && item.seq !== undefined) merged.set(item.seq, item)
  }
  transcript.value = [...merged.values()].sort((a, b) => (a.seq || 0) - (b.seq || 0))
}

async function loadSession() {
  loading.value = true
  loadError.value = ''
  const cached = readCache()
  if (cached) {
    safety.value = cached.safety || null
    hintLevelId.value = cached.hintLevel || ''
    unit.value = cached.unit || null
    persona.value = cached.persona || null
    patient.value = cached.patient || null
  }
  try {
    const data = await api.getSession(sessionId.value, { silent: true })
    unit.value = data.unit || unit.value
    persona.value = data.persona || persona.value
    patient.value = data.patient || patient.value
    state.value = data.state || {}
    transcript.value = Array.isArray(data.transcript) ? data.transcript : []
    await nextTick()
    scrollToBottom(false)
    if (safety.value && safety.value.sensitive) {
      sensitiveVisible.value = true
    }
  } catch (err) {
    loadError.value = err && err.message ? err.message : '训练载入失败'
    ElMessage.error(loadError.value)
    if (cached) {
      loadError.value = `${loadError.value}（本地有本场创建信息，但对话与状态需要后端恢复）`
    }
  } finally {
    loading.value = false
  }
}

async function sendTurn({ text, silentSeconds }) {
  if (sending.value) return
  sending.value = true
  const beforeMax = maxSeq()
  try {
    const res = await api.sendTurn(
      sessionId.value,
      { text, silentSeconds },
      { silent: true }
    )
    if (res.state) state.value = res.state
    mergeTranscript(res.transcript)
    const newMax = maxSeq()

    // 后端若只回增量（未把本轮医生/家属句放进 transcript），前端补气泡，避免“发了没反应”
    if (!res.transcript || !res.transcript.length) {
      if (text && !transcript.value.some((item) => item.speaker === 'DOCTOR' && item.seq > beforeMax)) {
        transcript.value.push({
          seq: newMax + 1,
          speaker: 'DOCTOR',
          text,
          judgment: res.judgment ? res.judgment.type : null,
          markers: Array.isArray(res.markers) ? res.markers : [],
          warnings: Array.isArray(res.warnings) ? res.warnings : []
        })
      }
      if (res.reaction && !transcript.value.some((item) => item.text === res.reaction.text)) {
        transcript.value.push({
          seq: maxSeq() + 1,
          speaker: res.reaction.speaker || 'PATIENT',
          text: res.reaction.text,
          judgment: null,
          emotionAfter: res.reaction.emotion,
          markers: [],
          warnings: []
        })
      }
      transcript.value.sort((a, b) => (a.seq || 0) - (b.seq || 0))
    }

    suggestions.value = res.suggestions || null
    hasTurned.value = true

    if (Array.isArray(res.notes) && res.notes.length) {
      const turn = Math.ceil(transcript.value.filter((item) => item.speaker === 'DOCTOR').length)
      notes.value.push(...res.notes.map((note) => ({ turn, text: note })))
    }

    input.value = ''
    await nextTick()
    scrollToBottom(true)
  } catch (err) {
    // 输入内容保留，方便用户重试
    ElMessage.error(err && err.message ? err.message : '发送失败，请重试')
  } finally {
    sending.value = false
  }
}

function sendText() {
  const text = input.value.trim()
  if (!text) {
    ElMessage.warning('先写下要对家属说的话')
    return
  }
  sendTurn({ text, silentSeconds: 0 })
}

function sendSilent() {
  sendTurn({ text: '', silentSeconds: 8 })
}

function onKeydown(event) {
  if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
    event.preventDefault()
    if (!sending.value) sendText()
  }
}

function scrollToBottom(behavior) {
  const el = conversationRef.value
  if (!el) return
  el.scrollTo({ top: el.scrollHeight, behavior: behavior ? 'smooth' : 'auto' })
  atBottom.value = true
}

function onScroll() {
  const el = conversationRef.value
  if (!el) return
  atBottom.value = el.scrollHeight - el.scrollTop - el.clientHeight < 48
}

function goHome() {
  router.push('/')
}

function goReport() {
  router.push(`/report/${sessionId.value}`)
}

function goPlayback() {
  router.push(`/playback/${sessionId.value}`)
}

async function confirmExit() {
  try {
    await ElMessageBox.confirm(
      '退出后不能继续对话，但本场记录仍可查看报告与回放。确定退出？',
      '退出训练',
      { confirmButtonText: '退出训练', cancelButtonText: '继续练习', type: 'warning' }
    )
  } catch (err) {
    return
  }
  await exitTraining('不想继续')
}

async function exitFromDialog() {
  await exitTraining('开场前退出（敏感单元）')
}

async function exitTraining(reason) {
  try {
    const res = await api.exitSession(sessionId.value, reason, { silent: true })
    aftercareText.value = (res && res.aftercare) || '已退出本场训练。'
  } catch (err) {
    ElMessage.error(err && err.message ? err.message : '退出请求失败，请重试')
    aftercareText.value = '已退出本场训练（后端未返回后续关照信息）。'
  }
  sensitiveVisible.value = false
  aftercareVisible.value = true
}

function leaveToHome() {
  try {
    sessionStorage.removeItem(`med-comm-session:${sessionId.value}`)
  } catch (err) {
    // 忽略存储不可用
  }
  aftercareVisible.value = false
  router.push('/')
}

onMounted(loadSession)
</script>

<style scoped>
.session {
  padding-top: 16px;
}

.session-head {
  position: sticky;
  top: 0;
  z-index: 10;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 12px 18px;
  margin-bottom: 16px;
}

.head-main {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.back-btn {
  flex: none;
  padding-left: 0;
}

.head-title {
  min-width: 0;
}

.head-title h1 {
  font-size: 18px;
  line-height: 1.35;
}

.head-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 10px;
  margin-top: 3px;
  color: var(--muted);
}

.head-actions {
  display: flex;
  gap: 8px;
}

.session-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 340px;
  gap: 16px;
  align-items: start;
}

.main-col {
  min-width: 0;
}

.conversation {
  position: relative;
  padding: 18px 18px 8px;
}

.conversation-scroll {
  max-height: 58vh;
  min-height: 320px;
  overflow-y: auto;
  padding-right: 4px;
}

.scroll-anchor {
  height: 1px;
}

.jump-bottom {
  position: absolute;
  right: 18px;
  bottom: 12px;
  box-shadow: var(--shadow-sm);
}

.composer {
  margin-top: 14px;
  padding: 14px;
}

.composer-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-top: 10px;
}

.composer-tips {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.composer-buttons {
  display: flex;
  gap: 8px;
  margin-left: auto;
}

.notes {
  margin-top: 14px;
  padding: 4px 14px;
}

.notes-title {
  font-size: 13px;
  font-weight: 600;
}

.notes-list {
  margin: 0;
  padding: 0 0 8px;
  list-style: none;
}

.notes-list li {
  display: flex;
  gap: 10px;
  padding: 5px 0;
  font-size: 12px;
  color: var(--muted);
  border-bottom: 1px dashed var(--border);
}

.notes-list li:last-child {
  border-bottom: none;
}

.note-turn {
  flex: none;
  color: var(--primary);
}

.note-text {
  word-break: break-word;
}

.side-col {
  min-width: 0;
}

.suggestion-placeholder {
  margin-top: 14px;
  padding: 16px;
}

.suggestion-placeholder h3 {
  font-size: 15px;
  margin-bottom: 6px;
}

.sensitive-body {
  font-size: 14px;
}

.sensitive-lead {
  margin-bottom: 10px;
  line-height: 1.7;
}

.sensitive-list {
  margin: 0 0 10px;
  padding-left: 20px;
  color: var(--text);
}

.sensitive-list li {
  margin-bottom: 4px;
  line-height: 1.7;
}

.sensitive-exit {
  padding: 8px 10px;
  background: var(--primary-soft);
  border-radius: 8px;
}

.aftercare-text {
  line-height: 1.8;
  white-space: pre-wrap;
}

@media (max-width: 980px) {
  .session-layout {
    grid-template-columns: minmax(0, 1fr);
  }

  .conversation-scroll {
    max-height: none;
  }

  .side-col {
    display: flex;
    flex-direction: column;
    gap: 0;
  }
}

@media (max-width: 560px) {
  .session-head {
    padding: 10px 12px;
  }

  .head-actions {
    width: 100%;
  }

  .head-actions :deep(.el-button) {
    flex: 1;
    margin-left: 0;
  }

  .composer-buttons {
    width: 100%;
  }

  .composer-buttons :deep(.el-button) {
    flex: 1;
    margin-left: 0;
  }
}

.patient-line {
  margin: 6px 0 0;
}
</style>
