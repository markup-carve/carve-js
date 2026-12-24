import { join } from 'node:path'
import { buildSync } from 'esbuild'

const root = join(import.meta.dirname, '..')

/** Bundle the command into one file: the published `dist/cli.js`, and the one the CLI corpus cases start. */
export function bundleCli(outfile) {
  buildSync({
    absWorkingDir: root,
    entryPoints: ['cli/main.ts'],
    outfile,
    bundle: true,
    // Reduce the CLI heap footprint while retaining readable names and line breaks.
    minifySyntax: true,
    platform: 'node',
    format: 'esm',
    target: 'node20',
    legalComments: 'none',
  })
}
