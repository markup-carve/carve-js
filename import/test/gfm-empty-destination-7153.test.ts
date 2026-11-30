import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'
import { render } from '../../src/api.ts'

const fromGfm = (input: string): string => importDocument(input, { from: 'gfm' }).source

describe('carve#7153: a definition with an empty destination', () => {
  it('writes its references inline and drops the definition 0.2 cannot spell', () => {
    const source = fromGfm('[t][r]\n\n[r]: <>\n')
    expect(source).toBe('[t]()\n')
    expect(render(source)).toBe('<p><a href="">t</a></p>')
    expect(fromGfm('[r]\n\n[r]: <>\n')).toBe('[r]()\n')
    expect(fromGfm('[t][r]\n\n[r]: <> "ti"\n')).toBe('[t]( "ti")\n')
    expect(fromGfm('![t][r]\n\n[r]: <>\n')).toBe('![t]()\n')
  })

  it('lets the first, empty definition win over a later one', () => {
    expect(fromGfm('[t][r]\n\n[r]: <>\n[r]: /x\n')).toBe('[t]()\n')
  })
})
