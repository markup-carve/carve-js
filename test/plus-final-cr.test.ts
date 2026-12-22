// C2-B-010: a CR that no LF follows is content, so the line below a plus is not blank (C2-B-244).
import { describe, expect, it } from 'vitest'
import { lint, render } from '../src/index.ts'

describe('a plus above a final lone CR (#6694)', () => {
  it.each([
    ['- +\n\r', '<ul>\n  <li>\r</li>\n</ul>'],
    ['- a\n+\n\r', '<ul>\n  <li>a\n    <p>\r</p>\n  </li>\n</ul>'],
  ])('attaches the CR in %j', (source, html) => {
    expect(render(source)).toBe(html)
    expect(lint(source)).toEqual([])
  })

  it.each(['- +\n\r\n', '- +\n \r\n'])('refuses the plus above the blank line in %j', (source) => {
    expect(lint(source).map((entry) => entry.code)).toEqual(['plus-refused'])
  })
})
