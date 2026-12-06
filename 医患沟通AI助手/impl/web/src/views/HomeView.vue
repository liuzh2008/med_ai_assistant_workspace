<template>
  <div class="page home">
    <header class="home-head">
      <div class="brand">
        <div class="brand-mark" aria-hidden="true">听</div>
        <div>
          <h1>听懂 · 医患沟通训练</h1>
          <p class="tagline">
            补的是知识缺口与开口缺口，不教话术。选一个单元，把难说的话练一遍。
          </p>
        </div>
      </div>
      <div class="service-state small">
        <span class="dot" :class="health.ok ? 'dot--ok' : 'dot--muted'" />
        <span v-if="health.ok">服务正常 · v{{ health.version }}</span>
        <span v-else-if="health.checked">健康检查不可用（仍可尝试开始）</span>
        <span v-else>正在检查服务…</span>
        <span v-if="health.ok" class="tag-pill" :class="health.llmEnabled ? 'tag-pill--ok' : 'tag-pill--muted'">
          {{ health.llmEnabled ? 'LLM 已启用' : 'LLM 未启用（走降级话头）' }}
        </span>
      </div>
    </header>

    <div v-if="autoNote" class="card auto-note">
      <el-icon class="is-loading"><Loading /></el-icon>
      <span>{{ autoNote }}</span>
    </div>

    <div v-if="loading" class="card state-block">正在加载训练目录…</div>

    <div v-else-if="loadError" class="card state-block">
      <p>{{ loadError }}</p>
      <div class="state-actions">
        <el-button type="primary" @click="loadCatalog">重新加载</el-button>
      </div>
    </div>

    <template v-else>
      <section class="step card">
        <div class="section-title">
          <span class="step-badge">1</span>
          <span>选择单元</span>
          <span class="hint">共 {{ units.length }} 个单元</span>
        </div>
        <div class="unit-grid">
          <button
            v-for="unit in units"
            :key="unit.id"
            type="button"
            class="unit-card"
            :class="{ 'is-selected': selectedUnitId === unit.id }"
            @click="selectedUnitId = unit.id"
          >
            <div class="unit-top">
              <span class="unit-id">{{ unit.id }}</span>
              <span class="tag-pill tag-pill--primary">{{ unitModeLabel(unit) }}</span>
            </div>
            <div class="unit-title">{{ unit.title }}</div>
            <div class="unit-meta">
              <span>约 {{ unit.minutes }} 分钟</span>
              <span v-if="unit.sensitive" class="tag-pill tag-pill--warn">敏感单元</span>
            </div>
          </button>
        </div>
      </section>

      <section class="step card">
        <div class="section-title">
          <span class="step-badge">2</span>
          <span>选择画像</span>
          <span class="hint">家属的决策位置与理解力不同，练法不同</span>
        </div>
        <div class="persona-grid">
          <button
            v-for="persona in personas"
            :key="persona.id"
            type="button"
            class="persona-card"
            :class="{ 'is-selected': selectedPersonaId === persona.id }"
            @click="selectedPersonaId = persona.id"
          >
            <div class="persona-top">
              <span class="persona-name">{{ persona.name }}</span>
              <span class="tag-pill tag-pill--muted">{{ persona.id }}</span>
            </div>
            <p class="persona-line">{{ persona.oneLine }}</p>
            <div class="persona-meta">
              <span class="difficulty">
                难度
                <span
                  v-for="step in 5"
                  :key="`d-${persona.id}-${step}`"
                  class="dot-step"
                  :class="{ 'is-on': step <= (persona.difficulty || 0) }"
                />
                <span class="difficulty-num">{{ persona.difficulty || '—' }}/5</span>
              </span>
              <span v-if="persona.level" class="tag-pill tag-pill--info">{{ persona.level }}</span>
            </div>
            <div class="persona-extra small">
              <span>理解力 {{ persona.comprehension || '—' }}</span>
              <span>初始情绪 {{ persona.emotionStart ?? '—' }}/5</span>
              <span>筹码 {{ persona.chips || '无' }}</span>
            </div>
          </button>
        </div>
      </section>

      <section class="step card">
        <div class="section-title">
          <span class="step-badge">3</span>
          <span>选择提示强度</span>
          <span class="hint">考的是开口，不是背话术</span>
        </div>
        <el-radio-group v-model="hintLevel" class="hint-group">
          <el-radio-button
            v-for="level in hintLevels"
            :key="level.id"
            :value="level.id"
          >
            {{ level.label }}
          </el-radio-button>
        </el-radio-group>
      </section>

      <div class="start-bar">
        <div class="start-summary small">
          <template v-if="canStart">
            已选：{{ selectedUnit.title }} · {{ selectedPersona.name }} · {{ hintLabel }}
          </template>
          <template v-else>请完成三步选择后开始</template>
        </div>
        <el-button
          type="primary"
          size="large"
          :disabled="!canStart"
          :loading="starting"
          @click="startSession"
        >
          开始训练
        </el-button>
      </div>
    </template>

    <footer class="safety-footer">
      <span><span class="dot" />训练版零患者数据；记录只在本场有效</span>
      <span><span class="dot" />随时可以暂停或退出，不需要理由</span>
    </footer>
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import { Loading } from '@element-plus/icons-vue'
import api from '../api/client.js'
import { HINT_LEVEL_LABELS, MODE_LABELS, labelOf } from '../api/labels.js'

const router = useRouter()
const route = useRoute()

const units = ref([])
const personas = ref([])
const hintLevels = ref([])
const selectedUnitId = ref('')
const selectedPersonaId = ref('')
const hintLevel = ref('')
const loading = ref(true)
const loadError = ref('')
const starting = ref(false)
const autoNote = ref('')
const health = ref({ ok: false, checked: false, llmEnabled: false, version: '' })

const selectedUnit = computed(() => units.value.find((unit) => unit.id === selectedUnitId.value) || null)
const selectedPersona = computed(
  () => personas.value.find((persona) => persona.id === selectedPersonaId.value) || null
)
const hintLabel = computed(() => {
  const found = hintLevels.value.find((level) => level.id === hintLevel.value)
  return found ? found.label : labelOf(HINT_LEVEL_LABELS, hintLevel.value, '')
})

const canStart = computed(
  () => !!selectedUnit.value && !!selectedPersona.value && !!hintLevel.value && !starting.value
)

function unitModeLabel(unit) {
  return unit.modeLabel || labelOf(MODE_LABELS, unit.mode, '—')
}

async function loadCatalog() {
  loading.value = true
  loadError.value = ''
  try {
    const data = await api.catalog({ silent: true })
    units.value = Array.isArray(data && data.units) ? data.units : []
    personas.value = Array.isArray(data && data.personas) ? data.personas : []
    hintLevels.value = Array.isArray(data && data.hintLevels) ? data.hintLevels : []
    if (!units.value.length || !personas.value.length || !hintLevels.value.length) {
      loadError.value = '训练目录不完整：缺少单元、画像或提示强度'
    }
  } catch (err) {
    loadError.value = err && err.message ? err.message : '训练目录加载失败'
    ElMessage.error(loadError.value)
  } finally {
    loading.value = false
  }
}

async function loadHealth() {
  try {
    const data = await api.health({ silent: true })
    health.value = {
      ok: true,
      checked: true,
      version: (data && data.version) || '',
      llmEnabled: !!(data && data.llmEnabled)
    }
  } catch (err) {
    health.value = { ok: false, checked: true, llmEnabled: false, version: '' }
  }
}

/** 创建响应里的 safety/画像只在这里出现（GET 会话不含），存一份给会话页用。 */
function rememberSession(data, hintLevelId, patient) {
  const sessionId = data && data.sessionId
  if (!sessionId) throw new Error('后端未返回会话编号')
  try {
    sessionStorage.setItem(
      `med-comm-session:${sessionId}`,
      JSON.stringify({
        safety: data.safety || null,
        hintLevel: hintLevelId,
        unit: data.unit || null,
        persona: data.persona || null,
        patient: patient || data.patient || null
      })
    )
  } catch (e) {
    // 隐私模式等场景下 sessionStorage 不可用，会话页会退回仅用 GET 数据
  }
  return sessionId
}

async function startSession() {
  if (!canStart.value) return
  starting.value = true
  try {
    const data = await api.createSession(
      {
        unitId: selectedUnitId.value,
        personaId: selectedPersonaId.value,
        hintLevel: hintLevel.value
      },
      { silent: true }
    )
    const sessionId = rememberSession(data, hintLevel.value, null)
    router.push(`/session/${sessionId}`)
  } catch (err) {
    ElMessage.error(err && err.message ? err.message : '创建训练失败，请稍后重试')
  } finally {
    starting.value = false
  }
}

/** 教学系统传入的脱敏病例：只用于展示，不参与规则判定。 */
function patientFromQuery() {
  const query = route.query
  if (!query.caseId && !query.caseName) return null
  const age = Number(query.caseAge)
  return {
    caseId: query.caseId ? String(query.caseId) : null,
    name: query.caseName ? String(query.caseName) : null,
    gender: query.caseGender ? String(query.caseGender) : null,
    age: Number.isFinite(age) && query.caseAge !== undefined && query.caseAge !== '' ? age : null,
    diagnosis: query.caseDiagnosis ? String(query.caseDiagnosis) : null
  }
}

/**
 * 从 AiMedTeach 嵌入进来时（#/?auto=1&unit=...&case...）直接开一场，
 * 不再让学员在教学系统里又选一遍单元和画像。
 */
async function maybeAutoStart() {
  if (String(route.query.auto || '') !== '1') return
  const unitId = String(route.query.unit || '')
  const unit = units.value.find((item) => item.id === unitId)
  if (!unit) {
    ElMessage.error(`教学系统传入的场景不存在：${unitId || '（空）'}`)
    return
  }
  const personaId = String(route.query.persona || '') || (personas.value[0] && personas.value[0].id) || ''
  const requestedHint = String(route.query.hint || 'NOVICE')
  const hint = hintLevels.value.some((item) => item.id === requestedHint)
    ? requestedHint
    : (hintLevels.value[0] && hintLevels.value[0].id) || ''

  selectedUnitId.value = unitId
  selectedPersonaId.value = personaId
  hintLevel.value = hint
  autoNote.value = `正在按教学系统传入的病例创建训练：${unit.title}…`
  starting.value = true
  try {
    const patient = patientFromQuery()
    const data = await api.createSession(
      { unitId, personaId, hintLevel: hint, patient },
      { silent: true }
    )
    const sessionId = rememberSession(data, hint, patient)
    autoNote.value = ''
    router.replace({ path: `/session/${sessionId}`, query: { embedded: '1' } })
  } catch (err) {
    autoNote.value = ''
    ElMessage.error(err && err.message ? err.message : '按教学系统参数创建训练失败')
  } finally {
    starting.value = false
  }
}

onMounted(async () => {
  await loadCatalog()
  loadHealth()
  maybeAutoStart()
})
</script>

<style scoped>
.home {
  max-width: 1080px;
}

.home-head {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 22px;
}

.brand {
  display: flex;
  gap: 14px;
  align-items: flex-start;
}

.brand-mark {
  flex: none;
  width: 44px;
  height: 44px;
  border-radius: 12px;
  background: var(--primary);
  color: #fff;
  font-size: 22px;
  font-weight: 700;
  display: flex;
  align-items: center;
  justify-content: center;
  box-shadow: 0 6px 16px rgba(47, 107, 255, 0.25);
}

.brand h1 {
  font-size: 24px;
  line-height: 1.3;
  letter-spacing: 0.5px;
}

.tagline {
  margin-top: 4px;
  color: var(--muted);
  font-size: 13px;
}

.service-state {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  color: var(--muted);
  padding-top: 6px;
}

.dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  display: inline-block;
}

.dot--ok {
  background: var(--ok);
}

.dot--muted {
  background: #b6c0cf;
}

.step {
  padding: 18px 20px 20px;
  margin-bottom: 16px;
}

.unit-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(210px, 1fr));
  gap: 12px;
}

.unit-card,
.persona-card {
  text-align: left;
  background: #fbfcfe;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  padding: 14px;
  cursor: pointer;
  font-family: inherit;
  color: inherit;
  transition: border-color 0.12s ease, background-color 0.12s ease;
}

.unit-card:hover,
.persona-card:hover {
  border-color: #b9caff;
}

.unit-card.is-selected,
.persona-card.is-selected {
  border-color: var(--primary);
  background: var(--primary-soft);
  box-shadow: 0 0 0 1px var(--primary) inset;
}

.unit-top,
.persona-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 6px;
}

.unit-id {
  font-size: 12px;
  color: var(--muted);
  font-family: Consolas, 'Courier New', monospace;
}

.unit-title {
  font-size: 16px;
  font-weight: 600;
}

.unit-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 10px;
  font-size: 12px;
  color: var(--muted);
}

.persona-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
  gap: 12px;
}

.persona-name {
  font-size: 15px;
  font-weight: 600;
}

.persona-line {
  min-height: 40px;
  font-size: 13px;
  color: var(--muted);
  line-height: 1.6;
}

.persona-meta {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 8px;
  font-size: 12px;
}

.difficulty {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  color: var(--muted);
}

.dot-step {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #d9e0ea;
}

.dot-step.is-on {
  background: var(--primary);
}

.difficulty-num {
  margin-left: 4px;
  color: var(--text);
}

.persona-extra {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
  margin-top: 8px;
  color: var(--muted);
}

.hint-group {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.start-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 12px;
  margin-top: 6px;
  padding: 14px 18px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--card);
  box-shadow: var(--shadow-sm);
}

.start-summary {
  margin-right: auto;
  color: var(--muted);
}

@media (max-width: 640px) {
  .brand h1 {
    font-size: 20px;
  }

  .step {
    padding: 14px;
  }

  .start-bar {
    justify-content: stretch;
  }

  .start-bar :deep(.el-button) {
    width: 100%;
  }
}

.auto-note {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px 16px;
  margin-bottom: 12px;
  color: var(--el-color-primary);
}
</style>
