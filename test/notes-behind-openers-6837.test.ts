// C2-I-089 with C2-I-118: a note behind many unclosed openers reads as it does alone (carve-js#6837).
import { describe, expect, it } from 'vitest'
import { render } from '../src/index.ts'

const notes = (html: string): number => html.match(/role="doc-noteref"/g)?.length ?? 0

describe('a note behind many unclosed openers', () => {
  it.each([190, 196, 197])('closes over an extension that had no room in the note in front: %i', (count) => {
    const html = render(`x ${'['.repeat(count)}\n^[[^x[] ^[a :n[b](])\n`)
    expect(notes(html)).toBe(1)
    expect(html).toContain('<p>a <span class="ext-n">b</span>(<a')
  })

  it.each([0, 6, 7])('holds no note where it first forms in the last pass: %i', (count) => {
    const html = render('^[[^`]]`\n'.repeat(count) + '^[a ^[b]]`\n')
    expect(notes(html)).toBe(1)
    expect(html).toContain('<p>a ^[b]<a')
  })

  it.each([0, 6, 7])('reads a link behind the caret in it: %i', (count) => {
    const html = render('^[[^`]]`\n'.repeat(count) + '^[a ^[b](u)]`\n')
    expect(notes(html)).toBe(1)
    expect(html).toContain('<p>a ^<a href="u">b</a><a')
  })
})
