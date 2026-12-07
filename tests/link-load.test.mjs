/**
 * Regression check for the `link:` install layout.
 *
 * A linked dependency is resolved to its real directory, which sits outside the
 * profile. The plugin's bare `@deepseek-ai/schemastery` import then walks up from
 * there and finds nothing, so the module fails to load at startup and its Host
 * row never gets a fiber. This test builds that layout in a temp directory and
 * loads the module in a child process, without the test loader.
 *
 * usage: node tests/link-load.test.mjs [schemasteryDir]
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const pluginDir = dirname(dirname(fileURLToPath(import.meta.url)))
// No positional argument: take the profile's copy, and never mistake another
// package directory for the schema package.
const schemaDir = process.env.TURBO_SCHEMA_DIR
  || join(process.env.DSH_PROFILE_DIR ?? '', 'node_modules', '@deepseek-ai', 'schemastery')

let failures = 0
const check = (name, condition, detail) => {
  if (condition) console.log(`ok   ${name}`)
  else {
    failures += 1
    console.error(`FAIL ${name}${detail === undefined ? '' : `: ${String(detail).slice(0, 400)}`}`)
  }
}

const schemaManifest = join(schemaDir, 'package.json')
if (!existsSync(schemaManifest) || JSON.parse(readFileSync(schemaManifest, 'utf8')).name !== '@deepseek-ai/schemastery') {
  console.error(`cannot run: ${schemaDir} is not an installed @deepseek-ai/schemastery package`)
  process.exit(1)
}

const linkType = process.platform === 'win32' ? 'junction' : 'dir'
const root = mkdtempSync(join(tmpdir(), 'dsh-turbo-link-'))
const profile = join(root, 'profile')
const bare = join(root, 'bare')

/**
 * Build one profile-shaped node_modules tree.
 * @param target - directory holding node_modules.
 * @param withSchema - whether the tree also carries the schema package.
 * @returns the importable URL of the linked plugin entry.
 */
function layout(target, withSchema) {
  mkdirSync(join(target, 'node_modules', '@deepseek-ai'), { recursive: true })
  symlinkSync(pluginDir, join(target, 'node_modules', 'dsh-claude-preset-turbo'), linkType)
  if (withSchema) symlinkSync(schemaDir, join(target, 'node_modules', '@deepseek-ai', 'schemastery'), linkType)
  return pathToFileURL(join(target, 'node_modules', 'dsh-claude-preset-turbo', 'index.js')).href
}

/**
 * Import a URL in a fresh Node process with no test loader and no inherited roots.
 * @param url - module URL to import.
 * @param profileDir - DSH_PROFILE_DIR the child sees.
 * @returns the settled child process.
 */
function loadInChild(url, profileDir) {
  const script = `import(${JSON.stringify(url)}).then(`
    + `m => { console.log('exports=' + Object.keys(m).join(',')) },`
    + `e => { console.error(e.message); process.exit(1) })`
  return spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, DSH_PROFILE_DIR: profileDir, TURBO_SCHEMA_DIR: '' },
  })
}

try {
  const linked = layout(profile, true)
  const loaded = loadInChild(linked, profile)
  check('linked install loads without a test loader', loaded.status === 0, loaded.stderr)
  check('linked install keeps every export',
    loaded.stdout.includes('exports=Config,apply,inject,name'), loaded.stdout)
  check('the schema came from the profile tree, not the plugin directory',
    !existsSync(join(pluginDir, 'node_modules', '@deepseek-ai', 'schemastery')),
    'a plugin-local node_modules makes this check meaningless')

  // Local installs resolve the schema before the fallbacks, so this case only
  // applies while the plugin directory carries no node_modules of its own.
  if (!existsSync(join(pluginDir, 'node_modules', '@deepseek-ai', 'schemastery'))) {
    const orphaned = layout(bare, false)
    const failed = loadInChild(orphaned, bare)
    check('an unresolvable schema fails with the named remedy', failed.status !== 0, failed.stdout)
    check('the error names the package and the pnpm remedy',
      failed.stderr.includes('找不到 @deepseek-ai/schemastery') && failed.stderr.includes('pnpm install'),
      failed.stderr)
  }
} finally {
  rmSync(root, { recursive: true, force: true })
}

console.log(failures === 0 ? '\nall link-load checks passed' : `\n${failures} link-load check(s) failed`)
process.exit(failures === 0 ? 0 : 1)
