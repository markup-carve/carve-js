import { describe, expect, it } from 'vitest'
import { parseEvents as parseDjotEvents } from '@djot/djot'
import { importDocument } from '../../public/formats.ts'
import { render } from '../../src/api.ts'

describe('carve-js#6029: malformed nested Djot note labels stay text', () => {
  it('keeps the inner link and visible text of the reported image label', () => {
    const result = importDocument('![T[^a[b]c]](/i)', { from: 'djot' })
    expect(result.source).toBe('!\\[T\\[^a[b\\]c\\]](/i)\n')
    expect(render(result.source)).toBe('<p>![T[^a<a href="/i">b]c]</a></p>')
  })

  it('keeps 1000 distinct malformed image labels as text and links', () => {
    for (let at = 0; at < 1000; at++) {
      const source = `![T[^a${at}[b]c]](/i)`
      const result = importDocument(source, { from: 'djot' })
      const html = render(result.source)
      expect(html).toContain('<a href="/i">b]c]</a>')
      expect(html).not.toContain('<img')
      expect(html).toContain(`![T[^a${at}`)
    }
  })

  it('keeps malformed labels in quotes and lists without making an image', () => {
    for (const source of ['> ![T[^a[b]c]](/i)', '- ![T[^a[b]c]](/i)']) {
      const result = importDocument(source, { from: 'djot' })
      expect(render(result.source)).toContain('<a href="/i">b]c]</a>')
      expect(render(result.source)).not.toContain('<img')
    }
  })

  it('still accepts an escaped nested bracket in a note label', () => {
    const result = importDocument('![T[^a\\[b]c]](/i)', { from: 'djot' })
    expect(render(result.source)).toBe('<img src="/i" alt="Ta\\[bc]">')
  })

  it('uses the pinned parser first closing bracket even after a backslash', () => {
    const source = '[^a\\]b[c]\n\n[^a\\]: Note.\n'
    importDocument(source, { from: 'djot' })
    expect([...parseDjotEvents(source)].some(event => event.annot === 'footnote_reference')).toBe(true)
  })
})
