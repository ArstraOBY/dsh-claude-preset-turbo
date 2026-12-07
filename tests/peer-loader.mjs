/**
 * Resolve the plugin's bare `@deepseek-ai/schemastery` import from the running
 * profile instead of a local node_modules tree, so the tests can import the
 * package straight from its source directory.
 *
 * usage: node --import ./tests/peer-loader.mjs tests/runtime.test.mjs <presetDir> <schemasteryDir>
 */
import { register } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const schemaDir = process.env.TURBO_SCHEMA_DIR
if (schemaDir === undefined || schemaDir.length === 0) {
  throw new Error('TURBO_SCHEMA_DIR must point at the installed @deepseek-ai/schemastery package')
}

const entry = pathToFileURL(join(schemaDir, 'lib', 'index.mjs')).href

register(
  `data:text/javascript,${encodeURIComponent(`
    export async function resolve(specifier, context, next) {
      if (specifier === '@deepseek-ai/schemastery') return { url: ${JSON.stringify(entry)}, shortCircuit: true }
      return next(specifier, context)
    }
  `)}`,
)
