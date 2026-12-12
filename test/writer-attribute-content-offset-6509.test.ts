import { it, expect } from 'vitest'
import { format } from '../src/format.ts'

it('reports unheld inline constructs after a leaf attribute line', () => {
  const content = String.raw`See \<\/\#Plan> and \<\/\#plan>.`
  for (const attribute of ['{:fr}', '{#id}']) {
    const source = `${attribute}\n${content}`
    const expected = `${attribute}\n` + String.raw`See \<\/\#Plan> and \</\#plan>.` + '\n'
    expect(format(source)).toBe(expected)
    expect(format(expected)).toBe(expected)
  }
})

it('keeps the first inline line when it only looks like an attribute', () => {
  const source = String.raw`\{:fr}
\<\/\#Plan>`
  const expected = format(source)
  expect(format(expected)).toBe(expected)
})
