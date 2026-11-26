/**
 * dsh-github-hot â€”â€” æµè§ˆå™¨åŠã€‚
 *
 * ä¾§æ ä¸€è¡Œã€ŒGitHub çƒ­é—¨æŽ¨èã€ï¼Œä¸»åŒºä¸€é¡µï¼šæœ¬æœŸç‰¹åˆ«æŽ¨è + æŽ’è¡Œæ¸…å• + åŽ†å²ã€‚
 * åªåšå±•ç¤ºä¸Žäº¤äº’ï¼›æŠ“å–ã€ç”Ÿæˆã€å®‰è£…åœ¨å®¿ä¸»åŠï¼ˆlib/index.jsï¼‰ã€‚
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
      const PANEL_ORDER = 31 // æŠ€èƒ½ä¸­å¿ƒæ˜¯ 30ï¼Œç´§æŒ¨ç€æŽ’åœ¨å®ƒä¸‹é¢
      const API_BASE = '/github-hot/api'
      const WEEKDAYS = ['å‘¨æ—¥', 'å‘¨ä¸€', 'å‘¨äºŒ', 'å‘¨ä¸‰', 'å‘¨å››', 'å‘¨äº”', 'å‘¨å…­']
      const STYLE_ID = 'dsh-github-hot-style'

      const zh = { 'entry.label': 'GitHub çƒ­é—¨æŽ¨è' }
      const en = { 'entry.label': 'GitHub Picks' }

      // â”€â”€ æ•°æ®è®¿é—® â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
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
          const message = payload?.error?.message || `æŽ¥å£è¿”å›ž HTTP ${response.status}`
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
        if (!iso) return 'è‡ªåŠ¨æ›´æ–°å·²å…³é—­'
        const date = new Date(iso)
        if (Number.isNaN(date.getTime())) return ''
        return `${formatDate(iso)} ${WEEKDAYS[date.getDay()]} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`
      }

      function compactNumber(value) {
        const number = Number(value) || 0
        if (number >= 100000000) return `${(number / 100000000).toFixed(1)} äº¿`
        if (number >= 10000) return `${(number / 10000).toFixed(number >= 100000 ? 0 : 1)} ä¸‡`
        return String(number)
      }

      // â”€â”€ å°ç»„ä»¶ â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
      function Stars({ rating, large }) {
        const value = Math.max(0, Math.min(5, Number(rating) || 0))
        return h(
          'span',
          {
            className: large ? 'gh-stars gh-stars-lg' : 'gh-stars',
            role: 'img',
            'aria-label': `æŽ¨èæŒ‡æ•° ${value} æ˜Ÿï¼Œæ»¡åˆ† 5 æ˜Ÿ`,
          },
          [0, 1, 2, 3, 4].map((index) =>
            h('span', { key: index, className: index < value ? 'gh-star is-on' : 'gh-star', 'aria-hidden': 'true' }, 'â˜…'),
          ),
        )
      }

      function KindChip({ kind }) {
        const label = kind === 'plugin' ? 'æ’ä»¶' : kind === 'skill' ? 'æŠ€èƒ½åŒ…' : 'é¡¹ç›®'
        return h('span', { className: `gh-chip gh-chip-${kind}` }, label)
      }

      function Metadata({ item }) {
        const parts = []
        if (item.stars) parts.push(`${compactNumber(item.stars)} star`)
        if (item.downloads) parts.push(`æœˆä¸‹è½½ ${compactNumber(item.downloads)}`)
        if (item.version) parts.push(`v${item.version}`)
        if (!parts.length) return null
        return h(
          'span',
          { className: 'gh-meta' },
          parts.map((part, index) => h('span', { key: index }, part)),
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
            'çœ‹ä»“åº“',
          )
        }
        if (item.installed || state === 'ok') {
          return h('span', { className: 'gh-button gh-button-done' }, 'å·²å®‰è£…')
        }
        if (state === 'busy') {
          return h(
            'span',
            { className: 'gh-button gh-button-busy', role: 'status' },
            h('span', { className: 'gh-spinner', 'aria-hidden': 'true' }),
            'å®‰è£…ä¸­',
          )
        }
        return h(
          'button',
          {
            type: 'button',
            className: state && state.error ? 'gh-button gh-button-warn' : 'gh-button',
            onClick: () => onInstall(item),
          },
          state && state.error ? 'é‡è¯•' : 'ä¸‹è½½å®‰è£…',
        )
      }

      function ErrorLine({ state }) {
        if (!state || typeof state !== 'object' || !state.error) return null
        return h('p', { className: 'gh-inline-error', role: 'alert' }, state.error)
      }

      // â”€â”€ ç‰¹åˆ«æŽ¨èå¡ â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
      function SpotlightCard({ item, installState, onInstall }) {
        const [open, setOpen] = useState(false)
        return h(
          'article',
          { className: 'gh-spot' },
          h(
            'div',
            { className: 'gh-spot-top' },
            h('span', { className: 'gh-pin' }, 'âœ¦ ç‰¹åˆ«æŽ¨è'),
            h(Stars, { rating: item.rating, large: true }),
          ),
          h('h3', { className: 'gh-spot-title' }, item.title),
          h('div', { className: 'gh-spot-kind' }, h(KindChip, { kind: item.kind }), h(Metadata, { item })),
          h('p', { className: 'gh-spot-summary' }, item.summary),
          h('p', { className: 'gh-spot-ability' }, item.ability),
          h(ErrorLine, { state: installState }),
          h(
            'div',
            { className: 'gh-spot-foot' },
            h(
              'button',
              { type: 'button', className: 'gh-more', onClick: () => setOpen(!open), 'aria-expanded': open },
              open ? 'æ”¶èµ·' : 'ä¸ºä»€ä¹ˆæ˜¯å®ƒ',
            ),
            h(InstallButton, { item, state: installState, onInstall }),
          ),
          open
            ? h(
                'dl',
                { className: 'gh-detail' },
                h('div', null, h('dt', null, 'ä¸ºä»€ä¹ˆé€‚åˆä½ '), h('dd', null, item.fit)),
                h('div', null, h('dt', null, 'æ³¨æ„'), h('dd', null, item.risk)),
              )
            : null,
        )
      }

      // â”€â”€ æŽ’è¡Œè¡Œ â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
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
                h(KindChip, { kind: item.kind }),
              ),
              h('span', { className: 'gh-row-summary' }, item.summary),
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
                h('p', { className: 'gh-detail-ability' }, item.ability),
                h(
                  'dl',
                  { className: 'gh-detail' },
                  h('div', null, h('dt', null, 'ä¸ºä»€ä¹ˆé€‚åˆä½ '), h('dd', null, item.fit)),
                  h('div', null, h('dt', null, 'æ³¨æ„'), h('dd', null, item.risk)),
                ),
                h('div', { className: 'gh-detail-meta' }, h(Metadata, { item })),
                h(ErrorLine, { state: installState }),
              )
            : null,
        )
      }

      // â”€â”€ è®¾ç½® â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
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
        return h(
          'section',
          { className: 'gh-settings', 'aria-label': 'æ›´æ–°è®¾ç½®' },
          h(
            'div',
            { className: 'gh-setting-row' },
            h(
              'div',
              { className: 'gh-setting-text' },
              h('strong', null, 'æ¯å‘¨è‡ªåŠ¨æ›´æ–°'),
              h('span', null, `ä¸‹æ¬¡ï¼š${formatNext(nextRunAt)}`),
            ),
            h(Toggle, { checked: settings.enabled, label: 'æ¯å‘¨è‡ªåŠ¨æ›´æ–°', onChange: (value) => onSave({ enabled: value }) }),
          ),
          h(
            'div',
            { className: 'gh-setting-row' },
            h(
              'div',
              { className: 'gh-setting-text' },
              h('strong', null, 'æ›´æ–°æ—¶æ®µ'),
              h('span', null, 'åˆ°ç‚¹åŽåŽå°æŠ“å–ï¼Œä¸æ‰“æ‰°å½“å‰ä¼šè¯'),
            ),
            h(
              'div',
              { className: 'gh-setting-inline' },
              h(
                'select',
                {
                  className: 'gh-select',
                  value: settings.weekday,
                  'aria-label': 'æ¯å‘¨å‡ æ›´æ–°',
                  onChange: (event) => onSave({ weekday: Number(event.target.value) }),
                },
                WEEKDAYS.map((label, index) => h('option', { key: index, value: index }, label)),
              ),
              h('input', {
                className: 'gh-input',
                type: 'time',
                value: settings.time,
                'aria-label': 'æ›´æ–°æ—¶é—´',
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
              h('strong', null, 'ç‚¹è¯„ç”¨å“ªä¸ªæ¨¡åž‹'),
              h('span', null, 'åªå½±å“å†™æŽ¨èè¯­è¿™ä¸€æ­¥ï¼ŒæŠ“å–ä¸è€— token'),
            ),
            h(
              'div',
              { className: 'gh-setting-inline' },
              h(
                'select',
                {
                  className: 'gh-select',
                  value: settings.provider,
                  'aria-label': 'æ¨¡åž‹åŽ‚å•†',
                  onChange: (event) => onSave({ provider: event.target.value, model: '' }),
                },
                h('option', { value: '' }, 'è‡ªåŠ¨'),
                providers.map((provider) => h('option', { key: provider.id, value: provider.id }, provider.name || provider.id)),
              ),
              h(
                'select',
                {
                  className: 'gh-select',
                  value: settings.model,
                  'aria-label': 'æ¨¡åž‹',
                  disabled: !settings.provider,
                  onChange: (event) => onSave({ model: event.target.value }),
                },
                h('option', { value: '' }, settings.provider ? 'è‡ªåŠ¨é€‰' : 'å…ˆé€‰åŽ‚å•†'),
                models.map((model) => h('option', { key: model.id, value: model.id }, model.name || model.id)),
              ),
            ),
          ),
          h(
            'p',
            { className: 'gh-setting-note' },
            `æ¯æœŸæ¶ˆè€—ï¼šæŠ“å– 0 tokenï¼Œæ¨¡åž‹ç‚¹è¯„çº¦ 3â€“5k tokenï¼ˆ${issue?.items?.length || 0} æ¡ã€æ¯æ¡å››å¥çŸ­è¯„ï¼‰ã€‚æ‰‹åŠ¨ã€Œç«‹å³æ›´æ–°ã€ç®—ä¸€æ¬¡ã€‚`,
          ),
          settings.lastStatus === 'error'
            ? h('p', { className: 'gh-setting-warn' }, `ä¸Šæ¬¡æ›´æ–°å¤±è´¥ï¼š${settings.lastError || 'æœªçŸ¥åŽŸå› '}`)
            : null,
        )
      }

      // â”€â”€ ä¸»é¡µé¢ â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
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

        // ç”Ÿæˆé€šå¸¸è¦ä¸€ä¸¤åˆ†é’Ÿï¼šè·‘ç€çš„æ—¶å€™åˆ·æ–°å‹¤ä¸€ç‚¹ï¼Œé—²æ—¶æ…¢ä¸€ç‚¹
        const running = Boolean(snapshot?.running)
        useEffect(() => {
          const timer = setInterval(() => {
            void refresh()
          }, running ? 5000 : 45000)
          return () => clearInterval(timer)
        }, [refresh, running])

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
            showToast(`è¿™ä¸€æœŸæ‰“ä¸å¼€ï¼š${error.message}`, 'warn')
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
            showToast('å¼€å§‹æ›´æ–°ï¼Œå¤§æ¦‚ä¸€ä¸¤åˆ†é’Ÿ')
            setTimeout(() => void refresh(), 1500)
          } catch (error) {
            showToast(`æ²¡èƒ½å¯åŠ¨æ›´æ–°ï¼š${error.message}`, 'warn')
          }
        }

        const saveSettings = async (patch) => {
          try {
            const value = await request('/settings', { method: 'POST', body: JSON.stringify(patch) })
            setSnapshot((prev) => (prev ? { ...prev, settings: value.settings, nextRunAt: value.nextRunAt } : prev))
          } catch (error) {
            showToast(`è®¾ç½®æ²¡ä¿å­˜ä¸Šï¼š${error.message}`, 'warn')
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
              return {
                ...prev,
                items: prev.items.map((entry) => (entry.key === item.key ? { ...entry, installed: true } : entry)),
              }
            })
            showToast(value.message || 'å·²å®‰è£…')
            void refresh()
          } catch (error) {
            setInstallStates((prev) => ({ ...prev, [item.key]: { error: error.message } }))
            showToast(error.message, 'warn')
          }
        }

        const items = issue?.items || []
        const spotlight = items.filter((item) => item.spotlight).slice(0, 2)
        const ranked = items.filter((item) => !item.spotlight)
        const settings = snapshot?.settings || { enabled: true, weekday: 1, time: '09:00', provider: '', model: '', lastStatus: 'idle' }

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
                  h('span', null, settings.enabled ? `æ¯å‘¨${WEEKDAYS[settings.weekday].slice(1)} ${settings.time} æ›´æ–°ï¼Œå¯ä»¥å…³` : 'è‡ªåŠ¨æ›´æ–°å·²æš‚åœ'),
                ),
                h('h1', { className: 'gh-title' }, 'GitHub çƒ­é—¨æŽ¨è'),
                h(
                  'div',
                  { className: 'gh-subline' },
                  issue
                    ? h(
                        'span',
                        null,
                        issue.title,
                        h('span', { className: 'gh-sep', 'aria-hidden': 'true' }, ' Â· '),
                        `${items.length} æ¡`,
                      )
                    : h('span', null, 'è¿˜æ²¡æœ‰ç¬¬ä¸€æœŸ'),
                  running
                    ? h('span', { className: 'gh-running', role: 'status' }, h('span', { className: 'gh-spinner', 'aria-hidden': 'true' }), 'æ­£åœ¨æ›´æ–°')
                    : null,
                  !followLatest.current && snapshot?.latest
                    ? h('button', { type: 'button', className: 'gh-link', onClick: backToLatest }, 'å›žåˆ°æœ€æ–°ä¸€æœŸ')
                    : null,
                ),
              ),
              h(
                'div',
                { className: 'gh-actions' },
                h(
                  'button',
                  { type: 'button', className: 'gh-button gh-button-ghost', onClick: runNow, disabled: running },
                  running ? 'æ›´æ–°ä¸­â€¦' : 'ç«‹å³æ›´æ–°',
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    className: showSettings ? 'gh-button gh-button-ghost is-active' : 'gh-button gh-button-ghost',
                    onClick: () => setShowSettings(!showSettings),
                    'aria-expanded': showSettings,
                  },
                  'è®¾ç½®',
                ),
              ),
            ),
            loadError ? h('p', { className: 'gh-banner', role: 'alert' }, `è¿žä¸ä¸Šæ’ä»¶åŽå°ï¼š${loadError}`) : null,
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
                    h('h2', null, 'è¿˜æ²¡æœ‰å†…å®¹'),
                    h('p', null, 'ç‚¹å³ä¸Šè§’ã€Œç«‹å³æ›´æ–°ã€æŠ“ä¸€æœŸï¼Œä¹‹åŽæ¯å‘¨ä¼šè‡ªåŠ¨æ¥ã€‚'),
                  )
                : null,
              spotlight.length
                ? h(
                    'section',
                    { className: 'gh-spots', 'aria-label': 'æœ¬æœŸç‰¹åˆ«æŽ¨è' },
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
                    { className: 'gh-list-section', 'aria-label': 'æœ¬æœŸå…¶ä½™æŽ¨è' },
                    h('div', { className: 'gh-list-head' }, h('span', null, 'æœ¬æœŸå…¶ä½™æŽ¨è'), h('span', null, `${ranked.length} æ¡`)),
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
            ),
            h(
              'aside',
              { className: 'gh-rail', 'aria-label': 'åŽ†å²ä¸Žè®¾ç½®' },
              h(
                'div',
                { className: 'gh-rail-inner' },
                h('div', { className: 'gh-rail-head' }, 'åŽ†å²æœŸæ•°'),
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
                          `${entry.itemCount} æ¡`,
                          entry.kind === 'seed' ? 'Â· é¦–æœŸ' : '',
                        ),
                      ),
                    ),
                  ),
                ),
                h(
                  'div',
                  { className: 'gh-rail-foot' },
                  h('p', null, 'æ•°æ®åªå­˜åœ¨æœ¬æœº'),
                  h('p', { className: 'gh-mono' }, '~/.dsh/storages/github-hot'),
                  h('p', null, `æ’ä»¶ v${snapshot?.version || '0.1.0'}`),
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

      // â”€â”€ å›¾æ ‡ â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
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

      // â”€â”€ æ ·å¼ â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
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
.gh-main { min-width: 0; }
.gh-rail { min-width: 0; }
.gh-rail-inner { position: sticky; top: 26px; }

/* ç‰¹åˆ«æŽ¨è */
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

/* æŽ’è¡Œ */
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
.gh-detail-meta { margin-top: 12px; }

/* æ ‡ç­¾ä¸Žæ•°æ® */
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

/* æŒ‰é’® */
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

/* è®¾ç½® */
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
.gh-select, .gh-input {
  font: inherit;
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

/* åŽ†å²æ  */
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

/* ç©ºæ€ä¸ŽåŠ è½½ */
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

/* æç¤ºæ¡ */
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

      // â”€â”€ æ’ä»¶ä½“ â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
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
          // æ²¡æœ‰ locale æœåŠ¡å°±é€€å›žä¸­æ–‡å…œåº•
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
          console.warn('[dsh-github-hot] é¢æ¿æ³¨å†Œå¤±è´¥ï¼š', error)
        }
        ctx.effect(() => () => {
          for (const dispose of disposers.splice(0)) dispose()
        }, 'dsh-github-hot:ui')
      }

      return { name: 'dsh-github-hot', inject: ['slots', 'locale'], apply }
    },
  })
})()

