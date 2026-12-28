import { describe, expect, it } from 'vitest'
import { render } from '../../src/index.ts'
import { importDocument } from '../src/index.ts'

const fromGfm = (input: string): string => importDocument(input, { from: 'gfm' }).source

function variants(count: number): string[] {
  let seed = 5920
  const pick = <T>(items: readonly T[]): T => {
    seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff
    return items[(seed >>> 8) % items.length]!
  }
  const local = ['foo', 'a', 'x', 'xx', 'X', 'a.b', 'a-b', 'a_b', '1']
  const joint = ['\\+', '\\+x', '\\+xx', '\\+y', '\\+\\+', '+', '\\.', '\\-', '\\_', '']
  const domain = ['bar.example.com', 'x.com', 'xx.xx', 'b', 'x.co_', 'x.com.']
  const around = [['', ''], ['_', '_'], ['*', '*'], ['~~', '~~'], ['[', ''], ['[', '](/y)'], ['`', '`'], ['<', '>'], ['a ', ' b']]
  const out: string[] = []
  while (out.length < count) {
    const [open, close] = pick(around)
    const address = `${pick(local)}${pick(joint)}${pick(local)}${pick(joint)}@${pick(domain)}`
    out.push(`${open}${address}${close}${pick(['', ' ', ' and ', `\n\n${address}`])}${pick(['x', ''])}\n`)
  }
  return out
}

describe('carve-js#5920: an escaped plus before x keeps its email link', () => {
  it('links the address as for any other letter after the plus', () => {
    const source = fromGfm('foo\\+x@bar.example.com\n')
    expect(source).toBe('[foo+x@bar.example.com](mailto:foo+x@bar.example.com)\n')
    expect(render(source)).toBe('<p><a href="mailto:foo+x@bar.example.com">foo+x@bar.example.com</a></p>')
    expect(fromGfm('a\\+xx@x.com b\\+x@x.com\n'))
      .toBe('[a+xx@x.com](mailto:a+xx@x.com) [b+x@x.com](mailto:b+x@x.com)\n')
  })

  it('never writes the internal marker for 500 generated addresses', () => {
    for (const input of variants(500)) {
      const source = fromGfm(input)
      expect(source, input).not.toContain('carveescapedemail')
      expect(render(source), input).not.toContain('carveescapedemail')
    }
  })

  it('keeps marker-like text of the input as written', () => {
    for (const [input, source] of [
      ['carveescapedemail0x a\\+x@b.co\n', 'carveescapedemail0x [a+x@b.co](mailto:a+x@b.co)\n'],
      ['carveescapedemail0xx a\\+x@b.co\n', 'carveescapedemail0xx [a+x@b.co](mailto:a+x@b.co)\n'],
      ['a\\+carveescapedemail0x@b.co\n', '[a+carveescapedemail0x@b.co](mailto:a+carveescapedemail0x@b.co)\n'],
      ['a\\+b@x.com carveescapedemail1x c\\+d@x.com\n',
        '[a+b@x.com](mailto:a+b@x.com) carveescapedemail1x [c+d@x.com](mailto:c+d@x.com)\n'],
    ] as const) expect(fromGfm(input), input).toBe(source)
  })
})
