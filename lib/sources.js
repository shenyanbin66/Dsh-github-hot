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
// 未认证的 GitHub 搜索接口限 10 次/分钟，间隔拉开一点，避免每期都被 403 降级
const SEARCH_GAP_MS = 1200
// 未认证搜索 10 次/分钟：本地再压到 8 次/60 秒，给重试和页面手动操作留余量
const SEARCH_WINDOW_MS = 60_000
const SEARCH_WINDOW_LIMIT = 8
const searchTimestamps = []

async function throttleSearch() {
  for (;;) {
    const now = Date.now()
    while (searchTimestamps.length && now - searchTimestamps[0] > SEARCH_WINDOW_MS) searchTimestamps.shift()
    if (searchTimestamps.length < SEARCH_WINDOW_LIMIT) {
      searchTimestamps.push(now)
      return
    }
    await sleep(SEARCH_WINDOW_MS - (now - searchTimestamps[0]) + 300)
  }
}
const TRENDING_NEGATIVE_RE = /awesome[- ]?list|awesome[- ]|教程|课程|crypto|区块链|trading|博彩|赌|色情|成人|uncensored|nsfw|porn|scam|薅羊毛|优惠券|网赚|刷量|mirror|镜像/i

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
  if (!res.ok) {
    const error = new Error(`${url} → HTTP ${res.status}`)
    error.status = res.status
    throw error
  }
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
    if (!entry || picked.length >= 24 || pickedKeys.has(entry.key)) return false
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
    .slice(0, 6)
  for (const entry of trending) take(entry)
  for (const entry of [...hot].sort(byDownloads)) {
    if (picked.length >= 24) break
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
    if (items.length >= 20) break
  }
  if (process.env.DSH_GH_DEBUG) {
    console.error('[debug] picked', picked.length, picked.slice(0, 20).map((e) => e.npm).join(' , '))
  }
  return { items, stale: stale ? 'cache' : 'fresh' }
}

// ── GitHub 搜索 ─────────────────────────────────────────────────────────────
// 本机技能市场缓存（skills-management 装过就会有一份 repo→skills 索引），
// GitHub 搜索被 403 限流时，这是最稳的「外面还有什么技能」来源。
function collectMarketSkills({ installedSkills, alreadyPicked }) {
  const base = path.join(os.homedir(), '.dsh', 'skills-management', 'market', 'skills')
  let slugs = []
  try {
    slugs = fs.readdirSync(base)
  } catch {
    return []
  }
  const items = []
  for (const slug of slugs) {
    const dir = path.join(base, slug)
    let meta
    try {
      meta = JSON.parse(fs.readFileSync(path.join(dir, 'metadata.json'), 'utf8'))
    } catch {
      continue
    }
    const repo = String(meta.github_url || '')
      .replace(/^https?:\/\/github\.com\//i, '')
      .replace(/\.git$/i, '')
      .replace(/\/+$/, '')
    if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) continue
    if (installedSkills.size && skillRepoInstalled(repo, installedSkills)) continue
    const key = `skill:${repo.toLowerCase()}`
    if (alreadyPicked.has(key)) continue
    const text = `${slug} ${meta.display_name || ''} ${meta.description || ''}`
    if (NEGATIVE_RE.test(text)) continue
    let topicBoost = 0
    for (const group of TOPIC_GROUPS) {
      if (group.re.test(text) && !(group.exclude && group.exclude.test(text))) {
        topicBoost = Math.max(topicBoost, group.weight)
      }
    }
    const stars = Number(meta.stars) || 0
    if (stars < 500 && topicBoost < 4) continue
    let skills = []
    try {
      skills = fs.readdirSync(dir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .slice(0, 30)
    } catch {
      continue
    }
    if (!skills.length) continue
    items.push({
      key,
      kind: 'skill',
      name: repo,
      title: String(meta.display_name || repo),
      repo,
      url: meta.github_url || `https://github.com/${repo}`,
      npm: '',
      stars,
      downloads: 0,
      added: '',
      description: String(meta.description || '').slice(0, 160),
      skills,
      installSpec: repo,
      score: Math.log10(stars + 1) * 11 + topicBoost + 3,
    })
  }
  items.sort((a, b) => (b.score || 0) - (a.score || 0))
  return items.slice(0, 10)
}

async function searchRepos(query, { sort = 'stars', perPage = 15 } = {}) {
  const cache = loadCache('github-search', null) || { queries: {} }
  const hit = cache.queries?.[query]
  // 12 小时内搜过就直接用缓存，省额度也给 403 兜底
  if (hit && Date.now() - hit.at < 12 * 3_600_000 && Array.isArray(hit.items)) return hit.items
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      await throttleSearch()
      const url = `${GITHUB_API}/search/repositories?q=${encodeURIComponent(query)}&sort=${sort}&order=desc&per_page=${perPage}`
      const data = await fetchJson(url, GITHUB_TIMEOUT_MS)
      const items = Array.isArray(data?.items) ? data.items : []
      cache.queries = cache.queries || {}
      cache.queries[query] = { at: Date.now(), items }
      saveCache('github-search', cache)
      return items
    } catch (error) {
      // 未认证搜索偶发 403/429：等 8 秒重试一次，仍失败才用缓存兜底
      if (attempt === 1 && (error.status === 403 || error.status === 429)) {
        await sleep(8000)
        continue
      }
      if (Array.isArray(hit?.items) && hit.items.length) {
        console.warn(`[dsh-github-hot] GitHub 搜索失败，用缓存：${query}（${error.message}）`)
        return hit.items
      }
      throw error
    }
  }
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
  const text = `${candidate.name} ${candidate.description}`
  let topicBoost = 0
  for (const group of TOPIC_GROUPS) {
    if (group.re.test(text) && !(group.exclude && group.exclude.test(text))) {
      topicBoost = Math.max(topicBoost, group.weight)
    }
  }
  score += topicBoost
  if (candidate.kind === 'skill') score += 3
  score += freshBonus
  return score
}

// GitHub 热榜：按「上线天数」折算平均星速，不按累计 star 排。
// 两个时间窗（90 天 / 一年）各取一次，覆盖「新爆款」和「老项目还在猛涨」两种情况。
// 结果只用于「看个热闹」区，不进一键安装推荐，所以不做能力相关性过滤，只挡明显的垃圾项目。
export async function collectTrendingRepos({ excludeRepos = new Set() } = {}) {
  const now = Date.now()
  // 短窗口抓新爆款，长窗口抓「老项目还在猛涨」；短窗口按 star 排，才轮得到上线几天的小项目
  const windows = [
    { days: 14, minStars: 100 },
    { days: 45, minStars: 400 },
    { days: 120, minStars: 1500 },
    { days: 365, minStars: 3000 },
  ]
  const seen = new Map()
  let lastError = null
  for (const { days, minStars } of windows) {
    const since = new Date(now - days * 86_400_000).toISOString().slice(0, 10)
    const query = `created:>${since} stars:>${minStars}`
    try {
      const repos = await searchRepos(query, { perPage: 30 })
      for (const repo of repos) {
        const fullName = String(repo.full_name || '')
        if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(fullName)) continue
        if (excludeRepos.has(fullName.toLowerCase())) continue
        // DSH 自己和 DSH 插件不放进热榜：前者不是「项目」，后者在安装推荐区已经有了
        if (fullName.toLowerCase() === 'shenyanbin66/dsh-github-hot') continue
        if (fullName.toLowerCase() === 'deepseek-ai/deepseek-harness') continue
        if (/^dsh-/i.test(fullName.split('/')[1] || '')) continue
        const description = String(repo.description || '').trim()
        if (!description) continue
        if (TRENDING_NEGATIVE_RE.test(`${fullName} ${description}`)) continue
        const stars = Number(repo.stargazers_count) || 0
        const created = Date.parse(repo.created_at || '')
        if (!stars || !Number.isFinite(created)) continue
        const ageDays = Math.max(1, Math.round((now - created) / 86_400_000))
        const velocity = stars / ageDays
        if (stars < 300 || velocity < 3) continue
        const key = `trending:${fullName.toLowerCase()}`
        const prev = seen.get(key)
        if (prev && prev.velocity >= velocity) continue
        seen.set(key, {
          key,
          kind: 'trending',
          name: fullName,
          title: fullName.split('/')[1] || fullName,
          repo: fullName,
          npm: '',
          version: '',
          installSpec: '',
          url: `https://github.com/${fullName}`,
          stars,
          downloads: 0,
          added: String(repo.created_at || '').slice(0, 10),
          ageDays,
          velocity: Number(velocity.toFixed(1)),
          description,
          language: String(repo.language || ''),
        })
      }
    } catch (error) {
      lastError = error
    }
    await sleep(SEARCH_GAP_MS)
  }
  if (!seen.size && lastError) throw lastError
  return [...seen.values()].sort((a, b) => b.velocity - a.velocity).slice(0, 8)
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

// 已装技能的名称 + 一句话，给模型判断「推的东西跟他已有的能力是不是一回事」
export function readInstalledSkillCatalog() {
  const entries = []
  const dirs = [
    path.join(os.homedir(), '.agents', 'skills'),
    path.join(os.homedir(), '.dsh', 'skills'),
  ]
  for (const dir of dirs) {
    let names = []
    try {
      names = fs.readdirSync(dir)
    } catch {
      continue
    }
    for (const name of names) {
      if (name.startsWith('.')) continue
      let description = ''
      try {
        const text = fs.readFileSync(path.join(dir, name, 'SKILL.md'), 'utf8').slice(0, 3000)
        const match = text.match(/^---[\s\S]*?\n([\s\S]*?)\n---/)
        const front = match ? match[1] : ''
        const lines = front.split(/\r?\n/)
        const idx = lines.findIndex((line) => /^description:\s*/.test(line))
        if (idx >= 0) {
          let value = lines[idx].replace(/^description:\s*/, '').trim()
          // YAML 的 > / | 折叠块：把后面缩进的行接上
          if (value === '>' || value === '|' || value === '>-' || value === '|-') {
            const parts = []
            for (let i = idx + 1; i < lines.length; i += 1) {
              if (!/^\s+/.test(lines[i])) break
              parts.push(lines[i].trim())
            }
            value = parts.join(' ')
          }
          description = value.replace(/^["']|["']$/g, '').replace(/\s+/g, ' ').trim()
        }
      } catch {
        // 没有 SKILL.md 就用目录名
      }
      entries.push({ name, description: description.slice(0, 70) })
    }
  }
  return entries
}

// 已装插件的描述：先查插件目录缓存，查不到就读本机 node_modules 里的 package.json
export function describeInstalledPlugins(names) {
  const catalog = loadCache('plugin-catalog', null)
  const byNpm = new Map()
  for (const entry of catalog?.entries || []) {
    if (entry?.npm) byNpm.set(String(entry.npm).toLowerCase(), entry)
  }
  const result = []
  for (const name of names) {
    const key = String(name || '').toLowerCase()
    const entry = byNpm.get(key)
    let description = String(entry?.description || '')
    if (!description) description = packageDescription(name)
    result.push({ name, description: description.slice(0, 70) })
  }
  return result
}

function packageDescription(name) {
  if (!/^(@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*$/i.test(String(name))) return ''
  let profiles = []
  try {
    profiles = fs.readdirSync(path.join(os.homedir(), '.dsh', 'profiles'))
  } catch {
    return ''
  }
  for (const profile of profiles) {
    const dir = name.startsWith('@')
      ? path.join(os.homedir(), '.dsh', 'profiles', profile, 'node_modules', ...name.split('/'))
      : path.join(os.homedir(), '.dsh', 'profiles', profile, 'node_modules', name)
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))
      const text = String(pkg.description || pkg.title || '').replace(/\s+/g, ' ').trim()
      if (text) return text
    } catch {
      // 继续下一个 profile
    }
  }
  return ''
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
// 只在「高置信度重复」时硬过滤：浏览自动化、搜索、长期记忆、会话检索、上下文压缩。
// 其余重叠（办公、论文、图片）交给模型按已装能力清单判断，避免误杀不同用途的工具。
const CAPABILITY_RULES = [
  { id: '浏览器自动化', re: /browser|chrome|edge|playwright|浏览器|网页自动化|网页操作/i },
  { id: '搜索源', re: /搜索源|搜索引擎|web search|search engine|serp|免费搜索|联网搜索/i },
  { id: '长期记忆', re: /长期记忆|记忆库|记忆插件|memory|hindsight/i },
  { id: '会话检索', re: /会话检索|搜索历史会话|session search|session index|历史会话/i },
  { id: '上下文压缩', re: /上下文压缩|context[- ]compress|compress(ing)? context|压缩上下文/i },
]

function installedCapabilityIds(inventory) {
  const ids = new Set()
  const entries = [...(inventory?.plugins || []), ...(inventory?.skills || [])]
  for (const entry of entries) {
    const text = `${entry.name} ${entry.description || ''}`
    for (const rule of CAPABILITY_RULES) if (rule.re.test(text)) ids.add(rule.id)
  }
  return ids
}

function matchesInstalledCapability(candidate, ids) {
  const text = `${candidate.name} ${candidate.title || ''} ${candidate.description || ''}`
  for (const rule of CAPABILITY_RULES) {
    if (ids.has(rule.id) && rule.re.test(text)) return true
  }
  return false
}

export async function collectCandidates({ installedPlugins = new Set(), installedSkills = new Set(), alreadyPicked = new Set(), goals = [], inventory = null } = {}) {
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

  // 2) 本机技能市场（skills-management 的缓存）：GitHub 搜索限流时的兜底，也顺带扩大技能面
  try {
    const market = collectMarketSkills({ installedSkills, alreadyPicked })
    candidates.push(...market)
    sources.push({ name: '本地技能市场', ok: true, count: market.length })
  } catch (error) {
    sources.push({ name: '本地技能市场', ok: false, count: 0, error: error.message })
  }

  // 3) GitHub：技能仓库（只要真有 skill / agent 技能生态的，不搜「近期随便冒头的热门仓库」
  //    那些跟 DSH 无关，之前推上来一堆本地模型引擎、无关项目，就是这么来的）
  const skillQueries = [
    'topic:agent-skills stars:>300',
    'topic:claude-skills stars:>300',
    '"agent skills" in:name,description stars:>600',
    '"codex skills" in:name,description stars:>300',
    `topic:agent-skills stars:>80 created:>${since}`,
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
    await sleep(SEARCH_GAP_MS) // 未认证搜索接口 10 次/分钟，节奏放慢
  }

  // 4) GitHub：DSH 生态里的工具仓库（不是通用热门榜）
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
    await sleep(SEARCH_GAP_MS)
  }

  // 5) GitHub 热榜：只看「涨得快」，单独成区，不占安装推荐的名额
  let trending = []
  try {
    const excludeRepos = new Set(candidates.filter((candidate) => candidate.repo).map((candidate) => candidate.repo.toLowerCase()))
    trending = await collectTrendingRepos({ excludeRepos })
    sources.push({ name: 'GitHub 热榜', ok: true, count: trending.length, note: '按均速星/天，只做了解' })
  } catch (error) {
    sources.push({ name: 'GitHub 热榜', ok: false, count: 0, error: error.message })
  }

  // 排序取前 40 给模型：插件/技能/仓库三类各留位置，避免一边倒
  const unique = dedupe(candidates)
  // 用户明确要求：不要推和已装能力明显重复的东西。高置信度的几类直接在前端过滤，
  // 剩下的模糊重叠交给模型按「已装能力清单」判断。
  const capabilityIds = installedCapabilityIds(inventory)
  const filtered = capabilityIds.size
    ? unique.filter((candidate) => !matchesInstalledCapability(candidate, capabilityIds))
    : unique
  if (unique.length !== filtered.length) {
    sources.push({
      name: '与已装能力去重',
      ok: true,
      count: unique.length - filtered.length,
      note: [...capabilityIds].join(' / '),
    })
  }
  if (process.env.DSH_GH_DEBUG) {
    const counts = {}
    for (const candidate of filtered) counts[candidate.kind] = (counts[candidate.kind] || 0) + 1
    console.error('[debug] candidates', candidates.length, 'unique', unique.length, 'filtered', filtered.length, counts)
  }
  const byKind = { plugin: [], skill: [], repo: [] }
  for (const candidate of filtered) {
    if ((candidate.score || 0) < 8) continue
    byKind[candidate.kind]?.push(candidate)
  }
  for (const list of Object.values(byKind)) list.sort((a, b) => (b.score || 0) - (a.score || 0))
  const picked = [
    ...byKind.plugin.slice(0, 22),
    ...byKind.skill.slice(0, 12),
    ...byKind.repo.slice(0, 8),
  ].sort((a, b) => (b.score || 0) - (a.score || 0))

  // 目标加推：独立于上面 40 条，不挤占正常推荐；已进正常推荐的条目不再重复加推
  const pickedKeys = new Set(picked.slice(0, 40).map((candidate) => candidate.key))
  const goalCandidates = goals.length
    ? pickGoalCandidates(filtered.filter((candidate) => !pickedKeys.has(candidate.key)), goals)
    : []
  if (goals.length) {
    sources.push({ name: '目标加推', ok: true, count: goalCandidates.length, note: goals.join(' / ') })
  }

  return { candidates: picked.slice(0, 40), goalCandidates, trending, sources }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}
