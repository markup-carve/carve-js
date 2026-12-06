import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { removed, replacements } from '../scripts/migration-package-consumer.ts'

const guide = readFileSync(join(import.meta.dirname, '..', 'docs', 'api.md'), 'utf8')
const migrationTable = guide.slice(guide.indexOf('## Migrating from 0.1'))

describe('compiled 0.1-to-0.2 consumer migration matrix', () => {
  for (const entry of replacements) {
    it(`runs ${entry.legacy} through ${entry.replacement}`, () => {
      const row = migrationTable.split('\n').find((line) => line.startsWith('|') && line.includes(entry.legacy))
      expect(row).toContain(entry.replacement)
      expect(entry.run()).toBe(entry.expected)
    })
  }

  for (const legacy of removed) {
    it(`records removed ${legacy}`, () => {
      const row = migrationTable.split('\n').find((line) => line.startsWith('|') && line.includes(`\`${legacy}\``))
      expect(row).toContain('| gone |')
    })
  }
})
