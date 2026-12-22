import { describe, expect, it } from 'vitest'
import { format, parse, write } from '../src/index.ts'

describe('a strong that reads as an abbreviation definition takes one backslash (carve#8486)', () => {
  it.each([
    ['*[e]\\: x*[de]: /guide', '*\\[e]: x*[de]: /guide'],
    ['*[e]\\: x*.', '*\\[e]: x*.'],
    ['*[e]\\: x*(de)', '*\\[e]: x*(de)'],
    ['*[e]\\: `c`*-', '*\\[e]: `c`*-'],
    ['*[e]\\: x*/i/[g] [h]', '*\\[e]: x*/i/[g] [h]'],
    // The bracket gives no kind, so a bracket at the start of a later line stays bare.
    ['*[e]\\: x*\n[i]', '*\\[e]: x*\n[i]'],
    // Behind the definition the bare parse holds a link definition, which does report its bracket.
    ['*[e]\\: x*\n[i]: b', '*\\[e]: x*\n\\[i]: b'],
    // Without a strong the star itself takes the backslash.
    ['*[e]\\: x [de]', '\\*[e]: x [de]'],
  ])('writes %j as %j', (input, expected) => {
    const source = expected + '\n'
    expect(format(input)).toBe(source)
    expect(write(parse(input))).toBe(source)
    expect(format(source)).toBe(source)
  })
})
