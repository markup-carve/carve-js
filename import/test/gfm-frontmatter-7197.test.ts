import { describe, expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

describe('carve#7197: GFM typed frontmatter follows the supported 0.1 names', () => {
  it.each(['gfm', 'markdown'] as const)('keeps unsupported first-line names as text in %s', (from) => {
    expect(importDocument('---1\n\n---\n', { from }).source).toBe('-\\--1\n\n***\n')
    for (const opener of ['---1', '---a', '--- a', '---JSON', '---ini', '---yaml2']) {
      const imported = importDocument(`${opener}\n\n---\n`, { from })
      expect(imported.document.children.map(node => node.type), opener).toEqual(['paragraph', 'thematic_break'])
    }
  })

  it.each(['gfm', 'markdown'] as const)('keeps supported typed names in %s', (from) => {
    for (const name of ['yaml', 'toml', 'json']) {
      for (const gap of ['', ' ']) {
        const imported = importDocument(`---${gap}${name}\nk: v\n---\n`, { from })
        expect(imported.document.children[0], name).toMatchObject({ type: 'frontmatter', format: name, value: 'k: v\n' })
      }
    }
  })
})
