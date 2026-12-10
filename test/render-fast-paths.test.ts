import { describe, expect, it } from 'vitest'
import { render, renderWithDiagnostics } from '../src/api.ts'
import { fastCoreHtml } from '../src/fast-core-html.ts'
import { denseListHtml } from '../src/fast-dense-list.ts'
import { readOptions } from '../src/options.ts'

// carve-js#6484: `render(source)` with no options answers from the dense-list or core fast path when one accepts
// the source; the corpus rarely reaches either, so seeded documents over their alphabet hold them to the tree path.

const settings = readOptions(undefined, 'render')

function random(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const WORDS = ['alpha', 'beta', 'Gamma', 'x', '42', 'two words', '*bold*', '`code`', '/emph/', '*a b*', '`a b`', '[link][site]',
  '*', '`', '**', 'a*b', '`a``b`', '/', '_x_', 'end.', 'a, b']

class Documents {
  private readonly next: () => number

  constructor(next: () => number) {
    this.next = next
  }

  private pick<T>(entries: readonly T[]): T {
    return entries[Math.floor(this.next() * entries.length)]!
  }

  private text(): string {
    return Array.from({ length: 1 + Math.floor(this.next() * 4) }, () => this.pick(WORDS)).join(' ')
  }

  private list(): string {
    let depth = 0
    const lines: string[] = []
    for (let count = 1 + Math.floor(this.next() * 5); count > 0; count--) {
      lines.push(`${'  '.repeat(depth)}- ${this.text()}`)
      depth = Math.max(0, Math.min(depth + this.pick([-1, 0, 0, 1]), 3))
    }
    return lines.join('\n')
  }

  private block(): string {
    switch (Math.floor(this.next() * 6)) {
      case 0: return `${'#'.repeat(1 + Math.floor(this.next() * 3))} ${this.text()}`
      case 1: return `> ${this.text()}`
      case 2: return '```js\nconst value = 1;\n```'
      case 3: return '---'
      case 4: return this.text()
      default: return this.list()
    }
  }

  /** A tight dash list on its own, or a few core blocks, with or without the link definition. */
  document(): string {
    if (this.next() < 0.4) return `${this.list()}\n`
    const blocks = Array.from({ length: 1 + Math.floor(this.next() * 4) }, () => this.block())
    if (this.next() < 0.3) blocks.unshift('[site]: https://example.com')
    return `${blocks.join('\n\n')}\n`
  }
}

describe('render() fast paths against the tree path', () => {
  it('writes the bytes of renderWithDiagnostics for every seeded core document', () => {
    const documents = new Documents(random(6484))
    const differences: string[] = []
    let dense = 0
    let core = 0
    for (let count = 0; count < 12_000; count++) {
      const source = documents.document()
      if (denseListHtml(source) !== undefined) dense++
      else if (fastCoreHtml(source, settings) !== undefined) core++
      if (render(source) !== renderWithDiagnostics(source).html) differences.push(JSON.stringify(source))
    }
    expect(differences.slice(0, 10)).toEqual([])
    // Each path must be reached often enough for the comparison to mean something.
    expect(dense).toBeGreaterThan(200)
    expect(core).toBeGreaterThan(1000)
  })
})
