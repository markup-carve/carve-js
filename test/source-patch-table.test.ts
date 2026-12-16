import { expect, it } from 'vitest'
import { nodeAt } from '../src/write.ts'
import { applySourcePatch, createSourcePatch, parse, parseWithLayout } from '../src/index.ts'

function patch(source: string, desired: string): string {
  const result = createSourcePatch({ source, ...parseWithLayout(source) }, parse(desired))
  if (result.status !== 'ready') throw new Error(JSON.stringify(result.diagnostics))
  return applySourcePatch(source, result.patch)
}

it.each([
  '|a|b|\n|c|d|\n|e|f|\n',
  '| a | b |\n| c | d |\n| e | f |\n',
  '|= A |= B |\n|c| d  |\n| e |f|',
  '\uFEFF|α|β|\r\n|c|d|\r\n|e|f|\r\n',
  '> |a|b|\n> |c|d|\n> |e|f|\n',
  '- |a|b|\n  |c|d|\n  |e|f|\n',
])('CC-3158 keeps untouched table bytes in %j', (source) => {
  const desired = source.replace('f', 'z')
  expect(patch(source, desired)).toBe(desired)
})

it('preserves repeated rows between disjoint edits', () => {
  const source = '|a|b|\n|c|d|\n|c|d|\n|e|f|\n'
  const desired = source.replace('a', 'longer').replace('f', 'é')
  expect(patch(source, desired)).toBe(desired)
})

it.each(['*new*', '', 'x\\|y'])('expands only the changed row for %j', (value) => {
  const source = '|a|b|\n|c|d|\n|e|f|\n'
  const desired = source.replace('d', value)
  const applied = patch(source, desired)
  expect(applied.split('\n')[0]).toBe('|a|b|')
  expect(applied.split('\n')[2]).toBe('|e|f|')
})

it('uses the layout range of a continued row', () => {
  const source = '|a|b|\n|c|d|\n+ more | words |\n|e|f|\n'
  const applied = patch(source, source.replace('d', 'z'))
  expect(applied.startsWith('|a|b|\n')).toBe(true)
  expect(applied.endsWith('|e|f|\n')).toBe(true)
})

it('preserves the row above a new span mark', () => {
  const source = '|a|b|\n|c|d|\n|e|f|\n'
  expect(patch(source, source.replace('d', '^')).startsWith('|a|b|\n')).toBe(true)
})

it('retains a verified cell edit while expanding a different table', () => {
  const source = '|a|b|\n|c|d|\n\n|e|f|\n|g|h|\n'
  const desired = source.replace('d', 'z').replace('|e|f|', '{.new}\n|e|x|')
  expect(patch(source, desired).startsWith('|a|b|\n|c|z|\n')).toBe(true)
})

it('ignores host IDs when preserving authored escapes', () => {
  const source = '|a\\!|b|\n|c|d|\n|e|f|\n'
  const original = parseWithLayout(source)
  const target = parse(source.replace('f', 'z'))
  for (const tree of [original.tree, target]) {
    const text = nodeAt(tree, '/children/0/children/0/children/0/children/0/children/0/children/0')
    if (text?.type !== 'text') throw new Error('expected text')
    text.id = 'first'
  }
  const result = createSourcePatch({ source, ...original }, target)
  if (result.status !== 'ready') throw new Error('expected patch')
  expect(applySourcePatch(source, result.patch)).toBe(source.replace('f', 'z'))
})

it('keeps both neighbors when deleting the only cell text', () => {
  const source = '|a|\n|b|\n|c|\n'
  expect(patch(source, source.replace('b', ''))).toBe('|a|\n| |\n|c|\n')
})

it.each(['\n%% note', ' %% note', '\n%% first\n%% second'])('keeps enclosed comments %j', (comment) => {
  const source = `|a|\n|d|${comment}\n+ more |\n|e|\n`
  expect(patch(source, source.replace('d', 'z'))).toBe(`|a|\n| z more |${comment}\n|e|\n`)
})

it('keeps the authored comment once when the writer continues the final row', () => {
  const source = '|α|\r\n|d|  %% hé\r\n+ more |\r\n'
  expect(patch(source, source.replace('d', '*z*'))).toBe('|α|\r\n| *z* more |  %% hé\r\n+ |\r\n')
})

it.each(['', ' %% changed'])('honors target comment edits %j without padding neighbors', (comment) => {
  const source = '|a|\n|d| %% note\n+ more |\n|e|\n'
  const desired = source.replace('d| %% note', `z|${comment}`)
  const applied = patch(source, desired)
  expect(applied.startsWith('|a|\n')).toBe(true)
  expect(applied.endsWith('|e|\n')).toBe(true)
  expect(applied.includes('changed')).toBe(Boolean(comment))
  expect(applied).not.toContain('note')
})

it.each([[0xff], [0xe2, 0x82], [0xf0, 0x90, 0x80]])('copies malformed comment bytes outside edits (%i)', (...invalid) => {
  const bytes = (text: string) => Uint8Array.from([...new TextEncoder().encode(text), ...invalid])
  const source = Uint8Array.from([...bytes('|a|\n|d| %% '), ...new TextEncoder().encode('\n+ more |\n|e|\n')])
  const target = source.slice()
  target[5] = 122
  const result = createSourcePatch({ source, ...parseWithLayout(source) }, parse(target))
  if (result.status !== 'ready') throw new Error('expected patch')
  expect(applySourcePatch(source, result.patch)).toEqual(
    Uint8Array.from([...bytes('|a|\n| z more | %% '), ...new TextEncoder().encode('\n|e|\n')]))
})

it('leaves a following comment outside the row when deleting an enclosed comment', () => {
  const source = '|a|\n|d| %% first\n+ more |\n%% second\n|e|\n'
  expect(patch(source, source.replace('d| %% first', 'z|'))).toBe('|a|\n| z more |\n%% second\n|e|\n')
})
