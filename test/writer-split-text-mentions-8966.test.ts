// markup-carve/carve#8966, C2-W-117: behind a blank line in a text, each lost mention has a report and no other node has one.
import { describe, expect, it } from 'vitest'
import { writeWithDiagnostics } from '../src/index.ts'
import type { DocumentNode, Inline } from '../src/ast.ts'

const text = (value: string): Inline => ({ type: 'text', value })
const mention = (target = 'bob', classes?: string[]): Inline =>
  ({ type: 'mention', kind: 'user', target, ...(classes === undefined ? {} : { attrs: { classes } }) })
const strong = (...children: Inline[]): Inline => ({ type: 'strong', children })
const soft: Inline = { type: 'soft_break' }
const hard: Inline = { type: 'hard_break' }

/** The source of a paragraph with `children`, and the paths of its reports below the paragraph. */
function written(...children: Inline[]): [source: string, paths: string[]] {
  const document: DocumentNode = { type: 'document', astVersion: '3.0', children: [{ type: 'paragraph', children }] }
  const { source, diagnostics } = writeWithDiagnostics(document)
  return [source, diagnostics.map(({ path = '' }) => path.replace('/children/0/children/', ''))]
}

describe('the trees of the ticket', () => {
  it('names the mention behind a split mark and a split text', () => {
    expect(written(strong(text('a\n\nb')), text(' '), mention(), text(' c\n\nd'), mention()))
      .toEqual(['*a\n\nb* @bob c\n\nd@bob\n', ['0', '0/children/0/value', '3/value', '4']])
  })

  it('names the last mention where the first one changes its target', () => {
    expect(written(mention(), text('a\n\nb'), mention())).toEqual(['@boba\n\nb@bob\n', ['0/target', '1/value', '2']])
  })

  it('names the text that makes a blank line with a break, and the lost mention', () => {
    expect(written(text('a'), soft, text('\nb'), mention(), text(' '), mention()))
      .toEqual(['a\n\nb@bob @bob\n', ['2/value', '3']])
  })

  it('names the lost mention with a class, not the equal one behind it', () => {
    expect(written(text('a\n\nb'), mention('bob', ['x']), text(' '), mention()))
      .toEqual(['a\n\nb@bob @bob\n', ['0/value', '1', '1/attrs']])
  })
})

describe('a blank line of a break and a text', () => {
  it.each<[name: string, children: Inline[], source: string, paths: string[]]>([
    ['a line feed in front of the break', [text('a\n'), soft, text('b'), mention()], 'a\n\nb@bob\n', ['0/value', '3']],
    ['line feeds on both sides', [text('a\n'), soft, text('\nb'), mention()], 'a\n\n\nb@bob\n', ['0/value', '2/value', '3']],
    ['a line feed behind a hard break', [text('a'), hard, text('\nb'), mention()], 'a\\\n\nb@bob\n', ['2/value', '3']],
    ['a line feed alone', [text('a'), soft, text('\n'), mention()], 'a\n\n@bob\n', ['2/value']],
    ['a mention that reads back', [text('a\n'), soft, mention()], 'a\n\n@bob\n', ['0/value']],
    ['a mention in front of it', [mention(), soft, text('\nb')], '@bob\n\nb\n', ['2/value']],
    ['a break behind it that reads back', [text('a'), soft, text('\nb a'), soft, text('b '), mention()],
      'a\n\nb a\nb @bob\n', ['2/value']],
    ['an empty text between two breaks', [text('a'), soft, text(''), soft, text('b'), mention()],
      'a\n\nb@bob\n', ['2', '3', '5']],
    ['a break in a mark', [strong(text('a\n'), soft, text('b')), text('b'), mention()],
      '{*a\n\nb*}b@bob\n', ['0', '0/children/0/value', '2']],
  ])('%s', (_name, children, source, paths) => {
    expect(written(...children)).toEqual([source, paths])
  })

  it('keeps the report of a break in front of the paragraph', () => {
    expect(written(soft, text('\nb'), mention())).toEqual(['\n\nb@bob\n', ['0', '1/value', '2']])
  })
})

describe('a node behind the blank line', () => {
  it('names the target that takes in the letters behind it', () => {
    expect(written(text('a\n'), soft, text('b '), mention(), text('b c'))).toEqual(['a\n\nb @bobb c\n', ['0/value', '3/target', '4/value']])
  })

  it('keeps the report of a text whose letters another node takes', () => {
    expect(written(mention('amy'), text('a'), soft, text('b\n\nc'))[1]).toContain('1/value')
  })

  it('keeps the report of a blank text at the start, not taking the blank in the mark behind it for it', () => {
    expect(written(text(' '), { type: 'emphasis', children: [text(' d')] }, text('a\n'), soft, text('b')))
      .toEqual([' {/ d/}a\n\nb\n', ['0/value', '2/value']])
  })

  it('places texts and mentions behind characters of several bytes', () => {
    expect(written(text('ä😀\n\nb'), mention('bob', ['x']), text(' é '), mention()))
      .toEqual(['ä😀\n\nb@bob é @bob\n', ['0/value', '1', '1/attrs']])
  })
})
