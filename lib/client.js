/**
 * dsh-github-hot —— 浏览器半。
 *
 * 侧栏一行「GitHub 热门推荐」，主区一页：本期特别推荐 + 排行清单 + 历史。
 * 只做展示与交互；抓取、生成、安装在宿主半（lib/index.js）。
 */
(function () {
  'use strict'

  window.__ModuleLoader__.load({
    id: 'dsh-github-hot',
    factory(require_) {
      const React = require_('react')
      const h = React.createElement
      const { useEffect, useCallback, useRef, useState } = React

      const NS = 'dsh-github-hot'
      const PANEL_ID = 'github-hot'
      const PANEL_ORDER = 31 // 技能中心是 30，紧挨着排在它下面
      const API_BASE = '/github-hot/api'
      const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
      const STYLE_ID = 'dsh-github-hot-style'

      const zh = { 'entry.label': 'GitHub 热门推荐' }
      const en = { 'entry.label': 'GitHub Picks' }

      // ── 数据访问 ──────────────────────────────────────────────────────────
      async function request(path, options) {
        const response = await fetch(`${API_BASE}${path}`, {
          headers: { 'content-type': 'application/json' },
          ...options,
        })
        let payload = null
        try {
          payload = await response.json()
        } catch {
          payload = null
        }
        if (!response.ok || !payload || payload.ok !== true) {
          const message = payload?.error?.message || `接口返回 HTTP ${response.status}`
          throw new Error(message)
        }
        return payload.value
      }

      function pad2(value) {
        return String(value).padStart(2, '0')
      }

      function formatDate(iso) {
        if (!iso) return ''
        const date = new Date(iso)
        if (Number.isNaN(date.getTime())) return ''
        return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`
      }

      function formatNext(iso) {
        if (!iso) return '自动更新已关闭'
        const date = new Date(iso)
        if (Number.isNaN(date.getTime())) return ''
        return `${formatDate(iso)} ${WEEKDAYS[date.getDay()]} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`
      }

      function compactNumber(value) {
        const number = Number(value) || 0
        if (number >= 100000000) return `${(number / 100000000).toFixed(1)} 亿`
        if (number >= 10000) return `${(number / 10000).toFixed(number >= 100000 ? 0 : 1)} 万`
        return String(number)
      }

      // ── 小组件 ────────────────────────────────────────────────────────────
      function Stars({ rating, large }) {
        const value = Math.max(0, Math.min(5, Number(rating) || 0))
        return h(
          'span',
          {
            className: large ? 'gh-stars gh-stars-lg' : 'gh-stars',
            role: 'img',
            'aria-label': `推荐指数 ${value} 星，满分 5 星`,
          },
          [0, 1, 2, 3, 4].map((index) =>
            h('span', { key: index, className: index < value ? 'gh-star is-on' : 'gh-star', 'aria-hidden': 'true' }, '★'),
          ),
        )
      }

      function KindChip({ kind }) {
        const label = kind === 'plugin' ? '插件' : kind === 'skill' ? '技能包' : '项目'
        return h('span', { className: `gh-chip gh-chip-${kind}` }, label)
      }

      function Metadata({ item }) {
        const parts = []
        if (item.stars) parts.push(`${compactNumber(item.stars)} star`)
        if (item.downloads) parts.push(`月下载 ${compactNumber(item.downloads)}`)
        if (item.version) parts.push(`v${item.version}`)
        if (!parts.length) return null
        return h(
          'span',
          { className: 'gh-meta' },
          parts.map((part, index) => h('span', { key: index }, part)),
        )
      }

      // 条目原名：模型只负责起标题，包名 / 仓库名照原样给出，方便自己去搜
      function sourceName(item) {
        const name = String(item?.name || item?.repo || item?.npm || '').trim()
        return name && name !== item.title ? name : ''
      }

      function repoHref(item) {
        const repo = String(item?.repo || '').trim()
        if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) return `https://github.com/${repo}`
        const url = String(item?.url || '').trim()
        if (/^https?:\/\/(?:www\.)?github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+/.test(url)) return url
        return ''
      }

      function DetailLinks({ item }) {
        const links = []
        const repo = repoHref(item)
        if (repo) links.push({ key: 'repo', label: '仓库 · 打开 GitHub 看详情', href: repo })
        if (item.npm) links.push({ key: 'npm', label: `npm · ${item.npm}`, href: `https://www.npmjs.com/package/${item.npm}` })
        if (!links.length) return null
        return h(
          'div',
          { className: 'gh-links' },
          links.map((link) =>
            h(
              'a',
              { key: link.key, className: 'gh-source-link', href: link.href, target: '_blank', rel: 'noreferrer' },
              link.label,
              h('span', { className: 'gh-source-arrow', 'aria-hidden': 'true' }, ' ↗'),
            ),
          ),
        )
      }

      // 点开后的详细介绍：简介段落 + 能帮你做什么 / 怎么开始 / 什么时候别装 / 注意
      function DetailBody({ item }) {
        const gains = Array.isArray(item.gains) && item.gains.length ? item.gains : (item.ability ? [item.ability] : [])
        const rows = []
        if (gains.length) {
          rows.push(
            h(
              'div',
              { key: 'gains' },
              h('dt', null, '能帮你做什么'),
              h('dd', null, h('ul', { className: 'gh-gains' }, gains.map((gain, index) => h('li', { key: index }, gain)))),
            ),
          )
        }
        if (item.how) rows.push(h('div', { key: 'how' }, h('dt', null, '怎么开始'), h('dd', null, item.how)))
        if (item.notFor) rows.push(h('div', { key: 'notfor' }, h('dt', null, '什么时候别装'), h('dd', null, item.notFor)))
        if (item.risk) rows.push(h('div', { key: 'risk' }, h('dt', null, '注意'), h('dd', null, item.risk)))
        return h(
          'div',
          { className: 'gh-detail-body' },
          item.detail ? h('p', { className: 'gh-detail-intro' }, item.detail) : null,
          rows.length ? h('dl', { className: 'gh-detail' }, rows) : null,
        )
      }

      function InstallButton(props) {
        const item = props.item
        const state = props.state
        const onInstall = props.onInstall
        if (!item.installable) {
          return h(
            'a',
            {
              className: 'gh-button gh-button-ghost',
              href: item.url,
              target: '_blank',
              rel: 'noreferrer',
            },
            '看仓库',
          )
        }
        if (item.installed || state === 'ok') {
          return h('span', { className: 'gh-button gh-button-done' }, '已安装')
        }
        if (state === 'busy') {
          return h(
            'span',
            { className: 'gh-button gh-button-busy', role: 'status' },
            h('span', { className: 'gh-spinner', 'aria-hidden': 'true' }),
            '安装中',
          )
        }
        return h(
          'button',
          {
            type: 'button',
            className: state && state.error ? 'gh-button gh-button-warn' : 'gh-button',
            onClick: () => onInstall(item),
          },
          state && state.error ? '重试' : '下载安装',
        )
      }

      function ErrorLine({ state }) {
        if (!state || typeof state !== 'object' || !state.error) return null
        return h('p', { className: 'gh-inline-error', role: 'alert' }, state.error)
      }

      // ── 特别推荐卡 ────────────────────────────────────────────────────────
      function SpotlightCard({ item, installState, onInstall }) {
        const [open, setOpen] = useState(false)
        return h(
          'article',
          { className: 'gh-spot' },
          h(
            'div',
            { className: 'gh-spot-top' },
            h('span', { className: 'gh-pin' }, '✦ 特别推荐'),
            h(Stars, { rating: item.rating, large: true }),
          ),
          h('h3', { className: 'gh-spot-title' }, item.title),
          sourceName(item) ? h('p', { className: 'gh-spot-source' }, h('code', null, sourceName(item))) : null,
          h('div', { className: 'gh-spot-kind' }, h(KindChip, { kind: item.kind }), h(Metadata, { item })),
          h('p', { className: 'gh-spot-summary' }, h('span', { className: 'gh-sum-label' }, '简介'), item.summary),
          h('p', { className: 'gh-use' }, h('span', { className: 'gh-use-label' }, '对你'), item.fit),
          h(ErrorLine, { state: installState }),
          h(
            'div',
            { className: 'gh-spot-foot' },
            h(
              'button',
              { type: 'button', className: 'gh-more', onClick: () => setOpen(!open), 'aria-expanded': open },
              open ? '收起' : '看详细介绍',
            ),
            h(InstallButton, { item, state: installState, onInstall }),
          ),
          open ? h(DetailBody, { item }) : null,
          open ? h(DetailLinks, { item }) : null,
        )
      }

      // ── 排行行 ────────────────────────────────────────────────────────────
      function RankRow({ item, index, installState, onInstall }) {
        const [open, setOpen] = useState(false)
        return h(
          'li',
          { className: open ? 'gh-row is-open' : 'gh-row' },
          h(
            'div',
            { className: 'gh-row-line' },
            h('span', { className: 'gh-rank', 'aria-hidden': 'true' }, pad2(index + 1)),
            h(
              'button',
              { type: 'button', className: 'gh-row-main', onClick: () => setOpen(!open), 'aria-expanded': open },
              h(
                'span',
                { className: 'gh-row-head' },
                h('span', { className: 'gh-row-title' }, item.title),
                sourceName(item) ? h('code', { className: 'gh-row-source' }, sourceName(item)) : null,
                h(KindChip, { kind: item.kind }),
              ),
              h('span', { className: 'gh-row-summary' }, item.summary),
              h('span', { className: 'gh-row-use' }, h('strong', null, '对你 '), item.fit),
            ),
            h(
              'span',
              { className: 'gh-row-side' },
              h(Stars, { rating: item.rating }),
              h(InstallButton, { item, state: installState, onInstall }),
            ),
          ),
          open
            ? h(
                'div',
                { className: 'gh-row-detail' },
                h(DetailBody, { item }),
                h('div', { className: 'gh-detail-meta' }, h(Metadata, { item })),
                h(DetailLinks, { item }),
                h(ErrorLine, { state: installState }),
              )
            : null,
        )
      }

      // ── 热榜行（只做了解，不提供安装） ─────────────────────────────────────
      function TrendRow({ item }) {
        return h(
          'li',
          { className: 'gh-trend-item' },
          h(
            'div',
            { className: 'gh-trend-top' },
            h(
              'a',
              {
                className: 'gh-trend-name',
                href: item.url || `https://github.com/${item.repo || ''}`,
                target: '_blank',
                rel: 'noreferrer noopener',
              },
              item.name || item.repo,
            ),
            h(
              'span',
              { className: 'gh-trend-meta' },
              `★ ${compactNumber(item.stars)} · 上线 ${item.ageDays || '?'} 天 · 均速 ${item.velocity || '?'}/天`,
            ),
          ),
          h('p', { className: 'gh-trend-what' }, item.what || item.description || ''),
          item.whyHot
            ? h(
              'p',
              { className: 'gh-trend-why' },
              h('span', { className: 'gh-trend-why-label' }, '为什么值得知道'),
              item.whyHot,
            )
            : null,
        )
      }

      // ── 设置 ──────────────────────────────────────────────────────────────
      function Toggle({ checked, onChange, label }) {
        return h(
          'button',
          {
            type: 'button',
            role: 'switch',
            'aria-checked': checked,
            'aria-label': label,
            className: checked ? 'gh-switch is-on' : 'gh-switch',
            onClick: () => onChange(!checked),
          },
          h('span', { className: 'gh-switch-knob' }),
        )
      }

      function SettingsPanel({ settings, nextRunAt, providers, issue, onSave }) {
        const selectedProvider = providers.find((provider) => provider.id === settings.provider)
        const models = selectedProvider ? selectedProvider.models : []
        const savedGoals = (settings.goals || []).join('\n')
        const [goalDraft, setGoalDraft] = useState(savedGoals)
        useEffect(() => {
          setGoalDraft(savedGoals)
        }, [savedGoals])
        const commitGoals = () => {
          const next = goalDraft.split('\n').map((line) => line.trim()).filter(Boolean).slice(0, 3)
          if (next.join('\n') === savedGoals) return
          onSave({ goals: next })
        }
        return h(
          'section',
          { className: 'gh-settings', 'aria-label': '更新设置' },
          h(
            'div',
            { className: 'gh-setting-row' },
            h(
              'div',
              { className: 'gh-setting-text' },
              h('strong', null, '每周自动更新'),
              h('span', null, `下次：${formatNext(nextRunAt)}`),
            ),
            h(Toggle, { checked: settings.enabled, label: '每周自动更新', onChange: (value) => onSave({ enabled: value }) }),
          ),
          h(
            'div',
            { className: 'gh-setting-row' },
            h(
              'div',
              { className: 'gh-setting-text' },
              h('strong', null, '更新时段'),
              h('span', null, '到点后后台抓取，不打扰当前会话'),
            ),
            h(
              'div',
              { className: 'gh-setting-inline' },
              h(
                'select',
                {
                  className: 'gh-select',
                  value: settings.weekday,
                  'aria-label': '每周几更新',
                  onChange: (event) => onSave({ weekday: Number(event.target.value) }),
                },
                WEEKDAYS.map((label, index) => h('option', { key: index, value: index }, label)),
              ),
              h('input', {
                className: 'gh-input',
                type: 'time',
                value: settings.time,
                'aria-label': '更新时间',
                onChange: (event) => {
                  if (/^([01]\d|2[0-3]):[0-5]\d$/.test(event.target.value)) onSave({ time: event.target.value })
                },
              }),
            ),
          ),
          h(
            'div',
            { className: 'gh-setting-row' },
            h(
              'div',
              { className: 'gh-setting-text' },
              h('strong', null, '点评用哪个模型'),
              h('span', null, '只影响写推荐语这一步，抓取不耗 token'),
            ),
            h(
              'div',
              { className: 'gh-setting-inline' },
              h(
                'select',
                {
                  className: 'gh-select',
                  value: settings.provider,
                  'aria-label': '模型厂商',
                  onChange: (event) => onSave({ provider: event.target.value, model: '' }),
                },
                h('option', { value: '' }, '自动'),
                providers.map((provider) => h('option', { key: provider.id, value: provider.id }, provider.name || provider.id)),
              ),
              h(
                'select',
                {
                  className: 'gh-select',
                  value: settings.model,
                  'aria-label': '模型',
                  disabled: !settings.provider,
                  onChange: (event) => onSave({ model: event.target.value }),
                },
                h('option', { value: '' }, settings.provider ? '自动选' : '先选厂商'),
                models.map((model) => h('option', { key: model.id, value: model.id }, model.name || model.id)),
              ),
            ),
          ),
          h(
            'div',
            { className: 'gh-setting-row gh-setting-row-block' },
            h(
              'div',
              { className: 'gh-setting-text' },
              h('strong', null, '想提升的能力'),
              h('span', null, '最多 3 条，一行一个。下一期会额外加推，不占正常推荐的名额。'),
            ),
            h('textarea', {
              className: 'gh-textarea',
              rows: 3,
              value: goalDraft,
              placeholder: '例如：科研绘图\nLaTeX 论文排版\nExcel 数据分析',
              'aria-label': '想提升的能力',
              onChange: (event) => setGoalDraft(event.target.value),
              onBlur: commitGoals,
            }),
          ),
          h(
            'p',
            { className: 'gh-setting-note' },
            `每期消耗：抓取 0 token，模型点评约 3–5k token（${issue?.items?.length || 0} 条、每条四句短评）。手动「立即更新」算一次。`,
          ),
          settings.lastStatus === 'error'
            ? h('p', { className: 'gh-setting-warn' }, `上次更新失败：${settings.lastError || '未知原因'}`)
            : null,
        )
      }

      // ── 主页面 ────────────────────────────────────────────────────────────
      function PanelPage() {
        const [snapshot, setSnapshot] = useState(null)
        const [issue, setIssue] = useState(null)
        const [providers, setProviders] = useState([])
        const [loading, setLoading] = useState(true)
        const [loadError, setLoadError] = useState('')
        const [showSettings, setShowSettings] = useState(false)
        const [installStates, setInstallStates] = useState({})
        const [toast, setToast] = useState(null)
        const toastTimer = useRef(null)
        const followLatest = useRef(true)
  
        const showToast = useCallback((text, tone) => {
          setToast({ text, tone: tone || 'ok' })
          if (toastTimer.current) clearTimeout(toastTimer.current)
          toastTimer.current = setTimeout(() => setToast(null), 7000)
        }, [])

        const refresh = useCallback(async () => {
          try {
            const value = await request('/state')
            setSnapshot(value)
            if (followLatest.current && value.latest) {
              setIssue(value.latest)
            }
            setLoadError('')
            return value
          } catch (error) {
            setLoadError(error.message)
            return null
          } finally {
            setLoading(false)
          }
        }, [])

        useEffect(() => {
          refresh()
          let alive = true
          request('/models')
            .then((value) => {
              if (alive) setProviders(value.providers || [])
            })
            .catch(() => {})
          return () => {
            alive = false
            if (toastTimer.current) clearTimeout(toastTimer.current)
          }
        }, [refresh])

        // 生成通常要一两分钟：跑着的时候刷新勤一点，闲时慢一点
        const activity = snapshot?.running || null
        const busy = Boolean(activity)
        const busyLabel = activity?.phase === 'install' ? '正在安装' : '正在更新'
        useEffect(() => {
          const timer = setInterval(() => {
            void refresh()
          }, busy ? 5000 : 45000)
          return () => clearInterval(timer)
        }, [refresh, busy])

        const openHistory = async (id) => {
          followLatest.current = false
          if (snapshot?.latest && snapshot.latest.id === id) {
            setIssue(snapshot.latest)
            return
          }
          try {
            const value = await request(`/issue?id=${encodeURIComponent(id)}`)
            setIssue(value.issue)
          } catch (error) {
            showToast(`这一期打不开：${error.message}`, 'warn')
          }
        }

        const backToLatest = async () => {
          followLatest.current = true
          const value = await refresh()
          if (!value?.latest) {
            followLatest.current = false
            setIssue(null)
          }
        }

        const runNow = async () => {
          try {
            await request('/run', { method: 'POST', body: '{}' })
            showToast('开始更新，大概一两分钟')
            setTimeout(() => void refresh(), 1500)
          } catch (error) {
            showToast(`没能启动更新：${error.message}`, 'warn')
          }
        }

        const saveSettings = async (patch) => {
          try {
            const value = await request('/settings', { method: 'POST', body: JSON.stringify(patch) })
            setSnapshot((prev) => (prev ? { ...prev, settings: value.settings, nextRunAt: value.nextRunAt } : prev))
          } catch (error) {
            showToast(`设置没保存上：${error.message}`, 'warn')
          }
        }

        const install = async (item) => {
          setInstallStates((prev) => ({ ...prev, [item.key]: 'busy' }))
          try {
            const value = await request('/install', {
              method: 'POST',
              body: JSON.stringify({ issueId: issue?.id || '', key: item.key }),
            })
            setInstallStates((prev) => ({ ...prev, [item.key]: 'ok' }))
            setIssue((prev) => {
              if (!prev) return prev
              const mark = (entry) => (entry.key === item.key ? { ...entry, installed: true } : entry)
              return {
                ...prev,
                items: (prev.items || []).map(mark),
                goalItems: (prev.goalItems || []).map(mark),
              }
            })
            showToast(value.message || '已安装')
            void refresh()
          } catch (error) {
            setInstallStates((prev) => ({ ...prev, [item.key]: { error: error.message } }))
            showToast(error.message, 'warn')
          }
        }

        const items = issue?.items || []
        const goalItems = issue?.goalItems || []
        const trendingItems = issue?.trendingItems || []
        const goals = issue?.goals || []
        const spotlight = items.filter((item) => item.spotlight).slice(0, 3)
        const ranked = items.filter((item) => !item.spotlight)
        const fallbackSource = issue && Array.isArray(issue.sources)
          ? issue.sources.find((source) => source.name === '模型点评' && source.ok === false)
          : null
        const fallback = Boolean(fallbackSource)
        const fallbackReason = fallbackSource?.error ? String(fallbackSource.error).slice(0, 240) : ''
        const settings = snapshot?.settings || { enabled: true, weekday: 1, time: '09:00', provider: '', model: '', goals: [], lastStatus: 'idle' }

        if (loading && !snapshot) {
          return h(
            'div',
            { className: 'gh-root', 'data-dsh-plugin': PANEL_ID },
            h(
              'div',
              { className: 'gh-inner' },
              h(
                'header',
                { className: 'gh-masthead' },
                h(
                  'div',
                  { className: 'gh-mast-left' },
                  h('div', { className: 'gh-skeleton gh-skeleton-kicker' }),
                  h('div', { className: 'gh-skeleton gh-skeleton-title' }),
                  h('div', { className: 'gh-skeleton gh-skeleton-line' }),
                ),
              ),
              h(
                'main',
                { className: 'gh-main' },
                h('div', { className: 'gh-skeleton gh-skeleton-card' }),
                h('div', { className: 'gh-skeleton gh-skeleton-card' }),
              ),
            ),
          )
        }

        return h(
          'div',
          { className: 'gh-root', 'data-dsh-plugin': PANEL_ID },
          h(
            'div',
            { className: 'gh-inner' },
            h(
              'header',
              { className: 'gh-masthead' },
              h(
                'div',
                { className: 'gh-mast-left' },
                h(
                  'div',
                  { className: 'gh-kicker' },
                  h('span', { className: 'gh-kicker-rule', 'aria-hidden': 'true' }),
                  h('span', null, settings.enabled ? `每周${WEEKDAYS[settings.weekday].slice(1)} ${settings.time} 更新，可以关` : '自动更新已暂停'),
                ),
                h('h1', { className: 'gh-title' }, 'GitHub 热门推荐'),
                h(
                  'div',
                  { className: 'gh-subline' },
                  issue
                    ? h(
                        'span',
                        null,
                        issue.title,
                        h('span', { className: 'gh-sep', 'aria-hidden': 'true' }, ' · '),
                        `${items.length} 条`,
                      )
                    : h('span', null, '还没有第一期'),
                  busy
                    ? h('span', { className: 'gh-running', role: 'status' }, h('span', { className: 'gh-spinner', 'aria-hidden': 'true' }), busyLabel)
                    : null,
                  !followLatest.current && snapshot?.latest
                    ? h('button', { type: 'button', className: 'gh-link', onClick: backToLatest }, '回到最新一期')
                    : null,
                ),
              ),
              h(
                'div',
                { className: 'gh-actions' },
                h(
                  'button',
                  { type: 'button', className: 'gh-button gh-button-ghost', onClick: runNow, disabled: busy },
                  busy ? `${busyLabel}…` : '立即更新',
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    className: showSettings ? 'gh-button gh-button-ghost is-active' : 'gh-button gh-button-ghost',
                    onClick: () => setShowSettings(!showSettings),
                    'aria-expanded': showSettings,
                  },
                  '设置',
                ),
              ),
            ),
            loadError ? h('p', { className: 'gh-banner', role: 'alert' }, `连不上插件后台：${loadError}`) : null,
            fallback
              ? h(
                  'p',
                  { className: 'gh-note', role: 'note' },
                  `${issue.intro || '本期模型点评没有成功，条目只按热度和关键词挑选，没有判断是否适合你。'}${fallbackReason ? `　原因：${fallbackReason}` : ''}`,
                )
              : null,
            showSettings
              ? h(SettingsPanel, {
                  settings,
                  nextRunAt: snapshot?.nextRunAt || '',
                  providers,
                  issue,
                  onSave: saveSettings,
                })
              : null,
            h(
              'main',
              { className: 'gh-main' },
              !issue
                ? h(
                    'div',
                    { className: 'gh-empty' },
                    h('h2', null, '还没有内容'),
                    h('p', null, '点右上角「立即更新」抓一期，之后每周会自动来。'),
                  )
                : null,
              spotlight.length
                ? h(
                    'section',
                    { className: 'gh-spots', 'aria-label': '本期特别推荐' },
                    spotlight.map((item) =>
                      h(SpotlightCard, {
                        key: item.key,
                        item,
                        installState: installStates[item.key],
                        onInstall: install,
                      }),
                    ),
                  )
                : null,
              ranked.length
                ? h(
                    'section',
                    { className: 'gh-list-section', 'aria-label': '本期其余推荐' },
                    h('div', { className: 'gh-list-head' }, h('span', null, '本期其余推荐'), h('span', null, `${ranked.length} 条`)),
                    h(
                      'ul',
                      { className: 'gh-list' },
                      ranked.map((item, index) =>
                        h(RankRow, {
                          key: item.key,
                          item,
                          index,
                          installState: installStates[item.key],
                          onInstall: install,
                        }),
                      ),
                    ),
                  )
                : null,
              (goalItems.length || goals.length)
                ? h(
                    'section',
                    { className: 'gh-list-section gh-goal-section', 'aria-label': '为你的目标加推' },
                    h(
                      'div',
                      { className: 'gh-list-head' },
                      h(
                        'span',
                        null,
                        '为你的目标加推',
                        h('span', { className: 'gh-goal-tag' }, goals.join(' / ') || '未填写目标'),
                      ),
                      h('span', null, `${goalItems.length} 条`),
                    ),
                    goalItems.length
                      ? h(
                        'ul',
                        { className: 'gh-list' },
                        goalItems.map((item, index) =>
                          h(RankRow, {
                            key: item.key,
                            item,
                            index,
                            installState: installStates[item.key],
                            onInstall: install,
                          }),
                        ),
                      )
                      : h(
                        'p',
                        { className: 'gh-goal-empty' },
                        `本期候选里没有贴合「${goals.join('、')}」的新条目；正常推荐没有因此减少，下期会继续找。`,
                      ),
                  )
                : null,
              trendingItems.length
                ? h(
                    'section',
                    { className: 'gh-list-section gh-trend-section', 'aria-label': 'GitHub 热榜' },
                    h(
                      'div',
                      { className: 'gh-list-head' },
                      h(
                        'span',
                        null,
                        'GitHub 热榜',
                        h('span', { className: 'gh-trend-tag' }, '看个热闹，不一定能装'),
                      ),
                      h('span', null, `${trendingItems.length} 个`),
                    ),
                    h(
                      'ul',
                      { className: 'gh-trend-list' },
                      trendingItems.map((item) => h(TrendRow, { key: item.key, item })),
                    ),
                  )
                : null,
            ),
            h(
              'aside',
              { className: 'gh-rail', 'aria-label': '历史与设置' },
              h(
                'div',
                { className: 'gh-rail-inner' },
                h('div', { className: 'gh-rail-head' }, '历史期数'),
                h(
                  'ul',
                  { className: 'gh-history' },
                  (snapshot?.issues || []).map((entry) =>
                    h(
                      'li',
                      { key: entry.id },
                      h(
                        'button',
                        {
                          type: 'button',
                          className: issue && issue.id === entry.id ? 'gh-history-item is-active' : 'gh-history-item',
                          onClick: () => openHistory(entry.id),
                        },
                        h('span', { className: 'gh-history-title' }, entry.title || formatDate(entry.generatedAt)),
                        h(
                          'span',
                          { className: 'gh-history-meta' },
                          `${entry.itemCount} 条`,
                          entry.trendingCount ? ` · ${entry.trendingCount} 热榜` : '',
                          entry.kind === 'seed' ? '· 首期' : '',
                        ),
                      ),
                    ),
                  ),
                ),
                h(
                  'div',
                  { className: 'gh-rail-foot' },
                  h('p', null, '数据只存在本机'),
                  h('p', { className: 'gh-mono' }, '~/.dsh/storages/github-hot'),
                  h('p', null, `插件 v${snapshot?.version || '0.1.0'}`),
                ),
              ),
            ),
          ),
          toast
            ? h(
                'div',
                { className: toast.tone === 'warn' ? 'gh-toast is-warn' : 'gh-toast', role: 'status' },
                toast.text,
              )
            : null,
        )
      }

      // ── 图标 ──────────────────────────────────────────────────────────────
      function PanelIcon({ size }) {
        return h(
          'svg',
          {
            'data-dsh-panel-entry': PANEL_ID,
            viewBox: '0 0 16 16',
            width: size,
            height: size,
            fill: 'none',
            stroke: 'currentColor',
            strokeWidth: '1.3',
            strokeLinecap: 'round',
            strokeLinejoin: 'round',
            'aria-hidden': 'true',
          },
          h('path', { d: 'M2.4 11.2l3.1-3.4 2.6 2.4 5.5-6.2' }),
          h('path', { d: 'M9.2 4h4.4v4.4' }),
        )
      }

      // ── 样式 ──────────────────────────────────────────────────────────────
      const CSS = `
.gh-root {
  --gh-ink: var(--dsw-alias-label-primary, #17181a);
  --gh-2: var(--dsw-alias-label-secondary, #55585e);
  --gh-3: var(--dsw-alias-label-tertiary, #8a8f98);
  --gh-line: var(--dsw-alias-border-l2, rgba(128, 132, 140, 0.22));
  --gh-soft: var(--dsw-alias-bg-layer-1, rgba(128, 132, 140, 0.06));
  --gh-accent: var(--dsw-alias-brand-primary, #4b63e8);
  --gh-gold: #c8981f;
  --gh-warn: var(--dsw-alias-state-error-primary, #c0463c);
  --gh-mono: var(--dsw-alias-font-mono, ui-monospace, "SFMono-Regular", Consolas, monospace);
  height: 100%;
  overflow-y: auto;
  color: var(--gh-ink);
  font-family: inherit;
  -webkit-font-smoothing: antialiased;
}
.gh-inner {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 212px;
  gap: 34px;
  max-width: 1120px;
  margin: 0 auto;
  padding: 30px 32px 56px;
}
.gh-masthead {
  grid-column: 1 / -1;
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 20px;
  padding-bottom: 16px;
  border-bottom: 1px solid var(--gh-line);
  margin-bottom: 26px;
}
.gh-kicker {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 12px;
  color: var(--gh-3);
  letter-spacing: 0.01em;
}
.gh-kicker-rule {
  width: 26px;
  height: 1px;
  background: var(--gh-3);
}
.gh-title {
  margin: 9px 0 7px;
  font-size: 30px;
  line-height: 1.12;
  font-weight: 650;
  letter-spacing: -0.015em;
}
.gh-subline {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  font-size: 13px;
  color: var(--gh-2);
}
.gh-sep { color: var(--gh-3); }
.gh-link {
  border: 0;
  background: none;
  padding: 0;
  color: var(--gh-accent);
  font: inherit;
  font-size: 13px;
  cursor: pointer;
  text-decoration: underline;
  text-underline-offset: 3px;
}
.gh-actions {
  display: flex;
  gap: 8px;
  flex: none;
  padding-bottom: 2px;
}
.gh-running {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  color: var(--gh-accent);
  font-size: 12.5px;
}
.gh-banner {
  grid-column: 1 / -1;
  margin: -10px 0 18px;
  padding: 9px 14px;
  border-radius: 8px;
  border: 1px solid color-mix(in srgb, var(--gh-warn) 40%, transparent);
  color: var(--gh-warn);
  font-size: 13px;
}
.gh-note {
  grid-column: 1 / -1;
  margin: -6px 0 18px;
  padding: 10px 14px;
  border-radius: 8px;
  border: 1px dashed var(--gh-line);
  background: color-mix(in srgb, var(--gh-accent) 6%, transparent);
  color: var(--gh-2);
  font-size: 13px;
  line-height: 1.6;
}
.gh-main { min-width: 0; }
.gh-rail { min-width: 0; }
.gh-rail-inner { position: sticky; top: 26px; }

/* 特别推荐 */
.gh-spots {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(268px, 1fr));
  gap: 14px;
  margin-bottom: 34px;
}
.gh-spot {
  position: relative;
  padding: 20px 22px 18px;
  border-radius: 14px;
  border: 1px solid color-mix(in srgb, var(--gh-accent) 34%, var(--gh-line));
  background:
    linear-gradient(152deg, color-mix(in srgb, var(--gh-accent) 13%, transparent) 0%, transparent 58%),
    var(--gh-soft);
}
.gh-spot-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.gh-pin {
  font-size: 12px;
  color: var(--gh-accent);
  letter-spacing: 0.03em;
}
.gh-spot-title {
  margin: 12px 0 6px;
  font-size: 19px;
  font-weight: 600;
  line-height: 1.3;
}
.gh-spot-source {
  margin: 0 0 10px;
  line-height: 1.4;
  word-break: break-all;
}
.gh-spot-source code,
.gh-row-source {
  font-family: var(--gh-mono);
  font-size: 11.5px;
  color: var(--gh-3);
  letter-spacing: 0.01em;
  word-break: break-all;
}
.gh-spot-kind {
  display: flex;
  align-items: center;
  gap: 9px;
  flex-wrap: wrap;
  margin-bottom: 12px;
}
.gh-spot-summary {
  margin: 0 0 6px;
  font-size: 13.5px;
  color: var(--gh-2);
  line-height: 1.55;
}
.gh-spot-ability {
  margin: 0 0 16px;
  font-size: 13.5px;
  line-height: 1.65;
}
.gh-use {
  margin: 12px 0 10px;
  padding: 9px 12px;
  border-left: 2px solid var(--gh-accent);
  border-radius: 0 6px 6px 0;
  background: linear-gradient(90deg, rgba(200, 152, 31, 0.1), rgba(200, 152, 31, 0));
  font-size: 13.5px;
  line-height: 1.6;
  color: var(--gh-ink);
}
.gh-use-label,
.gh-ability-label {
  display: inline-block;
  margin-right: 8px;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.08em;
  color: var(--gh-accent);
}
.gh-ability-label { color: var(--gh-3); }
.gh-spot-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.gh-more {
  border: 0;
  background: none;
  padding: 0;
  font: inherit;
  font-size: 12.5px;
  color: var(--gh-3);
  cursor: pointer;
}
.gh-more:hover { color: var(--gh-accent); }

/* 排行 */
.gh-list-section { margin-bottom: 8px; }
.gh-list-head {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  margin-bottom: 6px;
  font-size: 12px;
  color: var(--gh-3);
  letter-spacing: 0.01em;
}
.gh-list {
  list-style: none;
  margin: 0;
  padding: 0;
  border-top: 1px solid var(--gh-line);
}
.gh-row { border-bottom: 1px solid var(--gh-line); }
.gh-row-line {
  display: grid;
  grid-template-columns: 42px minmax(0, 1fr) auto;
  gap: 14px;
  align-items: start;
  padding: 14px 2px;
}
.gh-rank {
  font-family: var(--gh-mono);
  font-size: 12.5px;
  color: var(--gh-3);
  padding-top: 3px;
  letter-spacing: 0.05em;
}
.gh-row-main {
  display: block;
  width: 100%;
  border: 0;
  background: none;
  padding: 0;
  font: inherit;
  color: inherit;
  text-align: left;
  cursor: pointer;
}
.gh-row-head {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.gh-row-title {
  font-size: 15px;
  font-weight: 600;
  line-height: 1.35;
}
.gh-row-summary {
  display: block;
  margin-top: 4px;
  font-size: 13px;
  color: var(--gh-2);
  line-height: 1.5;
}
.gh-row-use {
  display: block;
  margin-top: 3px;
  font-size: 12.5px;
  line-height: 1.55;
  color: var(--gh-3);
}
.gh-row-use strong {
  margin-right: 4px;
  font-weight: 600;
  color: var(--gh-accent);
}
.gh-row-side {
  display: flex;
  align-items: center;
  gap: 12px;
  padding-top: 2px;
}
.gh-row-detail {
  padding: 2px 2px 18px 56px;
  font-size: 13px;
  color: var(--gh-2);
}
.gh-detail-ability {
  margin: 0 0 10px;
  color: var(--gh-ink);
  line-height: 1.65;
  font-size: 13.5px;
}
.gh-detail {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
  gap: 10px 26px;
  margin: 8px 0 0;
}
.gh-detail dt {
  font-size: 11.5px;
  color: var(--gh-3);
  margin-bottom: 2px;
}
.gh-detail dd {
  margin: 0;
  font-size: 13px;
  line-height: 1.6;
  color: var(--gh-2);
}
.gh-detail-body { margin-top: 4px; }
.gh-detail-intro {
  margin: 0 0 10px;
  font-size: 13px;
  line-height: 1.7;
  color: var(--gh-2);
}
.gh-gains {
  margin: 0;
  padding-left: 18px;
  display: grid;
  gap: 4px;
}
.gh-gains li { line-height: 1.55; }
.gh-sum-label {
  display: inline-block;
  margin-right: 8px;
  padding: 1px 6px;
  border-radius: 4px;
  background: var(--gh-line-soft, rgba(128, 128, 128, 0.14));
  font-size: 10.5px;
  letter-spacing: 0.04em;
  color: var(--gh-3);
  vertical-align: 1px;
}
.gh-detail-meta { margin-top: 12px; }
.gh-links {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 20px;
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px dashed var(--gh-line);
}
.gh-source-link {
  font-size: 12px;
  color: var(--gh-accent);
  text-decoration: none;
  word-break: break-all;
}
.gh-source-link:hover {
  text-decoration: underline;
  text-underline-offset: 3px;
}
.gh-source-arrow { opacity: 0.65; }

/* 标签与数据 */
.gh-chip {
  font-size: 11px;
  line-height: 1.6;
  padding: 0 7px;
  border-radius: 999px;
  border: 1px solid var(--gh-line);
  color: var(--gh-2);
  white-space: nowrap;
}
.gh-chip-plugin {
  color: var(--gh-accent);
  border-color: color-mix(in srgb, var(--gh-accent) 38%, transparent);
}
.gh-meta {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 10px;
  font-size: 12px;
  color: var(--gh-3);
  font-family: var(--gh-mono);
}
.gh-stars { display: inline-flex; gap: 1px; font-size: 12.5px; line-height: 1; }
.gh-stars-lg { font-size: 15px; }
.gh-star { color: var(--gh-line); }
.gh-star.is-on { color: var(--gh-gold); }

/* 按钮 */
.gh-button {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  border: 1px solid transparent;
  border-radius: 8px;
  padding: 6px 13px;
  font: inherit;
  font-size: 13px;
  line-height: 1.4;
  background: var(--gh-accent);
  color: #fff;
  cursor: pointer;
  text-decoration: none;
  white-space: nowrap;
  transition: filter 0.15s ease, background-color 0.15s ease;
}
.gh-button:hover { filter: brightness(1.07); }
.gh-button:disabled { opacity: 0.55; cursor: default; }
.gh-button-ghost {
  background: transparent;
  color: var(--gh-ink);
  border-color: var(--gh-line);
}
.gh-button-ghost:hover { filter: none; background: var(--gh-soft); }
.gh-button-ghost.is-active {
  border-color: color-mix(in srgb, var(--gh-accent) 45%, var(--gh-line));
  color: var(--gh-accent);
}
.gh-button-done {
  background: transparent;
  border-color: var(--gh-line);
  color: var(--gh-2);
  cursor: default;
}
.gh-button-busy {
  background: transparent;
  border-color: var(--gh-line);
  color: var(--gh-2);
  cursor: default;
}
.gh-button-warn {
  background: transparent;
  border-color: color-mix(in srgb, var(--gh-warn) 45%, transparent);
  color: var(--gh-warn);
}
.gh-button:focus-visible,
.gh-row-main:focus-visible,
.gh-more:focus-visible,
.gh-link:focus-visible,
.gh-history-item:focus-visible,
.gh-switch:focus-visible,
.gh-select:focus-visible,
.gh-input:focus-visible {
  outline: 2px solid var(--dsw-alias-focus-ring-color, var(--gh-accent));
  outline-offset: 2px;
}

/* 设置 */
.gh-settings {
  grid-column: 1 / -1;
  border: 1px solid var(--gh-line);
  border-radius: 12px;
  padding: 6px 18px;
  margin: -8px 0 26px;
  background: var(--gh-soft);
}
.gh-setting-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 18px;
  padding: 14px 0;
  border-bottom: 1px solid var(--gh-line);
}
.gh-setting-row:last-of-type { border-bottom: 0; }
.gh-setting-text { display: flex; flex-direction: column; gap: 3px; }
.gh-setting-text strong { font-size: 13.5px; font-weight: 600; }
.gh-setting-text span { font-size: 12px; color: var(--gh-3); }
.gh-setting-inline { display: flex; align-items: center; gap: 8px; flex: none; }
.gh-setting-row-block { align-items: flex-start; flex-direction: column; gap: 10px; }
.gh-textarea {
  width: 100%;
  box-sizing: border-box;
  resize: vertical;
  font: inherit;
  font-size: 13px;
  line-height: 1.6;
  color: var(--gh-ink);
  background: var(--dsw-alias-bg-layer-2, transparent);
  border: 1px solid var(--gh-line);
  border-radius: 9px;
  padding: 9px 11px;
}
.gh-textarea:focus { outline: 2px solid var(--dsw-alias-focus-ring-color, var(--gh-accent)); outline-offset: 1px; }
.gh-goal-section { margin-top: 30px; padding-top: 24px; border-top: 1px dashed var(--gh-line); }
.gh-goal-empty { margin: 8px 0 0; font-size: var(--dsw-alias-font-xs-13, 13px); color: var(--dsw-alias-label-tertiary, #9a9484); line-height: 1.7; }
.gh-goal-tag {
  margin-left: 10px;
  padding: 2px 8px;
  border: 1px solid var(--gh-line);
  border-radius: 999px;
  font-size: 11px;
  font-weight: 400;
  letter-spacing: 0;
  color: var(--gh-2);
}
.gh-trend-section { margin-top: 34px; padding-top: 26px; border-top: 1px dashed var(--gh-line); }
.gh-trend-tag {
  margin-left: 10px;
  padding: 2px 8px;
  border: 1px solid var(--gh-line);
  border-radius: 999px;
  font-size: 11px;
  font-weight: 400;
  letter-spacing: 0;
  color: var(--gh-3);
}
.gh-trend-list { list-style: none; margin: 10px 0 0; padding: 0; display: grid; gap: 10px; }
.gh-trend-item {
  padding: 12px 14px;
  border: 1px solid var(--gh-line);
  border-radius: 10px;
  background: var(--dsw-alias-bg-layer-2, transparent);
}
.gh-trend-top { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.gh-trend-name { font-weight: 700; color: var(--gh-ink); text-decoration: none; }
.gh-trend-name:hover { text-decoration: underline; }
.gh-trend-meta { font-size: 11.5px; color: var(--gh-3); }
.gh-trend-what { margin: 6px 0 0; font-size: 13px; line-height: 1.7; color: var(--gh-2); }
.gh-trend-why { margin: 6px 0 0; font-size: 12.5px; line-height: 1.7; color: var(--gh-2); }
.gh-trend-why-label { margin-right: 8px; color: var(--gh-accent); font-weight: 600; }
.gh-select, .gh-input {  font: inherit;
  font-size: 13px;
  color: var(--gh-ink);
  background: var(--dsw-alias-bg-layer-2, transparent);
  border: 1px solid var(--gh-line);
  border-radius: 7px;
  padding: 5px 8px;
  max-width: 170px;
}
.gh-input { max-width: 110px; }
.gh-setting-note {
  margin: 4px 0 12px;
  padding-top: 12px;
  border-top: 1px solid var(--gh-line);
  font-size: 12px;
  color: var(--gh-3);
  line-height: 1.6;
}
.gh-setting-warn { margin: 0 0 12px; font-size: 12px; color: var(--gh-warn); }
.gh-switch {
  position: relative;
  width: 38px;
  height: 22px;
  flex: none;
  border-radius: 999px;
  border: 1px solid var(--gh-line);
  background: color-mix(in srgb, var(--gh-3) 24%, transparent);
  cursor: pointer;
  transition: background-color 0.15s ease;
}
.gh-switch.is-on { background: var(--gh-accent); border-color: var(--gh-accent); }
.gh-switch-knob {
  position: absolute;
  top: 2px;
  left: 2px;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: #fff;
  transition: transform 0.15s ease;
}
.gh-switch.is-on .gh-switch-knob { transform: translateX(16px); }

/* 历史栏 */
.gh-rail-head {
  font-size: 12px;
  color: var(--gh-3);
  letter-spacing: 0.01em;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--gh-line);
}
.gh-history { list-style: none; margin: 4px 0 0; padding: 0; }
.gh-history-item {
  display: flex;
  flex-direction: column;
  gap: 2px;
  width: 100%;
  border: 0;
  border-left: 2px solid transparent;
  background: none;
  padding: 9px 4px 9px 10px;
  font: inherit;
  color: var(--gh-2);
  text-align: left;
  cursor: pointer;
  border-radius: 0 6px 6px 0;
}
.gh-history-item:hover { background: var(--gh-soft); color: var(--gh-ink); }
.gh-history-item.is-active {
  border-left-color: var(--gh-accent);
  color: var(--gh-ink);
  background: color-mix(in srgb, var(--gh-accent) 7%, transparent);
}
.gh-history-title { font-size: 13px; line-height: 1.4; }
.gh-history-meta { font-size: 11.5px; color: var(--gh-3); }
.gh-rail-foot {
  margin-top: 26px;
  padding-top: 14px;
  border-top: 1px solid var(--gh-line);
  font-size: 11.5px;
  color: var(--gh-3);
  line-height: 1.7;
}
.gh-rail-foot p { margin: 0 0 2px; }
.gh-mono { font-family: var(--gh-mono); word-break: break-all; }

/* 空态与加载 */
.gh-empty {
  padding: 56px 20px;
  border: 1px dashed var(--gh-line);
  border-radius: 14px;
  text-align: center;
  color: var(--gh-2);
}
.gh-empty h2 { margin: 0 0 6px; font-size: 18px; color: var(--gh-ink); }
.gh-empty p { margin: 0; font-size: 13px; }
.gh-skeleton {
  border-radius: 8px;
  background: linear-gradient(90deg, var(--gh-soft) 25%, color-mix(in srgb, var(--gh-3) 12%, transparent) 50%, var(--gh-soft) 75%);
  background-size: 220% 100%;
  animation: gh-shimmer 1.6s ease-in-out infinite;
}
.gh-skeleton-kicker { width: 190px; height: 12px; margin-bottom: 14px; }
.gh-skeleton-title { width: 280px; height: 30px; margin-bottom: 12px; }
.gh-skeleton-line { width: 220px; height: 13px; }
.gh-skeleton-card { height: 150px; margin-bottom: 14px; }
@keyframes gh-shimmer {
  0% { background-position: 120% 0; }
  100% { background-position: -40% 0; }
}

/* 提示条 */
.gh-toast {
  position: fixed;
  left: 50%;
  bottom: 28px;
  transform: translateX(-50%);
  z-index: 60;
  max-width: min(560px, 72vw);
  padding: 9px 16px;
  border-radius: 9px;
  border: 1px solid var(--gh-line);
  background: var(--dsw-alias-bg-layer-2, #fff);
  color: var(--gh-ink);
  font-size: 13px;
  line-height: 1.5;
  box-shadow: var(--dsw-alias-shadow-lv2, 0 6px 20px rgba(0, 0, 0, 0.12));
}
.gh-toast.is-warn { border-color: color-mix(in srgb, var(--gh-warn) 45%, transparent); color: var(--gh-warn); }
.gh-inline-error { margin: 8px 0 0; font-size: 12.5px; color: var(--gh-warn); }
.gh-spinner {
  width: 12px;
  height: 12px;
  border-radius: 50%;
  border: 1.5px solid color-mix(in srgb, currentColor 30%, transparent);
  border-top-color: currentColor;
  animation: gh-spin 0.8s linear infinite;
}
@keyframes gh-spin { to { transform: rotate(360deg); } }

@media (max-width: 960px) {
  .gh-inner { grid-template-columns: minmax(0, 1fr); gap: 24px; padding: 22px 18px 44px; }
  .gh-rail-inner { position: static; }
  .gh-history { display: flex; flex-wrap: wrap; gap: 4px; }
  .gh-history-item { width: auto; border-left: 0; border-radius: 7px; }
  .gh-history-item.is-active { border-left: 0; }
  .gh-title { font-size: 25px; }
  .gh-masthead { flex-direction: column; align-items: stretch; gap: 14px; }
  .gh-actions { padding-bottom: 0; }
  .gh-row-line { grid-template-columns: 30px minmax(0, 1fr); }
  .gh-row-side { grid-column: 2; justify-content: space-between; padding-top: 8px; }
  .gh-row-detail { padding-left: 44px; }
  .gh-setting-row { flex-direction: column; align-items: flex-start; gap: 10px; }
}
@media (prefers-reduced-motion: reduce) {
  .gh-skeleton, .gh-spinner { animation: none; }
  .gh-button, .gh-switch, .gh-switch-knob { transition: none; }
}
`

      // ── 插件体 ────────────────────────────────────────────────────────────
      function apply(ctx) {
        ctx.effect(() => {
          try {
            return ctx.locale.register(NS, { zh, en })
          } catch {
            return () => {}
          }
        }, 'dsh-github-hot:dictionaries')

        let translate = (key) => key
        try {
          const bound = ctx.locale.bind(NS)
          translate = (key) => {
            try {
              return bound(key) || key
            } catch {
              return key
            }
          }
        } catch {
          // 没有 locale 服务就退回中文兜底
        }
        const tt = (key) => translate(key)

        ctx.effect(() => {
          if (document.getElementById(STYLE_ID)) return () => {}
          const style = document.createElement('style')
          style.id = STYLE_ID
          style.textContent = CSS
          document.head.appendChild(style)
          return () => {
            style.remove()
          }
        }, 'dsh-github-hot:styles')

        const disposers = []
        try {
          disposers.push(
            ctx.slots.inject('sidebar.panellist', () =>
              ctx.slots.register(
                { name: 'sidebar.panellist', id: PANEL_ID, order: PANEL_ORDER, label: () => tt('entry.label') },
                PanelIcon,
              ),
            ),
          )
          disposers.push(
            ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: PANEL_ID }, PanelPage)),
          )
        } catch (error) {
          console.warn('[dsh-github-hot] 面板注册失败：', error)
        }
        ctx.effect(() => () => {
          for (const dispose of disposers.splice(0)) dispose()
        }, 'dsh-github-hot:ui')
      }

      return { name: 'dsh-github-hot', inject: ['slots', 'locale'], apply }
    },
  })
})()

