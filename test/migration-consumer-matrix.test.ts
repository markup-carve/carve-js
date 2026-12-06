import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { decodeTree, encodeTree, format, importDocument, includeRegion, lint, parse, render, write,
  createStreamingSession, type IncludeResolver } from '../public/index.ts'
import { toMarkdown } from '../public/export.ts'
import { importDocument as importFormat } from '../public/formats.ts'

interface MigrationCase {
  legacy: string
  replacement: string
  run: () => string
  expected: string
}

const resolver: IncludeResolver = ({ path }) => path === 'part.crv'
  ? { text: 'Part.\n', id: path } : { error: 'not_found' }

/** Calls a documented 0.2 replacement as a 0.1 host would after migrating. */
const replacements: readonly MigrationCase[] = [
  { legacy: 'resolve', replacement: 'parse', run: () => parse('= Title\n').children[0]?.type ?? '', expected: 'heading' },
  { legacy: 'renderHtml', replacement: 'render', run: () => render('a /b/'), expected: '<p>a <em>b</em></p>' },
  { legacy: 'carveToCarve', replacement: 'format', run: () => format('a'), expected: 'a\n' },
  { legacy: 'renderCarve', replacement: 'write', run: () => write(parse('a')), expected: 'a\n' },
  { legacy: 'htmlToCarve', replacement: 'importDocument',
    run: () => importDocument('<p>a</p>', { from: 'html' }).source, expected: 'a\n' },
  { legacy: 'markdownToCarve', replacement: 'importDocument',
    run: () => importFormat('# A', { from: 'gfm' }).source, expected: '= A\n' },
  { legacy: 'renderMarkdown', replacement: 'toMarkdown',
    run: () => toMarkdown(parse('= A\n')).output, expected: '# A\n' },
  { legacy: 'toAstJson', replacement: 'encodeTree',
    run: () => decodeTree(encodeTree(parse('a'))).children[0]?.type ?? '', expected: 'paragraph' },
  { legacy: 'lintCarve', replacement: 'lint',
    run: () => lint('![](a.png)').some((item) => item.code === 'a11y/image-alt').toString(), expected: 'true' },
  { legacy: 'expandIncludes', replacement: 'parse',
    run: () => parse('{{ part.crv }}\n', { includes: resolver }).children[0]?.type ?? '', expected: 'include' },
  { legacy: 'selectIncludeRegion', replacement: 'includeRegion',
    run: () => { const result = includeRegion('before\n%% #region part\ntext\n%% #endregion part\n', 'part')
      return result.ok ? result.text : result.reason }, expected: 'text\n' },
  { legacy: 'append-only source chunks', replacement: 'createStreamingSession', run: () => {
    const session = createStreamingSession()
    session.append('a')
    return session.append('b\n').html
  }, expected: '<p>ab</p>' },
]

const removed = ['decisionTrace', 'stampCarve', 'formatChanges', 'checkPortability'] as const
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
