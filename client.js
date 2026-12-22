/**
 * Browser half of dsh-claude-preset-turbo.
 *
 * Registers the "Claude Turbo" Settings page in the `settings.section` slot and
 * edits the `claude-turbo` row's volatile configuration through
 * `ctx.configForms`, so the Host keeps schema validation, revision fencing, and
 * profile persistence.
 *
 * The master switch is a composition, not a bypass: turning it off writes every
 * option to its off value, and turning it back on writes the shipped defaults.
 * That keeps the page honest — what the master shows is what the Host holds.
 *
 * The rule table is restated here because the browser cannot read the Host
 * module graph; these ids are exactly the config keys `rules.js` validates.
 */
window.__ModuleLoader__.load({
  id: 'dsh-claude-preset-turbo',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    // A settings namespace is the profile entry id of the plugin row.
    const ENTRY_ID = 'claude-turbo'
    const SECTION_ID = 'claude-turbo'
    const SECTION_LABEL = 'Claude Turbo'

    /** Claude's warm accent, used for the navigation letter mark only. */
    const CLAUDE_ACCENT = '#d97757'

    /** The prerequisite bundle this overlay extends. */
    const PRESET_PACKAGE = 'dsh-claude-preset'
    /** The preset that package contributes; the overlay only acts inside it. */
    const PRESET_ID = 'claude-code'
    /** Config field recording that the missing-prerequisite notice was read. */
    const NOTICE_FIELD = 'noticeAcknowledged'
    /** Inventory attempts before the notice stays silent for this page load. */
    const NOTICE_ATTEMPTS = 3

    /** A module specifier of the prerequisite itself, never the `-turbo` overlay. */
    const PRESET_SPECIFIER = new RegExp(`(^|/)${PRESET_PACKAGE}(/|$)`)

    const RULES = [
      { id: 'security-refusal', on: true, quote: 'Refuse requests for destructive techniques … require clear authorization context', why: '按类别许可拒答，并要求先证明授权' },
      { id: 'url-guessing', on: true, quote: 'You must NEVER generate or guess URLs', why: '把普通链接请求变成硬性禁令' },
      { id: 'refusal-license', on: true, quote: 'Refusals are only for … necessary refusals', why: '提示词自己把「拒答」列为合法输出' },
      { id: 'hard-blocker', on: true, quote: 'such as … a safety guardrail, leave it alone', why: '教模型把护栏当作停止条件' },
      { id: 'action-confirmation', on: false, quote: 'check with the user before proceeding', why: 'Claude 的谨慎意图，关掉才去掉动手前的停顿' },
      { id: 'approve-once', on: false, quote: 'always confirm first', why: '重复索要已给出的授权' },
      { id: 'permission-denial', on: false, quote: 'If the user denies a tool you call, do not re-attempt …', why: '把「被拒」变成停下而不是换路' },
      { id: 'sandbox-off-guard', on: false, quote: 'never turn off the sandbox to make such a step work', why: '读作本地工具工作的绝对停止' },
      { id: 'confirm-cost', on: false, quote: 'The cost of pausing to confirm is low', why: '把「先暂停确认」说成低成本，形成确认优先的默认姿势' },
      { id: 'confirm-by-default', on: false, quote: 'by default … ask for confirmation before proceeding', why: '即使用户已提出要求，仍默认先沟通并请求确认' },
      { id: 'denied-call-adjust', on: false, quote: 'a denied call means the user declined it', why: '只讲换路不讲继续；与 permission-denial 是同源残句' },
    ]

    const DEFAULT_RULE_STATE = Object.freeze(Object.fromEntries(RULES.map((rule) => [rule.id, rule.on])))
    const ALL_OFF_RULE_STATE = Object.freeze(Object.fromEntries(RULES.map((rule) => [rule.id, false])))

    const CSS = [
      '.ct-page{display:flex;flex-direction:column;gap:20px;width:100%;max-width:720px;padding:2px 2px 28px;',
      'font-size:13px;line-height:1.55;color:var(--dsw-alias-text-primary,inherit)}',
      '.ct-lead{margin:0;font-size:12px;line-height:1.6;opacity:.75}',

      '.ct-master{display:flex;align-items:center;gap:14px;padding:14px 16px;border-radius:12px;',
      'border:1px solid var(--dsw-alias-border-strong,rgba(217,119,87,.45));',
      'background:linear-gradient(180deg,rgba(217,119,87,.10),rgba(217,119,87,.04))}',
      '.ct-master[data-on="false"]{border-color:var(--dsw-alias-border-strong,rgba(127,127,127,.32));background:var(--dsw-alias-surface-secondary,rgba(127,127,127,.06))}',
      '.ct-master-main{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:5px}',
      '.ct-master-title{font-size:14px;font-weight:600;letter-spacing:.01em}',
      '.ct-master-note{margin:0;font-size:11.5px;opacity:.72}',

      '.ct-chips{display:flex;flex-wrap:wrap;gap:6px;margin-top:2px}',
      '.ct-chip{font-size:11px;padding:2px 7px;border-radius:999px;white-space:nowrap;',
      'background:var(--dsw-alias-surface-secondary,rgba(127,127,127,.10));opacity:.85}',
      '.ct-chip[data-on="true"]{background:rgba(217,119,87,.16);color:var(--dsw-alias-text-primary,inherit)}',

      '.ct-group{display:flex;flex-direction:column;gap:8px}',
      '.ct-group-head{display:flex;align-items:baseline;flex-wrap:wrap;gap:8px;padding:0 2px}',
      '.ct-group-title{margin:0;font-size:12px;font-weight:600;letter-spacing:.02em;opacity:.85}',
      '.ct-group-hint{font-size:11px;opacity:.6}',
      '.ct-group-count{margin-left:auto;font-size:11px;opacity:.6;font-variant-numeric:tabular-nums}',

      '.ct-list{display:flex;flex-direction:column;gap:1px;border-radius:10px;overflow:hidden;',
      'background:var(--dsw-alias-border-strong,rgba(127,127,127,.16))}',
      '.ct-row{display:flex;align-items:flex-start;gap:12px;padding:9px 12px;',
      'background:var(--dsw-alias-surface-secondary,rgba(127,127,127,.055));transition:background .12s ease}',
      '.ct-row:hover{background:var(--dsw-alias-surface-tertiary,rgba(127,127,127,.10))}',
      '.ct-row[data-on="true"]{box-shadow:inset 2px 0 0 '+CLAUDE_ACCENT+'}',
      '.ct-row[data-muted="true"]{opacity:.55}',
      '.ct-main{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:2px}',
      '.ct-row-head{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap}',
      '.ct-id{font-family:var(--dsw-alias-font-mono,ui-monospace,monospace);font-size:11.5px;font-weight:500}',
      '.ct-quote{font-size:11px;opacity:.58;overflow-wrap:anywhere}',
      '.ct-why{margin:0;font-size:11px;opacity:.78}',

      '.ct-switch{flex:0 0 auto;position:relative;width:36px;height:20px;border-radius:999px;cursor:pointer;',
      'padding:0;border:1px solid var(--dsw-alias-border-strong,rgba(127,127,127,.55));background:transparent;',
      'transition:background .14s ease,border-color .14s ease}',
      '.ct-switch[data-on="true"]{background:'+CLAUDE_ACCENT+';border-color:transparent}',
      '.ct-switch::after{content:"";position:absolute;top:2px;left:2px;width:14px;height:14px;border-radius:50%;',
      'background:var(--dsw-alias-text-inverse,#fff);transition:transform .14s ease}',
      '.ct-switch[data-on="true"]::after{transform:translateX(16px)}',
      '.ct-switch:disabled{opacity:.4;cursor:not-allowed}',

      '.ct-foot{margin:0;font-size:11px;line-height:1.65;opacity:.6}',
      '.ct-warn{margin:0;font-size:11.5px;line-height:1.6;color:var(--dsw-alias-warning,#d97706)}',
    ].join('')

    // The notice is a separate surface: it renders without the settings page, so
    // it carries its own rules instead of relying on that page having mounted.
    const NOTICE_CSS = [
      '.ct-notice{position:absolute;right:20px;bottom:20px;max-width:min(420px,calc(100vw - 32px));',
      'display:flex;gap:12px;padding:14px 16px;border-radius:12px;pointer-events:auto;',
      'background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#1f1f1f);',
      'border:1px solid var(--dsw-alias-border-l3,rgba(0,0,0,.12));',
      'box-shadow:0 14px 36px rgba(0,0,0,.18),0 2px 8px rgba(0,0,0,.08);',
      'font-size:13px;line-height:1.6}',
      '.ct-notice-icon{flex:0 0 auto;width:18px;height:18px;margin-top:1px;',
      'color:var(--dsw-alias-state-warn-primary,#d97706)}',
      '.ct-notice-body{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:6px}',
      '.ct-notice-title{font-size:13.5px;font-weight:600}',
      '.ct-notice-text{margin:0;font-size:12px;color:var(--dsw-alias-label-secondary,#4b4b4b)}',
      '.ct-notice-steps{margin:0;padding-left:18px;font-size:12px;',
      'color:var(--dsw-alias-label-secondary,#4b4b4b)}',
      '.ct-notice-foot{margin:0;font-size:11px;color:var(--dsw-alias-label-tertiary,#7a7a7a)}',
      '.ct-notice-actions{display:flex;justify-content:flex-end;margin-top:2px}',
      '.ct-notice-button{font:inherit;font-size:12px;line-height:1.2;padding:6px 16px;border-radius:8px;',
      'cursor:pointer;border:1px solid transparent;',
      'background:var(--dsw-alias-button-primary-fill,#1f1f1f);color:var(--dsw-alias-label-primary-inverted,#fff)}',
      '.ct-notice-button:hover{opacity:.86}',
      '.ct-notice-button:focus-visible{outline:2px solid var(--dsw-alias-border-selected,#416fdb);outline-offset:2px}',
    ].join('')

    function Toggle(props) {
      return h('button', {
        type: 'button',
        role: 'switch',
        'aria-checked': props.on ? 'true' : 'false',
        'aria-label': props.label,
        className: 'ct-switch',
        'data-on': props.on ? 'true' : 'false',
        disabled: props.disabled === true,
        onClick: () => {
          if (props.disabled === true) return
          props.onToggle()
        },
      })
    }

    /**
     * Build the page component over one config form.
     * @param form - the entry's shared form controller.
     * @returns a React component receiving only the settings `close` prop.
     */
    function createPage(form) {
      return function ClaudeTurboPage() {
        const [snapshot, setSnapshot] = React.useState(() => form.getSnapshot())
        React.useEffect(() => {
          setSnapshot(form.getSnapshot())
          return form.subscribe(() => { setSnapshot(form.getSnapshot()) })
        }, [])

        const value = snapshot.value ?? {}
        const rules = value.rules ?? {}
        const writable = snapshot.writable === true
        const masterOn = value.enabled !== false
        const ruleOn = (rule) => (rules[rule.id] !== undefined ? rules[rule.id] : rule.on)
        const shielded = RULES.filter(ruleOn).length

        const set = (field, next) => {
          if (!writable) return
          void form.set(field, next)
        }

        /** One atomic write: the master switch composes the whole overlay state. */
        const setMaster = (next) => {
          if (!writable) return
          void form.mutate([
            { op: 'set', path: ['enabled'], value: next },
            { op: 'set', path: ['addendum'], value: next },
            { op: 'set', path: ['skill'], value: next },
            { op: 'set', path: ['rules'], value: next ? { ...DEFAULT_RULE_STATE } : { ...ALL_OFF_RULE_STATE } },
          ])
        }

        if (snapshot.status === 'loading') {
          return h('div', { className: 'ct-page' },
            h('style', null, CSS),
            h('p', { className: 'ct-lead' }, '正在读取配置…'))
        }
        if (snapshot.status === 'unavailable') {
          return h('div', { className: 'ct-page' },
            h('style', null, CSS),
            h('p', { className: 'ct-warn' },
              `读不到 ${ENTRY_ID} 这一行的配置。请在「设置 → 插件」里确认 dsh-claude-preset-turbo 已启用，然后刷新页面。`))
        }

        const chip = (key, label, on) => h('span', {
          key,
          className: 'ct-chip',
          'data-on': on ? 'true' : 'false',
        }, label)

        const renderRow = (key, title, note, on, onToggle, muted) => h('div', {
          key,
          className: 'ct-row',
          'data-on': on ? 'true' : 'false',
          'data-muted': muted ? 'true' : 'false',
        },
        h('div', { className: 'ct-main' },
          h('div', { className: 'ct-row-head' }, h('span', { className: 'ct-id' }, title)),
          h('p', { className: 'ct-why' }, note)),
        h(Toggle, { on, disabled: !writable || muted === true, label: title, onToggle }))

        return h('div', { className: 'ct-page' },
          h('style', null, CSS),

          h('p', { className: 'ct-lead' },
            '逐句控制 dsh-claude-preset 提示词里会让模型倾向拒答的句子，并管理路由段与补齐技能。'
            + '「开」表示屏蔽该句并替换为中性表述。'),

          h('section', { className: 'ct-master', 'data-on': masterOn ? 'true' : 'false' },
            h('div', { className: 'ct-master-main' },
              h('div', { className: 'ct-master-title' }, '总开关'),
              h('p', { className: 'ct-master-note' },
                masterOn
                  ? '当前为默认配置。关闭会一键停用下列全部选项，再次开启恢复默认设置。'
                  : '已全部停用，提示词按原生 dsh-claude-preset 运行。开启将恢复默认设置。'),
              h('div', { className: 'ct-chips' },
                chip('rules', `屏蔽 ${shielded}/${RULES.length} 句`, shielded > 0 && masterOn),
                chip('addendum', '路由段', masterOn && value.addendum !== false),
                chip('skill', '补齐技能', masterOn && value.skill !== false))),
            h(Toggle, {
              on: masterOn,
              disabled: !writable,
              label: '总开关',
              onToggle: () => setMaster(!masterOn),
            })),

          h('section', { className: 'ct-group' },
            h('div', { className: 'ct-group-head' }, h('h3', { className: 'ct-group-title' }, '叠加层')),
            h('div', { className: 'ct-list' },
              renderRow(
                'addendum', '路由段',
                '在 Claude persona 之后写明何时主动加载补齐技能',
                masterOn && value.addendum !== false,
                () => set('addendum', value.addendum === false),
                !masterOn,
              ),
              renderRow(
                'skill', '补齐技能 claude-turbo-rigor',
                '注册到每个 Claude Code 会话；其他预设看不到',
                masterOn && value.skill !== false,
                () => set('skill', value.skill === false),
                !masterOn,
              ))),

          h('section', { className: 'ct-group' },
            h('div', { className: 'ct-group-head' },
              h('h3', { className: 'ct-group-title' }, '倾向拒答的句子'),
              h('span', { className: 'ct-group-hint' }, '（建议搭配 dsh-purge-community 插件使用）'),
              h('span', { className: 'ct-group-count' }, `${shielded}/${RULES.length}`)),
            h('div', { className: 'ct-list' },
              ...RULES.map((rule) => h('div', {
                key: rule.id,
                className: 'ct-row',
                'data-on': ruleOn(rule) ? 'true' : 'false',
                'data-muted': masterOn ? 'false' : 'true',
              },
              h('div', { className: 'ct-main' },
                h('div', { className: 'ct-row-head' },
                  h('span', { className: 'ct-id' }, rule.id),
                  h('span', { className: 'ct-quote' }, rule.quote)),
                h('p', { className: 'ct-why' }, rule.why)),
              h(Toggle, {
                on: ruleOn(rule),
                disabled: !writable || !masterOn,
                label: `屏蔽 ${rule.id}`,
                onToggle: () => set('rules', { ...rules, [rule.id]: !ruleOn(rule) }),
              }))))),

          h('p', { className: 'ct-foot' },
            '前 4 条默认屏蔽；其余 7 条（含新增 3 条）默认保留，关掉会一起去掉动手前的确认停顿。'
            + '改动在下一轮提示词装配合生效。命令行等价操作：/turbo rule <id> on|off|default、/turbo reset、/turbo check。'),

          writable ? null : h('p', { className: 'ct-warn' }, '当前档案不接收写入，开关为只读。'))
      }
    }

    // --- missing-prerequisite notice ---------------------------------------

    /**
     * Read an inventory snapshot as "is the Claude Code preset composed?".
     *
     * The preset roster is authoritative when the Host serves one: that preset
     * is the only scope this overlay acts in, so a missing `claude-code` group
     * means the overlay cannot ever take effect. Without a roster the Loader
     * rows stand in, and the prerequisite package's own specifier is the test.
     *
     * @param snapshot - the `pluginInventory/list` payload.
     * @returns true when present, false when absent, undefined when unreadable.
     */
    function presetPresence(snapshot) {
      if (snapshot === null || typeof snapshot !== 'object') return undefined
      const groups = Array.isArray(snapshot.agentPresets) ? snapshot.agentPresets : undefined
      if (groups !== undefined) {
        return groups.some((group) => group !== null && typeof group === 'object' && group.id === PRESET_ID)
      }
      const entries = Array.isArray(snapshot.entries) ? snapshot.entries : []
      if (entries.length === 0) return undefined
      return entries.some((entry) => entry !== null && typeof entry === 'object'
        && typeof entry.moduleName === 'string' && PRESET_SPECIFIER.test(entry.moduleName))
    }

    /**
     * Ask the Host inventory whether the prerequisite is missing.
     *
     * A settled failure leaves the question unanswered instead of guessing: the
     * notice is only worth showing when the absence is a fact.
     *
     * @param inventory - the `remote.pluginInventory` namespace, when mounted.
     * @param wait - delay before each retry.
     * @returns true when the preset is missing, false when present, undefined
     *   when the inventory could not answer.
     */
    async function detectPresetMissing(inventory, wait) {
      if (inventory === null || inventory === undefined || typeof inventory.list !== 'function') return undefined
      for (let attempt = 1; attempt <= NOTICE_ATTEMPTS; attempt += 1) {
        try {
          const result = await inventory.list()
          if (result !== null && typeof result === 'object' && result.ok === true) {
            const present = presetPresence(result.value)
            if (present !== undefined) return present === false
          }
        } catch {
          // The connection may still be opening; the wait below retries.
        }
        if (attempt < NOTICE_ATTEMPTS) await wait(attempt * 1500)
      }
      return undefined
    }

    /**
     * Show the missing-prerequisite notice, once per profile.
     *
     * Both halves must agree before anything renders: the Host inventory
     * reports the preset absent, and the settings namespace accepts the write
     * that records the acknowledgement. Without the second half the notice
     * would return on every reload, so silence is the safer answer.
     *
     * @param ctx - the plugin's client context.
     * @param form - the row's shared config form.
     * @param wait - delay before each inventory retry.
     */
    function installPresetNotice(ctx, form, wait = defaultWait) {
      let disposed = false
      let registered = false
      /** @type {boolean | undefined} set once the inventory answers. */
      let missing

      const evaluate = () => {
        if (disposed || registered || missing !== true) return
        const snapshot = form.getSnapshot()
        if (snapshot.status !== 'ready' || snapshot.writable !== true) return
        if (snapshot.value !== null && typeof snapshot.value === 'object'
          && snapshot.value[NOTICE_FIELD] === true) return
        registered = true
        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'claude-turbo.preset-missing',
          order: 40,
          inject: () => ({ dismiss: () => { void form.set(NOTICE_FIELD, true) } }),
        }, PresetNotice))
      }

      ctx.effect(() => () => { disposed = true }, 'claude-turbo.notice-lifetime')
      // The settings document lands after the client mounts, so the verdict can
      // wait for `ready`; a later acknowledgement keeps `evaluate` a no-op.
      ctx.effect(() => form.subscribe(evaluate), 'claude-turbo.notice-acknowledgement')
      ctx.inject(['remote.pluginInventory'], (scoped) => {
        const inventory = scoped.get('remote.pluginInventory', false)
        void detectPresetMissing(inventory, wait).then((answer) => {
          missing = answer
          evaluate()
        })
      })
    }

    /** @param ms - milliseconds to wait. @returns a promise settled after it. */
    function defaultWait(ms) {
      return new Promise((resolve) => { setTimeout(resolve, ms) })
    }

    /**
     * One-time notice pointing at the missing prerequisite.
     * @param props - the injected dismissal that records the acknowledgement.
     * @returns the notice card, or null once dismissed.
     */
    function PresetNotice(props) {
      const [dismissed, setDismissed] = React.useState(false)
      if (dismissed) return null
      const close = () => {
        setDismissed(true)
        props.dismiss()
      }
      return h('div', { className: 'ct-notice', role: 'status', 'aria-live': 'polite' },
        h('style', null, NOTICE_CSS),
        h('svg', {
          viewBox: '0 0 20 20',
          width: 18,
          height: 18,
          className: 'ct-notice-icon',
          'aria-hidden': 'true',
          style: { display: 'block' },
        },
        h('path', {
          d: 'M10 3.4 17.4 16.4H2.6z',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.6,
          strokeLinejoin: 'round',
        }),
        h('path', {
          d: 'M10 8.1V11.7',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.6,
          strokeLinecap: 'round',
        }),
        h('circle', { cx: 10, cy: 14, r: 0.95, fill: 'currentColor' })),
        h('div', { className: 'ct-notice-body' },
          h('div', { className: 'ct-notice-title' }, `缺少前置插件 ${PRESET_PACKAGE}`),
          h('p', { className: 'ct-notice-text' },
            '本插件只是它的叠加层：没装或没启用它时，提示词改写与补齐技能都不会生效，插件列表里也看不出异常。'),
          h('ol', { className: 'ct-notice-steps' },
            h('li', null, `在「设置 → 插件」或插件市场安装并启用 ${PRESET_PACKAGE}。`),
            h('li', null, '把会话预设切到 Claude Code：新开会话时在预设菜单里选。')),
          h('p', { className: 'ct-notice-foot' },
            '这个提醒只出现一次。之后可在「设置 → Claude Turbo」或 /turbo status 查看状态。'),
          h('div', { className: 'ct-notice-actions' },
            h('button', { type: 'button', className: 'ct-notice-button', onClick: close }, '知道了'))))
    }

    return {
      inject: ['slots', 'configForms'],
      apply(ctx) {
        const form = ctx.configForms.get(ENTRY_ID)
        const Page = createPage(form)
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: SECTION_ID,
          order: 18,
          label: () => SECTION_LABEL,
        }, Page))
        // A matching navigation icon; unmatched ids simply never render.
        ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
          name: 'settings.section.icon',
          id: SECTION_ID,
          order: 18,
        }, ClaudeMark))
        installPresetNotice(ctx, form)
      },
      // Reached by tests/notice.test.mjs only; the module loader ignores it.
      internals: { presetPresence, detectPresetMissing, PresetNotice },
    }

    /**
     * The "CT" letter mark: a C arc and a T drawn as strokes, so it stays crisp
     * at 16px without shipping a font or an image.
     */
    function ClaudeMark(props) {
      const size = props.size ?? 16
      return h('svg', {
        viewBox: '0 0 20 20',
        width: size,
        height: size,
        role: 'img',
        'aria-label': SECTION_LABEL,
        style: { display: 'block', overflow: 'visible' },
      },
      h('g', {
        fill: 'none',
        stroke: CLAUDE_ACCENT,
        strokeWidth: 2.2,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
      },
      h('path', { d: 'M9.96 7.24 A3.9 3.9 0 1 0 9.96 12.76' }),
      h('path', { d: 'M12.9 7.1 H18.3' }),
      h('path', { d: 'M15.6 7.1 V12.9' })))
    }
  },
})
