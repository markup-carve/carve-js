import { describe, expect, it } from 'vitest'
import { micromark, parse } from 'micromark'
import { gfm } from 'micromark-extension-gfm'
import { micromarkLinear, parseLinear } from '../src/micromark-linear.ts'
import { gfmStrikeFlanks } from '../src/gfm-strike-flanks.ts'
import { importDocument } from '../src/index.ts'

describe('carve#7202 long GFM attention runs', () => {
  it.each([
    '| r0 | *v0* | `c` |\n'.repeat(350),
    'one *emphasis across\nseveral lines* and two _more words_\n'.repeat(150),
    'a ***strong emphasis*** and ~~deleted *part*~~\n'.repeat(150),
    '*orphan ' + '*v* '.repeat(350),
  ])('keeps micromark HTML for long runs', input => {
    const options = { extensions: [gfm(), gfmStrikeFlanks()] }
    expect(micromarkLinear(input, options)).toBe(micromark(input, options))
  })

  it('keeps repeated GFM imports stable in one process', () => {
    const input = '*em* and [link](/u "title")\n'
    for (let at = 0; at < 128; at++) {
      expect(importDocument(input, { from: 'gfm' }).source).toBe('/em/ and [link](/u "title")\n')
    }
  })

  it('keeps the upstream attention construct untouched', () => {
    const before = parse().constructs.insideSpan.null?.find(construct => Reflect.get(construct, 'name') === 'attention')
    const resolver = before?.resolveAll
    parseLinear()
    const after = parse().constructs.insideSpan.null?.find(construct => Reflect.get(construct, 'name') === 'attention')
    expect(after).toBe(before)
    expect(after?.resolveAll).toBe(resolver)
  })
})
