import { expect, it } from 'vitest'
import { render } from '../src/index.ts'

it('degrades cross-references in unexpanded include captions as text (carve#8390)', () => {
  const source = '{{ b @code }}\n^ </#a>'
  expect(render(source)).toBe('<p>{{ b @code }}</p>\n<p>&lt;/#a&gt;</p>')
  expect(render('{#a}\n= A & B\n\n' + source)).toContain('<p>A &amp; B</p>')
  expect(render(source.replace('</#a>', 'See *x* and </#a>'))).toContain('<p>See x and &lt;/#a&gt;</p>')
})
