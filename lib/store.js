import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

// ── 数据目录 ────────────────────────────────────────────────────────────────
// 全部落在 DSH 的 storages 下，跟着 DSH_HOME 走（桌面端就是 ~/.dsh）。
export const DSH_HOME = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
export const DATA_DIR = path.join(DSH_HOME, 'storages', 'github-hot')
export const ISSUES_DIR = path.join(DATA_DIR, 'issues')
export const CACHE_DIR = path.join(DATA_DIR, 'cache')

const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json')

export const WEEKDAY_LABELS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

export function ensureDirs() {
  for (const dir of [DATA_DIR, ISSUES_DIR, CACHE_DIR]) {
    fs.mkdirSync(dir, { recursive: true })
  }
}

export function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return fallback
  }
}

export function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
  fs.renameSync(tmp, file)
}

// ── 设置 ────────────────────────────────────────────────────────────────────
// provider / model 留空 = 自动挑一个可用模型；enabled=false 表示暂停自动更新
// （手动「立即更新」仍然可用）。lastRunAt 用于算下一次到点时间。
export function defaultSettings(seedAt) {
  return {
    enabled: true,
    weekday: 1, // 周一
    time: '09:00',
    provider: '',
    model: '',
    goals: [],
    lastRunAt: seedAt || null,
    lastStatus: 'idle',
    lastError: null,
  }
}

/** 能力目标：最多 3 条、每条最多 40 字，去掉空行和重复。 */
export function normalizeGoals(raw) {
  if (!Array.isArray(raw)) return []
  const out = []
  for (const value of raw) {
    const text = String(value ?? '').replace(/\s+/g, ' ').trim()
    if (!text) continue
    const clipped = text.length > 40 ? text.slice(0, 40) : text
    if (!out.includes(clipped)) out.push(clipped)
    if (out.length >= 3) break
  }
  return out
}

function normalizeSettings(raw, seedAt) {
  const base = defaultSettings(seedAt)
  if (!raw || typeof raw !== 'object') return base
  const merged = { ...base, ...raw }
  merged.weekday = Number.isInteger(merged.weekday) && merged.weekday >= 0 && merged.weekday <= 6 ? merged.weekday : base.weekday
  merged.time = /^([01]\d|2[0-3]):[0-5]\d$/.test(String(merged.time)) ? String(merged.time) : base.time
  merged.enabled = merged.enabled !== false
  merged.provider = typeof merged.provider === 'string' ? merged.provider : ''
  merged.model = typeof merged.model === 'string' ? merged.model : ''
  merged.goals = normalizeGoals(merged.goals)
  return merged
}

export function loadSettings(seedAt) {
  return normalizeSettings(readJson(SETTINGS_FILE, null), seedAt)
}

export function saveSettings(patch) {
  const current = loadSettings()
  const next = normalizeSettings({ ...current, ...patch }, current.lastRunAt)
  writeJson(SETTINGS_FILE, next)
  return next
}

/** 更新部分状态字段（不触发校验之外的副作用）。 */
export function patchSettings(patch) {
  const current = loadSettings()
  const next = { ...current, ...patch }
  writeJson(SETTINGS_FILE, next)
  return next
}

// ── 期号（历史） ────────────────────────────────────────────────────────────
export function listIssues() {
  ensureDirs()
  const out = []
  for (const name of fs.readdirSync(ISSUES_DIR)) {
    if (!name.endsWith('.json')) continue
    const issue = readJson(path.join(ISSUES_DIR, name), null)
    if (issue && Array.isArray(issue.items)) out.push(issue)
  }
  out.sort((a, b) => String(b.generatedAt || '').localeCompare(String(a.generatedAt || '')))
  return out
}

export function getIssue(id) {
  if (!id) {
    const [latest] = listIssues()
    return latest ? getIssue(latest.id) : null
  }
  // 只允许 issue-数字，避免 id 穿越到目录外读其他文件
  if (!/^issue-\d+$/.test(String(id))) return null
  return readJson(path.join(ISSUES_DIR, `${id}.json`), null)
}

export function nextSeq() {
  const issues = listIssues()
  return issues.reduce((max, issue) => Math.max(max, Number(issue.seq) || 0), 0) + 1
}

export function saveIssue(issue) {
  ensureDirs()
  writeJson(path.join(ISSUES_DIR, `${issue.id}.json`), issue)
  return issue
}

/** 只在文件不存在时写入（用于内置种子期，不覆盖用户已生成的数据）。 */
export function saveIssueIfAbsent(issue) {
  ensureDirs()
  const file = path.join(ISSUES_DIR, `${issue.id}.json`)
  if (fs.existsSync(file)) return false
  writeJson(file, issue)
  return true
}

// ── 抓取缓存 ────────────────────────────────────────────────────────────────
export function loadCache(name, fallback = null) {
  return readJson(path.join(CACHE_DIR, `${name}.json`), fallback)
}

export function saveCache(name, value) {
  ensureDirs()
  writeJson(path.join(CACHE_DIR, `${name}.json`), value)
}

export function dataPaths() {
  return { dataDir: DATA_DIR, issuesDir: ISSUES_DIR, cacheDir: CACHE_DIR, settingsFile: SETTINGS_FILE }
}
