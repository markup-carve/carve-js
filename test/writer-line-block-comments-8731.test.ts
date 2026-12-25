// C2-W-059, C2-W-124: a line comment in a line of a line block is left out, and only it is reported (carve#8731).
import { expect, it } from 'vitest'
import type { Block, Inline } from '../src/ast.ts'
import { format, writeWithDiagnostics } from '../src/index.ts'

const text = (value: string): Inline => ({ type: 'text', value })
const comment = (value: string): Inline => ({ type: 'comment', form: 'line', value })
const code: Inline = { type: 'code', value: 'b' }
const hard: Inline = { type: 'hard_break' }
const space: Inline = { type: 'non_breaking_space' }
const strong = (...children: Inline[]): Inline => ({ type: 'strong', children })
const emphasis = (...children: Inline[]): Inline => ({ type: 'emphasis', children })
const smallCaps = (...children: Inline[]): Inline => ({ type: 'small_caps', children })
const link = (...children: Inline[]): Inline => ({ type: 'link', href: '/u', children })
const span = (...children: Inline[]): Inline => ({ type: 'span', attrs: { classes: ['k'] }, children })

type Host = 'document' | 'quote' | 'item' | 'div'

function hosted(host: Host, block: Block): Block {
  if (host === 'quote') return { type: 'block_quote', children: [block] }
  if (host === 'div') return { type: 'div', children: [block] }
  if (host === 'document') return block
  return { type: 'list', marker: { kind: 'bullet', char: '-' }, spacing: 'tight', children: [{ type: 'list_item', children: [block] }] }
}

/** The losses are the paths below the line, with the first letter of the code. */
const LINES: readonly [name: string, host: Host, line: Inline[], source: string, losses: string[]][] = [
  ['a comment before a strong that its backslash escaped', 'document', [comment('x\\'), strong(text('a'))],
    '::: |\n*a*\n:::\n', ['s 0']],
  ['a comment at the end of a strong', 'document', [text('a '), strong(text('b'), comment('x'))],
    '::: |\na *b*\n:::\n', ['s 1/children/1']],
  ['a comment before a text', 'document', [comment('x'), text('a')],
    '::: |\na\n:::\n', ['s 0']],
  ['a comment between two texts', 'document', [text('a'), comment('x'), text('b')],
    '::: |\nab\n:::\n', ['s 1']],
  ['several comments beside a code span', 'document', [comment('x'), comment('y'), text('a'), comment('x'), code],
    '::: |\na`b`\n:::\n', ['s 0', 's 1', 's 3']],
  ['comments in an emphasis and a link text', 'document', [emphasis(text('a'), comment('x')), text(' '), link(comment('x'), text('b'))],
    '::: |\n/a/ [b](/u)\n:::\n', ['s 0/children/1', 's 2/children/0']],
  ['a comment in a span and one behind it', 'document', [span(comment('x\\'), text('a')), comment('x')],
    '::: |\n[a]{.k}\n:::\n', ['s 0/children/0', 's 1']],
  ['a comment behind an escaped text', 'document', [text('*a*'), comment('x\\'), code],
    '::: |\n\\*a*`b`\n:::\n', ['s 1']],
  ['a comment between two blanks', 'document', [text('a '), comment('x'), text(' b')],
    '::: |\na  b\n:::\n', ['s 1']],
  ['a comment alone', 'document', [comment('x')],
    '::: |\n\n:::\n', ['s 0']],
  ['a comment alone in a strong', 'document', [strong(comment('x')), text('a')],
    '::: |\na\n:::\n', ['s 0', 's 0/children/0']],
  ['a comment behind a blank', 'document', [text('a '), comment('x')],
    '::: |\na\n:::\n', ['s 1']],
  ['a comment behind an empty text', 'document', [text(''), comment('x')],
    '::: |\n\n:::\n', ['s 1']],
  ['a comment at the end of a line in a block quote', 'quote', [text('a'), comment('x')],
    '> ::: |\n> a\n%% x\n> :::\n', []],
  ['comments before, in and behind a strong in a block quote', 'quote', [comment('x\\'), strong(text('a'), comment('x')), comment('y')],
    '> ::: |\n> *a*\n%% y\n> :::\n', ['s 0', 's 1/children/1']],
  ['a comment at the end of a line in a list item', 'item', [text('a'), comment('x')],
    '- ::: |\n  a\n%% x\n  :::\n', []],
  ['comments before, in and behind a strong in a list item', 'item', [comment('x\\'), strong(text('a'), comment('x')), comment('y')],
    '- ::: |\n  *a*\n%% y\n  :::\n', ['s 0', 's 1/children/1']],
  ['a comment at the end of a line in a div', 'div', [text('a'), comment('x')],
    '::::\n::: |\na\n:::\n::::\n', ['s 1']],
  ['comments before, in and behind a strong in a div', 'div', [comment('x\\'), strong(text('a'), comment('x')), comment('y')],
    '::::\n::: |\n*a*\n:::\n::::\n', ['s 0', 's 1/children/1', 's 2']],
  ['a comment alone in a block quote', 'quote', [comment('x')],
    '> ::: |\n>\n> :::\n', ['s 0']],
  ['two comments with a blank between them', 'quote', [text('a'), comment('x'), text(' '), comment('y')],
    '> ::: |\n> a\n%% x\n%% y\n> :::\n', []],
  ['a comment at the end of small caps', 'quote', [smallCaps(text('a '), comment('x'))],
    '> ::: |\n> a\n%% x\n> :::\n', ['s 0', 'f 0/children/0/value']],
  ['a blank before an emptied strong', 'quote', [text('a '), strong(comment('x')), comment('y')],
    '> ::: |\n> a\n%% y\n> :::\n', ['f 0/value', 's 1', 's 1/children/0']],
  ['a hard break before small caps', 'quote', [hard, smallCaps(comment('x'))],
    '> ::: |\n> \\\n%% x\n> :::\n', ['s 1']],
  ['a hard break before an emptied strong and a blank', 'quote', [text('a'), hard, strong(comment('x')), text(' '), comment('y')],
    '> ::: |\n> a\\\n%% y\n> :::\n', ['s 2', 's 2/children/0', 'f 3/value']],
  ['a hard break before a blank', 'quote', [text('a'), hard, text(' '), comment('y')],
    '> ::: |\n> a\\\n%% y\n> :::\n', ['f 2/value']],
  ['a comment in nested small caps behind a blank', 'quote', [text('a '), smallCaps(smallCaps(comment('x')))],
    '> ::: |\n> a\n%% x\n> :::\n', ['f 0/value', 's 1', 's 1/children/0']],
  ['a comment before an empty strong', 'quote', [text('a'), comment('x'), strong()],
    '> ::: |\n> a\n%% x\n> :::\n', ['s 2']],
  ['a comment before an emphasis of an empty text', 'quote', [text('a'), comment('x'), emphasis(text(''))],
    '> ::: |\n> a\n%% x\n> :::\n', ['s 2']],
  ['a comment before small caps that hold another one', 'quote', [text('a'), comment('x'), smallCaps(comment('y'))],
    '> ::: |\n> a\n%% x\n%% y\n> :::\n', ['s 2']],
  ['a blank and an emptied node in small caps', 'quote', [smallCaps(text('a '), smallCaps(comment('x')))],
    '> ::: |\n> a\n%% x\n> :::\n', ['s 0', 'f 0/children/0/value', 's 0/children/1']],
  ['a blank text before a comment in small caps', 'quote', [smallCaps(text('b'), text(' '), comment('x'))],
    '> ::: |\n> b\n%% x\n> :::\n', ['s 0', 'f 0/children/1/value']],
  ['a comment before small caps that hold a blank', 'quote', [text('a'), comment('x'), smallCaps(text(' ')), comment('y')],
    '> ::: |\n> a\n%% x\n%% y\n> :::\n', ['s 2']],
  ['a comment before small caps that hold an empty text with a language', 'quote', [text('a'), comment('x'), smallCaps({ ...text(''), lang: 'fr' })],
    '> ::: |\n> a\n%% x\n> :::\n', ['s 2', 'f 2/children/0/lang']],
  ['a no-break space before a comment in small caps', 'quote', [text('a'), smallCaps(space, comment('x'))],
    '> ::: |\n> a\u00a0\n%% x\n> :::\n', ['s 1', 's 1/children/0']],
  ['a blank before small caps with an empty strong and a comment', 'quote', [text('a '), smallCaps(strong(), comment('x'))],
    '> ::: |\n> a\n%% x\n> :::\n', ['f 0/value', 's 1', 's 1/children/0']],
  ['a blank with a language before a comment in small caps', 'quote', [smallCaps({ ...text('a '), lang: 'fr' }, comment('x'))],
    '> ::: |\n> a\n%% x\n> :::\n', ['s 0', 'f 0/children/0/lang', 'f 0/children/0/value']],
  ['an empty text with a language beside a comment', 'quote', [{ ...text(''), lang: 'fr' }, comment('x')],
    '> ::: |\n>\n> :::\n', ['f 0/lang', 's 1']],
]

it.each(LINES)('leaves out %s (%s)', (_name, host, children, source, losses) => {
  const block = hosted(host, { type: 'line_block', children: [{ type: 'line', children }] })
  const line = `${'/children/0'.repeat({ document: 2, quote: 3, div: 3, item: 4 }[host])}/children/`
  const written = writeWithDiagnostics({ type: 'document', astVersion: '3.0', children: [block] })
  expect([written.source, written.diagnostics.map(({ code: name, path }) => `${name[0]} ${path?.replace(line, '')}`)]).toEqual([source, losses])
  expect(format(source)).toBe(source)
})

it('leaves out a comment in the fallback of a source that does not read back', () => {
  const line: Inline[] = [text('p'), comment('x'), text('q')]
  const written = writeWithDiagnostics({
    type: 'document', astVersion: '3.0', extensions: [{ name: 'carve.div', version: '1', required: false, slots: [] }],
    children: [{ type: 'block_extension', name: 'carve.div', version: '1', children: [],
      source: { form: 'div', name: 'div', body: 'x  \n' },
      fallback: [{ type: 'line_block', children: [{ type: 'line', children: line }] }] }],
  })
  expect(written.source).toBe('::: |\npq\n:::\n')
  expect(written.diagnostics.map(({ path }) => path)).toEqual(['/children/0', '/children/0/fallback/0/children/0/children/1'])
})

it.each([[[], ''], [[comment('y')], '%% y\n']])('keeps a comment before a refused inline source whose fallback is %j', (fallback, late) => {
  const refused: Inline = { type: 'inline_extension', name: 'carve.wiki', version: '1', children: [], source: { form: 'inline', name: 'wiki', body: 'b' }, fallback }
  const written = writeWithDiagnostics({
    type: 'document', astVersion: '3.0', extensions: [{ name: 'carve.wiki', version: '1', required: false, slots: [] }],
    children: [hosted('quote', { type: 'line_block', children: [{ type: 'line', children: [text('a'), comment('x'), refused] }] })],
  })
  expect(written.source).toBe(`> ::: |\n> a\n%% x\n${late}> :::\n`)
  expect(written.diagnostics.map(({ path }) => path)).toEqual(['/children/0/children/0/children/0/children/2'])
})
