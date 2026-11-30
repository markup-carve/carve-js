import { describe, expect, it } from 'vitest'
import { render } from '../../src/index.ts'
import { importDocument } from '../src/index.ts'

const fromGfm = (input: string): string => importDocument(input, { from: 'gfm' }).source

describe('carve-js#5887: an email in any text node keeps its 0.1 link', () => {
  it('links an email inside _ emphasis and after an unmatched [', () => {
    const emphasis = fromGfm('_user@example.com_\n')
    expect(emphasis).toBe('/[user@example.com](mailto:user@example.com)/\n')
    expect(render(emphasis)).toBe('<p><em><a href="mailto:user@example.com">user@example.com</a></em></p>')
    const bracket = fromGfm('[user@example.com\n')
    expect(bracket).toBe('[[user@example.com](mailto:user@example.com)\n')
    expect(render(bracket)).toBe('<p>[<a href="mailto:user@example.com">user@example.com</a></p>')
  })

  it('reads the text node across intraword underscores, escapes and an escaped plus', () => {
    for (const [input, source] of [
      ['[a](b) [a_b@x.com\n', '[a](b) [[a_b@x.com](mailto:a_b@x.com)\n'],
      ['__a+b@x.com__\n', '*[a+b@x.com](mailto:a+b@x.com)*\n'],
      ['\\_bar@x.com\n', '[_bar@x.com](mailto:_bar@x.com)\n'],
      ['_a\\+b@x.com_\n', '/[a+b@x.com](mailto:a+b@x.com)/\n'],
      ['/a\\+b@x.com\n', '/[a+b@x.com](mailto:a+b@x.com)\n'],
      ['a/user@example.com\n', 'a/[user@example.com](mailto:user@example.com)\n'],
    ] as const) expect(fromGfm(input), input).toBe(source)
  })

  it('leaves an address that runs on, link text and code alone', () => {
    for (const [input, source] of [
      ['u@x.com_\n', 'u@x.com_\n'],
      ['[u@x.com_]\n', '[u@x.com_]\n'],
      ['[u@x.com](/y)\n', '[u@x.com](/y)\n'],
      ['`u@x.com`\n', '`u@x.com`\n'],
    ] as const) expect(fromGfm(input), input).toBe(source)
  })
})
