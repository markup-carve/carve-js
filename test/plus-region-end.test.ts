// C2-B-249, C2-B-250 (carve#7921, Reading A): a sibling block after the target ends the attachment region; a line whose
// virtual reading places it in the target stays.
import { describe, expect, it } from 'vitest'
import { fixSource } from '../lint/fix.ts'
import { render } from '../src/index.ts'

describe('attachment region end', () => {
  it.each([
    ['- a\n+\n# h\nz\n', '<ul>\n  <li>a\n    <h1 id="h">h</h1>\n  </li>\n</ul>\n<p>z</p>\n'],
    ['1. a\n+\n1. b\n- c\n', '<ol>\n  <li>a\n    <ol>\n      <li>b</li>\n    </ol>\n  </li>\n</ol>\n<ul>\n  <li>c</li>\n</ul>\n'],
    ['- +\n# h\nz\n', '<ul>\n  <li>\n    <h1 id="h">h</h1>\n  </li>\n</ul>\n<p>z</p>\n'],
    // An alphabetic marker does not continue a Roman list (C2-B-050).
    ['- a\n+\ni. b\na. c\n', '<ul>\n  <li>a\n    <ol type="i">\n      <li>b</li>\n    </ol>\n  </li>\n</ul>\n<ol type="a">\n  <li>c</li>\n</ol>\n'],
    ['- a\n+\n- b\n1. c\n', '<ul>\n  <li>a\n    <ul>\n      <li>b</li>\n    </ul>\n  </li>\n</ul>\n<ol>\n  <li>c</li>\n</ol>\n'],
  ])('ends the region before the sibling in %j', (source, html) => {
    expect(render(source)).toBe(html.trimEnd())
  })

  it.each([
    // A label continues on a line indented past its marker (C2-B-234).
    ['- a\n+\n# h\n z\n', '<ul>\n  <li>a\n    <h1 id="h-z">h\nz</h1>\n  </li>\n</ul>\n'],
    // A marker of the target list's own kind continues the target.
    ['- a\n+\n1. b\n2. c\n', '<ul>\n  <li>a\n    <ol>\n      <li>b</li>\n      <li>c</li>\n    </ol>\n  </li>\n</ul>\n'],
    // A line of quote marks reads as a blank line of the target quote.
    ['- a\n+\n> q\n>\n', '<ul>\n  <li>a\n    <blockquote><p>q</p></blockquote>\n  </li>\n</ul>\n'],
  ])('keeps the line in the target in %j', (source, html) => {
    expect(render(source)).toBe(html.trimEnd())
  })

  it('writes the plus-free form with the sibling outside the host', () => {
    expect(fixSource('- a\n+\n# h\nz\n', { rules: { 'plus-attach': 'on' } }).output).toBe('- a\n\n  # h\nz\n')
  })
})
