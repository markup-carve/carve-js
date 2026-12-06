import { decodeTree, encodeTree, format, importDocument, includeRegion, lint, parse, render, summarizeTreeChanges, write,
  createStreamingSession, type IncludeResolver } from '@markup-carve/carve'
import { toMarkdown } from '@markup-carve/carve/export'
import { importDocument as importFormat } from '@markup-carve/carve/import'

export interface MigrationCase {
  legacy: string
  replacement: string
  run: () => string
  expected: string
}

const resolver: IncludeResolver = ({ path }) => path === 'part.crv'
  ? { text: 'Part.\n', id: path } : { error: 'not_found' }

/** Calls a documented 0.2 replacement as a 0.1 host would after migrating. */
export const replacements: readonly MigrationCase[] = [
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
  { legacy: 'formatChanges', replacement: 'summarizeTreeChanges',
    run: () => summarizeTreeChanges(parse('a\n'), parse('b\n'))[0]?.kind ?? '', expected: 'changed' },
  { legacy: 'lintCarve', replacement: 'lint',
    run: () => lint('![](a.png)').some((item) => item.code === 'a11y/image-alt').toString(), expected: 'true' },
  { legacy: 'expandIncludes', replacement: 'parse',
    run: () => {
      const include = parse('{{ part.crv }}\n', { includes: resolver }).children[0]
      const paragraph = include?.type === 'include' ? include.children?.[0] : undefined
      const text = paragraph?.type === 'paragraph' ? paragraph.children[0] : undefined
      return text?.type === 'text' ? text.value : ''
    }, expected: 'Part.' },
  { legacy: 'selectIncludeRegion', replacement: 'includeRegion',
    run: () => { const result = includeRegion('before\n%% #region part\ntext\n%% #endregion part\n', 'part')
      return result.ok ? result.text : result.reason }, expected: 'text\n' },
  { legacy: 'append-only source chunks', replacement: 'createStreamingSession', run: () => {
    const session = createStreamingSession()
    session.append('a')
    return session.append('b\n').html
  }, expected: '<p>ab</p>' },
]

export const removed = ['decisionTrace', 'stampCarve', 'checkPortability'] as const

for (const entry of replacements) {
  if (entry.run() !== entry.expected) throw new Error(`Migration failed: ${entry.legacy} to ${entry.replacement}`)
}
