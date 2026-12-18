// SAG 隔离实例端到端烟测（T0-5 / D-1）。
//
// 只用临时 SAG_DATA_DIR / 临时 KB / 随机端口，不触碰 24683-24685 验证实例与生产数据根。
// 验证：add 后新文件可检索；同路径更新可见；删除不可见；search 只返回 active 文件。

import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import net from 'node:net'
import { execFileSync } from 'node:child_process'

import { loadConfig } from '../config.mjs'
import { runSag } from '../sag-cli.mjs'
import { initializeInstance } from '../setup.mjs'

const PRODUCTION_PORTS = new Set([24683, 24684, 24685])
const SHARED_MARKER = 'SMOKE_SHARED_20261218'
const ALPHA_MARKER = 'SMOKE_ALPHA_20261218'
const BETA_MARKER = 'SMOKE_BETA_20261218'
const B_ONLY_MARKER = 'SMOKE_B_ONLY_20261218'

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function resolveSagCli() {
  if (process.env.SAG_CLI?.trim()) return process.env.SAG_CLI.trim()
  if (process.platform === 'win32' && process.env.APPDATA) {
    const candidate = path.join(
      process.env.APPDATA, 'npm', 'node_modules', '@zleap-ai', 'sag', 'bin', 'sag.cjs')
    if (fs.existsSync(candidate)) return candidate
  }
  throw new Error('未找到 SAG CLI：请通过 SAG_CLI 指向 sag/sag.cjs')
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address ? address.port : 0
      server.close(() => resolve(port))
    })
  })
}

function markdown(sourceId, marker) {
  return [
    '---',
    `doc_id: "emr.emr_content:${sourceId}"`,
    'status: "active"',
    'template_origin: "unknown"',
    '---',
    '',
    '# 入院记录',
    '',
    marker,
    '',
  ].join('\n')
}

async function waitFor(label, probe, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs
  let lastError = null
  while (Date.now() < deadline) {
    try {
      const value = await probe()
      if (value) return value
    } catch (error) {
      lastError = error
    }
    await sleep(300)
  }
  throw new Error(`等待超时：${label}${lastError ? `（${lastError.message}）` : ''}`)
}

function writeFile(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text, 'utf8')
}

function hasFile(data, fileSuffix) {
  return (data.results ?? []).some((result) => String(result.path ?? '').includes(fileSuffix))
}

function hasToken(data, token) {
  return (data.results ?? []).some((result) => String(result.content ?? '').includes(token))
}

function hasFileToken(data, fileSuffix, token) {
  return (data.results ?? []).some((result) =>
    String(result.path ?? '').includes(fileSuffix) && String(result.content ?? '').includes(token))
}

describe('SAG-Wiki 隔离实例烟测', () => {
  let ctx

  before(async () => {
    const cli = resolveSagCli()
    const port = await freePort()
    assert.ok(!PRODUCTION_PORTS.has(port), '随机端口不得与验证实例端口重合')
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sag-wiki-smoke-'))
    assert.ok(!root.replace(/\\/g, '/').toLowerCase().includes('/medkb/'), '烟测不得使用生产/验证数据根')

    const env = { ...process.env }
    delete env.SAG_PATIENT_KEY
    env.SAG_WIKI_ROOT = root
    env.SAG_PATIENT_PORT = String(port)
    const config = loadConfig(env)
    const instance = config.instances.patient

    const cliEnv = { ...process.env, SAG_CLI: cli }
    const run = (store, args) => runSag(store, args, { cli, env: cliEnv, timeout: 120_000 })

    // 路径段统一使用 ASCII（SAG 0.3.11 对非 ASCII 路径的删除事件不移除索引，见 T0-5 记录）
    const fileA = path.join(instance.kb, 'P001', '1', '2026-01-02', 'admission-record', '101.md')
    const fileB = path.join(instance.kb, 'P001', '1', '2026-01-02', 'admission-record', '201.md')
    writeFile(fileA, markdown('101', `${SHARED_MARKER} ${ALPHA_MARKER}`))
    writeFile(fileB, markdown('201', `${SHARED_MARKER} ${B_ONLY_MARKER}`))

    const init = initializeInstance({
      config,
      name: 'patient',
      env,
      runSag: run,
      allowLocalBootstrap: true,
    })
    assert.ok(init.createdKey, '本地隔离烟测应创建临时 API Key（仅保存在内存，不写共享配置）')
    assert.equal(init.keySource, 'created')

    const baseUrl = `http://127.0.0.1:${port}`
    async function search(query) {
      const response = await fetch(`${baseUrl}/v1/search`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${init.createdKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ query, mode: 'fast', limit: 20 }),
      })
      const text = await response.text()
      if (!response.ok) throw new Error(`SAG ${response.status}: ${text.slice(0, 200)}`)
      return JSON.parse(text)
    }

    ctx = {
      cli, port, root, config, instance, fileA, fileB, init, search, run,
      async cleanup() {
        // 在 api stop 前记录 API 监听进程（即本隔离实例的 sag service serve），
        // 停止 API 后该进程会继续持有 store；只按本测试的随机端口定位并结束它。
        let servicePid = ''
        if (process.platform === 'win32') {
          try {
            servicePid = execFileSync('powershell.exe', ['-NoProfile', '-Command',
              `(Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue).OwningProcess`],
            { encoding: 'utf8' }).trim()
          } catch {
            servicePid = ''
          }
        }
        try {
          run(instance.store, ['remove', instance.kb])
        } catch {
          /* 已移除/未加入时不致命 */
        }
        try {
          run(instance.store, ['api', 'stop'])
        } catch {
          /* API 未启动时不致命 */
        }
        if (process.platform === 'win32' && servicePid) {
          try {
            execFileSync('powershell.exe', ['-NoProfile', '-Command',
              `$p=Get-CimInstance Win32_Process -Filter "ProcessId=${servicePid}"; `
              + `if($p -and $p.Name -eq 'sag.exe'){ Stop-Process -Id ${servicePid} -Force }`],
            { encoding: 'utf8', stdio: 'ignore' })
          } catch {
            /* 进程已结束时不致命 */
          }
        }
        for (let attempt = 0; attempt < 6; attempt++) {
          try {
            fs.rmSync(root, { recursive: true, force: true, maxRetries: 2, retryDelay: 200 })
            break
          } catch {
            await sleep(500)
          }
        }
        if (fs.existsSync(root)) {
          throw new Error(`隔离烟测数据根清理失败（可能仍有后台进程占用）：${root}`)
        }
      },
    }
  })

  after(async () => {
    if (ctx) await ctx.cleanup()
  })

  it('add_新文件可被检索', async () => {
    await waitFor('ALPHA 命中 101.md', async () => {
      const data = await ctx.search(ALPHA_MARKER)
      return hasFileToken(data, '101.md', ALPHA_MARKER)
    })
    await waitFor('共享标记同时命中 101.md 与 201.md', async () => {
      const data = await ctx.search(SHARED_MARKER)
      return hasFileToken(data, '101.md', SHARED_MARKER) && hasFileToken(data, '201.md', SHARED_MARKER)
    })
  })

  it('update_同路径修改后旧内容不可见、新内容可见', async () => {
    writeFile(ctx.fileA, markdown('101', BETA_MARKER))

    await waitFor('BETA 命中 101.md', async () => {
      const data = await ctx.search(BETA_MARKER)
      return hasFileToken(data, '101.md', BETA_MARKER)
    })
    await waitFor('ALPHA 内容不再命中', async () => {
      const data = await ctx.search(ALPHA_MARKER)
      return !hasToken(data, ALPHA_MARKER)
    })
    await waitFor('共享标记只剩 201.md', async () => {
      const data = await ctx.search(SHARED_MARKER)
      return hasFileToken(data, '201.md', SHARED_MARKER) && !hasFileToken(data, '101.md', SHARED_MARKER)
    })
  })

  it('delete_删除后不可见', async () => {
    fs.rmSync(ctx.fileA)
    await waitFor('BETA 删除后不再命中 101.md', async () => {
      const data = await ctx.search(BETA_MARKER)
      return !hasFile(data, '101.md') && !hasToken(data, BETA_MARKER)
    })
  })

  it('search_只返回 active 文件且未触碰生产端口', async () => {
    const shared = await ctx.search(SHARED_MARKER)
    assert.ok(hasFileToken(shared, '201.md', SHARED_MARKER), 'active 的 201.md 应可检索')
    assert.ok(!hasFile(shared, '101.md'), '已删除的 101.md 不应返回')
    assert.ok(!PRODUCTION_PORTS.has(ctx.port), '烟测端口不得是 24683/24684/24685')
    assert.ok(ctx.port > 0)
    assert.ok(ctx.root.startsWith(os.tmpdir()), '烟测实例应位于系统临时目录')
    assert.ok(!ctx.root.toLowerCase().includes('medkb'), '烟测不得写入旧数据根')
  })
})
