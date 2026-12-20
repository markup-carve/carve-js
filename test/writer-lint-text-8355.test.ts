import { describe, expect, it } from 'vitest'
import { parseWithLayout } from '../src/api.ts'
import { format, lint, parse, render, write } from '../src/index.ts'
import { writeTreeWithStats } from '../src/write.ts'
import { documentOf } from './support/tree.ts'

describe('C2-W-146 escapes reported text starts (carve#8355)', () => {
  it.each([
    ['\\<u\\>', '\\<u>'],
    ['\\*2024', '\\*2024'],
    ['\\~\\{v\\}', '\\~{v}'],
    ['\\{v\\}\\%%', '\\{v}%%'],
    ['- \\|..\\%%', '- \\|..%%'],
    ['> - 🚀 <i> and </i>', '> - 🚀 \\<i> and \\</i>'],
    ['= <name>', '= \\<name>'],
    ['x\n| abc', 'x\n\\| abc'],
    ['~~~js\nx\n~~~', '\\~~~js\nx\n~~~'],
    [':::"T"', '\\:::"T"'],
    [':::[x]', '\\:::[x]'],
    ['Use /unfinished phrase', 'Use \\/unfinished phrase'],
    ['*one *two', '*one \\*two'],
    ['_word_ <b> ~{v}', '\\_word_ \\<b> \\~{v}'],
    ['%% carve-lint-disable-next-line bare-html-tag\n<u>', '%% carve-lint-disable-next-line bare-html-tag\n\\<u>'],
  ])('writes %j with no warning and reads it back', (input, expected) => {
    const source = expected + '\n'
    expect(format(input)).toBe(source)
    expect(write(parse(input))).toBe(source)
    expect(format(source)).toBe(source)
    expect(render(source)).toBe(render(input))
    expect(lint(source).filter(entry => entry.severity === 'warning')).toEqual([])
  })

  it.each([
    '*a * b*{.c}', '/a / b/{.c}', '*word* and /italic/', '2 * 3 and 4 / 2', 'Use /tmp',
    'a | b', '|', 'x < y > z', 'See <https://example.org>', '`<i>`', '[x](/url "<u>")',
    '%% <i>', '::: |\n<u>\n:::', 'x ~~~x',
  ])('keeps syntax, opaque content and ordinary prose in %j', input => {
    expect(format(input)).toBe(input + '\n')
  })

  it('finds text across adjacent leaves, even after multibyte content and an earlier escape', () => {
    const tree = documentOf({ type: 'paragraph', children: [
      { type: 'text', value: 'é <i> ' }, { type: 'text', value: '' },
      { type: 'text', value: '~' }, { type: 'text', value: '{v} <b>' },
    ] })
    for (const path of ['plan', 'repair'] as const) {
      expect(writeTreeWithStats(tree, undefined, path).output.source).toBe('é \\<i> \\~{v} \\<b>\n')
    }
  })

  it('checks long tag sequences without consuming a repair round per tag', () => {
    const tags = '<i>'.repeat(100)
    expect(format(tags)).toBe('\\<i>'.repeat(100) + '\n')
    expect(lint(tags).filter(entry => entry.code === 'bare-html-tag')).toHaveLength(1)
  })

  it('rolls back the round if escaping the brace would form a tag', () => {
    const input = '{#z} text\n'
    expect(render('\\{#z} text')).not.toBe(render(input))
    expect(format(input)).toBe(input)
  })

  it('aligns the cells using the escaped width', () => {
    const aligned = '| \\<i> |\n| abc  |\n'
    expect(format('| <i> |\n| abc |', { alignTables: true })).toBe(aligned)
    expect(format(aligned, { alignTables: true })).toBe(aligned)
  })
})

// These are planned as text, but C2-W-146 now requires a lint readback before the writer can accept them.
describe('C2-W-146 pipe lines', () => {
  it.each([
    ['C2-B-166: a pipe line without a closing pipe is text', 'a\n| b\n'],
    ['C2-B-167: a quote behind the last brace of a pipe line decides no row attribute', 'a\n| a |{*=}\'\n'],
    ['C2-B-167: a quote behind a row attribute after one space', 'a\n| a | {=\'\n'],
    ['C2-B-167: a quote glued behind a row attribute', '| a |{.c}\'\n'],
  ])('%s', (_, source) => {
    const { tree, layout } = parseWithLayout(source, { extensions: [] })
    const result = writeTreeWithStats(tree, { layout }, 'plan', false)
    expect(result.output.source).toBe(source.replace('|', '\\|'))
    expect(result.stats.repaired).toBe(1)
    expect(result.stats.parses).toBeGreaterThan(0)
    expect(writeTreeWithStats(tree, { layout }, 'both', false).stats.differences).toEqual([])
  })
})

// Pin the ruled bytes while the engine's spec snapshot still expects bare marks.
it.each([
  ['CC-1662', 'é- [a]: /u\n:  >=\n](u)# ^}:x *é=}---2) \\---$\nb\n', 'é- [a]: \\/u\n:  >=\n](u)# ^}:x *é=}---2) \\---$\nb\n'],
  ['CC-2745', '{*a *"x"*}\n~s~\n[r]: /i.png\n', '{*a *"x"*}\n\\~s~\n[r]: \\/i.png\n'],
  ['CC-3313', '- \\[a]: /u\n  \\::::\n  [^1]: x\n  v\n', '- [a]: \\/u\n  \\::::\n  [^1]: x\n  v\n'],
  ['CC-3502', 'x\n\\:::\n\\{.c\n', 'x\n\\:::\n\\{.c\n'],
])('C2-W-146 corrects the text escape in %s', (_, input, expected) => {
  expect(format(input)).toBe(expected)
  expect(format(expected)).toBe(expected)
  expect(render(expected)).toBe(render(input))
})
