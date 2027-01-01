// carve#8736: a comment at the start of an item or description writes nothing (C2-H-019), so the diff lays out the blocks
// behind it as render does (C2-H-221).
import { describe, expect, it } from 'vitest'
import { parse, renderDiff } from '../public/index.ts'

const diff = (before: string, after: string): string => renderDiff(parse(before), parse(after))
const CHANGE = '<del class="carve-diff">x</del><ins class="carve-diff">y</ins>'

describe('a comment in front of the first visible block', () => {
  it.each([
    ['an item', '- {% c %}\n\n  x', '- {% c %}\n\n  y', `<ul>\n  <li>${CHANGE}</li>\n</ul>`],
    ['a line comment', '- %% c\n\n  x', '- %% c\n\n  y', `<ul>\n  <li>${CHANGE}</li>\n</ul>`],
    ['a description', ':: t\n: {% c %}\n\n  x', ':: t\n: {% c %}\n\n  y', `<dl>\n  <dt>t</dt>\n  <dd>${CHANGE}</dd>\n</dl>`],
    ['an item of two paragraphs', '- {% c %}\n\n  x\n\n  z', '- {% c %}\n\n  y\n\n  z', `<ul>\n  <li>${CHANGE}\n    <p>z</p>\n  </li>\n</ul>`],
    ['an inserted item', '- k', '- k\n- {% c %}\n\n  y', '<ul>\n  <li>k</li>\n  <li><ins class="carve-diff">y</ins></li>\n</ul>'],
    ['a deleted item', '- {% c %}\n\n  y\n- k', '- k', '<ul>\n  <li><del class="carve-diff">y</del></li>\n  <li>k</li>\n</ul>'],
  ])('%s', (_, before, after, html) => expect(diff(before, after)).toBe(html))
})
