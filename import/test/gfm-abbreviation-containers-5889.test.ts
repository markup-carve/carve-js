import { describe, expect, it } from 'vitest'
import { render } from '../../src/index.ts'
import { importDocument } from '../src/index.ts'

const fromGfm = (input: string): string => importDocument(input, { from: 'gfm' }).source

describe('carve-js#5889: a quoted or listed abbreviation definition with an HTML strong element', () => {
  it('restores the definition after the container, as 0.1.17 wrote it', () => {
    const source = fromGfm('> *[A]: <strong>b</strong>\n> A\n')
    expect(source).toBe('> A\n\n*[A]: *b*\n')
    expect(render(source)).toBe('<blockquote><p><abbr title="*b*">A</abbr></p></blockquote>')
    expect(fromGfm('- *[A]: <b>b</b>\n  A\n')).toBe('- A\n\n*[A]: *b*\n')
    expect(fromGfm('- > *[A]: <b>b</b>\n  > A\n')).toBe('- > A\n\n*[A]: *b*\n')
    expect(fromGfm('> > A\n> > *[A]: <b>b</b>\n')).toBe('> > A\n\n*[A]: *b*\n')
  })

  it('keeps the tags semantic where an authored strong run refuses the definition', () => {
    expect(fromGfm('*[A]: **c** <em>b</em>\nA\n')).toBe('\\*[A]: *c* /b/\nA\n')
    expect(fromGfm('> *[A]: **c** <b>b</b>\n> A\n')).toBe('> *[A]: *c* *b*\n> A\n')
    expect(fromGfm('> x <strong>b</strong>\n')).toBe('> x *b*\n')
  })
})
