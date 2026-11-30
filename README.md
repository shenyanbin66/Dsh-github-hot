# dsh-github-hot · GitHub 热门推荐

GitHub 上每周都在冒新的 DSH 插件和 agent 技能。翻榜单、点仓库、判断要不要装，一圈下来半小时就没了。这个插件把这一步接过去：侧栏一行「GitHub 热门推荐」，点开就是本周值得看的几样东西，带推荐星级、能干什么，以及「对你」有什么用。

位置在「技能中心」下面。

## 它跟普通榜单有什么不一样

- **会看你已经装了什么**。候选先去掉已装的、最近推过的、跟现有能力重叠的、带风险标记的，再交给模型写点评。
- **点评落到具体场景**。每条都写「对你：……」，说不清就直说「你大概率用不上」，不拿「提升效率」这类空话凑数。
- **能一键装**。插件走 DSH 插件管理器，技能包走 skills CLI；仓库类只给链接，不替你装。
- **数据不出本机**。历史、设置、缓存都在 `~/.dsh/storages/github-hot/`，没有云端账户。

## 页面怎么看

- **特别推荐**：每期最多三条，单独成卡，带主题色渐变。能不能上这块只看推荐星级和理由，不凑数；条目总数也不设上限，本期值得几条就放几条。
- **本期其余推荐**：按星级排的清单，每条直接写一行「对你：……」，说你什么场景会用到、能省哪一步；用不上就直说。点标题展开「能干什么 / 注意」。
- 每条标题下都标着原名（npm 包名或 `owner/repo`），展开后还有 GitHub 仓库和 npm 页链接，想看细节直接点过去。
- **能力目标**：设置里可以填最多 3 条「想提升的能力」，比如「科研绘图」。下一期会在正常推荐之外，额外加推 2 到 3 条贴着目标挑的条目，单独成区；正常推荐一条都不会少。
- 模型点评失败时，这一期降到「自动挑选」模式：不打特别推荐，星级统一降为参考值，页面顶部写明「本期模型点评没有成功」，并带上真实原因（鉴权失败、额度不足、网络超时之类），不假装是个性化推荐。
- **历史期数**：右边栏，每期都留着，点一下就切过去看。
- **设置**：右上角「设置」，可以关掉自动更新、改周几几点、选点评用的模型、填能力目标。

## 它每周做什么

1. 抓 `awesome-dsh-plugin.com/plugins.json`（一万三千多个 DSH 插件的社区目录）。
2. 用 GitHub 搜索 API 找近期冒头的技能仓库（`topic:agent-skills` / `topic:claude-skills`）。
3. 用 GitHub 搜索 API 找近期热门仓库（建仓 120 天内、star 高）。
4. 去掉已装的、最近 8 期推过的、有风险标记的、跟已有插件重叠的。
5. 把候选事实交给模型写点评：打 1–5 星、挑出特别推荐，每条写清「是什么 / 能干什么 /
   对你有什么用 / 注意」。其中「对你」必须落到具体场景，写不出场景就直说用不上。
   如果设置里填了「能力目标」，会另外挑一批贴着目标的关键词候选，让模型加推 2–3 条。
6. 存成新一期，写进 `~/.dsh/storages/github-hot/issues/`。模型输出改用一行一个 JSON
   （JSONL），某一行坏了不影响其他条目；模型调用失败（鉴权 / 额度 / 网络）会显示真实原因，
   整期都没解析出来时原文存到 `debug/` 方便排查。

安装规格永远取自抓来的事实（npm 包名+版本、owner/repo），模型只负责评价和措辞，
不会出现「模型编了个包名，按钮装上去」这种事。

## 消耗估算

| 项目 | 每次 |
|---|---|
| 抓取（目录 JSON、GitHub API） | 0 token |
| 模型输入（系统提示词 + 26 条候选事实） | 约 2–3k token |
| 模型输出（6–12 条 × 四句短评） | 约 1.5–2k token |
| **一期合计** | **约 3.5–5k token** |

一年 52 期，约 20 万 token。手动点「立即更新」也算一次。

## 安装 / 卸载

插件是本地源码，用 profile 的 `link:` 依赖接入（和 dsh-screenshot 一样）：

```jsonc
// ~/.dsh/profiles/desktop/package.json
{
  "dependencies": { "dsh-github-hot": "link:D:/Deepseek Harness/插件/dsh-github-hot" },
  "dsh": { "profile": { "bundles": ["...", "dsh-github-hot"] } }
}
```

然后在 profile 目录跑一次 `pnpm install`，重启 DSH 生效。

卸载：把上面两处删掉，再 `pnpm install`、重启。数据不会自己删，要清历史就删
`~/.dsh/storages/github-hot/`。

## 数据与安全

- 所有数据只存在本机 `~/.dsh/storages/github-hot/`，不上传。
- 点评用的模型只会收到候选事实（名称、简介、star、下载量）和你已装插件/技能的名称清单，不会读到你的文件内容。
- 插件自身的 HTTP 接口只接受 `127.0.0.1` 的本机同源请求（校验 Host / Origin /
  `sec-fetch-site`），别的网页打不进来。
- 「下载安装」只做两件事：调 DSH 插件管理器 `installBundle(npm包@版本)`，或者跑
  `npx skills add owner/repo --skill ...`。命令里的仓库名和技能名都先过正则校验。
- 目录里带能力红线（`capabilityRedLines`）的条目直接不进候选；仓库推荐不提供一键安装，
  只给链接，自己去看。

## 目录结构

```
dsh-github-hot/
├── package.json          # main = lib/index.js，dsh.client 指向 lib/client.js
├── cordis.patch.yml      # bundle patch：把自己 insert 进配置树
└── lib/
    ├── index.js          # 宿主半：HTTP 接口、调度、安装
    ├── sources.js        # 候选收集：插件目录 + GitHub 搜索
    ├── curate.js         # 提示词、模型输出解析、兜底生成
    ├── store.js          # 设置 / 历史期 / 缓存，落在 DSH storages 下
    ├── client.js         # 浏览器半：侧栏入口 + 主页面 + 样式
    └── seed/issue-1.json # 首期种子数据（第一次安装时落地一次）
```

## 接口（宿主半）

前缀 `/github-hot/api`：

| 方法 | 路径 | 作用 |
|---|---|---|
| GET | `/state` | 设置、所有期摘要、最新一期全文、下次更新时间 |
| GET | `/issue?id=` | 某一期全文（不传 id 取最新） |
| GET | `/models` | 可用 provider 与模型列表 |
| POST | `/settings` | 改设置（enabled / weekday / time / provider / model / goals） |
| POST | `/run` | 立即生成一期（后台跑，接口立刻返回） |
| POST | `/install` | `{issueId, key}`，装某一条 |

## 已知边界

- GitHub 搜索接口未认证限 10 次/分钟；本插件每期只搜 5 次，够用。设了
  `GITHUB_TOKEN` 环境变量会自动带上，额度更高。如果连续手动更新太频繁、被 GitHub
  限流（403），这一期会降级成「插件目录 + 缓存」，质量下降但不报错、不中断更新。
- 插件安装没有实时 HMR 时返回 `restart-required`，页面会提示重启。
- 技能安装默认直接 `git clone`；国内网络下 `github.com:443` 经常连不上，这时会自动改用
  `codeload.github.com` 的 tar.gz 压缩包下载后再本地安装（同样装进 `~/.agents/skills`）。
  两条路都失败时，错误提示里会带具体原因，方便判断是网络还是仓库问题。
- 首次安装会写入 `~/.dsh/storages/github-hot/.seed-installed` 标记，之后再也不会自动
  复活首期（删了就是删了）。
