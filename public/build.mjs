// Builds the entries `@markup-carve/carve`, `./node`, `./extensions`, `./import`, `./export`, `./upgrade` and
// `./prettier`: one ES module each, and their declarations. The import entry keeps its Markdown and Djot libraries
// external, as package dependencies.
import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { build } from 'esbuild'

const shared = { bundle: true, format: 'esm', target: 'es2022', legalComments: 'none', external: ['parse5'] }

// Chunk names carry a hash, so chunks of an earlier build would otherwise ship in the package.
rmSync('dist/chunks', { recursive: true, force: true })

// One build with shared chunks: every entry loads the same engine modules, so an error a sub-entry throws is an
// instance of the class the root entry exports.
await build({ ...shared, entryPoints: {
  index: 'public/index.ts', import: 'public/formats.ts', node: 'public/node.ts', extensions: 'public/extensions.ts',
  export: 'public/export.ts', upgrade: 'public/upgrade.ts', prettier: 'public/prettier.ts',
}, outdir: 'dist', splitting: true, chunkNames: 'chunks/[name]-[hash]', platform: 'neutral',
mainFields: ['module', 'main'],
// The synchronous importer restores EditMap's method in finally, so the host's external micromark stays unchanged.
external: ['parse5', 'micromark', 'micromark-extension-*', 'micromark-util-edit-map', '@djot/djot', '@markup-carve/djot-importer', 'node:*'] })

execFileSync(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'public/tsconfig.build.json'], { stdio: 'inherit' })

// The declarations keep the `.ts` specifiers of the source; a consumer resolves `.js` under every module setting.
for (const entry of readdirSync('dist/types', { recursive: true, encoding: 'utf8' })) {
  if (!entry.endsWith('.d.ts')) continue
  const path = join('dist/types', entry)
  const text = readFileSync(path, 'utf8')
  const rewritten = text.replace(/(from\s+|import\()(['"])(\.{1,2}\/[^'"]*?)\.ts\2/gu, '$1$2$3.js$2')
  if (rewritten !== text) writeFileSync(path, rewritten)
}
