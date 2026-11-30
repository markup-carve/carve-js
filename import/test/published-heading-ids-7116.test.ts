// carve#7116: ports the 0.1.18 PHP test `tests/TestCase/Converter/MarkdownToCarvePreserveIdsTest.php`. The GFM and
// Markdown import keeps the anchors of a published page as authored heading ids.
import { describe, expect, it } from 'vitest'
import { render } from '../../src/index.ts'
import { CarveOptionError } from '../../src/options.ts'
import { importDocument } from '../src/index.ts'
import { importDocument as importPublic } from '../../public/formats.ts'

const source = (input: string, ids: string[], from: 'gfm' | 'markdown' = 'gfm'): string =>
  importDocument(input, { from, preserveHeadingIds: ids }).source

describe('preserveHeadingIds (carve#7116)', () => {
  it('writes a divergent id above the heading and renders it as the anchor', () => {
    const out = source('# Hello World\n', ['legacy-hello'])
    expect(out).toBe('{#legacy-hello}\n= Hello World\n')
    expect(render(out)).toBe('<section id="legacy-hello">\n  <h1>Hello World</h1>\n</section>')
  })

  it('takes ids scraped from a published page, one per heading', () => {
    expect(source('# Hello World\n\n## API\n', ['hello-world', 'api'])).toBe('{#hello-world}\n= Hello World\n\n{#api}\n== API\n')
    expect(source('# A\n\n> # B\n\n- # C\n', ['a1', 'b1', 'c1'])).toBe('{#a1}\n= A\n\n> {#b1}\n> = B\n\n- {#c1}\n  = C\n')
  })

  it('writes no id that the renderer generates anyway', () => {
    expect(source('# Hello World\n', ['Hello-World'])).toBe('= Hello World\n')
    expect(source('# A\n\n# A\n', ['A', 'A-2'])).toBe('= A\n\n= A\n')
  })

  it('compares each published id with the source written with the ids applied so far (carve#7174)', () => {
    const out = source('# A\n\n# A\n', ['custom', 'A-2'])
    expect(out).toBe('{#custom}\n= A\n\n{#A-2}\n= A\n')
    expect(render(out)).toBe('<section id="custom">\n  <h1>A</h1>\n</section>\n<section id="A-2">\n  <h1>A</h1>\n</section>')
    expect(source('# A\n\n# A\n\n# A\n', ['x', 'A', 'A-2'])).toBe('{#x}\n= A\n\n= A\n\n= A\n')
    expect(source('# A\n\n# A-2\n\n# A\n', ['A', 'A-2', 'A-3'])).toBe('= A\n\n= A-2\n\n= A\n')
  })

  it('migrates the rest of the syntax and skips a hash line in a fence', () => {
    expect(source('# Hello\n\nThis is **bold**.\n', ['legacy'], 'markdown')).toBe('{#legacy}\n= Hello\n\nThis is *bold*.\n')
    expect(source('# Real Heading\n\n```\n# not a heading\n```\n', ['legacy']))
      .toBe('{#legacy}\n= Real Heading\n\n```\n# not a heading\n```\n')
  })

  it('refuses a list of the wrong length, a bad id and another format', () => {
    expect(() => source('# One\n\n# Two\n', ['only-one'])).toThrow('preserveHeadingIds gives 1 ids for 2 headings')
    expect(() => importPublic('# A\n', { from: 'gfm', preserveHeadingIds: ['bad id'] })).toThrow(CarveOptionError)
    expect(() => importPublic('# A\n', { from: 'gfm', preserveHeadingIds: 'a' as never })).toThrow(CarveOptionError)
    expect(() => importPublic('x\n', { from: 'djot', preserveHeadingIds: [] })).toThrow(CarveOptionError)
  })

  it('is off by default', () => {
    expect(importDocument('# Hello World\n', { from: 'gfm' }).source).toBe('= Hello World\n')
  })
})
