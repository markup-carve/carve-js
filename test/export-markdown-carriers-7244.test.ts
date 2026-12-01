import { describe, expect, it } from 'vitest'
import { parse, render } from '../src/api.ts'
import { toMarkdown } from '../src/export/index.ts'
import { importDocument } from '../import/src/index.ts'

const markdown = (source: string): string => toMarkdown(parse(source), { roundtrip: true }).output
const reimport = (source: string): string => importDocument(markdown(source), { from: 'gfm' }).source

describe('opt-in Markdown container carriers (carve#7244)', () => {
  it('writes the 0.1 admonition carrier and preserves the default output', () => {
    const source = '::: note\nBody.\n:::\n'
    expect(markdown(source)).toBe('<!-- carve: ::: note -->\nBody.\n\n<!-- carve: ::: -->\n')
    expect(toMarkdown(parse(source)).output).toBe('Body.\n')
    expect(reimport(source)).toBe(source)
    expect(render(reimport(source))).toBe('<aside class="admonition note" aria-label="Note">\n  <p>Body.</p>\n</aside>')
  })

  it('derives nested, attributed and sibling fences from canonical source', () => {
    const nested = '::: note\n:::: tip\nInner.\n::::\n\nAfter.\n:::\n'
    expect(markdown(nested)).toContain('<!-- carve: :::: tip -->')
    expect(render(reimport(nested))).toBe(render(nested))
    const attributed = '{#foo .custom}\n::: tip "Head" [Label]\nBody.\n:::\n'
    expect(markdown(attributed)).toContain('<!-- carve: {#foo .custom} -->\n<!-- carve: ::: tip "Head" [Label] -->')
    expect(reimport(attributed)).toBe(attributed)
    const siblings = '::: note\nOne.\n:::\n\n::: warning\nTwo.\n:::\n'
    expect(render(reimport(siblings))).toBe(render(siblings))
    const shifted = '- Item.\n\n   ::: note\n   Body.\n   :::\n'
    expect(render(reimport(shifted))).toBe(render(shifted))
    const mixed = '::: note\n::: wrapper\nInside.\n:::\n:::\n'
    const mixedExport = toMarkdown(parse(mixed), { roundtrip: true })
    expect(mixedExport.output).toContain('<!-- carve: ::: note -->')
    expect(mixedExport.output).not.toContain('<!-- carve: :::: wrapper -->')
    expect(mixedExport.diagnostics.map((entry) => entry.code)).toContain('markdown-container-flattened')
    expect(importDocument(mixedExport.output, { from: 'gfm' }).source).toMatch(/^::: note\n/u)
    for (const inner of ['::: |\nline\n:::', '::: figure\n![x](x.png)\n:::']) {
      const source = `::: note\n${inner}\n:::\n`
      expect(toMarkdown(parse(source), { roundtrip: true }).diagnostics.map((entry) => entry.code), source)
        .toContain('markdown-container-flattened')
    }
  })

  it('carries other colon-fence containers without changing their visible fallback', () => {
    const wrapper = '::: wrapper\nx\n:::\n'
    expect(markdown(wrapper)).toBe('<!-- carve: ::: wrapper -->\nx\n\n<!-- carve: ::: -->\n')
    expect(toMarkdown(parse(wrapper), { roundtrip: true }).diagnostics.map((entry) => entry.code))
      .toContain('markdown-container-flattened')
    expect(markdown('::: |\nx\n:::\n')).toBe('<!-- carve: ::: | -->\nx\n\n<!-- carve: ::: -->\n')
    expect(markdown('::: figure\n![x](x.png)\n:::\n^ Figure #: G\n')).toBe(
      '<!-- carve: ::: figure -->\n![x](x.png)\n\n<!-- carve: ::: -->\n'
      + '<!-- carve: ^ Figure #: G -->\n**Figure 1: G**\n')
    expect(toMarkdown(parse('::: figure\n![x](x.png)\n:::\n^ Figure #: G\n'), { roundtrip: true })
      .diagnostics.map((entry) => entry.code)).toContain('markdown-caption-flattened')
    for (const source of ['{#x}\n::: |\nline\n:::\n', '{#x}\n::: figure\n![x](x.png)\n:::\n']) {
      expect(toMarkdown(parse(source), { roundtrip: true }).diagnostics.map((entry) => entry.code))
        .toContain('markdown-attributes-dropped')
    }
    for (const roundtrip of [false, true]) {
      expect(toMarkdown(parse('{#x}\n- item\n'), { roundtrip }).diagnostics.map((entry) => entry.code))
        .toContain('markdown-attributes-dropped')
    }
  })

  it('carries 1000 varied admonitions through GFM import', () => {
    const kinds = ['note', 'tip', 'warning', 'danger', 'info', 'success', 'example', 'quote']
    let checked = 0
    for (const kind of kinds) for (let index = 0; index < 125; index++) {
      const source = `::: ${kind}\nBody ${index}.\n:::\n`
      const output = markdown(source)
      expect(output, source).toBe(`<!-- carve: ::: ${kind} -->\nBody ${index}.\n\n<!-- carve: ::: -->\n`)
      expect(reimport(source), source).toBe(source)
      checked++
    }
    expect(checked).toBe(1000)
  })
})
