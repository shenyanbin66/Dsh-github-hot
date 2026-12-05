// ── 候选收集 ────────────────────────────────────────────────────────────────
// 三条数据源：
//   1) DSH 社区插件目录 awesome-dsh-plugin.com（JSON，带 star/下载/能力审计）
//   2) GitHub 搜索：近期冒头的技能仓库（topic:agent-skills 等）
//   3) GitHub 搜索：近期热门仓库（建仓 <120 天、star 高，用来发现「其他有用项目」）
// 只产事实，不做推荐排序——排序和文案交给 LLM。

import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { loadCache, saveCache } from './store.js'

const CATALOG_URL = 'https://awesome-dsh-plugin.com/plugins.json'
const CATALOG_FILTER_VERSION = 2
const GITHUB_API = 'https://api.github.com'
const FETCH_TIMEOUT_MS = 180_000
const GITHUB_TIMEOUT_MS = 25_000

const USER_AGENT = 'dsh-github-hot/0.1 (+https://github.com/)'

const NEGATIVE_RE = /(crypto|blockchain|\bnft\b|博彩|赌|色情|成人|外挂|破解|crack|jailbreak|薅羊毛|刷量|steam|游戏辅助|游戏|网游|音乐|播放器|player|聊天|chat|qqbot|机器人女友|模拟器|交易|炒股|量化|期货|彩票)/i

// 按「他真正会用的方向」分组检索，组内只取下载量最高的；不再用关键词加分硬抬冷门条目。
// weight 只用来在分数里轻微加重，不叠加。
const TOPIC_GROUPS = [
  { name: '论文与文献', re: /论文|paper|latex|academic|citation|文献|学术|zotero|期刊|ccf/i, exclude: /压缩|compression|上下文|context/i, weight: 6 },
  { name: '文档办公', re: /pdf|docx|pptx|excel|office|word|表格|文档|幻灯片|ppt/i, exclude: /压缩|compression|上下文|context/i, weight: 6 },
  { name: '中文写作', re: /中文|chinese|润色|写作|writing|翻译|translat/i, weight: 5 },
  { name: '检索与研究', re: /搜索|search|检索|research|精读|deepread/i, weight: 5 },
  { name: '视觉与图像', re: /视觉|vision|图像|image|ocr|截图|screenshot|视频|video|绘图|figure/i, weight: 4 },
  { name: '技能与 agent', re: /skill|agent|subagent|技能/i, weight: 4 },
  { name: '桌面自动化', re: /桌面|windows|computer[ -]?use|自动化|automat/i, weight: 4 },
  { name: '知识库与记忆', re: /memory|记忆|知识库|knowledge|rag/i, weight: 3 },
]

// 下载量是真实装机的唯一硬指标；低于这个线的不进候选，避免「8 star 2k 下载」也来凑数
const MIN_DOWNLOADS = 3000
const MIN_STARS = 200


// 已经装过的插件：不重复推荐（含 scoped 包，按「/」后名字匹配）
const INSTALLED_PLUGIN_RE = /(^|\/)(dshmarket|dsh-deepread|dsh-screenshot|billion-context|dsh-context|dsh-unlag|dsh-pet|dsh-better-sidebar|dsh-bloom-theme|dsh-boot-animation|dsh-computer-use-win|dsh-remote|dsh-remote-web-ui|dsh-client-ui-skill-explorer|dsh-client-ui-remote-web-ui|skills-management|dsh-provider-aliyun|dsh-plugin-better-sidebar-plugin-office)(@|$)/

// 与已装能力重叠的插件：别推（装了也是二选一，先不给用户制造选择困难）
const OVERLAP_RE = /(^|\/)(dsh-windows-mcp|dsh-mobile-plugin|dsh-qqbot|whale-widget|skillhub|skills-manager|dsh-skill-mcp-panel|dsh-plugin-shop|dsh-context|billion-context|dsh-m)(@|$)/

function daysAgo(dateText) {
  const t = Date.parse(dateText)
  if (!Number.isFinite(t)) return 9999
  return Math.max(0, (Date.now() - t) / 86_400_000)
}

function clip(text, max) {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim()
  return value.length > max ? `${value.slice(0, max - 1)}…` : value
}

async function fetchJson(url, timeoutMs) {
  const headers = { 'user-agent': USER_AGENT, accept: 'application/json' }
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN
  if (url.startsWith(GITHUB_API) && token) headers.authorization = `Bearer ${token}`
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) })
  if (!res.ok) throw new Error(`${url} → HTTP ${res.status}`)
  return res.json()
}

// ── 插件目录 ────────────────────────────────────────────────────────────────
function normalizeCatalogEntry(entry) {
  if (!entry || typeof entry !== 'object') return null
  const npm = String(entry.npm || '').trim()
  const name = String(entry.name || '').trim()
  const version = String(entry.version || '').trim()
  if (!npm || !name) return null
  const description = (
    typeof entry.description === 'string'
      ? entry.description
      : String(entry.description?.zh || entry.description?.en || '')
  ).trim()
  const redLines = Array.isArray(entry.capabilityRedLines) ? entry.capabilityRedLines : []
  return {
    key: `plugin:${npm.toLowerCase()}`,
    kind: 'plugin',
    name: npm,
    title: name,
    npm,
    version,
    installSpec: version ? `${npm}@${version}` : npm,
    url: String(entry.url || entry.page || ''),
    stars: Number(entry.stars) || 0,
    downloads: Number(entry.downloads) || 0,
    added: String(entry.added || ''),
    category: String(entry.category || ''),
    description,
    redLines,
    installCommand: version ? `dsh plugin add ${npm}@${version}` : `dsh plugin add ${npm}`,
  }
}

function scorePlugin(entry) {
  // 下载量代表真实装机，是主项；star 只作为很小的辅助信号
  let score = Math.log10(entry.downloads + 1) * 22 + Math.log10(entry.stars + 1) * 3
  const text = `${entry.name} ${entry.title} ${entry.description}`
  let topicBoost = 0
  for (const group of TOPIC_GROUPS) {
    if (group.re.test(text) && !(group.exclude && group.exclude.test(text))) {
      topicBoost = Math.max(topicBoost, group.weight)
    }
  }
  score += topicBoost
  if (daysAgo(entry.added) <= 30) score += 8
  else if (daysAgo(entry.added) <= 90) score += 4
  // star 多、下载配不上：典型刷星，压下去
  if (entry.stars > 20000 && entry.downloads < entry.stars / 30) score -= 30
  return score
}

function wikiPopular(entry) {
  return (entry.downloads || 0) >= MIN_DOWNLOADS || (entry.stars || 0) >= MIN_STARS
}

export async function collectPluginCandidates({ alreadyPicked }) {
  let catalog = loadCache('plugin-catalog', null)
  // filterVersion：过滤规则改了就用旧缓存重建，否则旧缓存会把早该排除的条目带进来
  const stale = !catalog || catalog.filterVersion !== CATALOG_FILTER_VERSION || daysAgo(catalog.fetchedAt) > 3
  if (stale) {
    // 目录 18MB 左右，直接整包拉；失败时退回旧缓存（短任务不能因为一次网络抖动断档）
    try {
      const raw = await fetchJson(CATALOG_URL, FETCH_TIMEOUT_MS)
      const plugins = Array.isArray(raw?.plugins) ? raw.plugins : []
      const kept = []
      for (const item of plugins) {
        const entry = normalizeCatalogEntry(item)
        if (!entry) continue
        if (!entry.description) continue
        if (NEGATIVE_RE.test(`${entry.name} ${entry.title} ${entry.description}`)) continue
        if (entry.redLines.length > 0) continue
        if (entry.category === 'theme') continue
        if (INSTALLED_PLUGIN_RE.test(entry.npm)) continue
        if (OVERLAP_RE.test(entry.npm)) continue
        if ((entry.stars || 0) < 40 && (entry.downloads || 0) < 5000 && daysAgo(entry.added) > 60) continue
        kept.push({
          name: entry.name, title: entry.title, npm: entry.npm, version: entry.version,
          url: entry.url, stars: entry.stars, downloads: entry.downloads, added: entry.added,
          category: entry.category, description: entry.description,
        })
      }
      catalog = { fetchedAt: new Date().toISOString(), filterVersion: CATALOG_FILTER_VERSION, count: plugins.length, entries: kept }
      saveCache('plugin-catalog', catalog)
    } catch (error) {
      if (!catalog) throw new Error(`插件目录拉取失败：${error.message}`)
    }
  }
  const eligible = []
  for (const raw of catalog.entries || []) {
    const entry = normalizeCatalogEntry(raw)
    if (!entry || !entry.version) continue
    // 读缓存时也复查过滤，缓存版本旧了也不会把已装/重叠条目放进来
    if (!entry.description) continue
    if (NEGATIVE_RE.test(`${entry.name} ${entry.title} ${entry.description}`)) continue
    if (entry.category === 'theme') continue
    if (INSTALLED_PLUGIN_RE.test(entry.npm)) continue
    if (OVERLAP_RE.test(entry.npm)) continue
    if (alreadyPicked.has(entry.key)) continue
    entry.score = scorePlugin(entry)
    eligible.push(entry)
  }
  const hot = eligible.filter(wikiPopular)
  // 候选池 = 方向内高下载 × 2 +「近期新上、已经有人装」的新项目 + 总下载量补位。
  // 先把方向铺满，保证不是清一色同一个领域；再用新项目和总量兜底。
  const picked = []
  const pickedKeys = new Set()
  const take = (entry) => {
    if (!entry || picked.length >= 16 || pickedKeys.has(entry.key)) return false
    pickedKeys.add(entry.key)
    picked.push(entry)
    return true
  }
  const byDownloads = (a, b) => (b.downloads || 0) - (a.downloads || 0) || (b.stars || 0) - (a.stars || 0)
  for (const group of TOPIC_GROUPS) {
    const matches = hot
      .filter((entry) => {
        const text = `${entry.name} ${entry.title} ${entry.description}`
        return group.re.test(text) && !(group.exclude && group.exclude.test(text))
      })
      .sort(byDownloads)
    let added = 0
    for (const entry of matches) {
      if (added >= 2) break
      if (take(entry)) added += 1
    }
  }
  // 近期新上架、已经有人装的（90 天内、≥800 下载），给「新项目」留固定位置
  const trending = eligible
    .filter((entry) => daysAgo(entry.added) <= 90 && (entry.downloads || 0) >= 800)
    .sort(byDownloads)
    .slice(0, 4)
  for (const entry of trending) take(entry)
  for (const entry of [...hot].sort(byDownloads)) {
    if (picked.length >= 16) break
    take(entry)
  }
  picked.sort((a, b) => b.score - a.score)
  // 同一作者（scoped 包）最多占两条，避免某一家把候选位刷满
  const items = []
  const ownerCount = new Map()
  for (const entry of picked) {
    if (entry.npm.startsWith('@')) {
      const owner = entry.npm.split('/')[0].toLowerCase()
      const used = ownerCount.get(owner) || 0
      if (used >= 2) continue
      ownerCount.set(owner, used + 1)
    }
    items.push(entry)
    if (items.length >= 16) break
  }
  if (process.env.DSH_GH_DEBUG) {
    console.error('[debug] picked', picked.length, picked.slice(0, 20).map((e) => e.npm).join(' , '))
  }
  return { items, stale: stale ? 'cache' : 'fresh' }
}

// ── GitHub 搜索 ─────────────────────────────────────────────────────────────
async function searchRepos(query, { sort = 'stars', perPage = 15 } = {}) {
  const url = `${GITHUB_API}/search/repositories?q=${encodeURIComponent(query)}&sort=${sort}&order=desc&per_page=${perPage}`
  const data = await fetchJson(url, GITHUB_TIMEOUT_MS)
  return Array.isArray(data?.items) ? data.items : []
}

function repoToCandidate(repo, kind) {
  const fullName = String(repo.full_name || '')
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(fullName)) return null
  const description = String(repo.description || '').trim()
  return {
    key: `${kind}:${fullName.toLowerCase()}`,
    kind,
    name: fullName,
    title: fullName.split('/')[1] || fullName,
    repo: fullName,
    npm: '',
    version: '',
    installSpec: kind === 'skill' ? fullName : '',
    url: String(repo.html_url || `https://github.com/${fullName}`),
    stars: Number(repo.stargazers_count) || 0,
    downloads: 0,
    added: String(repo.created_at || '').slice(0, 10),
    description,
    installCommand: kind === 'skill' ? `npx skills add ${fullName} -g -y --copy` : '',
  }
}

function scoreRepo(candidate, { freshBonus = 0 } = {}) {
  let score = Math.log10(candidate.stars + 1) * 11
  for (const [re, weight] of POSITIVE_WEIGHTS) {
    if (re.test(`${candidate.name} ${candidate.description}`)) score += weight
  }
  if (candidate.kind === 'skill') score += 3
  score += freshBonus
  return score
}

function dedupe(candidates) {
  const byKey = new Map()
  for (const candidate of candidates) {
    if (!candidate) continue
    const key = candidate.npm ? `npm:${candidate.npm.toLowerCase()}` : candidate.key
    const prev = byKey.get(key)
    if (!prev || (candidate.stars || 0) > (prev.stars || 0)) byKey.set(key, candidate)
  }
  return [...byKey.values()]
}

// ── 本地已装技能 ────────────────────────────────────────────────────────────
export function readInstalledSkills() {
  const names = new Set()
  const dirs = [
    path.join(os.homedir(), '.agents', 'skills'),
    path.join(os.homedir(), '.dsh', 'skills'),
  ]
  for (const dir of dirs) {
    try {
      for (const name of fs.readdirSync(dir)) names.add(name.toLowerCase())
    } catch {
      // 目录不存在就当没装
    }
  }
  return names
}

export function skillRepoInstalled(repo, installedSkills) {
  const slug = String(repo || '').toLowerCase().replace('/', '-')
  const short = slug.split('-').pop()
  for (const name of installedSkills) {
    if (name.includes(short) || short.includes(name.replace(/-skill(s)?$/, ''))) return true
  }
  return false
}

/** 把一句「想提升的能力」拆成可匹配的词：英文词 + 中文 2-gram（中文不分词，2-gram 够用）。 */
function goalTokens(goal) {
  const text = String(goal || '').toLowerCase()
  const tokens = new Set()
  for (const word of text.split(/[^a-z0-9\u4e00-\u9fff]+/)) {
    if (word.length >= 2) tokens.add(word)
  }
  for (const run of text.match(/[\u4e00-\u9fff]+/g) || []) {
    for (let i = 0; i < run.length - 1; i += 1) tokens.add(run.slice(i, i + 2))
    if (run.length === 1) tokens.add(run)
  }
  return [...tokens].slice(0, 60)
}

function goalHits(candidate, tokens) {
  const hay = `${candidate.name} ${candidate.title} ${candidate.description || ''} ${(candidate.skills || []).join(' ')}`.toLowerCase()
  let hits = 0
  for (const token of tokens) {
    if (hay.includes(token)) hits += 1
  }
  return hits
}

/** 目标加推：从当周候选池里按关键词匹配，最多 12 条，和正常推荐互相独立。 */
function pickGoalCandidates(pool, goals) {
  const picked = []
  const seen = new Set()
  for (const goal of goals) {
    const tokens = goalTokens(goal)
    if (!tokens.length) continue
    const ranked = pool
      .filter((candidate) => candidate.kind !== 'repo' && !seen.has(candidate.key))
      .map((candidate) => ({ candidate, hits: goalHits(candidate, tokens) }))
      .filter((entry) => entry.hits >= 1)
      .sort((a, b) => b.hits - a.hits || (b.candidate.score || 0) - (a.candidate.score || 0))
      .slice(0, 6)
    for (const entry of ranked) {
      if (picked.length >= 12) break
      if (seen.has(entry.candidate.key)) continue
      seen.add(entry.candidate.key)
      picked.push({ ...entry.candidate, goal })
    }
  }
  return picked
}

/**
 * 收集本周候选。
 * @param {{ installedPlugins?: Set<string>, installedSkills?: Set<string>, alreadyPicked?: Set<string>, goals?: string[] }} ctx
 */
export async function collectCandidates({ installedPlugins = new Set(), installedSkills = new Set(), alreadyPicked = new Set(), goals = [] } = {}) {
  const sources = []
  const candidates = []

  const since = new Date(Date.now() - 120 * 86_400_000).toISOString().slice(0, 10)

  // 1) 插件目录
  try {
    const { items, stale } = await collectPluginCandidates({ alreadyPicked })
    const fresh = items.filter((entry) => !installedPlugins.has(entry.npm.toLowerCase()))
    candidates.push(...fresh)
    sources.push({ name: '插件目录', ok: true, count: items.length, note: stale === 'fresh' ? '刚更新' : '用缓存' })
  } catch (error) {
    sources.push({ name: '插件目录', ok: false, count: 0, error: error.message })
  }

  // 2) GitHub：技能仓库（只要真有 skill / agent 技能生态的，不搜「近期随便冒头的热门仓库」
  //    那些跟 DSH 无关，之前推上来一堆本地模型引擎、无关项目，就是这么来的）
  const skillQueries = [
    'topic:agent-skills stars:>300',
    'topic:claude-skills stars:>300',
    '"agent skills" in:name,description stars:>800',
    `topic:agent-skills stars:>100 created:>${since}`,
  ]
  for (const query of skillQueries) {
    try {
      const repos = await searchRepos(query, { perPage: 12 })
      for (const repo of repos) {
        const candidate = repoToCandidate(repo, 'skill')
        if (!candidate) continue
        if (NEGATIVE_RE.test(`${candidate.name} ${candidate.description}`)) continue
        if (alreadyPicked.has(candidate.key)) continue
        if (installedSkills.size && skillRepoInstalled(candidate.repo, installedSkills)) continue
        candidate.score = scoreRepo(candidate)
        candidates.push(candidate)
      }
      sources.push({ name: 'GitHub 技能仓库', ok: true, count: repos.length })
    } catch (error) {
      sources.push({ name: 'GitHub 技能仓库', ok: false, count: 0, error: error.message })
    }
    await sleep(1500) // 未认证搜索接口 10 次/分钟，节奏放慢
  }

  // 3) GitHub：DSH 生态里的工具仓库（不是通用热门榜）
  const dshQueries = [
    '"deepseek harness" in:name,description,readme stars:>10',
    'dsh plugin in:name,description stars:>10',
  ]
  for (const query of dshQueries) {
    try {
      const repos = await searchRepos(query, { perPage: 10 })
      for (const repo of repos) {
        if (String(repo.full_name || '').toLowerCase() === 'shenyanbin66/dsh-github-hot') continue
        const candidate = repoToCandidate(repo, 'repo')
        if (!candidate) continue
        if (NEGATIVE_RE.test(`${candidate.name} ${candidate.description}`)) continue
        if (alreadyPicked.has(candidate.key)) continue
        candidate.score = scoreRepo(candidate, { freshBonus: 2 })
        candidates.push(candidate)
      }
      sources.push({ name: 'GitHub DSH 仓库', ok: true, count: repos.length })
    } catch (error) {
      sources.push({ name: 'GitHub DSH 仓库', ok: false, count: 0, error: error.message })
    }
    await sleep(1500)
  }

  // 排序取前 26 给模型：插件/技能/仓库三类各留位置，避免一边倒
  const unique = dedupe(candidates)
  const byKind = { plugin: [], skill: [], repo: [] }
  for (const candidate of unique) {
    if ((candidate.score || 0) < 8) continue
    byKind[candidate.kind]?.push(candidate)
  }
  for (const list of Object.values(byKind)) list.sort((a, b) => (b.score || 0) - (a.score || 0))
  const picked = [
    ...byKind.plugin.slice(0, 12),
    ...byKind.skill.slice(0, 8),
    ...byKind.repo.slice(0, 6),
  ].sort((a, b) => (b.score || 0) - (a.score || 0))

  // 目标加推：独立于上面 26 条，不挤占正常推荐；已进正常推荐的条目不再重复加推
  const pickedKeys = new Set(picked.slice(0, 26).map((candidate) => candidate.key))
  const goalCandidates = goals.length
    ? pickGoalCandidates(unique.filter((candidate) => !pickedKeys.has(candidate.key)), goals)
    : []
  if (goals.length) {
    sources.push({ name: '目标加推', ok: true, count: goalCandidates.length, note: goals.join(' / ') })
  }

  return { candidates: picked.slice(0, 26), goalCandidates, sources }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}
