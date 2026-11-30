import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

const assessed = (input: string, constructs: boolean) => {
  const result = importDocument(input, { from: 'gfm', constructs })
  return {
    diagnostics: result.diagnostics.filter(entry => /^markdown-(autolink|paragraph|link)$/u.test(entry.code))
      .map(entry => [entry.code, entry.fidelity, entry.confidence]),
    constructs: result.constructs?.map(entry => [entry.construct, entry.status]),
  }
}

describe('GFM import assesses an angle autolink as 0.1.17 does (carve-js#5953)', () => {
  it.each(['x <mailto:a@b.co> y', 'x <https://a.b> y', 'x <a@b.co> y', '<https://a.b>'])('%j', input => {
    for (const constructs of [false, true]) {
      const result = assessed(input, constructs)
      expect(result.diagnostics).toEqual([
        ['markdown-paragraph', 'preserved', 'exact'], ['markdown-autolink', 'normalized', 'exact']])
      if (constructs) expect(result.constructs).toEqual([['autolink', 'preserved']])
    }
  })

  it('counts an autolink node and a link node toward the same link constructs', () => {
    expect(assessed('[a](b) <https://c.d>', true)).toEqual({
      diagnostics: [['markdown-paragraph', 'preserved', 'exact'], ['markdown-link', 'preserved', 'exact'],
        ['markdown-autolink', 'normalized', 'exact']],
      constructs: [['link', 'preserved'], ['autolink', 'preserved']],
    })
  })

  it('assesses an autolink in a table body cell as in a paragraph', () => {
    const { diagnostics } = assessed('| a |\n|---|\n| <mailto:a@b.co> |', false)
    expect(diagnostics).toEqual([['markdown-autolink', 'normalized', 'exact']])
  })

  it('matches an autolink with a character reference or a backslash beside a denied link', () => {
    for (const input of ['x <https://a.b/&amp;> [bad](javascript:x) y', 'x <https://a.b/\\_> [bad](javascript:x) y',
      'x <https://a.b/ä> [bad](javascript:x) y']) {
      expect(assessed(input, false).diagnostics).toContainEqual(['markdown-autolink', 'normalized', 'exact'])
    }
  })
})
