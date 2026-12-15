import { expect, it } from 'vitest'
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
