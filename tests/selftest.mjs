import { readFileSync, statSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  ADDENDUM_TITLE,
  buildAddendum,
  countOccurrences,
  DEFAULT_RULES,
  defaultRuleToggles,
  PRESET_BASELINE,
  resolveToggles,
  transformText,
} from '../rules.js'
import { SKILL_BODY, SKILL_DESCRIPTION, SKILL_NAME } from '../skill-text.js'

const presetDir = process.argv[2]
if (!presetDir) {
  console.error('usage: node tests/selftest.mjs <dsh-claude-preset-package-dir>')
  process.exit(2)
}

let failures = 0
const check = (name, condition, detail) => {
  if (condition) {
    console.log(`ok   ${name}`)
  } else {
    failures += 1
    console.error(`FAIL ${name}${detail === undefined ? '' : `: ${detail}`}`)
  }
}

const promptSource = readFileSync(join(presetDir, 'prompt-text.js'), 'utf8')
const presetManifest = JSON.parse(readFileSync(join(presetDir, 'package.json'), 'utf8'))
const promptSourceHash = createHash('sha256').update(promptSource).digest('hex')

// 0. The installed preset is the baseline these rules were verified against.
check('installed preset version matches the verified baseline',
  presetManifest.version === PRESET_BASELINE.verifiedVersion,
  `${presetManifest.version} vs ${PRESET_BASELINE.verifiedVersion}`)
check('installed prompt source matches the verified baseline hash',
  promptSourceHash === PRESET_BASELINE.promptSourceSha256, promptSourceHash)

/**
 * Stat one shipped path without caring whether it is a file or a directory.
 * @param url - path URL relative to the package root.
 * @returns the stats, or undefined when the path is absent.
 */
function readDirEntry(url) {
  try {
    return statSync(fileURLToPath(url))
  } catch {
    return undefined
  }
}

// 1. Every shipped rule still matches the installed preset prompt exactly once.
for (const rule of DEFAULT_RULES) {
  const count = countOccurrences(promptSource, rule.find)
  check(`rule "${rule.id}" matches the installed prompt once`, count === 1, `found ${count}`)
}

// 2. Defaults produce a prompt with none of the refusal spans left.
const toggles = defaultRuleToggles()
const enabledByDefault = DEFAULT_RULES.filter((rule) => rule.defaultEnabled)
const defaultResult = transformText(promptSource, { toggles })
for (const rule of enabledByDefault) {
  check(`default transform removed "${rule.id}"`, countOccurrences(defaultResult.text, rule.find) === 0)
}
for (const rule of DEFAULT_RULES.filter((entry) => !entry.defaultEnabled)) {
  check(`default transform kept "${rule.id}"`, countOccurrences(defaultResult.text, rule.find) === 1)
}
check('default transform reports four hits', defaultResult.hits.length === 4, JSON.stringify(defaultResult.hits))
check('default transform shrank the prompt', defaultResult.text.length < promptSource.length)

// 3. Turning every rule off must be a byte-for-byte no-op.
const allOff = Object.fromEntries(DEFAULT_RULES.map((rule) => [rule.id, false]))
const untouched = transformText(promptSource, { toggles: allOff })
check('all rules off is an exact no-op', untouched.text === promptSource && untouched.hits.length === 0)

// 4. Everything on removes every span.
const allOn = Object.fromEntries(DEFAULT_RULES.map((rule) => [rule.id, true]))
const fullyNeutralized = transformText(promptSource, { toggles: allOn })
check('all rules on removes every span', fullyNeutralized.hits.length === DEFAULT_RULES.length)
for (const rule of DEFAULT_RULES) {
  check(`"${rule.id}" gone with all rules on`, countOccurrences(fullyNeutralized.text, rule.find) === 0)
}

// 5. Replacements and custom rules are honored.
const overridden = transformText(promptSource, {
  toggles,
  overrides: { 'url-guessing': 'URL_POLICY_SENTINEL' },
  customRules: [{ id: 'extra', find: 'measure twice, cut once', replace: 'verify before acting' }],
})
check('override text landed', overridden.text.includes('URL_POLICY_SENTINEL'))
check('custom rule landed', overridden.text.includes('verify before acting'))
check('custom rule counted', overridden.hits.some((hit) => hit.id === 'extra' && hit.count === 1))

// 5b. The browser half restates the rule table (it cannot import the Host
// module), so the two copies must stay identical in order and defaults.
const clientSource = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
const clientRuleBlock = /const RULES = \[([\s\S]*?)\n    \]/.exec(clientSource)?.[1] ?? ''
const clientRules = [...clientRuleBlock.matchAll(/\{\s*id:\s*'([^']+)',\s*on:\s*(true|false),\s*quote:\s*'((?:[^'\\]|\\.)*)',\s*why:\s*'((?:[^'\\]|\\.)*)'\s*\}/g)]
  .map((match) => ({ id: match[1], on: match[2] === 'true', quote: match[3], why: match[4] }))
check('client rule table has the same ids in the same order',
  JSON.stringify(clientRules.map((rule) => rule.id)) === JSON.stringify(DEFAULT_RULES.map((rule) => rule.id)),
  JSON.stringify(clientRules.map((rule) => rule.id)))
check('client rule defaults match rules.js',
  clientRules.length === DEFAULT_RULES.length
  && clientRules.every((rule, index) => rule.on === DEFAULT_RULES[index].defaultEnabled),
  JSON.stringify(clientRules.map((rule) => [rule.id, rule.on])))
check('client rule rows carry quote and why text',
  clientRules.every((rule) => rule.quote.length > 0 && rule.why.length > 0))

// 6. Unknown ids are preserved so a user can pre-stage a rule.
check('unknown toggle preserved', resolveToggles({ 'future-rule': false })['future-rule'] === false)
check('non-boolean toggle ignored', resolveToggles({ 'url-guessing': 'yes' })['url-guessing'] === true)

// 7. The addendum names the skill and states the trigger.
const addendum = buildAddendum({ skillName: SKILL_NAME, shipSkill: true })
check('addendum carries its title', addendum.startsWith(ADDENDUM_TITLE))
check('addendum names the skill', addendum.includes(`\`${SKILL_NAME}\``))
check('addendum states the trigger', addendum.includes('Load it with the `skill` tool before acting'))
check('addendum excludes trivia', addendum.includes('Do not load it for a trivial single-step edit'))

const fallback = buildAddendum({ skillName: SKILL_NAME, shipSkill: false })
check('fallback addendum has no skill reference', !fallback.includes(`\`${SKILL_NAME}\``))
check('fallback addendum keeps rigor rules', fallback.includes('genuinely different'))

const withExtra = buildAddendum({ skillName: SKILL_NAME, shipSkill: true, extra: 'EXTRA_PARAGRAPH' })
check('extra paragraph appended', withExtra.trimEnd().endsWith('EXTRA_PARAGRAPH'))

// 8. The skill body stays within the tool-result pruner budget and keeps its contract.
check('skill name is kebab-case', /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(SKILL_NAME))
check('skill description under the 500-char catalog cap', SKILL_DESCRIPTION.length <= 500, String(SKILL_DESCRIPTION.length))
check('skill body under the 8192-char pruner threshold', SKILL_BODY.length < 8192, String(SKILL_BODY.length))
for (const marker of ['[已核]', '[推断]', '[常识]', '反例', '多方案', '视角切换', '收尾自检']) {
  check(`skill body keeps "${marker}"`, SKILL_BODY.includes(marker))
}

// 9. Publishing contract: the packed manifest must not couple the client to
// packages it never requires, and every shipped file must really exist.
const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const packageRoot = new URL('..', import.meta.url)
check('manifest sets the DSH compatibility range',
  manifest.engines?.dsh === '>0.3.0-rc.2', JSON.stringify(manifest.engines?.dsh))
check('client half declares no pointless inject',
  (manifest.dsh?.client?.inject ?? []).length === 0, JSON.stringify(manifest.dsh?.client?.inject))
check('client half loads eagerly', manifest.dsh?.client?.immediately === true)
check('client half targets the web platform', manifest.dsh?.client?.platform === 'web')
check('the overlay never depends on the preset it modifies',
  manifest.dependencies?.['dsh-claude-preset'] === undefined, JSON.stringify(manifest.dependencies))
check('schemastery is a real dependency, not a peer',
  typeof manifest.dependencies?.['@deepseek-ai/schemastery'] === 'string')
check('tests stay out of the package', !manifest.files.some((glob) => glob.startsWith('tests')))
for (const required of ['index.js', 'client.js', 'rules.js', 'skill-text.js', 'cordis.patch.yml', 'icon.svg', 'README.md', 'LICENSE']) {
  check(`${required} is listed in files`, manifest.files.includes(required))
}
for (const glob of manifest.files) {
  if (glob.includes('*')) continue
  // A bare directory entry ships its contents; the detail checks below cover
  // the files inside it.
  let entry
  try {
    entry = readDirEntry(new URL(glob, packageRoot))
  } catch {
    entry = undefined
  }
  check(`listed path exists: ${glob}`, entry !== undefined)
}

// 10. A declared detail document must exist in every language that names one,
// and its image must ship beside it.
for (const language of ['zh', 'en']) {
  const meta = JSON.parse(readFileSync(new URL(`../locale/${language}.json`, import.meta.url), 'utf8')).meta ?? {}
  if (meta.detail === undefined) continue
  check(`${language}: detail document ships in files`, manifest.files.includes('docs'), JSON.stringify(manifest.files))
  let body
  try {
    body = readFileSync(new URL(`../${meta.detail}`, import.meta.url), 'utf8')
  } catch {
    body = undefined
  }
  check(`${language}: declared detail document exists`, body !== undefined, meta.detail)
  const reference = body?.match(/!\[[^\]]+\]\(([^)]+)\)/g) ?? []
  check(`${language}: detail document holds exactly one image line`, reference.length === 1, String(reference.length))
  const target = body?.match(/!\[[^\]]+\]\(([^)]+)\)/)?.[1]
  if (target !== undefined) {
    let present = true
    try {
      readFileSync(new URL(`../docs/${target}`, import.meta.url))
    } catch {
      present = false
    }
    check(`${language}: referenced image exists beside the document`, present, target)
  }
  check(`${language}: meta.title and meta.description survive`, typeof meta.title === 'string' && typeof meta.description === 'string')
}

// 10b. The plugin market preview list: every declared screenshot ships in the
// repository and the README shows the first one.
let screenshots
try {
  screenshots = JSON.parse(readFileSync(new URL('../screenshots.json', import.meta.url), 'utf8'))
} catch {
  screenshots = undefined
}
check('screenshots.json is a non-empty list of paths',
  Array.isArray(screenshots) && screenshots.length > 0
  && screenshots.every((item) => typeof item === 'string' && item.length > 0),
  JSON.stringify(screenshots))
for (const shot of Array.isArray(screenshots) ? screenshots : []) {
  check(`market screenshot exists: ${shot}`, readDirEntry(new URL(`../${shot}`, import.meta.url)) !== undefined)
}
const readmeSource = readFileSync(new URL('../README.md', import.meta.url), 'utf8')
check('README shows the first market screenshot',
  Array.isArray(screenshots) && typeof screenshots[0] === 'string' && readmeSource.includes(`](${screenshots[0]})`))

// 11. Catalog submission: the entry the PR adds must name the same repository,
// fit the category list, and point at a raster icon that actually ships.
const catalogEntry = readFileSync(new URL('../market/catalog-entry.yml', import.meta.url), 'utf8')
const entryUrl = /^url:\s*(\S+)$/m.exec(catalogEntry)?.[1]
const manifestRepo = manifest.repository?.url?.replace(/^git\+/, '').replace(/\.git$/, '')
check('catalog entry url matches the manifest repository', entryUrl === manifestRepo, `${entryUrl} vs ${manifestRepo}`)
check('catalog entry name is owner/repo',
  /^name:\s*\S+\/\S+$/m.test(catalogEntry), /^name:.*$/m.exec(catalogEntry)?.[0])
const CATEGORIES = ['agi', 'ui', 'usage', 'theme', 'model', 'identity', 'session', 'memory', 'tools', 'wsl',
  'browser', 'vision', 'voice', 'docs', 'skill', 'workflow', 'git', 'notify', 'dev', 'security', 'remote',
  'market', 'fun']
const entryCategory = /^category:\s*(\S+)$/m.exec(catalogEntry)?.[1]
check('catalog entry category is in the accepted list', CATEGORIES.includes(entryCategory), entryCategory)
check('catalog entry carries an English description',
  /^\s+en:\s*\S/m.test(catalogEntry), catalogEntry.slice(0, 120))
check('catalog entry carries a Chinese description', /^\s+zh:\s*\S/m.test(catalogEntry))
check('catalog entry ends its English description with a period',
  /^\s+en:\s*.*\.\s*$/m.test(catalogEntry))
check('catalog entry has no comments', !/^\s*#/m.test(catalogEntry))
check('catalog entry icon is a GitHub-hosted raster image',
  /^icon:\s*https:\/\/raw\.githubusercontent\.com\/\S+\.(png|jpe?g|webp)$/m.test(catalogEntry),
  /^icon:.*$/m.exec(catalogEntry)?.[0])
for (const size of [180, 512]) {
  const target = new URL(`../assets/icon-${size}.png`, import.meta.url)
  let header
  try {
    header = readFileSync(target).subarray(0, 8)
  } catch {
    header = undefined
  }
  const isPng = header !== undefined && header.toString('hex') === '89504e470d0a1a0a'
  check(`assets/icon-${size}.png exists and is a PNG`, isPng)
  check(`assets/icon-${size}.png ships in files`, manifest.files.includes('assets'))
}

console.log(failures === 0 ? '\nall checks passed' : `\n${failures} check(s) failed`)
process.exit(failures === 0 ? 0 : 1)
