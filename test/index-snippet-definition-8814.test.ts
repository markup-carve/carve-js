// C2-N-090: a snippet definition renders nothing, so its index terms count where a use copies them (carve#8814).
import { describe, expect, it } from 'vitest'
import { index } from '../public/extensions.ts'
import { render } from '../public/index.ts'

const INDEX = '::: index\n:::\n'
const html = (source: string): string => render(source, index())
const links = (source: string): string[] => Array.from(html(source).matchAll(/href="#(idx-[^"]*)"/g), (match) => match[1] ?? '')

describe('an index term in a snippet definition', () => {
  it('has one link to the use of the snippet', () => {
    expect(html(`{$s}: x :index[k1]\n\n{{ $s }}\n\n${INDEX}`)).toBe('<p>x <span id="idx-k1-1" class="index-term"></span></p>\n' +
      '<div class="index">\n  <ul class="index">\n    <li>k1 <a href="#idx-k1-1" class="index-backref" aria-label="Back to k1">↩</a></li>\n' +
      '  </ul>\n</div>')
  })

  it('has no entry where no use copies it', () => {
    expect(html(`{$s}: x :index[k1]\n\n${INDEX}`)).toBe(html(INDEX))
    expect(links(`{$s}: :index[k1]\n\n:index[k2]\n\n${INDEX}`)).toEqual(['idx-k2-1'])
  })

  it('counts once for each use, also through another snippet', () => {
    expect(links(`{$s}: :index[k]\n\n{$t}: a {{ $s }} b {{ $s }}\n\n{{ $t }}\n\n:index[k]\n\n${INDEX}`))
      .toEqual(['idx-k-1', 'idx-k-2', 'idx-k-3'])
  })

  it('keeps the output of many indexes behind unused snippets within the budget', () => {
    const unused = Array.from({ length: 2000 }, (_, at) => `{$s${at}}: :index[u${at}]\n\n`).join('')
    const source = `${unused}:index[${'a'.repeat(30_000)}]\n\n${`${INDEX}\n`.repeat(200)}`
    expect(html(source).length).toBeLessThan(1_400_000)
  })
})
