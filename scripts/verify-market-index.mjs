/**
 * Validate a market index with the Host's own parser, then confirm every field
 * agrees with the packed package manifest.
 *
 * The parser lives inside the running DSH install, which may itself be an asar
 * archive; the location is resolved from the running executable rather than
 * hard-coded, and a machine without DSH skips the parser pass while keeping the
 * field checks that need nothing but the two JSON files.
 *
 * usage:
 *   node scripts/verify-market-index.mjs <index.json> <packageDir>
 *
 * environment:
 *   DSH_APP_ASAR   path to app.asar (or the unpacked app directory) to read the
 *                  parser from; overrides the path derived from the executable.
 */
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const require = createRequire(import.meta.url)

let failures = 0
const check = (name, condition, detail) => {
  if (condition) console.log(`ok   ${name}`)
  else {
    failures += 1
    console.error(`FAIL ${name}${detail === undefined ? '' : `: ${detail}`}`)
  }
}

/**
 * Locate the installed market-index parser.
 * @returns the importable URL, or undefined when DSH is not installed here.
 */
function parserUrl() {
  const override = process.env.DSH_APP_ASAR
  const roots = []
  if (typeof override === 'string' && override.length > 0) roots.push(override)
  if (typeof process.execPath === 'string' && process.execPath.length > 0) {
    const exeDir = dirname(process.execPath)
    roots.push(join(exeDir, 'resources', 'app.asar', 'dsh'))
    roots.push(join(exeDir, 'resources', 'app', 'dsh'))
  }
  for (const root of roots) {
    const candidate = join(
      root,
      'node_modules',
      '@deepseek-ai',
      'dsh-plugin-market-index',
      'lib',
      'index.js',
    )
    if (existsSync(candidate)) return pathToFileURL(candidate).href
  }
  return undefined
}

const [indexPath, packageDir] = process.argv.slice(2)
if (indexPath === undefined || packageDir === undefined) {
  console.error('usage: node scripts/verify-market-index.mjs <index.json> <packageDir>')
  process.exit(2)
}

const raw = JSON.parse(readFileSync(indexPath, 'utf8'))

let parsed
let available = false
let marketInstallTarget
const parser = parserUrl()
if (parser === undefined) {
  console.log('skip parser pass: the DSH install was not found (set DSH_APP_ASAR to point at app.asar)')
} else {
  try {
    const module = await import(parser)
    marketInstallTarget = module.marketInstallTarget
    parsed = module.parseMarketIndex(raw, 'https://example.invalid/dsh-plugin-index.json')
    available = true
    console.log(`ok   index parsed (format ${parsed.format}, ${parsed.plugins.length} plugin(s))`)
  } catch (error) {
    console.error(`FAIL index rejected: ${error.message}${error.path === undefined ? '' : ` at ${error.path}`}`)
    process.exit(1)
  }
}

if (!available) {
  // Without the parser, the shape of the document is still worth asserting.
  check('index declares format 1', raw.format === 1, String(raw.format))
  check('index lists plugins', Array.isArray(raw.plugins) && raw.plugins.length > 0)
  parsed = raw
}

const manifest = JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8'))
const entry = parsed.plugins.find((plugin) => plugin.name === manifest.name)
check('index lists this package', entry !== undefined)

const version = entry?.versions.find((item) => item.version === manifest.version)
check('index lists the manifest version', version !== undefined, `index has ${entry?.versions.map((v) => v.version).join(', ')}`)

const source = version?.source ?? {}
const expectedInstall = source.type === 'git'
  ? `git+${manifest.repository.url.replace(/^git\+/, '').replace(/\.git$/, '')}.git#${source.commit}`
  : `${manifest.name}@${manifest.version}`
const installSpec = marketInstallTarget === undefined ? expectedInstall : marketInstallTarget(entry?.name ?? manifest.name, version).spec
check('install target resolves to a pnpm spec', typeof installSpec === 'string' && installSpec.length > 0, installSpec)
check('source names the manifest repository',
  source.type === 'npm'
    || source.url === manifest.repository.url.replace(/^git\+/, '').replace(/\.git$/, ''),
  JSON.stringify(source))
check('a git source pins a full commit',
  source.type !== 'git' || /^[0-9a-f]{40}$/.test(source.commit ?? ''), source.commit)
check('declared engines.dsh matches the manifest', version?.engines?.dsh === manifest.engines.dsh,
  `${version?.engines?.dsh} vs ${manifest.engines.dsh}`)
check('publishTimestamp is whole Unix seconds', Number.isInteger(version?.publishTimestamp) && version.publishTimestamp > 1_600_000_000,
  String(version?.publishTimestamp))

// Display metadata must not claim anything the package does not carry.
check('index keyword set is a subset of the manifest keywords',
  (entry?.metadata?.keywords ?? []).every((word) => (manifest.keywords ?? []).includes(word)),
  JSON.stringify(entry?.metadata?.keywords))
check('index author matches the manifest', entry?.author === manifest.author,
  `${entry?.author} vs ${manifest.author}`)
check('index author is present', typeof entry?.author === 'string' && entry.author.length > 0)
check('index homepage is absolute https', typeof entry?.homepage === 'string' && entry.homepage.startsWith('https://'), entry?.homepage)
check('index homepage matches the manifest', entry?.homepage === manifest.homepage,
  `${entry?.homepage} vs ${manifest.homepage}`)
check('index repository matches the manifest',
  entry?.repository?.url === manifest.repository?.url?.replace(/^git\+/, '').replace(/\.git$/, ''),
  `${entry?.repository?.url} vs ${manifest.repository?.url}`)
check('declared category exists in the index', entry?.metadata?.category === undefined
  || Object.hasOwn(parsed.metadata.categories, entry.metadata.category), entry?.metadata?.category)
check('declared labels exist in the index',
  (entry?.metadata?.labels ?? []).every((label) => Object.hasOwn(parsed.metadata.labels, label)), JSON.stringify(entry?.metadata?.labels))
check('icon resolves to an absolute URL or data URI',
  entry?.icon === undefined || entry.icon.startsWith('https://') || entry.icon.startsWith('data:'), entry?.icon)
check('icon is a raster image, as the catalog requires',
  entry?.icon === undefined || /\.(png|jpe?g|webp)$/i.test(entry.icon), entry?.icon)
check('no placeholder owner remains in any URL',
  !JSON.stringify(raw).includes('/USER/') && !JSON.stringify(raw).includes('/REPO'),
  'replace USER/REPO before publishing')

// The bundle must actually be installable as a bundle.
check('manifest declares a bundle patch', manifest.dsh?.bundle?.patch === './cordis.patch.yml')
check('manifest ships a client half', manifest.dsh?.client?.platform === 'web')
check('manifest does not bundle the preset it overlays', manifest.dependencies?.['dsh-claude-preset'] === undefined,
  JSON.stringify(manifest.dependencies))
check('manifest ships the catalog icon', (manifest.files ?? []).includes('assets'))
check('manifest points at a real repository',
  typeof manifest.repository?.url === 'string' && manifest.repository.url.includes('github.com/'), manifest.repository?.url)
check('plugin description states the preset prerequisite',
  /dsh-claude-preset/.test(entry?.description?.zh ?? '') && /前置|先安装/.test(entry?.description?.zh ?? ''),
  entry?.description?.zh?.slice(0, 80))
check('locale description states the preset prerequisite',
  /dsh-claude-preset/.test(
    JSON.parse(readFileSync(join(packageDir, 'locale', 'zh.json'), 'utf8')).meta?.description ?? '',
  ))
check('manifest excludes tests from the package', !(manifest.files ?? []).some((glob) => glob.startsWith('tests')))

console.log(failures === 0 ? '\nmarket index verified' : `\n${failures} check(s) failed`)
process.exit(failures === 0 ? 0 : 1)
