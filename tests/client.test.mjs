/**
 * Offline check of the browser half: module-loader shape, the settings.section
 * registration, the navigation letter mark, and the page's rendered states.
 *
 * usage: node tests/client.test.mjs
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
check('module loader received one definition', loaded !== undefined)
check('module id is the package name', loaded?.id === 'dsh-claude-preset-turbo', loaded?.id)

// Minimal React stand-in: hooks run once per render, effects never re-fire.
const React = {
  createElement(type, props, ...children) {
    return { type, props: props ?? {}, children: children.flat() }
  },
  useState(initial) {
    return [typeof initial === 'function' ? initial() : initial, () => {}]
  },
  useEffect(effect) {
    return effect()
  },
}

const form = {
  snapshot: { status: 'ready', value: { rules: {}, enabled: true }, writable: true, revision: 5 },
  writes: [],
  getSnapshot() { return form.snapshot },
  subscribe() { return () => {} },
  set(field, value) { form.writes.push({ kind: 'set', field, value }); return Promise.resolve(true) },
  unset(field) { form.writes.push({ kind: 'unset', field }); return Promise.resolve(true) },
  mutate(ops) { form.writes.push({ kind: 'mutate', ops }); return Promise.resolve(true) },
}

const plugin = loaded.factory((specifier) => {
  if (specifier === 'react') return React
  throw new Error(`unexpected require(${specifier})`)
})
check('factory injects slots and configForms', Array.isArray(plugin.inject)
  && plugin.inject.includes('slots') && plugin.inject.includes('configForms'), JSON.stringify(plugin.inject))

const registrations = []
const ctx = {
  configForms: { get: (id) => { registrations.push(['configForms.get', id]); return form } },
  slots: {
    inject(name, callback) { callback(); registrations.push(['inject', name]) },
    register(options, component) { registrations.push(['register', options, component]); return () => {} },
  },
  effect(factory) {
    const dispose = factory()
    return typeof dispose === 'function' ? dispose : () => {}
  },
  inject(dependencies, callback) { callback(ctx) },
  // A composed Claude Code preset: the prerequisite notice stays silent here.
  get(key) {
    if (key !== 'remote.pluginInventory') return undefined
    return { list: () => Promise.resolve({ ok: true, value: { agentPresets: [{ id: 'claude-code' }] } }) }
  },
}
plugin.apply(ctx)

const section = registrations.find((entry) => entry[0] === 'register' && entry[1].name === 'settings.section')
check('registers into settings.section', section !== undefined)
check('section label is "Claude Turbo"', section?.[1].label() === 'Claude Turbo', section?.[1].label())
check('form bound to the row entry id', registrations.some((entry) => entry[0] === 'configForms.get' && entry[1] === 'claude-turbo'))

// 1. The navigation mark is a "CT" letter mark, not the old bolt.
const icon = registrations.find((entry) => entry[0] === 'register' && entry[1].name === 'settings.section.icon')
check('registers a matching nav icon', icon !== undefined && icon[1].id === 'claude-turbo')
const iconTree = icon[2]({ size: 16, active: false })
check('icon carries an accessible label', iconTree.props['aria-label'] === 'Claude Turbo', iconTree.props['aria-label'])
const iconPaths = []
const collect = (node, out) => {
  if (node === null || node === undefined || typeof node !== 'object') return
  if (node.type === 'path') out.push(node.props.d)
  for (const child of node.children ?? []) collect(child, out)
}
collect(iconTree, iconPaths)
check('icon draws three strokes (C arc, T bar, T stem)', iconPaths.length === 3, JSON.stringify(iconPaths))
check('icon uses the Claude accent', JSON.stringify(iconTree).includes('d97757'))
check('icon drops the old bolt path', !JSON.stringify(iconPaths).includes('M3 12 L7.2 3.6'))

// Render the page.
const Page = section[2]
const flat = (node, out = []) => {
  if (node === null || node === undefined || node === false || node === true) return out
  if (Array.isArray(node)) { for (const child of node) flat(child, out); return out }
  if (typeof node !== 'object') { out.push(node); return out }
  if (typeof node.type === 'function') { flat(node.type(node.props), out); return out }
  out.push(node)
  for (const child of node.children ?? []) flat(child, out)
  return out
}
const render = () => flat(Page({ close: () => {} }))
const textOf = (nodes) => nodes.filter((node) => typeof node === 'string').join('')

const nodes = render()
const switches = nodes.filter((node) => node.props && node.props.role === 'switch')
check('renders master + 2 overlay + 11 rule switches', switches.length === 14, String(switches.length))
check('defaults: master + 2 overlay + first four rules on', switches.filter((node) => node.props['data-on'] === 'true').length === 7,
  String(switches.filter((node) => node.props['data-on'] === 'true').length))

// 2. The purge-community hint sits beside the rule group title.
check('rule group carries the dsh-purge-community hint',
  textOf(nodes).includes('（建议搭配 dsh-purge-community 插件使用）'), textOf(nodes).slice(0, 160))
check('hint is its own element', nodes.some((node) => node.props?.className === 'ct-group-hint'))

// 3. The master switch composes every option in one write.
const master = switches.find((node) => node.props['aria-label'] === '总开关')
master.props.onClick()
const masterWrite = form.writes.at(-1)
check('master writes one mutate', masterWrite?.kind === 'mutate', JSON.stringify(masterWrite))
check('master writes four fields atomically', masterWrite?.ops?.length === 4, JSON.stringify(masterWrite?.ops?.map((op) => op.path[0])))
const opsByField = Object.fromEntries((masterWrite?.ops ?? []).map((op) => [op.path[0], op.value]))
check('master off disables the overlay', opsByField.enabled === false && opsByField.addendum === false && opsByField.skill === false, JSON.stringify(opsByField))
check('master off switches every rule off',
  Object.values(opsByField.rules ?? {}).length === 11 && Object.values(opsByField.rules).every((value) => value === false),
  JSON.stringify(opsByField.rules))

form.writes.length = 0
form.snapshot = { status: 'ready', value: { rules: { 'security-refusal': false }, enabled: false, addendum: false, skill: false }, writable: true, revision: 6 }
const offNodes = render()
const offMaster = flat(offNodes).find((node) => node.props?.role === 'switch' && node.props['aria-label'] === '总开关')
offMaster.props.onClick()
const onWrite = form.writes.at(-1)
const onOps = Object.fromEntries((onWrite?.ops ?? []).map((op) => [op.path[0], op.value]))
check('master on re-enables the overlay', onOps.enabled === true && onOps.addendum === true && onOps.skill === true)
check('master on restores the shipped four-on/four-off default',
  onOps.rules['security-refusal'] === true && onOps.rules['hard-blocker'] === true
  && onOps.rules['action-confirmation'] === false && onOps.rules['sandbox-off-guard'] === false
  && Object.values(onOps.rules).filter(Boolean).length === 4, JSON.stringify(onOps.rules))
check('master off view still shows every rule row',
  offNodes.filter((node) => node.props?.role === 'switch').length === 14)
check('rule switches are disabled while the master is off',
  flat(offNodes).filter((node) => node.props?.role === 'switch' && node.props['aria-label'].startsWith('屏蔽 '))
    .every((node) => node.props.disabled === true))

// New rules are listed and start off, matching rules.js defaults.
const newRuleSwitch = switches.find((node) => node.props['aria-label'] === '屏蔽 confirm-by-default')
check('new rule rows render off by default', newRuleSwitch !== undefined && newRuleSwitch.props['data-on'] === 'false')

// A rule toggle still writes only the rules field.
form.snapshot = { status: 'ready', value: { rules: {}, enabled: true }, writable: true, revision: 7 }
form.writes.length = 0
const ruleSwitch = flat(render()).find((node) => node.props?.['aria-label'] === '屏蔽 security-refusal')
ruleSwitch.props.onClick()
check('rule toggle writes the rules field', form.writes.at(-1)?.kind === 'set' && form.writes.at(-1)?.field === 'rules')

// 4. Layout: grouped sections and a compact master card.
check('page declares a master card', nodes.some((node) => node.props?.className === 'ct-master'))
check('page groups the overlay separately', nodes.filter((node) => node.props?.className === 'ct-group').length === 2)
check('rule rows show a count', nodes.some((node) => node.props?.className === 'ct-group-count' && node.children.join('') === '4/11'))
check('page states the command-line equivalent', textOf(nodes).includes('/turbo rule <id>'))

// Read-only and unavailable states.
form.snapshot = { status: 'ready', value: { rules: {} }, writable: false, revision: 8 }
form.writes.length = 0
const readOnly = flat(render())
check('read-only disables every switch', readOnly.filter((node) => node.props?.role === 'switch').every((node) => node.props.disabled === true))
check('read-only did not write', form.writes.length === 0)

form.snapshot = { status: 'loading', value: undefined, writable: false }
check('loading shows text, no switches', flat(render()).every((node) => node.props?.role !== 'switch'))

form.snapshot = { status: 'unavailable', value: undefined, writable: false }
const unavailableText = textOf(flat(render()))
check('unavailable explains the fix', unavailableText.includes('claude-turbo') && unavailableText.includes('刷新页面'), unavailableText)

console.log(failures === 0 ? '\nall client checks passed' : `\n${failures} client check(s) failed`)
process.exit(failures === 0 ? 0 : 1)
