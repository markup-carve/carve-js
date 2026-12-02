import { describe, expect, it } from 'vitest'
import { renderWithDiagnostics } from '../src/index.ts'

const render = (source: string, profile: 'minimal' | 'comment') => {
  const out = renderWithDiagnostics(source, { profile })
  return { html: out.html, losses: out.diagnostics.filter(entry => entry.code === 'profile-construct-degraded').length }
}

describe('carve-js#6106: an index entry gives no text in a block degraded as a whole (C2-H-165, C2-H-143)', () => {
  it.each<'minimal' | 'comment'>(['minimal', 'comment'])('drops the index text inside a nested extension under %s', (profile) => {
    expect(render('::: note\n:badge[:index[s] t]\n:::\n', profile)).toEqual({ html: '<p> t</p>', losses: 1 })
  })

  it('writes nothing for a div that holds only an index entry (C2-H-019)', () => {
    expect(render('::: note\n:index[secret]\n:::\n', 'minimal')).toEqual({ html: '', losses: 1 })
  })

  it.each([
    ['a heading', '# h :index[s] t\n', '<p># h  t</p>'],
    ['a quote', '> :index[s] t\n', '<p>&gt;  t</p>'],
    ['a table cell', '| :index[s] | t |\n', '<p> | t</p>'],
    ['an index entry two extensions deep', '::: note\n:badge[:badge[:index[s]] t]\n:::\n', '<p> t</p>'],
  ])('drops it in %s', (_, source, html) => {
    expect(render(source, 'minimal').html).toBe(html)
  })

  it('keeps the text of an index entry inside a span degraded while its block stays', () => {
    expect(render('a [:index[secret] r]{.c}\n', 'comment').html).toBe('<p>a secret r</p>')
  })
})
