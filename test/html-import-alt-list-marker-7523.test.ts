import { describe, expect, it } from 'vitest'
import { importDocument } from '../import/src/index.ts'
import { render } from '../src/index.ts'

const markers = [
  ['- b', '\\- b'], ['* b', '\\* b'], ['. b', '\\. b'],
  ['1. b', '1\\. b'], ['a. b', 'a\\. b'], ['i) b', 'i\\) b'], ['A.  b', 'A\\.  b'],
] as const

const hosts = [
  ['list item', (alt: string) => `<ul><li>x <img src="/o" alt="${alt}"> y</li></ul>`, '- x ![a\n  %s](/o) y\n'],
  ['description', (alt: string) => `<dl><dt>t</dt><dd>x <img src="/o" alt="${alt}"> y</dd></dl>`, ':: t\n: x ![a\n  %s](/o) y\n'],
] as const

describe('carve#7523 continued image alt list markers', () => {
  it('writes the ticket reproduction without refusing the import', () => {
    const html = hosts[0][1]('a\n- b')
    const imported = importDocument(html, { from: 'html' })
    expect(imported.source).toBe('- x ![a\n  \\- b](/o) y\n')
    expect(imported.diagnostics).toEqual([])
    expect(render(imported.source)).toContain('<img src="/o" alt="a\n- b">')
  })

  it('keeps marker lines inside raw alt content and on consecutive lines', () => {
    for (const alt of ['`a\n- b`', 'a\n- b\n1. c']) {
      const imported = importDocument(hosts[0][1](alt), { from: 'html' })
      expect(imported.diagnostics).toEqual([])
      expect(render(imported.source)).toContain(`<img src="/o" alt="${alt}">`)
    }
  })

  for (const [host, html, expected] of hosts) {
    for (const [marker, escaped] of markers) {
      it(`${host}: escapes ${marker} at the start of the later alt line`, () => {
        const imported = importDocument(html(`a\n${marker}`), { from: 'html' })
        expect(imported.source).toBe(expected.replace('%s', escaped))
        expect(imported.diagnostics).toEqual([])
        expect(render(imported.source)).toContain(`<img src="/o" alt="a\n${marker}">`)
      })
    }
  }
})
