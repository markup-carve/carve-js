import { describe, expect, it } from 'vitest'
import { importDocument } from '../../public/formats.ts'

function imported(input: string): { source: string, paths: (string | undefined)[] } {
  const result = importDocument(input, { from: 'gfm' })
  return {
    source: result.source,
    paths: result.diagnostics.filter(row => row.code === 'link-fragment-case-rewritten').map(row => row.path),
  }
}

describe('GFM import: the heading fragment of a reference definition', () => {
  it.each([
    ['a full use', '# Hello\n\n[go][r]\n\n[r]: #hello\n', '= Hello\n\n[go][r]\n\n[r]: #Hello\n', ['/children/2']],
    ['every form of use, one report per definition',
      '# Hello\n\n![x][i] [go][r] [r][] [r]\n\n[r]: #hello\n[i]: #HELLO "t"\n',
      '= Hello\n\n![x][i] [go][r] [r][] [r]\n\n[r]: #Hello\n\n[i]: #Hello "t"\n', ['/children/2', '/children/3']],
    ['an unused definition and one without a heading',
      '# Hello\n\n[u]: #hellO\n[n]: #nope\n', '= Hello\n\n[u]: #Hello\n\n[n]: #nope\n', ['/children/1']],
    ['a use in a table cell',
      '# Hello\n\n| [a][r] |\n|---|\n\n[r]: #hello\n', '= Hello\n\n|= [a][r] |\n\n[r]: #Hello\n', ['/children/2']],
    ['two headings that differ in case only',
      '# Foo\n\n# FOO\n\n[a][r]\n\n[r]: #foo\n', '= Foo\n\n= FOO\n\n[a][r]\n\n[r]: #Foo\n', ['/children/3']],
  ])('%s', (_name, input, source, paths) => {
    expect(imported(input)).toEqual({ source, paths })
  })

  it('matches fragments with the published heading ids', () => {
    const result = importDocument('# Hello\n\n[go][r] [in](#Hello)\n\n[r]: #hello\n', { from: 'gfm', preserveHeadingIds: ['hello'] })
    expect(result.source).toBe('{#hello}\n= Hello\n\n[go][r] [in](#hello)\n\n[r]: #hello\n')
  })

  it('sees inline notes and abbreviations of the finished tree', () => {
    const note = importDocument('# Fn1\n\ntext^[note] [go][r]\n\n[r]: #fn1\n', { from: 'gfm', inlineFootnotes: true })
    expect(note.source).toBe('= Fn1\n\ntext^[note] [go][r]\n\n[r]: #Fn1\n')
    expect(imported('# Hello\n\nABC [a](#hello)\n\n*[ABC]: x\n').paths).toEqual(['/children/1/children/2'])
  })
})
