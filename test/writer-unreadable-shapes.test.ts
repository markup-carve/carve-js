// C2-W-010, C2-W-088: a group that lost something is written again in other forms, and the whole tree by the repair path.
// Neither can help a shape that no source gives, and a form that changes nothing takes the result of the one before it.
import { expect, it } from 'vitest'
import type { DocumentNode, Node } from '../src/ast.ts'
import { parse } from '../src/index.ts'
import { type WriterStats, writeTreeWithStats } from '../src/write.ts'
import { memoMode, type ModeMemo } from '../src/write-mode-memo.ts'
import { createWriter } from '../src/write-state.ts'
import { ATTRIBUTE_SHIELDS } from '../src/write-switches.ts'
import { holdsUnreadable } from '../src/write-unreadable.ts'

const text = (value: string): Node => ({ type: 'text', value })
const paragraph = (...children: Node[]): Node => ({ type: 'paragraph', children }) as Node
const line = (...children: Node[]): Node =>
  ({ type: 'line_block', children: [{ type: 'line', children }] }) as Node
const tree = (...children: Node[]): DocumentNode => ({ type: 'document', astVersion: '3.0', children }) as DocumentNode
const soft: Node = { type: 'soft_break' }
const hard: Node = { type: 'hard_break' }
const code = (value: string): Node => ({ type: 'code', value })
const comment: Node = { type: 'comment', form: 'line', value: ' c' }
const definitions = (...children: Node[]): Node => ({ type: 'definition_list', children }) as Node
const description = (...children: Node[]): Node => ({ type: 'definition_description', children }) as Node

const UNREADABLE: [string, Node][] = [
  ['a soft break at the start', paragraph(soft, text('a'))],
  ['a soft break at the end', paragraph(text('a'), soft)],
  ['two soft breaks', paragraph(text('a'), soft, soft, text('b'))],
  ['a blank at the start', paragraph(text(' a'))],
  ['a line comment at the start', paragraph(comment, soft, text('a'))],
  ['a text behind a line comment', paragraph(text('a'), comment, text('b'))],
  ['two bare code spans', paragraph(code('a'), code('b'))],
  ['a blank line in a code span', paragraph(text('a'), code('x\n\ny'))],
  ['a soft break in a line', line(text('a'), soft, text('b'))],
  ['a hard break within a line', line(text('a'), hard, text('b'))],
  ['a description without a term', definitions(description(paragraph(text('a'))))],
]

it.each(UNREADABLE)('C2-W-088: %s is a shape that no source gives, and it is lost', (_, block) => {
  expect(holdsUnreadable([block])).toBe(true)
  expect(writeTreeWithStats(tree(block), undefined).output.diagnostics).not.toEqual([])
})

it.each([
  'a\nb\n', 'a %% c\nb\n', '`a`{.c}`b`\n', '%% c\n\na\n', '- %% c\n  a\n', '\\\na\n', '{%  c  %}\na\n', '> a\n> %% c\n>\n> b\n',
  '::: |\n  a\\\nb\n:::\n', ':: t\n: d\n', '| a %% c |\n+ b |\n', '{table}\n```csv\na\n b\n```\n', '{.hardbreaks}\n:::\na %% c\nb\n:::\n',
])('C2-W-088: no such shape is seen in the tree of %j', (source) => {
  expect(holdsUnreadable(parse(source).children)).toBe(false)
})

it('C2-W-088: a shape that no source gives does not try the other forms', () => {
  // The quoted bracket, the bare caret and the note give every form something to change; trying them took 45 parses.
  const span = { type: 'span', attrs: { keyValues: [['k', 'v']] }, children: [text('^{t="^["}^[a]')] } as Node
  const { output, stats } = writeTreeWithStats(tree(paragraph(soft, span, text('{k=\\"{a_b_'))), undefined)
  // The texts keep the escapes that they take without the break, so they read back (C2-W-002).
  expect(output.source).toBe('[\\^{t=\\"^\\[\\"}^\\[a\\]]{k=v}{k=\\\\\\"{a_b_\n')
  expect(parse(output.source).children).toMatchObject([{ children: [span, text('{k=\\"{a_b_')] }])
  expect(output.diagnostics.map(({ path }) => path)).toEqual(['/children/0/children/0'])
  expect(stats.parses).toBeLessThan(10)
})

// A lost ruby or small caps is read as its content and a CR at a line end is dropped, which can take the shape away.
const caps = { type: 'small_caps', children: [soft, text('b')] } as Node
const ruby = { type: 'ruby', pairs: [{ type: 'ruby_pair', base: [soft, text('b')], annotation: [text('x')] }] } as Node
const caret = (link: object): Node => ({ type: 'link', ...link, children: [text('^')] }) as Node

it.each([
  ['small caps', caps, 'a %% c\nb\n'],
  ['a ruby', ruby, 'a %% c\nb(x)\n'],
  ['a CR', text('\r'), 'a %% c\r\n'],
])('C2-A-175: a group beside %s that is lost is still written so that the rest reads back', (_, lost, lead) => {
  const marks = [soft, text('^[[{k="]"}]'), caret({ href: '' }), caret({ key: '^', namespace: 'link', refForm: 'collapsed' })]
  const { output } = writeTreeWithStats(tree(paragraph(text('a'), comment, lost, ...marks)), undefined)
  expect(output.source.replace('%%  c', '%% c')).toBe(`${lead}^[\\[{k="]"}\\][\\^]()[^][]\n`)
})

it('C2-W-151: a blank that the writer leaves out hides no line end', () => {
  const line = { type: 'line', children: [text('a'), { type: 'hard_break' }, text(' ')] }
  const stanza = { type: 'line_block', children: [line, { type: 'line', children: [text('b')] }] } as Node
  for (const block of [paragraph(text('a'), comment, text(' '), soft, text('b')), stanza]) {
    expect(holdsUnreadable([block])).toBe(false)
    expect(writeTreeWithStats(tree(block), undefined).output.diagnostics).toEqual([])
  }
})

it('C2-W-010: a mode that differs only in switches the last write did not need takes its result', () => {
  const w = createWriter(null, false)
  const stats: WriterStats = { planned: 0, repaired: 0, differences: [], reasons: new Map(), samples: new Map(), parses: 0, work: [] }
  const memo: ModeMemo = []
  let writes = 0
  const write = (): string[] => {
    w.lines = []
    memoMode(w, { path: 'plan', check: true, stats }, memo, () => {
      writes++
      stats.repaired++
      w.switches.note(ATTRIBUTE_SHIELDS)
      w.lines = [w.switches.attributeShields ? 'shielded' : 'plain']
    })
    return w.lines
  }
  expect(write()).toEqual(['plain'])
  w.switches.noteShields = false
  expect(write()).toEqual(['plain'])
  expect([writes, stats.repaired]).toEqual([1, 2])
  w.switches.attributeShields = true
  expect(write()).toEqual(['shielded'])
  expect(writes).toBe(2)
})
