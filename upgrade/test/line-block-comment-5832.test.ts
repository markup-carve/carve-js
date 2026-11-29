import { describe, expect, it } from 'vitest'
import { parse } from '../../src/index.ts'
import { parse01 } from '../src/engines.ts'
import { upgrade } from '../src/index.ts'

function comments(root: unknown): string[] {
  const found: string[] = []
  const pending: unknown[] = [root]
  while (pending.length > 0) {
    const value = pending.pop()
    if (typeof value !== 'object' || value === null) continue
    if (Array.isArray(value)) for (const item of value as unknown[]) pending.push(item)
    else {
      const node = value as Record<string, unknown>
      if (node['type'] === 'comment') found.push(String(node['content'] ?? node['value']))
      pending.push(...Object.values(node))
    }
  }
  return found
}

// The 0.1 line block behavior is pinned by test/inline-comment-line-start.test.ts on origin/0.1.
describe('U-052 preserves line block comment whitespace', () => {
  it('removes the separator spaces the 0.1 scanner consumed', () => {
    const source = '::: |\nverse %% c\n:::\n'
    const result = upgrade(source)
    expect(result.output).toBe('::: |\nverse{% c %}\n:::\n')
    expect(result.check).toBe('pass')
  })

  it('keeps the old comment value behind its single separator space', () => {
    const source = '::: |\na\n%%  z \t\nb\n:::\n'
    const result = upgrade(source)
    expect(result.output).toBe('::: |\na\n{%  z %}\nb\n:::\n')
    expect(result.check).toBe('pass')
    expect(JSON.stringify(parse01(source))).toContain('"content":" z"')
    expect(JSON.stringify(parse(result.output))).toContain('"value":" z"')
  })

  it('keeps structural quote whitespace before a comment-only line', () => {
    for (const source of [
      '> ::: |\n> %% c\n> :::\n',
      '  > ::: |\n  > %% c\n  > :::\n',
      '- > ::: |\n  > %% c\n  > :::\n',
    ]) {
      const result = upgrade(source)
      expect(result.output).toContain('> {% c %}')
      expect(result.check).toBe('pass')
    }
  })

  it('preserves 500 trailing comments across hosts and content', () => {
    const hosts: [string, string, string][] = [
      ['::: |\n', '', '\n:::\n'],
      ['> ::: |\n', '> ', '\n> :::\n'],
      ['- ::: |\n', '  ', '\n  :::\n'],
      ['::: aside\n::: |\n', '', '\n:::\n:::\n'],
      ['> > ::: |\n', '> > ', '\n> > :::\n'],
    ]
    const words = ['a', 'verse', 'a/b', 'two words', 'x1', 'v:1', 'left-right', 'αβ', 'a_b', 'i7']
    const values = ['c', ' z', 'two words', 'x%y', 'q1', 'αβ', 'a-b', '_u', 'note: x', '123']
    let count = 0
    for (const [head, prefix, tail] of hosts) {
      for (const word of words) {
        for (const value of values) {
          const source = `${head}${prefix}${word} %% ${value}${tail}`
          const result = upgrade(source)
          expect(result.check, source).toBe('pass')
          expect(comments(parse(result.output)), source).toEqual(comments(parse01(source)))
          expect(result.output, source).toContain(`${word}{%`)
          count++
        }
      }
    }
    expect(count).toBe(500)
  })
})
