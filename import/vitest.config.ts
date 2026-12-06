import { configDefaults, defineConfig } from 'vitest/config'
// Cases that take seconds run under `npm run test:stress`, in CI as a step of their own.
const exclude = process.env['CARVE_STRESS'] === undefined ? [...configDefaults.exclude, '**/*.stress.test.ts'] : configDefaults.exclude
// The upstream-boundary and tree-oracle tests use the public Djot module. Resolve the private importer alias
// to that module only in their own Vitest process; regular tests exercise the importer-owned package instance.
const boundary = process.env['CARVE_DJOT_MOCK'] === '1'
export default defineConfig({
  resolve: boundary ? { alias: { '@markup-carve/djot-importer': '@djot/djot' } } : {},
  test: { include: ['test/**/*.test.ts'], exclude },
})
