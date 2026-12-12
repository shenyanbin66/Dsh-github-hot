// ── 推荐文案生成 ────────────────────────────────────────────────────────────
// 抓取只会产生「候选事实」（名字、star、下载量、目录里的描述、安装规格）。
// 这里把事实交给 LLM，让它挑 6–8 个、打 1–5 星、写四段短文案。安装规格永远
// 取自候选事实本身，LLM 只负责评价与措辞，绝不允许它编造包名。

const MAX_ITEMS = 12
const MAX_SPOTLIGHT = 3

const SYSTEM_PROMPT = [
  '你是 DeepSeek Harness（简称 DSH）社区的选品编辑，为一位中国用户做每周「GitHub 热门推荐」。',
  '他的日常：写论文和做科研（nature 系列、CCF、LaTeX、文献检索、绘图、审稿回复）、处理 Office 文档（Word/Excel/PPT/PDF）、中文写作与润色、Windows 桌面自动化、整理研究资料；也在开发 DSH 插件。',
  '他判断一个东西值不值得装，只看一件事：在他自己的具体工作里，什么时候会真的点开它。功能列表写得再全，用不上就是零分。',
  '',
  '任务：从候选清单里挑出值得装的条目，用中文写本期推荐。',
  '要求：',
  '1. 输出 JSONL：一行一个 JSON 对象，不要数组、不要代码块、不要任何解释。第一行可选 {"intro":"..."}，之后每个推荐一行。',
  '2. 每条文案必须落在候选事实之内，不许编造功能、数据、star 数；候选描述看不清能力时，就写「候选描述只说了 X，具体用法得点开仓库看」，不要替它补功能。',
  '3. rating 按「对他这个人的实际价值」打：1=用不上，3=值得看看，5=装了就回不去；不要人人四星。',
  '4. summary 是列表上的一行简介，必须让人不认识这个项目也能一眼看懂「它是什么、给谁用」（≤32 字，别堆形容词）。',
  '5. detail 是点开后的详细介绍（60–140 字，2–4 句）：先说它把什么变成了什么，再说没有它时他得怎么做，最后说和已有工具差在哪。只写候选事实支持得了的内容。',
  '6. gains 是 2–3 条「具体能帮你做什么」，每条 ≤40 字，要写成动作或产出（例如「把 30 篇 PDF 建成可检索索引，回答时自动带出处」），不许写「提升效率」「更方便」这类空话。',
  '7. fit 是重点：写「他在什么具体场景下会用到它、能省掉哪一步」，像同事推荐工具那样说人话（≤60 字）。如果确实用不上，就直接写「你大概率用不上：…」并把 rating 压到 1–2。',
  '8. how 写「装好后怎么开始用」，一句就够（≤50 字）；候选里看不出步骤就写「装好后按仓库 README 配置」。',
  '9. notFor 写「什么情况下别装」（≤45 字），没看出明显不适合就写「暂时没有明显不适合」。',
  '10. risk 写代价/注意（没有就写无，≤40 字）。',
  '11. spotlight 只给 4–5 星且理由够硬的，最多 3 条，其余 false。',
  '12. 正常推荐写 8–12 条，最少 4 条。候选 40 条已经按方向、下载量和新鲜度筛过，不是全库乱抓；只能选出五六条时，先回头检查组里有没有被「重复」误杀的。确实凑不满 4 条，才允许少写，但必须在 intro 里用一句话说明原因（例如「本期候选里能打的不多」），不能默默少写。',
  '13. 判断重复看的是「能力」，不是名字。搜索源、浏览器驱动、文档转换、论文精读/文献管理、长期记忆、论文配图、Office 预览、会话检索这些，他大多已经有；同类能力就跳过。只有明显多出他没有的能力才推荐，并在 fit 或 detail 里写明「比现有的 X 多什么」。',
  '14. 编辑口吻，短句，克制；别用「赋能/闭环/一站式/神器」这类词。',
  '15. 这是扩能力边界的推荐，不是热闹榜：音乐、聊天、量化交易、游戏、刷量工具这类与他工作无关的，直接跳过；下载量低于 5000 且 star 低于 100 的，除非正好补上他明确缺的能力，否则别选。宁可 6 条都让他想装，不要 12 条凑数；但正常推荐不要低于 4 条。',
  '16. 优先「下载量高、最近还在更新、正好补上他缺的那块」的项目；如果一条只是现有工具的平替，不选。',
  '17. 本期提示词会附上他已装的插件和技能清单，那是判断重复的唯一依据；清单里没有的同类能力，不要假设他有，也不要假设他没有。',
  '18. 同一类能力最多推一条（记忆、搜索、浏览器、文档转换、论文精读、视频理解、会话检索…）。两条功能撞车时，只留下载量/口碑更好的那条，不要一次推两个同类让他在里面挑。',
  '19. 候选里的 [trending] 是 GitHub 最近涨得快的项目，放进「热榜」区，不是安装推荐：挑 3–5 条，写 what（它是什么，≤40 字）和 whyHot（为什么值得知道，≤50 字，比如新玩法、被大量讨论、代表某个方向）。不要给 trending 条目打星级、写 fit 或建议安装。',
  '',
  '每行格式：{"key":"候选里的 key","rating":4,"spotlight":false,"summary":"是什么","detail":"详细介绍","gains":["能帮什么1","能帮什么2"],"fit":"对你","how":"怎么开始","notFor":"什么时候别装","risk":"注意"}',
  '加推条目多一个字段："section":"goal"，fit 里要写清匹配的能力目标；加推不占正常推荐的名额。',
  '热榜条目格式：{"key":"trending:owner/repo","section":"trending","what":"它是什么","whyHot":"为什么值得知道"}',
].join('\n')

// 把「已经装了什么」压成一段人话清单，让模型按能力判重，而不是靠名字猜
function inventoryBlock(inventory) {
  const plugins = Array.isArray(inventory?.plugins)
    ? inventory.plugins.filter((entry) => entry.description).slice(0, 34)
    : []
  const skills = Array.isArray(inventory?.skills) ? inventory.skills.slice(0, 64) : []
  if (!plugins.length && !skills.length) return ''
  const line = (entry) => `${entry.name}${entry.description ? `（${clip(entry.description, 50)}）` : ''}`
  const parts = ['', '他当前已装的能力（判断「是否重复」的依据）：']
  if (plugins.length) parts.push(`插件：${plugins.map(line).join('；')}`)
  if (skills.length) parts.push(`技能：${skills.map(line).join('；')}`)
  return parts.join('\n')
}

function clip(text, max) {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim()
  return value.length > max ? `${value.slice(0, max - 1)}…` : value
}

function candidateLine(index, c, withNumber = true) {
  const parts = []
  if (withNumber) parts.push(`#${index + 1}`)
  parts.push(`[${c.kind}]`, `key=${c.key}`)
  if (c.repo) parts.push(`repo=${c.repo}`)
  if (c.npm) parts.push(`npm=${c.npm}${c.version ? `@${c.version}` : ''}`)
  if (c.stars) parts.push(`stars=${c.stars}`)
  if (c.downloads) parts.push(`downloads=${c.downloads}`)
  if (c.added) parts.push(`added=${c.added}`)
  parts.push(`desc=${clip(c.description, 150)}`)
  return parts.join(' | ')
}

export function buildMessages(candidates, goals = [], goalCandidates = [], inventory = null, trending = []) {
  const list = candidates.slice(0, 40).map((candidate, index) => candidateLine(index, candidate)).join('\n')
  const goalList = goalCandidates.slice(0, 8).map((candidate, index) => `G${index + 1} | 目标=${candidate.goal} | ${candidateLine(index, candidate, false)}`).join('\n')
  const goalNote = Array.isArray(goals) && goals.length
    ? [
      '',
      `他最近想提升的能力：${goals.join('、')}。`,
      '加推区只从下面的 G 组里挑 2–3 条最贴合的，写清「为什么这条能帮他练这项能力」，加推条目要带 "section":"goal"。',
      '正常推荐照常写，不能因为加推而减少或压缩。',
      goalList ? `\nG 组候选：\n${goalList}` : '\n（本期没有找到贴合目标的候选，加推区留空。）',
    ].join('\n')
    : ''
  const trendList = Array.isArray(trending) && trending.length
    ? trending.slice(0, 8).map((candidate, index) => `T${index + 1} | ${candidateLine(index, candidate, false)} | 上线=${candidate.ageDays}天 | 均速=${candidate.velocity}/天`).join('\n')
    : ''
  const trendNote = trendList
    ? [
      '',
      '热榜候选（T 组，只写 what / whyHot，不给星级、不建议安装）：',
      trendList,
      '从 T 组挑 3–5 条放进热榜区，每条带 "section":"trending"。',
    ].join('\n')
    : ''
  // DSH 的 llm.stream 要求 message.content 是内容块数组（纯字符串会在适配器里报 content.some is not a function），
  // 系统提示走 request 级 system 字段，不混在 messages 里。
  return {
    system: SYSTEM_PROMPT + inventoryBlock(inventory),
    messages: [{
      role: 'user',
      content: [{ type: 'text', text: `候选清单（共 ${Math.min(candidates.length, 40)} 条）：\n${list}${goalNote}${trendNote}\n\n请输出 JSONL。` }],
    }],
  }
}

function tryParseObject(line) {
  const cleaned = String(line || '').trim().replace(/^[-*]\s*/, '')
  if (!cleaned || cleaned.startsWith('```')) return null
  const repaired = cleaned
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/,\s*([}\]])/g, '$1')
  try {
    return JSON.parse(repaired)
  } catch {
    // 行首/行尾可能带说明文字，截第一个 { 到最后一个 }
  }
  const start = repaired.indexOf('{')
  const end = repaired.lastIndexOf('}')
  if (start === -1 || end <= start) return null
  try {
    return JSON.parse(repaired.slice(start, end + 1))
  } catch {
    return null
  }
}

/**
 * 模型输出 → { intro, items }。优先按 JSONL 逐行解析（一行坏了不影响其他行），
 * 再退回头整段 JSON。返回 null 表示一个字都没解析出来。
 */
export function parseModelOutput(text) {
  const items = []
  let intro = ''
  for (const line of String(text || '').split(/\r?\n/)) {
    const parsed = tryParseObject(line)
    if (!parsed) continue
    if (!intro && typeof parsed.intro === 'string') intro = parsed.intro
    if (Array.isArray(parsed.items)) items.push(...parsed.items)
    else if (parsed.key) items.push(parsed)
  }
  if (!items.length) {
    const blob = tryParseObject(String(text || ''))
    if (blob) {
      if (!intro && typeof blob.intro === 'string') intro = blob.intro
      if (Array.isArray(blob.items)) items.push(...blob.items)
    }
  }
  if (!items.length) {
    // 模型偶尔还是按「数组」老习惯输出，兜一下
    const raw = String(text || '')
    const start = raw.indexOf('[')
    const end = raw.lastIndexOf(']')
    if (start !== -1 && end > start) {
      try {
        const arr = JSON.parse(raw.slice(start, end + 1))
        if (Array.isArray(arr)) items.push(...arr.filter((entry) => entry && typeof entry === 'object'))
      } catch {
        // 还是解析不了就返回 null，让上层走规则兜底
      }
    }
  }
  return items.length ? { intro, items } : null
}

/** LLM 文本 → 结构化条目；只保留候选里真实存在的 key，安装规格/数据全部回填事实。 */
export function mergeModelOutput(parsed, candidateMap, trendingMap = new Map()) {
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.items)) return null
  const list = [...candidateMap.values()]
  // 模型常见写错法：省略 plugin:/skill: 前缀、用 npm 包名、用 repo、用清单里的 #序号。
  // 这里建别名表做一次归一化，否则一行 key 写错就整轮丢弃。
  const alias = new Map()
  const put = (value, candidate) => {
    const key = String(value || '').trim().toLowerCase()
    if (key && !alias.has(key)) alias.set(key, candidate)
  }
  const goalList = list.filter((entry) => entry.goal)
  list.forEach((candidate, index) => {
    for (const value of [candidate.key, candidate.npm, candidate.repo, `#${index + 1}`]) put(value, candidate)
    if (candidate.npm && candidate.version) put(`${candidate.npm}@${candidate.version}`, candidate)
    if (candidate.goal) put(`g${goalList.indexOf(candidate) + 1}`, candidate)
  })
  const trendAlias = new Map()
  for (const candidate of trendingMap.values()) {
    for (const value of [candidate.key, candidate.repo, candidate.name]) {
      const key = String(value || '').trim().toLowerCase()
      if (key && !trendAlias.has(key)) trendAlias.set(key, candidate)
    }
  }
  const seen = new Set()
  const seenTrending = new Set()
  const items = []
  const goalItems = []
  const trendingItems = []
  for (const raw of parsed.items) {
    if (!raw || typeof raw !== 'object') continue
    if (raw.section === 'trending') {
      if (trendingItems.length >= 6) continue
      const candidate = trendAlias.get(String(raw.key || '').trim().toLowerCase())
      if (!candidate || seenTrending.has(candidate.key)) continue
      seenTrending.add(candidate.key)
      trendingItems.push({
        key: candidate.key,
        kind: 'trending',
        name: candidate.name,
        repo: candidate.repo,
        url: candidate.url,
        stars: candidate.stars || 0,
        ageDays: candidate.ageDays || 0,
        velocity: candidate.velocity || 0,
        added: candidate.added || '',
        description: candidate.description || '',
        what: clip(raw.what || candidate.description || candidate.name, 70),
        whyHot: clip(raw.whyHot || '', 90),
      })
      continue
    }
    const candidate = alias.get(String(raw.key || '').trim().toLowerCase())
    if (!candidate || seen.has(candidate.key)) continue
    seen.add(candidate.key)
    const wantsGoal = (raw.section === 'goal' || raw.goal === true) && Boolean(candidate.goal)
    const target = wantsGoal ? goalItems : items
    if (target.length >= (wantsGoal ? 3 : MAX_ITEMS)) continue
    const rating = Math.max(1, Math.min(5, Math.round(Number(raw.rating) || 3)))
    // 「必须精」：模型自己打了 1 星、或明说用不上的，不占页面名额
    if (rating <= 1) continue
    if (rating <= 2 && /用不上/.test(String(raw.fit || ''))) continue
    const entry = {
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
      summary: clip(raw.summary || candidate.description || candidate.title || candidate.name, 60),
      detail: clip(raw.detail || '', 240),
      gains: Array.isArray(raw.gains)
        ? raw.gains.map((gain) => clip(gain, 60)).filter(Boolean).slice(0, 3)
        : [],
      ability: clip(raw.ability || '', 90),
      fit: clip(raw.fit, 100),
      how: clip(raw.how || '', 80),
      notFor: clip(raw.notFor || '', 80),
      risk: clip(raw.risk || '无', 60),
    }
    if (wantsGoal) entry.goal = candidate.goal
    target.push(entry)
  }
  // 有 1 条能对上就先出一期（模型偶尔只写加推区），全部为空才算失败
  if (!items.length && !goalItems.length) return null
  // 特别推荐最多 3 条：按星级从高到低保留
  let spotlightLeft = MAX_SPOTLIGHT
  for (const item of [...items].sort((a, b) => b.rating - a.rating)) {
    if (item.spotlight && spotlightLeft > 0) spotlightLeft -= 1
    else item.spotlight = false
  }
  items.sort((a, b) => b.rating - a.rating)
  goalItems.sort((a, b) => b.rating - a.rating)
  return {
    intro: clip(parsed.intro || '', 60),
    items,
    goalItems,
    trendingItems,
    stats: { requested: parsed.items.length, matched: items.length + goalItems.length, trending: trendingItems.length },
  }
}

/** 兜底：模型不可用时，只按热度排几条，明确标注「没有个性化点评」。 */
export function buildFallbackIssue(candidates, goals = [], goalCandidates = [], trending = []) {
  const toItem = (candidate) => ({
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
    rating: 3,
    spotlight: false,
    summary: clip(candidate.description || candidate.name, 60),
    detail: '本期模型点评失败，这一条只按热度选出，没有判断它到底能帮你做什么。点开仓库看 README 最靠谱。',
    gains: [],
    ability: '装上后可以按项目说明使用；本期没有模型点评，具体能力请点开仓库确认。',
    fit: '自动挑选：本期模型点评失败，只按热度和关键词选了几条，没判断是否适合你。',
    how: '',
    notFor: '',
    risk: '未做个性化评估，建议先看仓库和 README 再决定装不装。',
  })
  const picked = candidates.filter((c) => c.kind !== 'repo').slice(0, 6)
  if (!picked.length) return null
  const pickedKeys = new Set(picked.map((candidate) => candidate.key))
  const goalItems = goalCandidates
    .filter((c) => c.kind !== 'repo' && !pickedKeys.has(c.key))
    .slice(0, 3)
    .map((candidate) => ({
      ...toItem(candidate),
      goal: candidate.goal,
      fit: `目标相关：按「${candidate.goal}」挑的，但本期模型点评失败，没有判断它是否真的适合你。`,
    }))
  return {
    intro: '本期自动生成：模型点评没有成功，只按热度挑了几条，参考价值有限。',
    items: picked.map(toItem),
    goalItems: goals.length ? goalItems : [],
    trendingItems: (trending || []).slice(0, 5).map((candidate) => ({
      key: candidate.key,
      kind: 'trending',
      name: candidate.name,
      repo: candidate.repo,
      url: candidate.url,
      stars: candidate.stars || 0,
      ageDays: candidate.ageDays || 0,
      velocity: candidate.velocity || 0,
      added: candidate.added || '',
      description: candidate.description || '',
      what: clip(candidate.description || candidate.name, 70),
      whyHot: '自动挑选：本期模型点评失败，只按均速排了前几条，没有解释。',
    })),
  }
}

const RETRYABLE_CODES = new Set(['RATE_LIMIT', 'EMPTY_RESPONSE', 'TIMEOUT', 'NETWORK'])

/**
 * 收集流式回复，返回 { text, usage }。
 * 关键：适配器失败不是 throw，而是一个 finish 分片（reason.kind === 'error'），
 * 以前只收 text-delta，会把「鉴权失败/额度不足/空回复」统统当成「解析失败」。
 * 失败时抛带 code 的 Error，让上层把真实原因写进 sources 和页面。
 */
export async function collectStream(llm, config, messages, system) {
  const maxAttempts = 2
  let lastError = null
  let maxTokens = config.maxTokens || 8192
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    let text = ''
    let usage = null
    let failure = null
    let truncated = false
    try {
      const options = {
        provider: config.provider,
        model: config.model,
        messages,
        maxTokens,
      }
      // opencode-go 用 x-opencode-session 头做路由，缺了会直接 400 MissingSessionID
      if (config.sessionId) options.sessionId = config.sessionId
      if (system) options.system = system
      if (config.reasoningEffort) options.reasoningEffort = config.reasoningEffort
      for await (const chunk of llm.stream(options)) {
        if (!chunk || typeof chunk !== 'object') continue
        if (chunk.type === 'text-delta' && typeof chunk.text === 'string') {
          text += chunk.text
        } else if (chunk.type === 'block-end' && chunk.block?.type === 'text' && typeof chunk.block.text === 'string' && !text) {
          // 少数适配器不发 delta，只在块结束时给全文
          text += chunk.block.text
        } else if (chunk.usage && typeof chunk.usage === 'object') {
          usage = chunk.usage
        } else if (chunk.type === 'finish' && chunk.reason?.kind === 'error') {
          failure = chunk.reason.failure || { code: 'UNKNOWN', message: '模型调用失败' }
        } else if (chunk.type === 'finish' && chunk.reason?.kind === 'aborted') {
          failure = { code: 'ABORTED', message: '模型调用被中止（可能超时）' }
        } else if (chunk.type === 'finish' && chunk.reason?.kind === 'max-tokens') {
          // 输出被截断：已写出的完整行还能用，但必须标记，不能无声当成完整一期
          truncated = true
        }
      }
    } catch (error) {
      failure = { code: String(error?.code || 'STREAM_ERROR'), message: String(error?.message || error) }
    }
    if (!failure && text.trim()) return { text, usage, truncated }
    if (!failure) failure = { code: 'EMPTY_RESPONSE', message: '模型返回了空文本' }
    const detail = failure.detail || failure
    const error = new Error(detail.message || detail.code || '模型调用失败')
    error.code = detail.code || failure.code || 'UNKNOWN'
    lastError = error
    // 有的模型不接受大于自身 maxOutputTokens 的 maxTokens；只在能确认是长度上限时降档重试
    const tooManyTokens = String(error.code) === 'INVALID_MODEL_MAX_TOKENS'
      || (/INVALID_REQUEST/i.test(String(error.code)) && /max[_ ]?tokens|max output/i.test(String(error.message)))
    if (tooManyTokens && maxTokens > 4096) {
      maxTokens = 4096
      continue
    }
    if (!RETRYABLE_CODES.has(String(error.code)) || attempt === maxAttempts) break
    await new Promise((resolve) => setTimeout(resolve, 2500))
  }
  throw lastError
}

/** 选可用的执行模型：设置里的优先，否则 DSH 默认的 opencode-go/deepseek-v4.1-flash，再否则依次兜底。 */
export async function resolveModels(llm, settings) {
  const providers = await llm.listProviders()
  if (!Array.isArray(providers) || providers.length === 0) return []
  const usable = []
  const seen = new Set()
  for (const provider of providers) {
    try {
      const models = await llm.listModels(provider.id)
      for (const model of models || []) {
        const key = `${provider.id}/${model.id}`
        if (seen.has(key)) continue
        seen.add(key)
        usable.push({ provider: provider.id, model: model.id, name: model.name || model.id })
      }
    } catch {
      // 某个 provider 查不到模型就跳过，不影响整体
    }
  }
  const ordered = []
  const take = (entry) => {
    if (entry && !ordered.some((item) => item.provider === entry.provider && item.model === entry.model)) ordered.push(entry)
  }
  if (settings?.provider && settings?.model) {
    take(usable.find((m) => m.provider === settings.provider && m.model === settings.model))
  }
  take(usable.find((m) => m.provider === 'opencode-go' && m.model === 'deepseek-v4.1-flash'))
  // 最多再补一个兜底模型；不再遍历全部 provider，避免一次失败变成一串真实调用和计费
  while (ordered.length < 2) {
    const next = usable.find((entry) => !ordered.some((item) => item.provider === entry.provider && item.model === entry.model))
    if (!next) break
    ordered.push(next)
  }
  return ordered.slice(0, 2)
}

export async function resolveModel(llm, settings) {
  const models = await resolveModels(llm, settings)
  return models[0] || null
}
