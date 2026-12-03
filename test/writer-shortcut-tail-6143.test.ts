import { describe, expect, it } from 'vitest'
import { format, parse, render, write } from '../src/index.ts'

const DEFINITION = '\n\n[guide]: /guide\n'

describe('text behind a shortcut reference (carve-js#6143)', () => {
  it.each([
    'See the [guide]\\(new in 2.0) first.', '[guide]\\(a)', '[guide]\\(a', '[guide]\\(tm)', '![guide]\\(a b) x',
    '*[guide]\\(a)*', '[guide]\\(a) and [guide]\\(b)', '[guide]\\("q")', '[guide]\\[]', '[guide]\\[a]',
    '| [guide]\\(a) | b |', '| [guide]\\("q") | b |', '| [guide]\\[] | b |', '^[[guide]\\("q")]', '[a [guide]\\("q")]{.k}',
  ])('keeps the backslash of %s', (line) => {
    const source = line + DEFINITION
    expect(format(source)).toBe(source)
    expect(write(parse(source))).toBe(source)
  })

  it.each([['[guide][]\\(a)', '[guide][](a)'], ['[guide][guide]\\(a)', '[guide][guide](a)'], ['[guide] \\(a)', '[guide] (a)']])(
    'writes %s without it', (line, canonical) => {
      expect(format(line + DEFINITION)).toBe(canonical + DEFINITION)
      expect(render(canonical + DEFINITION)).toBe(render(line + DEFINITION))
    })

  it('keeps a strong that starts with a shortcut and a colon from reading as an abbreviation', () => {
    const source = `*[guide]\\: x* y${DEFINITION}`
    const written = format(source)
    expect(written).toBe(`{*[guide]: x*} y${DEFINITION}`)
    expect(render(written)).toBe(render(source))
    expect(format(written)).toBe(written)
  })
})
