// ── 推荐文案生成 ────────────────────────────────────────────────────────────
// 抓取只会产生「候选事实」（名字、star、下载量、目录里的描述、安装规格）。
// 这里把事实交给 LLM，让它挑 6–8 个、打 1–5 星、写四段短文案。安装规格永远
// 取自候选事实本身，LLM 只负责评价与措辞，绝不允许它编造包名。

const MAX_ITEMS = 12
const MAX_SPOTLIGHT = 3

const SYSTEM_PROMPT = [
  '你是 DeepSeek Harness（简称 DSH）社区的选品编辑，为一位中国用户做每周「GitHub 热门推荐」。',
  '这位用户已装 DSH 插件：dshmarket(插件市场)、dsh-deepread、dsh-screenshot、skills-management(技能市场)、dsh-better-sidebar、dsh-bloom-theme、dsh-boot-animation、billion-context(上下文压缩)、dsh-context、dsh-unlag、dsh-computer-use-win(Windows 桌面操作)、dsh-pet、skill-explorer(技能中心)、remote-web-ui、aliyun provider、office 预览；',
  '已装 skill 约 44 个，含 nature-writing/nature-polishing/nature-shared、humanizer-zh、office 系列、drawio、matlab、origin-*、ppt-master、research、code-review、tdd、agent-browser、frontend-design 等。',
  '他的偏好：学术写作与论文（nature/CCF/LaTeX/文献检索/绘图）、Office 文档（Word/Excel/PPT/PDF 转换与提取）、中文写作润色、Windows 桌面自动化、研究资料整理；讨厌装了用不上的花哨工具。',
  '',
  '任务：从候选清单里挑出最值得装的条目（插件/技能包/仓库），用中文写本期推荐。',
  '要求：',
  '1. 只输出 JSON，不要任何解释或 Markdown 代码块。',
  '2. 每条文案必须落在候选事实之内，不许编造功能、数据、star 数。',
  '3. 星级按「对他这个人的实际价值」打，1=可有可无，3=值得看看，5=装了就回不去；不要人人四星。',
  '4. spotlight 表示「本期特别推荐」：4–5 星、理由足够硬才标，最多 3 条，其余为 false。不许为了凑数硬标。',
  '5. 数量不设硬上限：本期值得几条就写几条（一般 6–12 条，别为了凑数硬塞）。优先选能一键安装的条目；纯仓库项目除非确实独特，最多 2 条。',
  '6. 已装过的、和已有插件功能重叠的不要选（清单里已排除，别再脑补）。',
  '7. 文案风格：编辑口吻，短句，克制，别用「赋能/闭环/一站式/神器」这类词。',
  '8. 若候选里有 skill 包，说明它能补上他缺的哪种能力。',
  '',
  '输出格式：',
  '{"intro":"本期一句话导语（≤50字）","items":[{"key":"候选里的 key","rating":4,"spotlight":false,"summary":"是什么（≤40字）","ability":"装/用之后能干什么（≤60字）","fit":"为什么适合这位用户（≤50字）","risk":"注意点/代价；没有就写无（≤40字）"}]}',
].join('\n')

function clip(text, max) {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim()
  return value.length > max ? `${value.slice(0, max - 1)}…` : value
}

function candidateLine(index, c) {
  const parts = [`#${index + 1}`, `[${c.kind}]`, `key=${c.key}`]
  if (c.repo) parts.push(`repo=${c.repo}`)
  if (c.npm) parts.push(`npm=${c.npm}${c.version ? `@${c.version}` : ''}`)
  if (c.stars) parts.push(`stars=${c.stars}`)
  if (c.downloads) parts.push(`downloads=${c.downloads}`)
  if (c.added) parts.push(`added=${c.added}`)
  parts.push(`desc=${clip(c.description, 150)}`)
  return parts.join(' | ')
}

export function buildMessages(candidates) {
  const list = candidates.slice(0, 26).map((candidate, index) => candidateLine(index, candidate)).join('\n')
  return [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: `候选清单（共 ${Math.min(candidates.length, 26)} 条）：\n${list}\n\n请输出 JSON。` },
  ]
}

function stripFence(text) {
  const trimmed = String(text || '').trim()
  const start = trimmed.indexOf('{')
  const end = trimmed.lastIndexOf('}')
  if (start === -1 || end === -1 || end <= start) return null
  return trimmed.slice(start, end + 1)
}

export function parseModelJson(text) {
  const json = stripFence(text)
  if (!json) return null
  try {
    return JSON.parse(json)
  } catch {
    // 常见小毛病：中文引号、尾逗号。做一次温和修复再试。
    const repaired = json
      .replace(/[\u201c\u201d]/g, '"')
      .replace(/,\s*([}\]])/g, '$1')
    try {
      return JSON.parse(repaired)
    } catch {
      return null
    }
  }
}

/** LLM 文本 → 结构化条目；只保留候选里真实存在的 key，安装规格/数据全部回填事实。 */
export function mergeModelOutput(parsed, candidateMap) {
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.items)) return null
  const seen = new Set()
  const items = []
  for (const raw of parsed.items) {
    if (!raw || typeof raw !== 'object') continue
    const candidate = candidateMap.get(String(raw.key || ''))
    if (!candidate || seen.has(candidate.key)) continue
    seen.add(candidate.key)
    const rating = Math.max(1, Math.min(5, Math.round(Number(raw.rating) || 3)))
    items.push({
      key: candidate.key,
      kind: candidate.kind,
      name: candidate.name,
      title: candidate.title || candidate.name,
      url: candidate.url || '',
      repo: candidate.repo || '',
      npm: candidate.npm || '',
      version: candidate.version || '',
      installSpec: candidate.installSpec || '',
      stars: candidate.stars || 0,
      downloads: candidate.downloads || 0,
      added: candidate.added || '',
      skills: Array.isArray(candidate.skills) ? candidate.skills.slice(0, 30) : [],
      rating,
      spotlight: Boolean(raw.spotlight) && rating >= 4,
      summary: clip(raw.summary, 60),
      ability: clip(raw.ability, 90),
      fit: clip(raw.fit, 80),
      risk: clip(raw.risk || '无', 60),
    })
    if (items.length >= MAX_ITEMS) break
  }
  if (items.length < 3) return null
  // 特别推荐最多 2 条：按星级从高到低保留
  let spotlightLeft = MAX_SPOTLIGHT
  for (const item of [...items].sort((a, b) => b.rating - a.rating)) {
    if (item.spotlight && spotlightLeft > 0) spotlightLeft -= 1
    else item.spotlight = false
  }
  items.sort((a, b) => b.rating - a.rating)
  return { intro: clip(parsed.intro || '', 60), items }
}

/** 兜底：LLM 不可用时，用候选事实机械生成一期（文案用目录描述，标注为自动模式）。 */
export function buildFallbackIssue(candidates) {
  const picked = candidates.filter((c) => c.kind !== 'repo').slice(0, 6)
  if (!picked.length) return null
  const items = picked.map((candidate, index) => ({
    key: candidate.key,
    kind: candidate.kind,
    name: candidate.name,
    title: candidate.title || candidate.name,
    url: candidate.url || '',
    repo: candidate.repo || '',
    npm: candidate.npm || '',
    version: candidate.version || '',
    installSpec: candidate.installSpec || '',
    stars: candidate.stars || 0,
    downloads: candidate.downloads || 0,
    added: candidate.added || '',
    skills: Array.isArray(candidate.skills) ? candidate.skills.slice(0, 30) : [],
    rating: index === 0 ? 4 : 3,
    spotlight: index === 0,
    summary: clip(candidate.description || candidate.name, 60),
    ability: '装好后可在 DSH 里直接使用（本期由规则生成，未经过模型点评）。',
    fit: '根据 star / 下载量与关键词匹配挑出。',
    risk: '自动模式，未做逐条人工复核。',
  }))
  return { intro: '本期自动生成（模型暂不可用）。', items }
}

/** 收集流式回复，返回 { text, usage }。 */
export async function collectStream(llm, config, messages) {
  let text = ''
  let usage = null
  for await (const chunk of llm.stream({ provider: config.provider, model: config.model, messages })) {
    if (!chunk || typeof chunk !== 'object') continue
    if (chunk.type === 'text-delta' && typeof chunk.text === 'string') text += chunk.text
    else if (chunk.type === 'usage' && chunk.usage) usage = chunk.usage
  }
  return { text, usage }
}

/** 选一个可用的执行模型：设置里的优先，否则 DSH 默认的 opencode-go/deepseek-v4.1-flash，再否则第一个可用模型。 */
export async function resolveModel(llm, settings) {
  const providers = await llm.listProviders()
  if (!Array.isArray(providers) || providers.length === 0) return null
  const usable = []
  for (const provider of providers) {
    try {
      const models = await llm.listModels(provider.id)
      for (const model of models || []) usable.push({ provider: provider.id, model: model.id, name: model.name || model.id })
    } catch {
      // 某个 provider 查不到模型就跳过，不影响整体
    }
  }
  if (!usable.length) return null
  if (settings?.provider && settings?.model) {
    const exact = usable.find((m) => m.provider === settings.provider && m.model === settings.model)
    if (exact) return exact
  }
  const preferred = usable.find((m) => m.provider === 'opencode-go' && m.model === 'deepseek-v4.1-flash')
  if (preferred) return preferred
  return usable[0]
}
