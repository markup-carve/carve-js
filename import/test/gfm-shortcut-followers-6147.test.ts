import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

describe('carve-js#6147: shortcut before an invalid second label', () => {
  it('keeps the shortcut link and the following literal brackets', () => {
    expect(importDocument('[PR #12][[x] y]\n\n[PR #12]: /u\n', { from: 'gfm' }).source)
      .toBe('[PR #12]\\[[x] y]\n\n[PR #12]: /u\n')
  })
})
