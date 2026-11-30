// Port of the 0.1.17 assertion in test/djot-import-layout.test.ts ("keeps paired backticks in the %s destination
// unchanged"): Carve cannot spell whitespace in a destination (C2-I-067), so the Djot bridge percent-encodes it.
import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'
import { render } from '../../src/api.ts'

describe('Djot destinations with spaces (carve-js#5825)', () => {
  it.each(['[x]', '![x]'])('encodes paired backticks and spaces in the %s destination', label => {
    const result = importDocument(`${label}(a\` b \`c)\n`, { from: 'djot' })
    expect(result.source).toBe(`${label}(a%60%20b%20%60c)\n`)
    expect(result.diagnostics).toEqual([])
  })

  it('renders the encoded link', () => {
    expect(render(importDocument('[x](a` b `c)\n', { from: 'djot' }).source)).toBe('<p><a href="a%60%20b%20%60c">x</a></p>')
  })

  it.each([
    ['[x][r]\n\n[r]: /a`b\n', '[x](/a%60b)\n'],
    ['y[^1]\n\n[^1]: [x](a b)\n', 'y[^1]\n\n[^1]: [x](a%20b)\n'],
    ['| [x](a b) |\n', '| [x](a%20b) |\n'],
  ])('encodes reference, note and table destinations: %j', (input, source) => {
    expect(importDocument(input, { from: 'djot' }).source).toBe(source)
  })
})
