import { build } from 'esbuild'

await build({
  entryPoints: ['cli/main.ts'],
  outfile: 'dist/cli.js',
  bundle: true,
  // Reduce the CLI heap footprint while retaining readable names and line breaks.
  minifySyntax: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  legalComments: 'none',
})
