import { defineConfig } from 'vitest/config'

export default defineConfig({ test: { include: ['cli/test/**/*.test.ts'], setupFiles: ['cli/test-setup.mjs'] } })
