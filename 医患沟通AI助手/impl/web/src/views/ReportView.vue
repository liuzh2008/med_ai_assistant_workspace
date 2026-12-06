<template>
  <div class="page report">
    <header class="report-head">
      <div>
        <el-button text class="back-btn" @click="goSession">← 返回训练</el-button>
        <h1>沟通训练报告</h1>
        <p class="muted small">
          单元 {{ unitTitle || '—' }} · 画像 {{ personaName || '—' }}
          <span v-if="levelLabel" class="tag-pill tag-pill--muted">等级 {{ levelLabel }}</span>
        </p>
      </div>
      <div class="head-actions">
        <el-button @click="goPlayback">回放</el-button>
        <el-button type="primary" :loading="copying" @click="copyMarkdown">导出 Markdown</el-button>
      </div>
    </header>

    <div v-if="loading" class="card state-block">正在生成报告…</div>

    <div v-else-if="loadError" class="card state-block">
      <p>{{ loadError }}</p>
      <div class="state-actions">
        <el-button type="primary" @click="loadReport">重新加载</el-button>
        <el-button @click="goSession">返回训练</el-button>
      </div>
    </div>

    <template v-else>
      <section class="gate card" :class="gatePass ? 'gate--pass' : 'gate--fail'">
        <div class="gate-badge">
          <span class="badge-dot" />
          <span class="badge-text">{{ gatePass ? '通过' : '未通过' }}</span>
        </div>
        <div class="gate-body">
          <div class="gate-title">
            门槛判定
            <span class="no-score">本报告只报命中，不给总分</span>
          </div>
          <ul class="door-list">
            <li v-for="(door, index) in doors" :key="`door-${index}`" :class="door.pass ? 'is-pass' : 'is-fail'">
              <svg v-if="door.pass" class="door-icon" viewBox="0 0 20 20" aria-hidden="true">
                <circle cx="10" cy="10" r="9" fill="currentColor" opacity="0.12" />
                <path d="M5.5 10.2l3 3 6-6.4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
              </svg>
              <svg v-else class="door-icon" viewBox="0 0 20 20" aria-hidden="true">
                <circle cx="10" cy="10" r="9" fill="currentColor" opacity="0.12" />
                <path d="M6.5 6.5l7 7M13.5 6.5l-7 7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
              </svg>
              <span class="door-name">{{ door.name }}</span>
              <span class="door-state">{{ door.pass ? '达成' : '未达成' }}</span>
              <span v-if="door.reason" class="door-reason">{{ door.reason }}</span>
            </li>
          </ul>
          <ul v-if="gateNotes.length" class="gate-notes small muted">
            <li v-for="(note, index) in gateNotes" :key="`gn-${index}`">{{ note }}</li>
          </ul>
        </div>
      </section>

      <div class="lines">
        <section class="card line-card">
          <div class="section-title"><span>禁令命中</span><span class="hint">说了什么不该说的</span></div>
          <el-table v-if="banned.length" :data="banned" size="small" class="ban-table">
            <el-table-column prop="seq" label="第几句" width="58" align="center" />
            <el-table-column prop="ruleId" label="规则" width="66" />
            <el-table-column prop="quote" label="原句" min-width="90" show-overflow-tooltip />
            <el-table-column label="判定" width="70">
              <template #default="scope">
                <span class="tag-pill tag-pill--warn">{{ judgmentLabel(scope.row.judgment) }}</span>
              </template>
            </el-table-column>
          </el-table>
          <p v-else class="empty-ok">本场零禁语</p>
        </section>

        <section class="card line-card">
          <div class="section-title">
            <span>覆盖清单</span>
            <span class="hint">提到 ≠ 强调过</span>
          </div>
          <div class="coverage">
            <div class="coverage-row">
              <span class="coverage-label">强调过</span>
              <div class="chips">
                <span v-for="item in coverage.emphasized" :key="`e-${item}`" class="tag-pill tag-pill--primary">{{ item }}</span>
                <span v-if="!coverage.emphasized.length" class="muted small">无</span>
              </div>
            </div>
            <div class="coverage-row">
              <span class="coverage-label">提到</span>
              <div class="chips">
                <span v-for="item in coverage.mentioned" :key="`m-${item}`" class="tag-pill tag-pill--info">{{ item }}</span>
                <span v-if="!coverage.mentioned.length" class="muted small">无</span>
              </div>
            </div>
            <div class="coverage-row">
              <span class="coverage-label">漏了</span>
              <div class="chips">
                <span v-for="item in coverage.missing" :key="`x-${item}`" class="tag-pill tag-pill--muted">{{ item }}</span>
                <span v-if="!coverage.missing.length" class="muted small">无</span>
              </div>
            </div>
            <div v-if="hasChecklist" class="coverage-rate">
              <span class="muted small">覆盖率</span>
              <el-progress
                :percentage="coveragePercent"
                :stroke-width="8"
                :color="coverageColor"
                class="coverage-progress"
              />
            </div>
            <div v-else class="muted small">本单元无沟通清单（U2 / U3 不计覆盖）</div>
          </div>
        </section>

        <section class="card line-card">
          <div class="section-title"><span>情绪轨迹</span><span class="hint">按句顺序</span></div>
          <div v-if="trajectoryPoints.length" class="trajectory-wrap">
            <svg class="trajectory" viewBox="0 0 380 190" preserveAspectRatio="xMidYMid meet" role="img" aria-label="情绪轨迹折线图">
              <line
                v-for="level in 5"
                :key="`grid-${level}`"
                x1="30"
                :y1="yFor(level)"
                x2="372"
                :y2="yFor(level)"
                class="grid-line"
              />
              <text v-for="level in 5" :key="`axis-${level}`" x="6" :y="yFor(level) + 4" class="axis-text">{{ level }}</text>
              <polyline :points="polylinePoints" class="trajectory-line" />
              <g v-for="(point, index) in trajectoryPoints" :key="`pt-${index}`">
                <circle :cx="point.x" :cy="point.y" r="4" :class="`dot dot--${point.tone}`">
                  <title>第 {{ point.seq }} 句 · {{ point.label }} · 情绪 {{ point.emotion }}/5</title>
                </circle>
                <text
                  v-if="trajectoryPoints.length <= 20"
                  :x="point.x"
                  y="158"
                  class="seq-text"
                >#{{ point.seq }}</text>
              </g>
            </svg>
          </div>
          <p v-else class="empty-hint">暂无情绪轨迹数据</p>
        </section>
      </div>

      <section class="card compare">
        <div class="section-title"><span>最后一轮对比</span><span class="hint">只比对最后一轮与当轮建议：漏了什么、多说了什么、哪句更短更好</span></div>
        <div class="compare-grid">
          <div class="compare-col">
            <h3>漏了</h3>
            <ul v-if="comparison.missing.length">
              <li v-for="(item, index) in comparison.missing" :key="`cm-${index}`">{{ item }}</li>
            </ul>
            <p v-else class="empty-hint">无（没有遗漏）</p>
          </div>
          <div class="compare-col">
            <h3>多了</h3>
            <ul v-if="comparison.extra.length">
              <li v-for="(item, index) in comparison.extra" :key="`ce-${index}`">{{ item }}</li>
            </ul>
            <p v-else class="empty-hint">无（没有多说）</p>
          </div>
          <div class="compare-col">
            <h3>更好</h3>
            <ul v-if="comparison.better.length">
              <li v-for="(item, index) in comparison.better" :key="`cb-${index}`">{{ item }}</li>
            </ul>
            <p v-else class="empty-hint">无（没有更好不硬凑）</p>
          </div>
        </div>
      </section>

      <section class="card hardness">
        <div class="section-title"><span>生硬度</span><span class="hint">越接近口语越好</span></div>
        <el-progress
          :percentage="hardnessPercent"
          :stroke-width="12"
          :color="hardnessColor"
          :format="hardnessFormat"
        />
        <ul v-if="hardness.reasons.length" class="hardness-reasons">
          <li v-for="(reason, index) in hardness.reasons" :key="`hr-${index}`">{{ reason }}</li>
        </ul>
        <p v-else class="empty-hint">无明显生硬原因</p>
      </section>

      <section v-if="markers.length" class="card markers">
        <div class="section-title"><span>理解标记</span></div>
        <div class="chips">
          <span v-for="marker in markers" :key="`mk-${marker}`" class="tag-pill tag-pill--info">{{ marker }}</span>
        </div>
      </section>
    </template>

    <!-- 剪贴板不可用时的回退 -->
    <el-dialog v-model="fallbackVisible" title="手动复制 Markdown" width="640px">
      <p class="small muted">当前浏览器不允许自动写入剪贴板，请在下方全选复制。</p>
      <el-input
        ref="fallbackRef"
        v-model="markdownText"
        type="textarea"
        :rows="12"
        readonly
        @focus="selectAll"
      />
      <template #footer>
        <el-button type="primary" @click="fallbackVisible = false">关闭</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { computed, nextTick, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import api from '../api/client.js'
import { JUDGMENT_LABELS, LEVEL_LABELS, labelOf } from '../api/labels.js'

const props = defineProps({
  id: { type: String, required: true }
})

const router = useRouter()
const report = ref(null)
const cached = ref(null)
const metaSession = ref(null)
const loading = ref(true)
const loadError = ref('')
const copying = ref(false)
const fallbackVisible = ref(false)
const fallbackRef = ref(null)

const sessionId = computed(() => props.id)
const unitTitle = computed(() => {
  if (report.value && report.value.unit && report.value.unit.title) return report.value.unit.title
  if (metaSession.value && metaSession.value.unit) return metaSession.value.unit.title
  return cached.value && cached.value.unit ? cached.value.unit.title : ''
})
const personaName = computed(() => {
  if (report.value && report.value.persona && report.value.persona.name) return report.value.persona.name
  if (metaSession.value && metaSession.value.persona) return metaSession.value.persona.name
  return cached.value && cached.value.persona ? cached.value.persona.name : ''
})
const levelLabel = computed(() => labelOf(LEVEL_LABELS, report.value && report.value.level, ''))
const gate = computed(() => (report.value && report.value.gate) || {})
const gatePass = computed(() => !!gate.value.pass)
const gateNotes = computed(() => (Array.isArray(gate.value.notes) ? gate.value.notes : []))
const failedDoors = computed(() => (Array.isArray(gate.value.failedDoors) ? gate.value.failedDoors : []))
const doors = computed(() => {
  const list = Array.isArray(gate.value.doors) ? gate.value.doors : []
  return list.map((door, index) => {
    const reason =
      failedDoors.value.find((entry) => {
        const text = String(entry)
        const name = String(door)
        return text === name || text.startsWith(name) || text.includes(name)
      }) || ''
    return { name: door, index, pass: !reason, reason }
  })
})

const banned = computed(() => (report.value && Array.isArray(report.value.banned) ? report.value.banned : []))
const coverage = computed(() => {
  const raw = (report.value && report.value.coverage) || {}
  return {
    mentioned: Array.isArray(raw.mentioned) ? raw.mentioned : [],
    emphasized: Array.isArray(raw.emphasized) ? raw.emphasized : [],
    missing: Array.isArray(raw.missing) ? raw.missing : [],
    rate: typeof raw.rate === 'number' ? raw.rate : null
  }
})
const hasChecklist = computed(() =>
  coverage.value.mentioned.length + coverage.value.emphasized.length + coverage.value.missing.length > 0
)
const coveragePercent = computed(() => {
  if (coverage.value.rate === null) return 0
  return Math.max(0, Math.min(100, Math.round(coverage.value.rate * 100)))
})
const coverageColor = computed(() => {
  if (coveragePercent.value >= 80) return '#16a34a'
  if (coveragePercent.value >= 50) return '#d97706'
  return '#dc2626'
})

const trajectory = computed(() =>
  report.value && Array.isArray(report.value.trajectory) ? report.value.trajectory : []
)
const trajectoryPoints = computed(() => {
  const list = trajectory.value
  const width = 342
  const startX = 30
  const step = list.length > 1 ? width / (list.length - 1) : 0
  return list.map((item, index) => {
    const emotion = Number(item.emotionAfter)
    const value = Number.isFinite(emotion) ? Math.min(5, Math.max(1, emotion)) : 3
    return {
      seq: item.seq,
      label: (item.label || '').slice(0, 6),
      emotion: value,
      x: list.length === 1 ? startX + width / 2 : startX + step * index,
      y: yFor(value),
      tone: value >= 4 ? 'danger' : value === 3 ? 'warn' : 'ok'
    }
  })
})
const polylinePoints = computed(() =>
  trajectoryPoints.value.map((point) => `${point.x.toFixed(1)},${point.y.toFixed(1)}`).join(' ')
)
const comparison = computed(() => {
  const raw = (report.value && report.value.comparison) || {}
  return {
    missing: Array.isArray(raw.missing) ? raw.missing : [],
    extra: Array.isArray(raw.extra) ? raw.extra : [],
    better: Array.isArray(raw.better) ? raw.better : []
  }
})
const hardness = computed(() => {
  const raw = (report.value && report.value.hardness) || {}
  return {
    score: typeof raw.score === 'number' ? raw.score : 0,
    reasons: Array.isArray(raw.reasons) ? raw.reasons : []
  }
})
const hardnessPercent = computed(() => Math.max(0, Math.min(100, Math.round(hardness.value.score * 100))))
const hardnessColor = computed(() => {
  if (hardnessPercent.value <= 33) return '#16a34a'
  if (hardnessPercent.value <= 66) return '#d97706'
  return '#dc2626'
})
const markers = computed(() =>
  report.value && Array.isArray(report.value.markers) ? report.value.markers : []
)
const markdownText = computed(() => (report.value && report.value.markdown) || '')

function yFor(level) {
  return 18 + (5 - level) * 28
}

function hardnessFormat(percentage) {
  return `生硬度 ${percentage}%`
}

function judgmentLabel(value) {
  return labelOf(JUDGMENT_LABELS, value, '—')
}

function readCache() {
  try {
    const raw = sessionStorage.getItem(`med-comm-session:${sessionId.value}`)
    return raw ? JSON.parse(raw) : null
  } catch (err) {
    return null
  }
}

async function loadReport() {
  loading.value = true
  loadError.value = ''
  cached.value = readCache()
  try {
    report.value = await api.getReport(sessionId.value, { silent: true })
    // 报告契约不含 unit/persona，直接打开报告页时向会话接口补一次元信息
    if (!report.value.unit || !report.value.persona) {
      try {
        metaSession.value = await api.getSession(sessionId.value, { silent: true })
      } catch (metaErr) {
        metaSession.value = null
      }
    }
  } catch (err) {
    loadError.value = err && err.message ? err.message : '报告加载失败'
    ElMessage.error(loadError.value)
  } finally {
    loading.value = false
  }
}

async function copyMarkdown() {
  if (!markdownText.value) {
    ElMessage.warning('后端未返回 Markdown 内容')
    return
  }
  copying.value = true
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(markdownText.value)
      ElMessage.success('Markdown 已复制到剪贴板')
    } else {
      fallbackVisible.value = true
    }
  } catch (err) {
    fallbackVisible.value = true
  } finally {
    copying.value = false
  }
}

async function selectAll() {
  await nextTick()
  const textarea = fallbackRef.value && fallbackRef.value.textarea
  if (textarea && typeof textarea.select === 'function') textarea.select()
}

function goSession() {
  router.push(`/session/${sessionId.value}`)
}

function goPlayback() {
  router.push(`/playback/${sessionId.value}`)
}

onMounted(loadReport)
</script>

<style scoped>
.report {
  max-width: 1120px;
}

.report-head {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 18px;
}

.back-btn {
  padding-left: 0;
}

.report-head h1 {
  font-size: 22px;
  line-height: 1.4;
}

.report-head h1 + p {
  margin-top: 2px;
}

.head-actions {
  display: flex;
  gap: 8px;
}

.gate {
  display: flex;
  gap: 22px;
  padding: 20px;
  border-left: 4px solid var(--danger);
}

.gate--pass {
  border-left-color: var(--ok);
}

.gate-badge {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 120px;
  min-height: 96px;
  border-radius: var(--radius);
  background: var(--danger-soft);
  color: var(--danger);
}

.gate--pass .gate-badge {
  background: var(--ok-soft);
  color: var(--ok);
}

.badge-dot {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: currentColor;
  margin-bottom: 6px;
}

.badge-text {
  font-size: 30px;
  font-weight: 700;
  letter-spacing: 2px;
  line-height: 1.2;
}

.gate-body {
  flex: 1;
  min-width: 0;
}

.gate-title {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  font-size: 16px;
  font-weight: 600;
  margin-bottom: 10px;
}

.no-score {
  font-size: 12px;
  font-weight: 400;
  color: var(--muted);
  border: 1px dashed var(--border);
  border-radius: 999px;
  padding: 1px 10px;
}

.door-list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.door-list li {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 5px 0;
  border-bottom: 1px dashed var(--border);
  font-size: 14px;
}

.door-list li:last-child {
  border-bottom: none;
}

.door-icon {
  width: 18px;
  height: 18px;
  flex: none;
}

.is-pass .door-icon {
  color: var(--ok);
}

.is-fail .door-icon {
  color: var(--danger);
}

.door-name {
  font-weight: 500;
}

.is-fail .door-name {
  color: var(--danger);
}

.door-state {
  font-size: 12px;
  color: var(--muted);
}

.door-reason {
  width: 100%;
  padding-left: 26px;
  font-size: 12px;
  color: var(--muted);
}

.gate-notes {
  margin: 10px 0 0;
  padding-left: 18px;
}

.lines {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 16px;
  margin-top: 16px;
}

.line-card {
  padding: 16px;
  min-width: 0;
}

.empty-ok {
  padding: 10px 0;
  color: var(--ok);
  font-size: 14px;
}

.empty-hint {
  padding: 8px 0;
  color: var(--muted);
  font-size: 13px;
}

.coverage-row {
  display: flex;
  gap: 10px;
  padding: 6px 0;
  border-bottom: 1px dashed var(--border);
}

.coverage-label {
  flex: none;
  width: 48px;
  font-size: 12px;
  color: var(--muted);
  padding-top: 2px;
}

.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.coverage-rate {
  display: flex;
  align-items: center;
  gap: 10px;
  padding-top: 12px;
}

.coverage-progress {
  flex: 1;
}

.trajectory-wrap {
  width: 100%;
  overflow: hidden;
}

.trajectory {
  width: 100%;
  height: auto;
  display: block;
}

.grid-line {
  stroke: #e8edf5;
  stroke-width: 1;
}

.axis-text {
  font-size: 11px;
  fill: #8b98ab;
}

.trajectory-line {
  fill: none;
  stroke: var(--primary);
  stroke-width: 2;
  stroke-linejoin: round;
  stroke-linecap: round;
}

.dot--danger {
  fill: var(--danger);
}
.dot--warn {
  fill: var(--warn);
}
.dot--ok {
  fill: var(--ok);
}

.seq-text {
  font-size: 11px;
  fill: #8b98ab;
  text-anchor: middle;
}

.ban-table {
  width: 100%;
}

.compare {
  margin-top: 16px;
  padding: 16px;
}

.compare-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 14px;
}

.compare-col {
  background: #fbfcfe;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  padding: 12px;
}

.compare-col h3 {
  font-size: 13px;
  margin-bottom: 6px;
}

.compare-col ul {
  margin: 0;
  padding-left: 18px;
  font-size: 13px;
  line-height: 1.8;
}

.compare-col li {
  word-break: break-word;
}

.hardness {
  margin-top: 16px;
  padding: 16px;
}

.hardness-reasons {
  margin: 10px 0 0;
  padding-left: 18px;
  font-size: 13px;
  color: var(--muted);
}

.hardness-reasons li {
  margin-bottom: 4px;
}

.markers {
  margin-top: 16px;
  padding: 16px;
}

@media (max-width: 900px) {
  .lines {
    grid-template-columns: minmax(0, 1fr);
  }

  .compare-grid {
    grid-template-columns: minmax(0, 1fr);
  }

  .gate {
    flex-direction: column;
    gap: 12px;
  }

  .gate-badge {
    width: 100%;
    min-height: 72px;
    flex-direction: row;
    gap: 10px;
  }

  .badge-dot {
    margin-bottom: 0;
  }

  .badge-text {
    font-size: 24px;
  }
}
</style>
