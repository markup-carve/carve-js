// C2-W-002, C2-W-117: an arrow that a text reads back as does not stand in for a real one that is lost beside it.
import { describe, expect, it } from 'vitest'
import type { Block, DocumentNode, Inline } from '../src/ast.ts'
import { writeWithDiagnostics } from '../src/index.ts'
import { writeTreeWithStats } from '../src/write.ts'
import { documentOf, paragraph } from './support/tree.ts'

const ARROW = '\\<\\=\\=\\=\\>'
const text = (value: string): Inline => ({ type: 'text', value })
const long = (): Inline => text('<===>')
const comment: Inline = { type: 'comment', form: 'line', value: 'x' }
const softBreak: Inline = { type: 'soft_break' }
const arrow: Inline = { type: 'smart_punctuation', kind: 'rightwards_double_arrow', glyph: '⇒', source: '==>' }
const wrapped = (type: 'superscript' | 'strong' | 'emphasis' | 'delete' | 'subscript', ...children: Inline[]): Inline =>
  ({ type, children })

const node = (path: string): string => `structure-unspellable /children/0/children/${path}`
const field = (path: string): string => `field-unspellable /children/0/children/${path}/value`

function write(tree: DocumentNode): [string, string[]] {
  const { source, diagnostics } = writeWithDiagnostics(tree)
  return [source, diagnostics.map(({ code, path }) => `${code} ${path}`)]
}

/** The reports of the same tree with a plain word, which needs no escape. */
function wordReports(...children: Inline[]): string[] {
  const words = JSON.parse(JSON.stringify(children).replaceAll('<===>', 'word')) as Inline[]
  return write(documentOf(paragraph(...words)))[1]
}

describe('a text that reads back as an arrow beside a lost arrow', () => {
  it('takes its escapes, and the lost arrow is reported', () => {
    const line = [wrapped('superscript', long(), comment), wrapped('strong', arrow)]
    const reports = [node('0'), field('0/children/1'), node('1'), node('1/children/0')]
    expect(write(documentOf(paragraph(...line)))).toEqual([`{^${ARROW} %% x^}*==>*\n`, reports])
    expect(wordReports(...line)).toEqual(reports)
  })

  it('does so in a quote and beside another paragraph', () => {
    const line = (): Block => paragraph(wrapped('superscript', long(), comment), wrapped('strong', arrow))
    const [source, reports] = write(documentOf({ type: 'block_quote', children: [line(), paragraph(long())] }))
    expect(source).toBe(`> {^${ARROW} %% x^}*==>*\n>\n> ${ARROW}\n`)
    expect(reports).toContain('structure-unspellable /children/0/children/0/children/1/children/0')
  })

  it('does so on the line behind the comment', () => {
    const line = [wrapped('emphasis', comment), wrapped('superscript', arrow, softBreak, long())]
    const reports = [node('0'), field('0/children/0'), node('1'), node('1/children/0')]
    expect(write(documentOf(paragraph(...line)))).toEqual([`{/ %% x/}{^==>\n${ARROW}^}\n`, reports])
    expect(wordReports(...line)).toEqual(reports)
  })

  it('does so in front of a wrapper with a break alone', () => {
    const line = [wrapped('subscript', long(), comment), wrapped('delete', arrow, softBreak, long()), wrapped('subscript', softBreak)]
    const reports = [node('0'), field('0/children/1'), node('1'), node('1/children/0')]
    expect(write(documentOf(paragraph(...line)))).toEqual([`{,${ARROW} %% x,}{-==>\n${ARROW}-}{,\n,}\n`, reports])
    expect(wordReports(...line)).toEqual(reports)
  })
})

describe('a text beside a wrapper that no source closes', () => {
  it('reads back, with no report of its own', () => {
    const inComment = [wrapped('superscript', long()), wrapped('superscript', comment)]
    const reports = [node('1'), field('1/children/0')]
    expect(write(documentOf(paragraph(...inComment)))).toEqual([`{^${ARROW}^}{^ %% x^}\n`, reports])
    expect(wordReports(...inComment)).toEqual(reports)
    expect(write(documentOf(paragraph(long(), wrapped('emphasis', softBreak, softBreak)))))
      .toEqual([`${ARROW}{/\n\n/}\n`, [node('1/children/1')]])
  })

  it('keeps the arrow of the tree in front of the comment', () => {
    const line = [wrapped('strong', long()), arrow, wrapped('delete', long(), comment)]
    const reports = [node('2'), field('2/children/1')]
    expect(write(documentOf(paragraph(...line)))).toEqual([`*${ARROW}*==>{-${ARROW} %% x-}\n`, reports])
    expect(wordReports(...line)).toEqual(reports)
  })

  it('reads back behind a ruby whose code spans join', () => {
    const code = (value: string): Inline => ({ type: 'code', value })
    const ruby: Inline = { type: 'ruby', pairs: [{ type: 'ruby_pair', base: [code('c'), code('c')], annotation: [text('a')] }] }
    expect(write(documentOf(paragraph(code('a\nb'), ruby, long())))[0]).toContain(ARROW)
  })

  it('gives up no written sign for the repair', () => {
    const atLeast: Inline = { type: 'smart_punctuation', kind: 'greater_than_or_equal', glyph: '≥', source: '>=' }
    const lost = paragraph(wrapped('superscript', long(), comment), wrapped('strong', arrow))
    const joined = paragraph(wrapped('superscript', long(), atLeast, text('abc'), comment))
    for (const blocks of [[joined], [lost, joined]]) expect(write(documentOf(...blocks))[0]).toMatch(/[^\\]>=abc/u)
  })
})

describe('a sign that reads back as a text', () => {
  const notEqual: Inline = { type: 'smart_punctuation', kind: 'not_equal', glyph: '≠', source: '!=' }

  it('has the report, not the text that reads back beside it', () => {
    const quote = (...children: Block[]): DocumentNode => documentOf({ type: 'block_quote', children })
    expect(write(quote(paragraph(long()), paragraph(notEqual, arrow))))
      .toEqual([`> ${ARROW}\n>\n> !===>\n`, [node('1/children/0'), node('1/children/1')]])
    expect(write(documentOf(paragraph(wrapped('strong', notEqual, arrow), long()))))
      .toEqual([`*!===>*${ARROW}\n`, [node('0/children/0'), node('0/children/1')]])
  })

  it('is kept by escapes of the text in front of it', () => {
    const line = [comment, wrapped('superscript', softBreak, text('!=='), arrow)]
    expect(write(documentOf(paragraph(...line)))).toEqual(['%% x{^\n\\!\\=\\===>^}\n', [node('0'), node('1')]])
  })
})

describe('a text behind a line comment', () => {
  const atEnd = (...behind: Inline[]): string => write(documentOf(paragraph(comment, ...behind)))[0]

  it('takes its escapes where another node than a soft break ends the line', () => {
    expect(atEnd({ type: 'hard_break' }, long())).toBe(`%% x\\\n${ARROW}\n`)
    expect(atEnd({ type: 'code', value: 'a\nb' }, long())).toBe(`%% x\`a\nb\`${ARROW}\n`)
    expect(atEnd({ type: 'ruby', pairs: [{ type: 'ruby_pair', base: [softBreak, text('x')], annotation: [text('x')] }] }, long()))
      .toContain(ARROW)
  })

  it('takes them behind a line feed in the text itself', () => {
    expect(atEnd(text('x\n<===>'))).toBe(`%% xx\n${ARROW}\n`)
  })

  it('takes them where the mark of a code span takes the mark of a later comment', () => {
    const code = (value: string): Inline => ({ type: 'code', value })
    expect(atEnd(code('a\nb'), comment, text('x'), code('c'), long())).toBe(`%% x\`a\nb\` %% xx\`c\`${ARROW}\n`)
  })

  it('takes them behind a blank at the end of a line, in a wrapper that loses its mark', () => {
    expect(write(documentOf(paragraph(arrow, text(' '), wrapped('emphasis', softBreak, long(), comment)))))
      .toEqual([`==> {/\n${ARROW} %% x/}\n`, [node('2'), field('2/children/2')]])
  })
})

it('writes many such paragraphs in linear work', () => {
  const work = (count: number): number => {
    const lines = Array.from({ length: count }, () => paragraph(wrapped('superscript', long(), comment), wrapped('strong', arrow)))
    const { output, stats } = writeTreeWithStats(documentOf({ type: 'block_quote', children: lines }), undefined)
    expect(output.source).not.toContain('\\<\\===>')
    return stats.parses
  }
  expect(work(30)).toBeLessThan(2.5 * work(15))
})
