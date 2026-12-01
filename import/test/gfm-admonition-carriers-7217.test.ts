import { describe, expect, it } from 'vitest'
import { render } from '../../src/index.ts'
import { importDocument } from '../src/index.ts'

const fromGfm = (input: string): string => importDocument(input, { from: 'gfm' }).source

describe('carve#7217: GFM round-trip admonition carriers', () => {
  it('reconstructs the admonition inside the reported list item', () => {
    const input = '- Item.\n\n  <!-- carve: ::: note -->\n  Body.\n\n  <!-- carve: ::: -->\n'
    const source = '- Item.\n\n  ::: note\n  Body.\n  :::\n'
    expect(fromGfm(input)).toBe(source)
    expect(render(source)).toBe('<ul>\n  <li>Item.\n    <aside class="admonition note" aria-label="Note">\n'
      + '      <p>Body.</p>\n    </aside>\n  </li>\n</ul>')
  })

  it('keeps fields, a shifted list column, and neighboring blocks', () => {
    const input = '- Item.\n\n   <!-- carve: ::: tip "Head" -->\n   Body.\n'
      + '   <!-- carve: ::: -->\n\n- Next.\n'
    expect(fromGfm(input)).toBe('- Item.\n\n  ::: tip "Head"\n  Body.\n  :::\n\n- Next.\n')
    expect(fromGfm('<!-- carve: ::: warning [Label] -->\nBody.\n<!-- carve: ::: -->\n'))
      .toBe('::: warning [Label]\nBody.\n:::\n')
    expect(importDocument('<!-- carve: ::: note -->\nBody.\n<!-- carve: ::: -->\n',
      { from: 'gfm', labels: { admonitionNote: 'Nota' } }).source).toBe('::: note\nBody.\n:::\n')
  })

  it('pairs siblings and nested carriers at their actual HTML host', () => {
    const siblings = '<!-- carve: ::: note -->\nOne.\n<!-- carve: ::: -->\n\n'
      + '<!-- carve: ::: warning -->\nTwo.\n<!-- carve: ::: -->\n'
    expect(fromGfm(siblings)).toBe('::: note\nOne.\n:::\n\n::: warning\nTwo.\n:::\n')

    const nested = '<!-- carve: :::: note -->\nOuter.\n\n<!-- carve: ::::: tip -->\nInner.\n'
      + '<!-- carve: ::::: -->\n\nAfter.\n<!-- carve: :::: -->\n'
    expect(fromGfm(nested)).toBe(':::: note\nOuter.\n\n::: tip\nInner.\n:::\n\nAfter.\n::::\n')
    expect(render(fromGfm(nested))).toContain('<aside class="admonition tip" aria-label="Tip">')
  })

  it('retains reference links and comment-escaped punctuation in a title', () => {
    const linked = '<!-- carve: ::: note "see [x][r]" -->\nBody.\n<!-- carve: ::: -->\n\n[r]: /u\n'
    expect(fromGfm(linked)).toBe('::: note "see [x][r]"\nBody.\n:::\n\n[r]: /u\n')
    const escaped = '<!-- carve: ::: note "a --\\> b" -->\nBody.\n<!-- carve: ::: -->\n'
    expect(fromGfm(escaped)).toBe('::: note "a --> b"\nBody.\n:::\n')
  })

  it('consumes Markdown title and label fallbacks and attaches attribute preludes', () => {
    const titled = '<!-- carve: ::: tip "Head" -->\n**Head**\n\nBody.\n\n<!-- carve: ::: -->\n'
    expect(fromGfm(titled)).toBe('::: tip "Head"\nBody.\n:::\n')
    const both = '<!-- carve: ::: tip "Head" [Label] -->\n**Head**\n**Label**\nBody.\n<!-- carve: ::: -->\n'
    expect(fromGfm(both)).toBe('::: tip "Head" [Label]\nBody.\n:::\n')
    const attributed = '<!-- carve: {#foo .custom} -->\n<!-- carve: ::: tip -->\nBody.\n<!-- carve: ::: -->\n'
    expect(fromGfm(attributed)).toBe('{#foo .custom}\n::: tip\nBody.\n:::\n')
  })

  it('leaves inline, unmatched, and ordinary comments as comments', () => {
    expect(fromGfm('A <!-- carve: ::: note --> B <!-- carve: ::: --> C\n'))
      .toBe('A `<!-- carve: ::: note -->`{=html} B `<!-- carve: ::: -->`{=html} C\n')
    expect(fromGfm('<!-- carve: ::: note -->\nBody.\n')).toBe('%% carve: ::: note\n\nBody.\n')
    expect(fromGfm('<!--ordinary-->\n')).toBe('%% ordinary\n')
  })
})
