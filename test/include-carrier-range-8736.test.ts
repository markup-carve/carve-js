// carve#8736: a dropped attribute of an included file is placed at the attribute (C2-W-138), counted in that file (C2-N-063).
import { describe, expect, it } from 'vitest'
import { renderWithDiagnostics } from '../public/index.ts'
import { virtualResolver } from './support/includes.ts'

const dropped = (source: string, files: Record<string, string> = {}) =>
  renderWithDiagnostics(source, { includes: { resolver: virtualResolver(files) } }).diagnostics
    .filter(({ code }) => code === 'carrier-attribute-dropped')

describe('a dropped attribute in an included file', () => {
  it.each([
    ['attribute lines of a block', '{a=b data-carve-raw=x}\np\n'],
    ['attributes behind an inline node', 'ü [t]{data-carve-raw=x} [u]{k=v}\n'],
    ['the same attribute in a child', '{data-carve-raw=x}\n- {data-carve-raw=x}\n  = h\n'],
    ['a snippet use', '{$s}: [t]{data-carve-raw=x}\n\nü {{ $s }}\n'],
  ])('%s', (_, text) => {
    const alone = dropped(text)
    const included = dropped('ö\n\n{{ p }}\n', { p: text })
    expect(alone.length).toBeGreaterThan(0)
    expect(included.map(({ range }) => range)).toEqual(alone.map(({ range }) => range))
    expect(included.every(({ file }) => file === 'p')).toBe(true)
    for (const { range } of included) {
      expect(Buffer.from(text).subarray(range!.startOffset, range!.endOffset).toString()).toBe('data-carve-raw=x')
    }
  })
})
