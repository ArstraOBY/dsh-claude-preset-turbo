/**
 * Offline check of the one-time "missing prerequisite" notice in the browser
 * half: what the inventory answers mean, when the overlay entry registers, and
 * what a click writes.
 *
 * usage: node tests/notice.test.mjs
 */
import { readFileSync } from 'node:fs'

const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')

let failures = 0
const check = (name, condition, detail) => {
  if (condition) console.log(`ok   ${name}`)
  else {
    failures += 1
    console.error(`FAIL ${name}${detail === undefined ? '' : `: ${detail}`}`)
  }
}

let loaded
const fakeWindow = { __ModuleLoader__: { load(definition) { loaded = definition } } }
new Function('window', `${source}\nreturn window.__ModuleLoader__;`)(fakeWindow)

// React stand-in with a real useState, so a click can re-render the component.
let activeState = []
let hookCursor = 0
let rerender = () => {}
const React = {
  createElement(type, props, ...children) {
    return { type, props: props ?? {}, children: children.flat() }
  },
  useState(initial) {
    const index = hookCursor
    hookCursor += 1
    if (!(index in activeState)) activeState[index] = typeof initial === 'function' ? initial() : initial
    return [activeState[index], (next) => {
      const value = typeof next === 'function' ? next(activeState[index]) : next
      if (Object.is(value, activeState[index])) return
      activeState[index] = value
      rerender()
    }]
  },
  useEffect(effect) { return effect() },
}

const plugin = loaded.factory((specifier) => {
  if (specifier === 'react') return React
  throw new Error(`unexpected require(${specifier})`)
})
const { presetPresence, detectPresetMissing, PresetNotice } = plugin.internals

const settle = () => new Promise((resolve) => { setTimeout(resolve, 0) })

// --- the inventory reading --------------------------------------------------

check('preset roster names the preset: present',
  presetPresence({ agentPresets: [{ id: 'claude-code', rows: [] }] }) === true)
check('preset roster without it: absent',
  presetPresence({ agentPresets: [{ id: 'standard' }] }) === false)
check('an empty roster means absent', presetPresence({ agentPresets: [] }) === false)
check('a roster wins over the loader rows',
  presetPresence({ agentPresets: [{ id: 'standard' }], entries: [{ moduleName: 'dsh-claude-preset' }] }) === false)

check('loader row of the package counts as present',
  presetPresence({ entries: [{ moduleName: 'dsh-claude-preset', enabled: true }] }) === true)
check('a package subpath counts as present',
  presetPresence({ entries: [{ moduleName: 'dsh-claude-preset/compaction' }] }) === true)
check('a scoped package name counts as present',
  presetPresence({ entries: [{ moduleName: '@someone/dsh-claude-preset' }] }) === true)
check('this overlay never counts as the prerequisite',
  presetPresence({ entries: [{ moduleName: 'dsh-claude-preset-turbo' }, { moduleName: 'dsh-claude-preset-turbo/client.js' }] }) === false)
check('an empty inventory answers nothing', presetPresence({ entries: [] }) === undefined)
check('a malformed snapshot answers nothing', presetPresence(null) === undefined)

// --- asking the Host --------------------------------------------------------

const attempts = []
const failing = { list: async () => { attempts.push('call'); return { ok: false, error: { code: 'no-connection', message: 'closed' } } } }
check('a settled failure answers nothing',
  await detectPresetMissing(failing, async () => {}) === undefined)
check('failure retries before giving up', attempts.length === 3, String(attempts.length))

let flakyCalls = 0
const flaky = {
  list: async () => {
    flakyCalls += 1
    if (flakyCalls === 1) throw new Error('still connecting')
    return { ok: true, value: { agentPresets: [{ id: 'standard' }] } }
  },
}
check('a transient failure is retried', await detectPresetMissing(flaky, async () => {}) === true)

check('a namespace without list answers nothing', await detectPresetMissing({}, async () => {}) === undefined)

// --- wiring into apply() ----------------------------------------------------

/**
 * Build the client context the plugin body sees.
 * @param options - the settings snapshot and the inventory namespace.
 * @returns the context, its config form, the slot registrations, the disposers.
 */
function createCtx(options) {
  const registered = []
  const writes = []
  const disposers = []
  const form = {
    snapshot: options.snapshot,
    listeners: [],
    getSnapshot() { return form.snapshot },
    subscribe(listener) {
      form.listeners.push(listener)
      return () => { form.listeners = form.listeners.filter((entry) => entry !== listener) }
    },
    set(field, value) { writes.push({ field, value }); return Promise.resolve(true) },
    unset(field) { writes.push({ field, unset: true }); return Promise.resolve(true) },
    mutate(ops) { writes.push({ ops }); return Promise.resolve(true) },
  }
  const ctx = {
    configForms: { get: () => form },
    slots: {
      inject(name, callback) { callback(); registered.push(['inject', name]) },
      register(slotOptions, component) { registered.push(['register', slotOptions, component]); return () => {} },
    },
    effect(factory) {
      const dispose = factory()
      const disposer = typeof dispose === 'function' ? dispose : () => {}
      disposers.push(disposer)
      return disposer
    },
    inject(dependencies, callback) { callback(ctx) },
    get(key) { return key === 'remote.pluginInventory' ? options.inventory : undefined },
  }
  return { ctx, form, registered, writes, disposers }
}

const ready = (value) => ({ status: 'ready', value, writable: true, revision: 3 })
const noticeEntry = (registered) => registered.find((entry) => entry[0] === 'register'
  && entry[1].name === 'shell.overlay')

const missingInventory = { list: async () => ({ ok: true, value: { agentPresets: [{ id: 'standard' }] } }) }
const presentInventory = { list: async () => ({ ok: true, value: { agentPresets: [{ id: 'claude-code' }] } }) }

// 1. Missing prerequisite: the notice registers once.
{
  const run = createCtx({ snapshot: ready({ enabled: true, rules: {} }), inventory: missingInventory })
  plugin.apply(run.ctx)
  await settle()
  const entry = noticeEntry(run.registered)
  check('missing prerequisite registers the notice', entry !== undefined)
  check('the notice registers into shell.overlay', entry?.[1].name === 'shell.overlay')
  check('the notice entry id is stable', entry?.[1].id === 'claude-turbo.preset-missing', entry?.[1].id)
  check('the notice is rendered by the notice component', entry?.[2] === PresetNotice)
  check('apply() still registers the settings page',
    run.registered.some((item) => item[0] === 'register' && item[1].name === 'settings.section'))
}

// 2. Installed prerequisite: silence.
{
  const run = createCtx({ snapshot: ready({ enabled: true }), inventory: presentInventory })
  plugin.apply(run.ctx)
  await settle()
  check('an installed prerequisite shows nothing', noticeEntry(run.registered) === undefined)
}

// 3. Already acknowledged: silence, even while missing.
{
  const run = createCtx({ snapshot: ready({ enabled: true, noticeAcknowledged: true }), inventory: missingInventory })
  plugin.apply(run.ctx)
  await settle()
  check('a recorded acknowledgement shows nothing', noticeEntry(run.registered) === undefined)
}

// 4. A read-only profile cannot record the acknowledgement, so it stays silent.
{
  const run = createCtx({ snapshot: { status: 'ready', value: {}, writable: false, revision: 4 }, inventory: missingInventory })
  plugin.apply(run.ctx)
  await settle()
  check('a read-only profile shows nothing', noticeEntry(run.registered) === undefined)
}

// 5. The settings document lands after the inventory answer.
{
  const run = createCtx({ snapshot: { status: 'loading', value: undefined, writable: false }, inventory: missingInventory })
  plugin.apply(run.ctx)
  await settle()
  check('a loading document holds the notice back', noticeEntry(run.registered) === undefined)
  run.form.snapshot = ready({ enabled: true })
  for (const listener of [...run.form.listeners]) listener()
  check('the notice appears once the document is ready', noticeEntry(run.registered) !== undefined)
}

// 6. Unloading before the answer arrives registers nothing.
{
  const run = createCtx({ snapshot: ready({ enabled: true }), inventory: missingInventory })
  plugin.apply(run.ctx)
  for (const dispose of run.disposers) dispose()
  await settle()
  check('an unloaded plugin registers no notice', noticeEntry(run.registered) === undefined)
}

// 7. Dismissal writes the acknowledgement and hides the card.
{
  const run = createCtx({ snapshot: ready({ enabled: true }), inventory: missingInventory })
  plugin.apply(run.ctx)
  await settle()
  const entry = noticeEntry(run.registered)
  const injected = entry[1].inject()
  check('the notice receives a dismissal', typeof injected.dismiss === 'function')
  injected.dismiss()
  check('dismissal records the acknowledgement',
    run.writes.some((write) => write.field === 'noticeAcknowledged' && write.value === true),
    JSON.stringify(run.writes))
}

// --- the rendered card ------------------------------------------------------

const dismissed = { count: 0, dismiss() { dismissed.count += 1 } }
const state = []
activeState = state
hookCursor = 0
const instance = { tree: undefined }
const draw = () => {
  activeState = state
  hookCursor = 0
  instance.tree = PresetNotice(dismissed)
}
rerender = draw
draw()

const flat = (node, out = []) => {
  if (node === null || node === undefined || node === false || node === true) return out
  if (Array.isArray(node)) { for (const child of node) flat(child, out); return out }
  if (typeof node !== 'object') { out.push(node); return out }
  out.push(node)
  for (const child of node.children ?? []) flat(child, out)
  return out
}
const textOf = (node) => {
  const out = []
  const walk = (current) => {
    if (current === null || current === undefined || typeof current === 'boolean') return
    if (Array.isArray(current)) { for (const child of current) walk(child); return }
    if (typeof current !== 'object') { out.push(current); return }
    if (current.type === 'style') return
    for (const child of current.children ?? []) walk(child)
  }
  walk(node)
  return out.join('')
}

const card = flat(instance.tree)
check('the notice renders a card', card.some((node) => node.props?.className === 'ct-notice'))
check('the notice carries its own styles, without the settings page',
  card.some((node) => node.type === 'style' && String(node.children?.[0] ?? '').includes('.ct-notice{')))
check('the notice is announced politely', card[0]?.props?.role === 'status' && card[0]?.props?.['aria-live'] === 'polite')
const copy = textOf(instance.tree)
check('the notice names the prerequisite', copy.includes('缺少前置插件 dsh-claude-preset'), copy)
check('the notice says why it matters', copy.includes('都不会生效'))
check('the notice gives both steps', copy.includes('安装并启用 dsh-claude-preset') && copy.includes('Claude Code'), copy)
check('the notice says it appears once', copy.includes('只出现一次'))
check('the notice is in Simplified Chinese',
  !/[a-z]{4,}\s+[a-z]{4,}/i.test(copy.replace(/dsh-claude-preset|Claude [A-Za-z]+|\/turbo/g, '')), copy)

const button = card.find((node) => node.type === 'button')
check('the notice offers one close button', button !== undefined && textOf(button) === '知道了', textOf(button))
button.props.onClick()
check('closing hides the card', instance.tree === null)
check('closing reports the dismissal', dismissed.count === 1, String(dismissed.count))

console.log(failures === 0 ? '\nall notice checks passed' : `\n${failures} notice check(s) failed`)
process.exit(failures === 0 ? 0 : 1)
