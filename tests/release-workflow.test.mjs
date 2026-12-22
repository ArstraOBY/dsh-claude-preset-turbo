/**
 * Contract check for the release pipeline itself.
 *
 * The plugin's other tests cover behaviour; this one covers "can a release
 * still happen". Both halves of that were learned the hard way: a publish that
 * needs a stored token breaks the day npm retires bypass-2FA credentials, and a
 * workflow that never creates a GitHub Release leaves the market's stable-name
 * tarball URL serving an old build forever.
 *
 * usage: node tests/release-workflow.test.mjs
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8')

let failures = 0
const check = (name, condition, detail) => {
  if (condition) console.log(`ok   ${name}`)
  else {
    failures += 1
    console.error(`FAIL ${name}${detail === undefined ? '' : `: ${detail}`}`)
  }
}

const release = read(join('.github', 'workflows', 'release.yml'))
const ci = read(join('.github', 'workflows', 'ci.yml'))

// Token names and `--otp` appear in the workflow's explanatory comments. Strip
// comment-only lines before asserting that the workflow never *wires* them, or
// the documentation would fail the very rule it explains.
const releaseCode = release
  .split('\n')
  .filter((line) => !line.trim().startsWith('#'))
  .join('\n')

// Trusted publishing is the whole point: no stored token, and an OIDC token to
// trade for a short-lived credential.
check('release requests an OIDC token', /^\s*id-token:\s*write\s*$/m.test(release))
check('release keeps no stored npm token', !/NODE_AUTH_TOKEN|\bNPM_TOKEN\b/.test(releaseCode),
  (releaseCode.match(/NODE_AUTH_TOKEN|\bNPM_TOKEN\b/g) ?? []).join(', '))
check('release never prompts for a one-time code', !/--otp/.test(releaseCode),
  (releaseCode.match(/--otp/g) ?? []).join(', '))

// The GitHub Release page and its assets need write access, or `gh release`
// fails with a permissions error after npm already has the version.
check('release may write repository contents for the Release page',
  /^\s*contents:\s*write\s*$/m.test(release))

// A retry has to be able to finish what a failed run started: the tag cannot be
// replayed, and the version may already be on npm by then.
check('release reports an existing version instead of failing',
  /exists=true/.test(release) && /exists=false/.test(release))
check('publishing is skipped when the version already exists',
  /steps\.npmcheck\.outputs\.exists != 'true'/.test(release))

// Packaging: the versioned tarball is the asset, and the stable name is what the
// market's catalog link resolves.
check('release packs the tarball', /npm pack/.test(release))
check('release also keeps a stable-name tarball for the catalog link',
  /cp "\$VERSIONED" "dsh-claude-preset-turbo\.tgz"/.test(release))

check('release creates or updates the GitHub Release',
  /gh release create/.test(release) && /gh release upload/.test(release))
check('release gates on the tag matching package.json',
  /does not match package\.json/.test(release))

// The guard has to run in CI, otherwise it only fails during a release.
check('CI runs this contract check', /release-workflow\.test\.mjs/.test(ci))
check('the release suite runs this contract check', /release-workflow\.test\.mjs/.test(release))

// Drift sentinel: a scheduled CI job runs the rule check against the newest
// preset on npm, so a rewritten preset prompt surfaces without a user report.
check('CI schedules a drift check', /^\s*schedule:/m.test(ci) && /cron:/.test(ci))
check('CI drift job installs the latest preset and runs selftest',
  /^\s*drift:/m.test(ci) && /dsh-claude-preset@latest/.test(ci) && /node tests\/selftest\.mjs/.test(ci))

console.log(failures === 0
  ? '\nall release-workflow checks passed'
  : `\n${failures} release-workflow check(s) failed`)
process.exit(failures === 0 ? 0 : 1)