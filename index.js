/**
 * dsh-claude-preset-turbo — a Host-side overlay for the `dsh-claude-preset`
 * bundle.
 *
 * It keeps Claude Code's behavioral prompt intact and only touches the spans
 * that push the model toward declining work, plus an optional routing addendum
 * and the compensating rigor/variety skill. Everything is switchable at
 * runtime: the volatile config fields are read on every prompt assembly, and
 * the `/turbo` command rewrites them through the profile config editor.
 *
 * The prompt is transformed in the `system-prompt/assemble` waterfall, after
 * every other contribution has landed, so the transform also reaches a copied
 * or relocated persona and never edits the preset package itself.
 *
 * @module dsh-claude-preset-turbo
 */

import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  buildAddendum,
  countOccurrences,
  DEFAULT_RULES,
  PRESET_BASELINE,
  resolveToggles,
  transformText,
} from './rules.js'
import { SKILL_BODY, SKILL_DESCRIPTION, SKILL_NAME } from './skill-text.js'

export const name = 'claude-turbo'

export const inject = ['systemPrompt']

const PRESET_ID = 'claude-code'
const ADDENDUM_SECTION = 'claude-turbo:addendum'
const PERSONA_SECTION = 'deployment:persona-prefix'
const CLAUDE_MARKER = 'You are an agent working with the user toward their goals, using your own judgment along the way.'
const PRESET_PACKAGE = 'dsh-claude-preset'
const SCHEMA_PACKAGE = '@deepseek-ai/schemastery'

/**
 * Placement of the addendum section, expressed relative to the persona.
 *
 * DSH persists every assembled section as a `system/message` record whose
 * `source.sections[]` entries carry `{ name, order, state, contentIndex }`, and
 * the session log only accepts losslessly JSON-serializable payloads. A section
 * without a finite `order` therefore fails the append with
 * `session event "system/message" carries non-JSON-serializable data` and the
 * whole turn dies before the first request. The assembly pipeline also sorts by
 * `a.order - b.order`, so the value is load-bearing rather than cosmetic.
 */
const ADDENDUM_ORDER_STEP = 1
const DEFAULT_PERSONA_ORDER = 0

const schemaModule = await loadSchema()
const z = schemaModule.default ?? schemaModule

export const Config = z.object({
  enabled: z.boolean().default(true).volatile()
    .description('总开关。关闭时这个插件完全不介入，行为与原生 dsh-claude-preset 一致。'),
  rules: z.dict(z.boolean()).default({}).volatile()
    .description('逐句开关，键为规则 id。缺省项使用该规则自带的默认值。'),
  replacements: z.dict(z.string()).default({}).volatile()
    .description('逐句替换文本覆盖，键为规则 id；留空使用内置中性表述。'),
  extraRules: z.array(z.object({
    id: z.string(),
    find: z.string(),
    replace: z.string().default(''),
  })).default([]).volatile()
    .description('额外屏蔽的自定义句子：find 为原文（精确匹配），replace 为替换文本。'),
  addendum: z.boolean().default(true).volatile()
    .description('在 Claude persona 之后追加路由段，让模型在需要严谨性或多样化时主动加载补齐技能。'),
  extraAddendum: z.string().default('').volatile()
    .description('追加到路由段末尾的额外一段文字。'),
  skill: z.boolean().default(true).volatile()
    .description('注册补齐技能，使它能被 skill 工具加载。'),
  skillName: z.string().default(SKILL_NAME).volatile()
    .description('补齐技能的名字（kebab-case）。改名只影响此后新建的会话。'),
  noticeAcknowledged: z.boolean().default(false).volatile()
    .description('是否已确认「未安装前置插件 dsh-claude-preset」的一次性提醒。这个提醒只出现一次；/turbo reset 会让它重新出现。'),
})

/**
 * Register the overlay.
 * @param ctx - the bundle row's Host context.
 * @param config - live volatile configuration references.
 */
export function apply(ctx, config) {
  const readConfig = () => ({
    enabled: config.enabled.get() !== false,
    toggles: resolveToggles(config.rules.get()),
    replacements: config.replacements.get() ?? {},
    extraRules: config.extraRules.get() ?? [],
    addendum: config.addendum.get() !== false,
    extraAddendum: config.extraAddendum.get() ?? '',
    skill: config.skill.get() !== false,
    skillName: normalizeSkillName(config.skillName.get()),
  })

  /** Last transform outcome, surfaced by `/turbo status`, `/turbo check`, and `/turbo hits`. */
  const state = { hits: [], assemblies: 0, lastAt: undefined, personaText: undefined, skippedPresets: [] }

  ctx.on('system-prompt/assemble', async (assembly, context, next) => {
    const presented = await next()
    const live = readConfig()
    if (!live.enabled) return presented
    // Other presets share this Host listener; leave their assembly untouched.
    if (!isClaudeScope(ctx, context, presented.sections)) {
      recordPresetSkip(state, ctx, context)
      return presented
    }

    const persona = presented.sections.find((section) => section.name === PERSONA_SECTION)
    if (persona !== undefined && typeof persona.text === 'string') state.personaText = persona.text

    const transformed = presented.sections.map((section) => {
      if (typeof section.text !== 'string' || section.text.length === 0) return section
      const result = transformText(section.text, {
        toggles: live.toggles,
        overrides: live.replacements,
        customRules: live.extraRules,
      })
      if (result.hits.length === 0) return section
      for (const hit of result.hits) recordHit(state, hit)
      return { ...section, text: result.text }
    })

    state.assemblies += 1
    state.lastAt = new Date().toISOString()

    if (!live.addendum || transformed.some((s) => s.name === ADDENDUM_SECTION)) {
      return { ...presented, sections: transformed }
    }

    const section = {
      name: ADDENDUM_SECTION,
      order: addendumOrder(persona),
      text: buildAddendum({
        skillName: live.skillName,
        shipSkill: live.skill,
        extra: live.extraAddendum.trim(),
      }),
      interpolate: false,
    }
    const anchor = transformed.findIndex((entry) => entry.name === PERSONA_SECTION)
    const at = anchor === -1 ? 0 : anchor + 1
    return {
      ...presented,
      sections: [...transformed.slice(0, at), section, ...transformed.slice(at)],
    }
  })

  // --- compensating skill -------------------------------------------------

  /** @type {Map<object, { name: string, dispose: () => void }>} */
  const skillRegistrations = new Map()

  const reconcileAgent = (agent) => {
    const live = readConfig()
    const wanted = live.enabled && live.skill
    const existing = skillRegistrations.get(agent)
    if (!wanted) {
      if (existing !== undefined) {
        skillRegistrations.delete(agent)
        safeDispose(existing.dispose)
      }
      return
    }
    if (existing !== undefined && existing.name === live.skillName) return
    if (existing !== undefined) {
      skillRegistrations.delete(agent)
      safeDispose(existing.dispose)
    }
    const agentCtx = agent?.ctx
    if (agentCtx === undefined || typeof agentCtx.get !== 'function') return
    if (!isClaudeAgent(ctx, agentCtx)) return
    const skills = agentCtx.get('skills', false)
    if (skills === undefined || typeof skills.register !== 'function') return
    try {
      const dispose = agentCtx.effect(() => skills.register({
        name: live.skillName,
        description: SKILL_DESCRIPTION,
        content: SKILL_BODY,
        source: 'runtime',
        invocation: { modelInvocable: true, userInvocable: true },
      }), 'claude-turbo.skill()')
      skillRegistrations.set(agent, {
        name: live.skillName,
        dispose: () => {
          try {
            dispose()
          } catch {
            // The agent scope may already be unwound.
          }
        },
      })
    } catch (error) {
      ctx.logger.warn(`claude-turbo: failed to register skill for one agent: ${String(error)}`)
    }
  }

  const reconcileAll = () => {
    const agents = ctx.get('agents', false)
    if (agents === undefined) return
    for (const agent of agents.list()) reconcileAgent(agent)
  }

  ctx.inject(['agents'], (agentsCtx) => {
    agentsCtx.on('agent/created', ({ agent }) => {
      reconcileAgent(agent)
    })
    agentsCtx.on('agent/disposed', ({ agent }) => {
      const registration = skillRegistrations.get(agent)
      if (registration === undefined) return
      skillRegistrations.delete(agent)
      safeDispose(registration.dispose)
    })
    queueMicrotask(() => {
      reconcileAll()
    })
  })

  // Volatile config edits commit into this fiber without a remount, so re-apply
  // the skill switch instead of waiting for the next agent.
  ctx.on('loader/volatile-update', () => {
    reconcileAll()
  })

  ctx.effect(() => () => {
    for (const registration of skillRegistrations.values()) safeDispose(registration.dispose)
    skillRegistrations.clear()
  }, 'claude-turbo.skill-cleanup')

  // --- `/turbo` command ---------------------------------------------------

  ctx.inject(['commands'], (commandCtx) => {
    commandCtx.commands.register({
      name: 'turbo',
      description: 'Inspect or switch the claude-preset-turbo prompt overlay',
      input: { hint: '[status|rules|rule <id> on|off|default|on|off|skill on|off|addendum on|off|check|reset]' },
      handler: ({ rawInput }) => runCommand(ctx, config, readConfig, state, rawInput),
    })
  })

  // Report immediate activation so the row is diagnosable from the log.
  const live = readConfig()
  const active = DEFAULT_RULES.filter((rule) => live.toggles[rule.id] === true).map((rule) => rule.id)
  ctx.logger.info(
    `claude-turbo: overlay ${live.enabled ? 'on' : 'off'}; neutralized: ${active.join(', ') || '(none)'}`
    + `; addendum ${live.addendum ? 'on' : 'off'}; skill ${live.skill ? 'on' : 'off'}`,
  )
}

/**
 * Handle one `/turbo` invocation.
 * @param ctx - plugin context, used for services and config persistence.
 * @param config - live config references.
 * @param readConfig - reader producing the normalized live view.
 * @param state - transform telemetry.
 * @param rawInput - text after the command name.
 * @returns a settled command result.
 */
async function runCommand(ctx, config, readConfig, state, rawInput) {
  const argv = String(rawInput ?? '').trim().split(/\s+/).filter((part) => part.length > 0)
  const verb = argv[0] ?? 'status'
  const live = readConfig()

  switch (verb.toLowerCase()) {
    case 'status':
      return { kind: 'success', text: renderStatus(live, state) }
    case 'rules':
      return { kind: 'success', text: renderRules(live.toggles) }
    case 'on':
    case 'off': {
      // Same composition as the settings master switch: off clears every
      // option, on restores the shipped defaults.
      const next = verb.toLowerCase() === 'on'
      return persist(ctx, masterPatch(next), `overlay ${next ? 'enabled (shipped defaults)' : 'fully disabled'}`)
    }
    case 'addendum':
    case 'skill': {
      const value = parseToggle(argv[1])
      if (value === undefined) return { kind: 'error', text: `Usage: /turbo ${verb} on|off` }
      return persist(ctx, { [verb]: value }, `${verb} ${value ? 'on' : 'off'}`)
    }
    case 'rule': {
      const id = argv[1]
      if (id === undefined) return { kind: 'error', text: 'Usage: /turbo rule <id> on|off|default' }
      const rule = DEFAULT_RULES.find((entry) => entry.id === id)
      if (rule === undefined) {
        return { kind: 'error', text: `Unknown rule "${id}". Known: ${DEFAULT_RULES.map((entry) => entry.id).join(', ')}` }
      }
      const action = (argv[2] ?? 'on').toLowerCase()
      const rules = { ...live.toggles }
      if (action === 'default' || action === 'reset') {
        rules[id] = rule.defaultEnabled
      } else {
        const value = parseToggle(action)
        if (value === undefined) return { kind: 'error', text: 'Usage: /turbo rule <id> on|off|default' }
        rules[id] = value
      }
      return persist(ctx, { rules }, `rule ${id} -> ${rules[id] ? 'on' : 'off'}`)
    }
    case 'reset': {
      // The notice acknowledgement is deliberately outside `shippedDefaults`:
      // the master switch must not re-arm it, an explicit reset should.
      return persist(ctx, { ...shippedDefaults(), noticeAcknowledged: false }, 'configuration reset to shipped defaults')
    }
    case 'check':
      return { kind: 'success', text: renderCheck(state) }
    case 'hits':
      return {
        kind: 'success',
        text: state.hits.length === 0
          ? 'No rule has fired since this process started.'
          : `Rules fired since start (assemblies: ${state.assemblies}, last ${state.lastAt}):\n`
            + state.hits.map((hit) => `- ${hit.id}: ${hit.count}`).join('\n'),
      }
    default:
      return { kind: 'error', text: `Unknown subcommand "${verb}". Try /turbo status.` }
  }
}

/**
 * The shipped option set: what the master switch restores when it turns on.
 * @returns every option at its shipped default.
 */
function shippedDefaults() {
  return {
    enabled: true,
    addendum: true,
    skill: true,
    replacements: {},
    extraRules: [],
    rules: Object.fromEntries(DEFAULT_RULES.map((rule) => [rule.id, rule.defaultEnabled])),
  }
}

/**
 * The config patch the master switch writes.
 *
 * Off clears every option; on restores the shipped defaults. The settings page
 * applies the same composition as one atomic mutate, so both surfaces agree.
 *
 * @param on - whether the overlay should be on.
 * @returns the fields to persist.
 */
function masterPatch(on) {
  if (on) return shippedDefaults()
  return {
    enabled: false,
    addendum: false,
    skill: false,
    rules: Object.fromEntries(DEFAULT_RULES.map((rule) => [rule.id, false])),
  }
}

/**
 * Persist a config patch through the profile config editor.
 * @param ctx - plugin context.
 * @param patch - shallow config fields to merge.
 * @param label - human wording for the result line.
 * @returns a settled command result.
 */
async function persist(ctx, patch, label) {
  const entry = ctx.fiber?.entry
  const editor = ctx.get('configEditor', false)
  if (entry === undefined || editor === undefined) {
    return { kind: 'error', text: 'This profile cannot persist configuration; edit the bundle row in cordis.patch.yml instead.' }
  }
  try {
    await editor.edit(entry, (current) => ({ ...current, ...patch }))
    return { kind: 'success', text: `claude-turbo: ${label}.` }
  } catch (error) {
    return { kind: 'error', text: `claude-turbo: ${label} was not saved: ${error instanceof Error ? error.message : String(error)}` }
  }
}

/**
 * Record that an assembly belonged to another preset, so `/turbo status` can
 * say why the overlay looks inactive.
 * @param state - telemetry holder.
 * @param root - plugin context supplying `agentPresets`.
 * @param context - the assembly context.
 */
function recordPresetSkip(state, root, context) {
  const preset = presetOf(root, context?.agent?.ctx) ?? '(unresolved)'
  if (state.skippedPresets.includes(preset)) return
  state.skippedPresets.push(preset)
  if (state.skippedPresets.length > 5) state.skippedPresets.shift()
}

/**
 * Resolve the Agent preset that owns a context.
 * @param root - plugin context supplying the optional `agentPresets` service.
 * @param agentCtx - the agent-scoped context.
 * @returns the preset id, or undefined when it cannot be resolved.
 */
function presetOf(root, agentCtx) {
  const presets = root.get('agentPresets', false)
  if (presets === undefined || agentCtx === undefined) return undefined
  try {
    return presets.composedPreset(agentCtx)
  } catch {
    return undefined
  }
}

/**
 * Decide whether an agent belongs to the Claude Code preset.
 * @param root - plugin context.
 * @param agentCtx - the agent-scoped context.
 * @returns true for the claude-code preset, false otherwise.
 */
function isClaudeAgent(root, agentCtx) {
  return presetOf(root, agentCtx) === PRESET_ID
}

/**
 * Decide whether one assembly belongs to the Claude Code preset.
 *
 * Falls back to recognizing the shipped persona text when the preset registry
 * is not mounted or the agent binding is not readable, so the overlay keeps
 * working in reduced compositions.
 *
 * @param root - plugin context.
 * @param context - the assembly context.
 * @param sections - the sections after transformation.
 * @returns true when the addendum should be appended.
 */
function isClaudeScope(root, context, sections) {
  const preset = presetOf(root, context?.agent?.ctx)
  if (preset !== undefined) return preset === PRESET_ID
  return sections.some((section) => typeof section.text === 'string' && section.text.includes(CLAUDE_MARKER))
}

/**
 * Placement for the addendum: immediately after the persona, expressed as a
 * finite number so the host can sort it and persist it.
 *
 * The persona is a normal registry section, so its `order` comes from the
 * host's own placement table. Reusing that value plus one keeps the addendum
 * adjacent to the persona without hardcoding a deployment-specific constant,
 * and a persona that is absent (a copied or renamed contribution) falls back to
 * the shipped persona placement.
 *
 * @param persona - the assembled persona section, when one is present.
 * @returns a finite section order.
 */
function addendumOrder(persona) {
  const personaOrder = persona?.order
  const base = Number.isFinite(personaOrder) ? personaOrder : DEFAULT_PERSONA_ORDER
  return base + ADDENDUM_ORDER_STEP
}

/**
 * Normalize a configured skill name to the public kebab-case grammar.
 * @param value - raw config value.
 * @returns a valid skill name.
 */
function normalizeSkillName(value) {
  const text = typeof value === 'string' ? value.trim() : ''
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(text) ? text : SKILL_NAME
}

/**
 * Parse an on/off word.
 * @param value - candidate text.
 * @returns the boolean, or undefined for a non-toggle.
 */
function parseToggle(value) {
  const text = String(value ?? '').toLowerCase()
  if (['on', 'true', '1', 'yes', 'enable', 'enabled'].includes(text)) return true
  if (['off', 'false', '0', 'no', 'disable', 'disabled'].includes(text)) return false
  return undefined
}

/**
 * Record one rule firing.
 * @param state - telemetry holder.
 * @param hit - the rule id and occurrence count.
 */
function recordHit(state, hit) {
  const existing = state.hits.find((entry) => entry.id === hit.id)
  if (existing === undefined) state.hits.push({ id: hit.id, count: hit.count })
  else existing.count += hit.count
}

/**
 * Render the `/turbo status` body.
 * @param live - normalized live config.
 * @param state - telemetry holder.
 * @returns markdown text.
 */
function renderStatus(live, state) {
  const rules = DEFAULT_RULES.map((rule) => `${live.toggles[rule.id] ? 'on ' : 'off'} ${rule.id}`)
  const lines = [
    `claude-code preset overlay: ${live.enabled ? 'on' : 'off'}`,
    `routing addendum: ${live.addendum ? 'on' : 'off'}`,
    `rigor/variety skill: ${live.skill ? `on (${live.skillName})` : 'off'}`,
    `assemblies transformed: ${state.assemblies}`,
    '',
    'Rules:',
    ...rules.map((line) => `- ${line}`),
    '',
    'Switch with `/turbo rule <id> on|off|default`; `/turbo rules` lists why each one exists.',
  ]
  if (state.assemblies === 0) {
    lines.push('', state.skippedPresets.length === 0
      ? '尚未装配过任何提示词。这一层只作用于 Claude Code 预设的会话：'
        + '确认已安装 dsh-claude-preset，并把当前会话切到 Claude Code 预设。'
      : `这一层只作用于 Claude Code 预设；本进程最近装配的是：${state.skippedPresets.join(', ')}。`
        + '请把会话预设切到 Claude Code（或在该预设下新开会话）。')
  }
  return lines.join('\n')
}

/**
 * Render the rule table with the reason each rule exists.
 * @param toggles - effective toggles.
 * @returns markdown text.
 */
function renderRules(toggles) {
  return [
    '| rule | state | why it pushes toward declining |',
    '|---|---|---|',
    ...DEFAULT_RULES.map((rule) => `| \`${rule.id}\` | ${toggles[rule.id] ? 'on' : 'off'} | ${rule.note ?? ''} |`),
  ].join('\n')
}

/**
 * Verify that every rule still matches the effective persona text, and report
 * the installed preset version against the verified baseline.
 *
 * The live assembly is the authority: the persona section is whatever the preset
 * contributed this process. Reading the package source is a fallback for a fresh
 * process where no step has been assembled yet. The baseline comparison catches
 * a preset release that rewrites the prompt before a rule actually misses.
 *
 * @param state - telemetry holder carrying the last assembled persona.
 * @returns markdown text describing the match counts and baseline state.
 */
function renderCheck(state) {
  const installed = readInstalledPreset()
  const promptText = state.personaText ?? installed?.source
  if (promptText === undefined) {
    return `No Claude persona has been assembled in this process yet, and ${PRESET_PACKAGE} cannot be located from this install. Ask once, then run /turbo check again.`
  }
  const source = state.personaText === undefined ? 'installed package source' : 'last assembled persona'
  const lines = [`Coverage against the ${source}:`]

  if (installed === undefined) {
    lines.push(`- installed preset: ${PRESET_PACKAGE} not located from this install (verified baseline ${PRESET_BASELINE.verifiedVersion})`)
  } else {
    const versionNote = installed.version === PRESET_BASELINE.verifiedVersion
      ? `verified baseline ${PRESET_BASELINE.verifiedVersion}`
      : `verified baseline ${PRESET_BASELINE.verifiedVersion} — version changed, review the rules`
    const promptHash = createHash('sha256').update(installed.source).digest('hex')
    const hashNote = promptHash === PRESET_BASELINE.promptSourceSha256
      ? 'prompt-text.js matches the baseline'
      : 'prompt-text.js differs from the baseline — review the rules'
    lines.push(`- installed preset: ${PRESET_BASELINE.packageName}@${installed.version ?? 'unknown'} (${versionNote}); ${hashNote}`)
  }

  const misses = []
  for (const rule of DEFAULT_RULES) {
    const count = countOccurrences(promptText, rule.find)
    if (count === 0) misses.push(rule.id)
    lines.push(`- \`${rule.id}\`: ${count === 0 ? 'no match (the sentence is already gone or the preset changed)' : `${count} match${count === 1 ? '' : 'es'}`}`)
  }
  lines.push('', misses.length === 0
    ? `All ${DEFAULT_RULES.length} rules match.`
    : `WARN: ${misses.length} rule(s) no longer match (${misses.join(', ')}); the preset prompt may have changed — update the baseline.`)
  return lines.join('\n')
}

/**
 * Locate the installed preset package: its manifest version and raw prompt
 * source.
 *
 * `prompt-text.js` is not an export of the preset package, so it is located
 * beside the resolved `package.json` rather than required by specifier. Roots
 * are tried in order because the preset may resolve from this package's own
 * dependencies, the profile, or the working directory.
 *
 * @returns the manifest version and prompt source, or undefined when it cannot be resolved.
 */
function readInstalledPreset() {
  const roots = [import.meta.url]
  const profileDir = process.env.DSH_PROFILE_DIR
  if (typeof profileDir === 'string' && profileDir.length > 0) roots.push(profileDir)
  if (typeof process.cwd === 'function') roots.push(process.cwd())
  for (const root of roots) {
    try {
      const req = createRequire(root.endsWith('.js') || root.endsWith('.mjs') ? root : join(root, 'noop.js'))
      const manifestPath = req.resolve(`${PRESET_PACKAGE}/package.json`)
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
      const sourcePath = join(dirname(manifestPath), 'prompt-text.js')
      if (!existsSync(sourcePath)) continue
      return {
        version: typeof manifest.version === 'string' ? manifest.version : undefined,
        source: readFileSync(sourcePath, 'utf8'),
      }
    } catch {
      // Try the next resolution root.
    }
  }
  return undefined
}

/**
 * Load the schema builder from whichever layout this plugin is mounted in.
 *
 * A `link:` install resolves to its real directory, which usually sits outside
 * the profile: the bare specifier then walks up from there and never sees the
 * profile's `node_modules`, so the plugin would fail at load with
 * `ERR_MODULE_NOT_FOUND`. The bare import stays first, so an npm install keeps
 * the instance the Host itself uses; the roots below reach the copies that do
 * exist — the plugin's own tree, the profile, the working directory, and the
 * running DSH install.
 *
 * @returns the schemastery module namespace.
 */
async function loadSchema() {
  try {
    return await import(SCHEMA_PACKAGE)
  } catch {
    // Fall through to the explicit resolution roots.
  }
  const roots = schemaRoots()
  for (const root of roots) {
    try {
      const req = createRequire(root)
      const manifest = req.resolve(`${SCHEMA_PACKAGE}/package.json`)
      const entry = schemaEntry(manifest)
      if (entry === undefined) continue
      return await import(pathToFileURL(join(dirname(manifest), entry)).href)
    } catch {
      // Try the next resolution root.
    }
  }
  throw new Error(
    `claude-turbo: 找不到 ${SCHEMA_PACKAGE}（已尝试：${roots.join('、')}）。`
    + '用 link: 安装时请先在插件目录执行一次 pnpm install，再重启 DSH。',
  )
}

/**
 * Resolution bases for {@link loadSchema}, as `createRequire` entry points.
 * @returns absolute paths, most specific first.
 */
function schemaRoots() {
  const roots = [import.meta.url]
  const profileDir = process.env.DSH_PROFILE_DIR
  if (typeof profileDir === 'string' && profileDir.length > 0) roots.push(join(profileDir, 'noop.js'))
  if (typeof process.cwd === 'function') roots.push(join(process.cwd(), 'noop.js'))
  if (typeof process.execPath === 'string' && process.execPath.length > 0) {
    const installDir = dirname(process.execPath)
    roots.push(join(installDir, 'resources', 'app.asar', 'dsh', 'noop.js'))
    roots.push(join(installDir, 'resources', 'app', 'dsh', 'noop.js'))
  }
  return roots
}

/**
 * Read the module entry a package manifest declares for ESM consumers.
 * @param manifestPath - absolute path of the package's `package.json`.
 * @returns the entry path relative to the package, or undefined.
 */
function schemaEntry(manifestPath) {
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  const exported = manifest.exports?.['.']
  const entry = typeof exported === 'string'
    ? exported
    : exported?.import ?? manifest.module ?? manifest.main
  return typeof entry === 'string' && entry.length > 0 ? entry : undefined
}

/**
 * Invoke a disposer that may already be unwound.
 * @param dispose - candidate disposer.
 */
function safeDispose(dispose) {
  if (typeof dispose !== 'function') return
  try {
    dispose()
  } catch {
    // Scope already unwound.
  }
}
