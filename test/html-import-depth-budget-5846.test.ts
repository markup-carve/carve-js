// Port of the caller limits in carve-js 0.1.17 test/code-span-child-markup.test.ts and
// test/code-block-child-markup.test.ts (carve-js#5846): `maxDepth` sits next to `maxNodes` on the HTML import.
import { describe, expect, it } from 'vitest'
import { importDocument as importCore, ImportLimitError } from '../public/index.ts'
import { importDocument as importFormats } from '../public/formats.ts'

const input = '<p><code><template><b>x</b></template>word</code></p>'

const limitOf = (run: () => unknown): string | undefined => {
  try {
    run()
    return undefined
  } catch (error) {
    return error instanceof ImportLimitError ? error.limit : String(error)
  }
}

describe('HTML import depth budget (carve-js#5846)', () => {
  for (const [name, run] of [['core', importCore], ['formats', importFormats]] as const) {
    it(`${name} refuses an element nested deeper than maxDepth`, () => {
      expect(limitOf(() => run(input, { from: 'html', maxDepth: 3 }))).toBe('depth')
      expect(limitOf(() => run(input, { from: 'html', maxNodes: 5 }))).toBe('nodes')
      expect(run(input, { from: 'html', maxNodes: 6, maxDepth: 4 }).source).toBe('`word`\n')
      expect(run(input, { from: 'html' }).source).toBe('`word`\n')
    })

    it(`${name} counts no level for text or for the document wrappers`, () => {
      expect(run('x', { from: 'html', maxDepth: 0 }).source).toBe('x\n')
      expect(limitOf(() => run('<p>x</p>', { from: 'html', maxDepth: 0 }))).toBe('depth')
      expect(run('<html><body><p>x</p></body></html>', { from: 'html', maxDepth: 1 }).source).toBe('x\n')
      expect(limitOf(() => run('<p><b>x</b></p>', { from: 'html', maxDepth: 1 }))).toBe('depth')
    })

    it(`${name} reports the caller's depth limit before the engine's own`, () => {
      const deep = `${'<div>'.repeat(1000)}x${'</div>'.repeat(1000)}`
      expect(limitOf(() => run(deep, { from: 'html', maxDepth: 1 }))).toBe('depth')
    })

    it(`${name} refuses a maxDepth that is not a count`, () => {
      expect(() => run(input, { from: 'html', maxDepth: -1 })).toThrow('option maxDepth: not a count')
      expect(() => run(input, { from: 'html', maxDepth: 1.5 })).toThrow('option maxDepth: not a count')
    })
  }

  it('refuses maxDepth outside HTML', () => {
    expect(() => importFormats('x', { from: 'gfm', maxDepth: 2 })).toThrow('option maxDepth: HTML only')
  })
})
