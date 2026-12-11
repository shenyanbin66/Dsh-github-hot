import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import {
  DATA_DIR, defaultSettings, ensureDirs, getIssue, listIssues, loadSettings, patchSettings,
  saveIssue, saveIssueIfAbsent, saveSettings, nextSeq, dataPaths,
} from './store.js'
import { collectCandidates, describeInstalledPlugins, readInstalledSkillCatalog, readInstalledSkills } from './sources.js'
import {
  buildFallbackIssue, buildMessages, collectStream, mergeModelOutput, parseModelOutput, resolveModels,
} from './curate.js'

export const name = 'dsh-github-hot'
export const inject = ['webServer', 'llm']

const API_PREFIX = '/github-hot/api'
const PACKAGE = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const MAX_BODY_BYTES = 64 * 1024
const TICK_MS = 60_000

// 全局运行状态：同一时刻只允许一期在生成；installing 单独记，避免安装时把 running 清掉
let running = null
let installing = null

// ── HTTP 小工具 ─────────────────────────────────────────────────────────────
function writeJson(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(body))
}

function ok(res, value) {
  writeJson(res, 200, { ok: true, value })
}

function fail(res, status, code, message) {
  writeJson(res, status, { ok: false, error: { code, message } })
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        reject(new Error('请求体过大'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8')
      if (!text.trim()) return resolve({})
      try {
        resolve(JSON.parse(text))
      } catch {
        reject(new Error('请求体不是合法 JSON'))
      }
    })
    req.on('error', reject)
  })
}

function isTrustedRequest(req) {
  const host = String(req.headers.host || '')
  const hostname = host.replace(/:\d+$/, '')
  const loopback = hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '::1' || hostname === '[::1]'
  if (!loopback) return false
  if (String(req.headers['sec-fetch-site'] || '') === 'cross-site') return false
  const origin = String(req.headers.origin || '')
  if (origin) {
    try {
      if (new URL(origin).hostname !== hostname) return false
    } catch {
      return false
    }
  }
  return true
}

// ── 时间 ────────────────────────────────────────────────────────────────────
function nextRunAt(settings, from = new Date()) {
  if (!settings.enabled) return null
  const [hours, minutes] = settings.time.split(':').map(Number)
  const date = new Date(from)
  date.setHours(hours, minutes, 0, 0)
  const delta = (settings.weekday - date.getDay() + 7) % 7
  date.setDate(date.getDate() + delta)
  if (date.getTime() <= from.getTime()) date.setDate(date.getDate() + 7)
  return date.toISOString()
}

function isDue(settings, now = new Date()) {
  if (!settings.enabled) return false
  const last = settings.lastRunAt ? new Date(settings.lastRunAt) : new Date(0)
  const next = nextRunAt(settings, last)
  return Boolean(next) && Date.parse(next) <= now.getTime()
}

function issueLabel(date, seq) {
  const pad = (n) => String(n).padStart(2, '0')
  return `第 ${seq} 期 · ${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

// ── 历史去重 ────────────────────────────────────────────────────────────────
function historicalKeys() {
  const keys = new Set()
  const issues = listIssues().slice(0, 8) // 最近 8 期不重复推
  for (const issue of issues) {
    for (const item of [...(issue.items || []), ...(issue.goalItems || []), ...(issue.trendingItems || [])]) {
      if (item.key) keys.add(item.key)
    }
  }
  return keys
}

// ── 已装插件 ────────────────────────────────────────────────────────────────
async function readInstalledPlugins(ctx) {
  const names = new Set()
  try {
    const manager = ctx.get('pluginManager')
    const bundles = await manager.listBundles()
    for (const bundle of bundles || []) {
      if (bundle.installed !== false && bundle.name) names.add(String(bundle.name).toLowerCase())
    }
  } catch {
    // 插件管理器不可用时退回读 profile 清单
  }
  try {
    const profileDir = process.env.DSH_PROFILE_DIR
      || path.join(process.env.DSH_HOME || path.join(process.env.USERPROFILE || '', '.dsh'), 'profiles', 'desktop')
    const manifest = JSON.parse(fs.readFileSync(path.join(profileDir, 'package.json'), 'utf8'))
    for (const dep of Object.keys(manifest.dependencies || {})) names.add(dep.toLowerCase())
    for (const bundle of manifest.dsh?.profile?.bundles || []) names.add(String(bundle).toLowerCase())
  } catch {
    // 忽略：拿不到清单就只靠插件管理器
  }
  return names
}

// 模型原文留一份：解析失败时用来判断是格式问题、截断还是模型跑偏
function saveModelDebug(text, tag) {
  try {
    const dir = path.join(DATA_DIR, 'debug')
    fs.mkdirSync(dir, { recursive: true })
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    fs.writeFileSync(path.join(dir, `${tag}-${stamp}.txt`), String(text || ''), 'utf8')
  } catch {
    // 调试文件写不了不影响主流程
  }
}

// ── 生成一期 ────────────────────────────────────────────────────────────────
async function runUpdate(ctx, reason) {
  if (running) return { started: false, message: '正在更新中' }
  const startedAt = new Date()
  running = { startedAt: startedAt.toISOString(), phase: 'fetch', reason }
  const settings = loadSettings()
  try {
    const installedPlugins = await readInstalledPlugins(ctx)
    const installedSkills = readInstalledSkills()
    // 把「已装能力」的名称+描述交给模型判重，而不是靠硬编码名字列表
    const inventory = {
      plugins: describeInstalledPlugins([...installedPlugins]),
      skills: readInstalledSkillCatalog(),
    }
    running.phase = 'fetch'
    const goals = settings.goals || []
    const { candidates, goalCandidates, trending, sources } = await collectCandidates({
      installedPlugins,
      installedSkills,
      alreadyPicked: historicalKeys(),
      goals,
      inventory,
    })
    if (!candidates.length) throw new Error('本周没有抓到可用候选，稍后重试或检查网络')

    running.phase = 'curate'
    const models = await resolveModels(ctx.llm, settings)
    let result = null
    let usage = null
    let usedModel = null
    const failures = []
    let lastText = ''
    let truncated = false
    // opencode-go 的路由要求请求携带 x-opencode-session；固定串即可，顺带复用它的 prompt 缓存
    for (const model of models) {
      try {
        const built = buildMessages(candidates, goals, goalCandidates, inventory, trending)
        const streamed = await collectStream(ctx.llm, { ...model, sessionId: 'dsh-github-hot' }, built.messages, built.system)
        lastText = streamed.text
        const parsed = parseModelOutput(streamed.text)
        if (!parsed) {
          saveModelDebug(streamed.text, 'parse')
          failures.push(`${model.name}：没有解析出 JSON（输出被截断或格式不对）`)
          continue
        }
        const merged = mergeModelOutput(
          parsed,
          new Map([...candidates, ...goalCandidates].map((candidate) => [candidate.key, candidate])),
          new Map((trending || []).map((candidate) => [candidate.key, candidate])),
        )
        if (merged) {
          result = merged
          usage = streamed.usage || null
          usedModel = model
          truncated = Boolean(streamed.truncated)
          break
        }
        saveModelDebug(streamed.text, 'merge')
        failures.push(`${model.name}：输出 ${parsed.items.length} 行，没有一条 key 对得上候选`)
      } catch (error) {
        failures.push(`${model.name}：${String(error.message || error).slice(0, 120)}`)
      }
    }
    if (result) {
      sources.push({
        name: '模型点评',
        ok: true,
        count: result.items.length + (result.goalItems || []).length,
        note: `${usedModel.provider}/${usedModel.model}${truncated ? '（输出被截断，只采用已写完的条目）' : ''}`,
      })
    }
    if (!result) {
      if (lastText) saveModelDebug(lastText, 'error')
      result = buildFallbackIssue(candidates, goals, goalCandidates, trending)
      sources.push({
        name: '模型点评',
        ok: false,
        count: 0,
        error: failures.length
          ? `模型点评失败：${failures.join('；')}。已用规则生成，原文存在 debug/ 方便排查`
          : '没有可用模型，已用规则生成',
      })
    }
    if (!result) throw new Error('生成失败：既没有模型输出也没有足够的候选')

    const seq = nextSeq()
    const now = new Date()
    const decorate = (item) => ({
      ...item,
      installed: false,
      installable: item.kind === 'plugin' || (item.kind === 'skill' && Boolean(item.repo)),
    })
    const issue = {
      id: `issue-${seq}`,
      seq,
      kind: 'weekly',
      generatedAt: now.toISOString(),
      title: issueLabel(now, seq),
      intro: result.intro,
      goals,
      model: usedModel ? { provider: usedModel.provider, model: usedModel.model, name: usedModel.name, usage } : null,
      sources,
      items: result.items.map(decorate),
      goalItems: (result.goalItems || []).map(decorate),
      trendingItems: (result.trendingItems || []).map((item) => ({ ...item, installable: false })),
    }
    saveIssue(issue)
    patchSettings({ lastRunAt: now.toISOString(), lastStatus: 'ok', lastError: null })
    return { started: true, issue }
  } catch (error) {
    patchSettings({ lastRunAt: new Date().toISOString(), lastStatus: 'error', lastError: String(error.message || error).slice(0, 400) })
    return { started: false, message: String(error.message || error) }
  } finally {
    running = null
  }
}

// ── 安装 ────────────────────────────────────────────────────────────────────
function runCommand(command, args, timeoutMs) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { windowsHide: true, env: { ...process.env } })
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => {
      child.kill()
      resolve({ code: -1, stdout, stderr: `${stderr}\n超时已终止` })
    }, timeoutMs)
    child.stdout?.on('data', (chunk) => { stdout += chunk })
    child.stderr?.on('data', (chunk) => { stderr += chunk })
    child.on('error', (error) => {
      clearTimeout(timer)
      resolve({ code: -1, stdout, stderr: `${stderr}\n${error.message}` })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ code: code ?? -1, stdout, stderr })
    })
  })
}

function skillRepoArg(repo) {
  const value = String(repo || '').trim()
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(value)) throw new Error('技能仓库名不合法')
  return value
}

function skillNames(item) {
  if (!Array.isArray(item.skills)) return []
  return item.skills
    .filter((name) => typeof name === 'string' && /^[A-Za-z0-9_.:@-]+$/.test(name))
    .slice(0, 30)
}

export async function installSkill(ctx, item) {
  const repo = skillRepoArg(item.repo)
  // 先按标准方式直连 GitHub；国内网络下 github.com:443 经常超时，失败后走压缩包兜底
  const direct = await runSkillsAdd(repo, item)
  if (direct.code === 0) {
    return { status: 'ok', message: '技能已安装（回到 DSH 技能列表即可看到）', output: cleanOutput(direct).slice(-1200) }
  }
  const directError = shortError(cleanOutput(direct))
  let source
  try {
    source = await downloadRepoArchive(repo)
  } catch (error) {
    return {
      status: 'error',
      message: `技能安装失败：GitHub 直连失败（${directError}），压缩包下载也失败（${String(error.message || error).slice(0, 160)}）`,
      output: cleanOutput(direct).slice(-2000),
    }
  }
  try {
    const local = await runSkillsAdd(source, item)
    if (local.code === 0) {
      return { status: 'ok', message: '技能已安装（GitHub 直连失败，已改用 GitHub 压缩包安装）', output: cleanOutput(local).slice(-1200) }
    }
    return {
      status: 'error',
      message: `技能安装失败：${shortError(cleanOutput(local)) || '技能安装命令返回错误'}`,
      output: cleanOutput(local).slice(-2000),
    }
  } finally {
    // source 在临时目录 <tmp>/dsh-github-hot-xxxx/src/<owner-repo-branch>，连根删掉
    fs.rm(path.dirname(path.dirname(source)), { recursive: true, force: true }, () => {})
  }
}

function cleanOutput(result) {
  return `${result.stdout || ''}\n${result.stderr || ''}`.trim()
}

// 从 skills CLI 的输出里挑一行最能说明问题的，避免把整段 JSON 塞给用户
function shortError(output) {
  const lines = String(output || '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  const patterns = [
    /Failed to clone/i, /Could not connect/i, /RPC failed/i, /not found/i, /timed? ?out/i,
    /ENOTFOUND/i, /ETIMEDOUT/i, /EAI_AGAIN/i, /Failed to download/i, /No skills found/i,
    /SKILLS_[A-Z_]+/,
  ]
  for (const pattern of patterns) {
    const hit = lines.find((line) => pattern.test(line))
    if (hit) return hit.replace(/\s+/g, ' ').slice(0, 220)
  }
  return lines[lines.length - 1]?.replace(/\s+/g, ' ').slice(0, 220) || ''
}

async function runSkillsAdd(source, item) {
  const names = skillNames(item)
  // skills CLI 的 --skill 是「多个值跟在同一个参数后」的写法，不是逗号分隔
  const selection = names.length ? ` --skill ${names.join(' ')}` : ' --all'
  const commandText = `npx.cmd -y skills add ${shellSource(source)}${selection} -g -y --copy --json`
  const command = process.platform === 'win32' ? 'cmd.exe' : 'npx.cmd'
  const args = process.platform === 'win32'
    ? ['/d', '/s', '/c', commandText]
    : commandText.split(' ')
  return runCommand(command, args, 240_000)
}

// 拼进 cmd.exe 的安装源：仓库名走白名单；本地解压路径必须在我们自己的临时目录下，且不含 shell 特殊字符
function shellSource(source) {
  const value = String(source || '')
  if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(value)) return value
  const tempRoot = `${os.tmpdir()}${path.sep}`.toLowerCase()
  if (!value.toLowerCase().startsWith(tempRoot)) throw new Error('安装源不合法，已拒绝执行')
  if (/["&|<>^%!\r\n]/.test(value)) throw new Error('安装路径包含不支持的字符')
  return `"${value}"`
}

// GitHub 网页 / git 协议连不上时，codeload.github.com 通常还能通：直接下 tar.gz 再本地安装
async function downloadRepoArchive(repo) {
  const workDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'dsh-github-hot-'))
  const archive = path.join(workDir, 'repo.tar.gz')
  const extractDir = path.join(workDir, 'src')
  let lastError = ''
  for (const ref of ['refs/heads/main', 'refs/heads/master', 'HEAD']) {
    const url = `https://codeload.github.com/${repo}/tar.gz/${ref}`
    try {
      const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(180_000) })
      if (!res.ok) { lastError = `HTTP ${res.status}`; continue }
      const buffer = Buffer.from(await res.arrayBuffer())
      if (!buffer.length) { lastError = '下载到空文件'; continue }
      await fs.promises.writeFile(archive, buffer)
      await fs.promises.mkdir(extractDir, { recursive: true })
      const untar = await runCommand('tar.exe', ['-xzf', archive, '-C', extractDir], 180_000)
      if (untar.code !== 0) { lastError = `解压失败：${untar.stderr.slice(-160).trim()}`; continue }
      const entries = await fs.promises.readdir(extractDir)
      if (!entries.length) { lastError = '解压结果为空'; continue }
      return path.join(extractDir, entries[0])
    } catch (error) {
      lastError = String(error?.message || error)
    }
  }
  fs.rm(workDir, { recursive: true, force: true }, () => {})
  throw new Error(lastError || '未知网络错误')
}

async function installItem(ctx, { issueId, key }) {
  const issue = getIssue(issueId)
  if (!issue) throw new Error('找不到这一期')
  const item = [...(issue.items || []), ...(issue.goalItems || [])].find((entry) => entry.key === key)
  if (!item) {
    const trendingItem = (issue.trendingItems || []).find((entry) => entry.key === key)
    if (trendingItem) return { status: 'error', message: '热榜项目只供了解，不提供一键安装；点开 GitHub 链接看仓库说明' }
    throw new Error('找不到这个条目')
  }

  if (item.kind === 'plugin') {
    const manager = ctx.get('pluginManager')
    if (!manager || typeof manager.installBundle !== 'function') throw new Error('插件管理器不可用，无法一键安装')
    const spec = String(item.installSpec || item.npm || '').trim()
    if (!spec) throw new Error('这条没有可用的安装规格')
    if (!/^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*(@[0-9A-Za-z.^~<>=|*+-]+)?$/i.test(spec)) {
      throw new Error('安装规格不合法，已拒绝执行')
    }
    if (installing) throw new Error('正在安装另一条，稍后再试')
    installing = { startedAt: new Date().toISOString(), phase: 'install', reason: key }
    try {
      const result = await manager.installBundle(spec, { saveExact: true, requestId: `github-hot-${Date.now()}` })
      markInstalled(issue, key)
      const application = result?.application || 'applied'
      const message = application === 'restart-required'
        ? '已安装，重启 DSH 后生效'
        : application === 'applied'
          ? '已安装并生效'
          : `已下载（状态：${application}）`
      return { status: 'ok', message, application, version: result?.version || item.version || '', pendingBuilds: result?.pendingBuilds || [] }
    } finally {
      installing = null
    }
  }

  if (item.kind === 'skill') {
    if (installing) throw new Error('正在安装另一条，稍后再试')
    installing = { startedAt: new Date().toISOString(), phase: 'install', reason: key }
    try {
      const result = await installSkill(ctx, item)
      if (result.status === 'ok') markInstalled(issue, key)
      return result
    } finally {
      installing = null
    }
  }

  return { status: 'error', message: '这条是仓库推荐，没有一键安装按钮，点开链接去 GitHub 看即可' }
}

function markInstalled(issue, key) {
  const item = [...(issue.items || []), ...(issue.goalItems || [])].find((entry) => entry.key === key)
  if (!item) return
  item.installed = true
  saveIssue(issue)
}

// ── 模型目录 ────────────────────────────────────────────────────────────────
let modelCatalogCache = { at: 0, value: null }

async function listModelCatalog(ctx) {
  if (Date.now() - modelCatalogCache.at < 5 * 60_000 && modelCatalogCache.value) return modelCatalogCache.value
  const providers = await ctx.llm.listProviders()
  const catalog = []
  for (const provider of providers || []) {
    try {
      const models = await ctx.llm.listModels(provider.id)
      catalog.push({
        id: provider.id,
        name: provider.name || provider.id,
        models: (models || []).map((model) => ({ id: model.id, name: model.name || model.id })),
      })
    } catch {
      catalog.push({ id: provider.id, name: provider.name || provider.id, models: [] })
    }
  }
  modelCatalogCache = { at: Date.now(), value: catalog }
  return catalog
}

// ── 初始化种子期 ────────────────────────────────────────────────────────────
function ensureSeedIssue() {
  try {
    const seedFile = new URL('./seed/issue-1.json', import.meta.url)
    const seed = JSON.parse(fs.readFileSync(seedFile, 'utf8'))
    if (!seed?.id) return null
    // 种子期只在第一次安装时落地；之后即便删了也不会自动复活（避免用户删了又冒出来）
    const marker = path.join(DATA_DIR, '.seed-installed')
    if (fs.existsSync(marker)) return null
    saveIssueIfAbsent(seed)
    fs.writeFileSync(marker, new Date().toISOString(), 'utf8')
    return seed
  } catch {
    return null
  }
}

function summaryOf(issue) {
  const items = issue.items || []
  const goals = issue.goalItems || []
  const trending = issue.trendingItems || []
  return {
    id: issue.id,
    seq: issue.seq,
    kind: issue.kind,
    generatedAt: issue.generatedAt,
    title: issue.title,
    intro: issue.intro,
    itemCount: items.length + goals.length,
    goalCount: goals.length,
    trendingCount: trending.length,
    topRating: [...items, ...goals].reduce((max, item) => Math.max(max, item.rating || 0), 0),
    spotlight: items.find((item) => item.spotlight)?.title || '',
  }
}

// ── 路由 ────────────────────────────────────────────────────────────────────
function createHandler(ctx) {
  return async (req, res) => {
    if (!isTrustedRequest(req)) return fail(res, 403, 'forbidden', '只接受本机同源请求')
    const url = new URL(req.url || '/', 'http://localhost')
    const suffix = url.pathname.slice(API_PREFIX.length) || '/'
    const method = req.method || 'GET'

    try {
      if (method === 'GET' && (suffix === '/' || suffix === '/state')) {
        const settings = loadSettings()
        const issues = listIssues()
        const latest = issues[0] ? getIssue(issues[0].id) : null
        return ok(res, {
          settings,
          running: running ? { ...running } : (installing ? { ...installing } : null),
          issues: issues.map(summaryOf),
          latest,
          nextRunAt: nextRunAt(settings, new Date()),
          paths: dataPaths(),
          version: PACKAGE.version,
        })
      }

      if (method === 'GET' && suffix === '/issue') {
        const issue = getIssue(url.searchParams.get('id') || '')
        if (!issue) return fail(res, 404, 'not_found', '这一期不存在')
        return ok(res, { issue })
      }

      if (method === 'GET' && suffix === '/models') {
        const catalog = await listModelCatalog(ctx)
        return ok(res, { providers: catalog })
      }

      if (method === 'POST' && suffix === '/settings') {
        const body = await readBody(req)
        const patch = {}
        if (body.enabled !== undefined) patch.enabled = Boolean(body.enabled)
        if (body.weekday !== undefined) patch.weekday = Number(body.weekday)
        if (body.time !== undefined) patch.time = String(body.time)
        if (body.provider !== undefined) patch.provider = String(body.provider)
        if (body.model !== undefined) patch.model = String(body.model)
        if (body.goals !== undefined) {
          if (!Array.isArray(body.goals)) return fail(res, 400, 'bad_goals', 'goals 必须是字符串数组')
          patch.goals = body.goals
        }
        if (patch.weekday !== undefined && (!Number.isInteger(patch.weekday) || patch.weekday < 0 || patch.weekday > 6)) {
          return fail(res, 400, 'bad_weekday', 'weekday 必须是 0–6')
        }
        if (patch.time !== undefined && !/^([01]\d|2[0-3]):[0-5]\d$/.test(patch.time)) {
          return fail(res, 400, 'bad_time', 'time 必须是 HH:MM')
        }
        const settings = saveSettings(patch)
        return ok(res, { settings, nextRunAt: nextRunAt(settings, new Date()) })
      }

      if (method === 'POST' && suffix === '/run') {
        if (running || installing) return ok(res, { started: false, message: '正在更新中', running: running || installing })
        void runUpdate(ctx, 'manual')
        return ok(res, { started: true })
      }

      if (method === 'POST' && suffix === '/install') {
        const body = await readBody(req)
        const result = await installItem(ctx, { issueId: String(body.issueId || ''), key: String(body.key || '') })
        if (result.status === 'error') return fail(res, 400, 'install_failed', result.message)
        return ok(res, result)
      }

      return fail(res, 404, 'not_found', `未知接口 ${method} ${suffix}`)
    } catch (error) {
      return fail(res, 500, 'internal_error', String(error.message || error))
    }
  }
}

// ── 插件入口 ────────────────────────────────────────────────────────────────
export function apply(ctx) {
  ensureDirs()
  const seed = ensureSeedIssue()
  const initial = loadSettings(seed?.generatedAt || new Date().toISOString())
  if (!fs.existsSync(path.join(DATA_DIR, 'settings.json'))) saveSettings(initial)

  ctx.effect(() => ctx.webServer.register({ kind: 'prefix', path: API_PREFIX, handler: createHandler(ctx) }), 'dsh-github-hot:http')

  // 每分钟看一次是否到点（桌面端可能整天开着，放在插件里比系统计划任务可靠）
  ctx.effect(() => {
    const tick = () => {
      try {
        const settings = loadSettings()
        if (!settings.enabled || running || installing) return
        if (!isDue(settings)) return
        void runUpdate(ctx, 'scheduled')
      } catch {
        // 调度检查自身不抛错，避免把整个插件带崩
      }
    }
    const timer = setInterval(tick, TICK_MS)
    const warmup = setTimeout(tick, 20_000)
    timer.unref?.()
    warmup.unref?.()
    return () => {
      clearInterval(timer)
      clearTimeout(warmup)
    }
  }, 'dsh-github-hot:scheduler')
}
