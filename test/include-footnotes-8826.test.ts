// carve#8826: a file that a footnote includes (C2-N-075, C2-H-091), and a byte order mark in front of it (C2-B-165).
import { describe, expect, it } from 'vitest'
import { parse, renderWithDiagnostics } from '../src/index.ts'
import { virtualResolver } from './support/includes.ts'

const BOM = '\ufeff'
const BACK = '<a href="#fnref1" role="doc-backlink" aria-label="Back to reference">↩</a>'
const NOTE = 'L[^n]\n\n[^n]: {{ a }}\n'

function run(source: string, files: Record<string, string>) {
  const includes = { resolver: virtualResolver(files, []) }
  return { ...renderWithDiagnostics(source, { includes }), tree: parse(source, { includes }) }
}

/** The lines of the first note. */
function note(source: string, files: Record<string, string>): string[] {
  const open = '<li id="fn1">\n'
  const html = run(source, files).html
  const start = html.indexOf(open) + open.length
  return html.slice(start, html.indexOf('\n    </li>', start)).split('\n').map((line) => line.trim())
}

describe('the backlink of a note that ends in an include', () => {
  it.each<[string, Record<string, string>, string[]]>([
    ['a paragraph', { a: 'Note text.\n' }, [`<p>Note text.${BACK}</p>`]],
    ['the last of two paragraphs', { a: 'One.\n\nTwo.\n' }, ['<p>One.</p>', `<p>Two.${BACK}</p>`]],
    ['an include in the include', { a: '{{ b }}\n', b: 'B.\n' }, [`<p>B.${BACK}</p>`]],
    ['definitions and a comment behind it', { a: 'P.\n\n%% c\n\n[x]: /u\n' }, [`<p>P.${BACK}</p>`]],
    ['a list', { a: '- x\n' }, ['<ul>', '<li>x</li>', '</ul>', `<p>${BACK}</p>`]],
    ['an empty file', { a: '' }, [`<p>${BACK}</p>`]],
    ['a missing file', {}, [`<p>{{ a }}${BACK}</p>`]],
    ['a missing file in the include', { a: '{{ b }}\n' }, [`<p>{{ b }}${BACK}</p>`]],
  ])('%s', (_, files, lines) => {
    expect(note(NOTE, files)).toEqual(lines)
  })

  it('closes the caption of an unexpanded include', () => {
    expect(note('L[^n]\n\n[^n]: {{ a @code }}\n    ^ Cap\n', {})).toEqual(['<p>{{ a @code }}</p>', `<p>Cap${BACK}</p>`])
  })

  it('joins the paragraph before an include that writes nothing', () => {
    expect(note('L[^n]\n\n[^n]: Lead.\n\n    {{ a }}\n', { a: '[x]: /u\n' })).toEqual([`<p>Lead.${BACK}</p>`])
  })

  it('stands as in the note with the text in place', () => {
    expect(note(NOTE, { a: 'One.\n\nTwo.\n' })).toEqual(note('L[^n]\n\n[^n]: One.\n\n    Two.\n', {}))
  })
})

describe('an included file behind a byte order mark', () => {
  it('counts the mark in the offsets and not in the columns', () => {
    const { diagnostics, tree } = run('{{ bom }}\n', { bom: `${BOM}ü L[^n]\n\n[^n]: {{ gone }}\n` })
    expect(diagnostics.map(({ code, file, range }) => ({ code, file, range }))).toEqual(
      ['include-not-found', 'include-unresolved'].map((code) => ({ code, file: 'bom', range: { startOffset: 19, endOffset: 29 } })))
    const include = tree.children[0]
    const footnote = include?.type === 'include' ? include.children?.[1] : undefined
    expect(footnote?.type === 'footnote' ? footnote.children[0]?.pos : undefined).toMatchObject({ startLine: 3, startColumn: 7 })
  })

  it.each(['{{ bom }}\n', '{{ bom @lines:1-1 }}\n'])('places a parse finding in the file: %s', (source) => {
    const { diagnostics } = run(source, { bom: `${BOM}\`\`\`\nc\n` })
    expect(diagnostics.map(({ code, range }) => [code, range?.startOffset])).toEqual([['unclosed-code-fence', 3]])
  })
})
