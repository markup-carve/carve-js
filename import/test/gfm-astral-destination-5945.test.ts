import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'
import { render } from '../../src/api.ts'

const fromGfm = (input: string): string => importDocument(input, { from: 'gfm' }).source

describe('carve-js#5945: a destination with a character past U+FFFF keeps its authored spelling, as 0.1.17', () => {
  it('keeps an angle destination', () => {
    const source = fromGfm('[a](<😀>)\n')
    expect(source).toBe('[a](😀)\n')
    expect(render(source)).toBe('<p><a href="😀">a</a></p>')
    expect(fromGfm('[a](<😀 x>)\n')).toBe('[a](😀%20x)\n')
    expect(fromGfm('[a](<𝔸>)\n')).toBe('[a](𝔸)\n')
  })

  it('keeps a bare destination, a table cell and a definition', () => {
    expect(fromGfm('[a](x😀y)\n')).toBe('[a](x😀y)\n')
    expect(fromGfm('![a](😀)\n')).toBe('![a](😀)\n')
    expect(fromGfm('| x |\n|---|\n| [a](😀) |\n')).toBe('|= x |\n| [a](😀) |\n')
    expect(fromGfm('[a]: <😀>\n\n[a]\n')).toBe('[a]\n\n[a]: 😀\n')
  })
})
