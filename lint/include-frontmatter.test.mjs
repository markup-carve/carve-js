import { expect, it } from 'vitest'
import { lint } from './lint.ts'

it('uses the original first line when deciding whether a selection opens frontmatter (#6688)', () => {
  const options = { includes: () => ({ id: 'a', text: 'a\n---' }) }
  expect(lint('{{ a @lines:2-2 }}', options)).toEqual([])
  const leading = { includes: () => ({ id: 'a', text: '---\na' }) }
  expect(lint('{{ a @lines:1-1 }}', leading)).toMatchObject([{ code: 'unclosed-frontmatter', file: 'a' }])
})

it('preserves byte offsets and checks the content after a later selection opener', () => {
  const options = { includes: () => ({ id: 'a', text: 'é\n---\nx *y' }) }
  expect(lint('{{ a @lines:2-3 }}', options)).toMatchObject([
    { code: 'unclosed-inline-emphasis', file: 'a', range: { startOffset: 9, endOffset: 10 } },
  ])
})

it('passes the original start line through the plus scan and its cache', () => {
  const text = '---\n\n- x\n+\ny'
  const options = { upgrade: true, rules: { 'plus-attach': 'on' } }
  const includes = () => ({ id: 'b', text: 'a\n' + text })
  const before = lint(text, options)
  expect(lint('{{ b @lines:2-6 }}', { ...options, includes }).map(entry => entry.code)).toEqual(['plus-attach'])
  expect(lint(text, options)).toEqual(before)
})

it('ignores a leading byte order mark when a partial selection starts on the first line', () => {
  const includes = () => ({ id: 'b', text: '\uFEFF---\na: *foo\n---\nlast' })
  expect(lint('{{ b @lines:1-3 }}', { includes })).toEqual([])
})
