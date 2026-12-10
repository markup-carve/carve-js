// carve-js#5846: ports the 0.1.17 assertions `test/code-block-child-markup.test.ts:26` and
// `test/code-span-child-markup.test.ts:54,59,60`, which bounded HTML import with the caller limits `maxNodes` and
// `maxDepth`. The ruling restores `maxDepth` next to the `maxNodes` of C2-M-114.
import { describe, expect, it } from 'vitest'
import { importDocument as importCore, ImportLimitError } from '../public/index.ts'
import { importDocument as importFormats } from '../public/formats.ts'
import { CarveOptionError } from '../src/options.ts'

function limitOf(run: () => unknown): string {
  try { run() } catch (error) {
    if (error instanceof ImportLimitError) return error.option === 'maxDepth' ? 'depth' : 'nodes'
    throw error
  }
  return 'none'
}

describe('HTML import maxDepth (carve-js#5846)', () => {
  for (const [name, run] of [['core', importCore], ['formats', importFormats]] as const) {
    it(`${name}: refuses an element nested past maxDepth`, () => {
      const input = '<p><code><template><b>x</b></template>word</code></p>'
      expect(limitOf(() => run(input, { from: 'html', maxDepth: 3 }))).toBe('depth')
      expect(limitOf(() => run(input, { from: 'html', maxNodes: 5 }))).toBe('nodes')
      expect(run(input, { from: 'html', maxNodes: 6, maxDepth: 4 }).source).toBe('`word`\n')
      expect(run(input, { from: 'html' }).source).toBe('`word`\n')
    })

    it(`${name}: counts elements only, from the body's top level`, () => {
      const spans = `<pre><code>${'<span>x</span>'.repeat(10)}</code></pre>`
      expect(limitOf(() => run(spans, { from: 'html', maxNodes: 10 }))).toBe('nodes')
      expect(limitOf(() => run(spans, { from: 'html', maxDepth: 2 }))).toBe('depth')
      expect(run(spans, { from: 'html', maxDepth: 3 }).source).toBe(run(spans, { from: 'html' }).source)
      const full = '<!doctype html><html><head><title>t</title></head><body><p>a<b>b</b></p></body></html>'
      expect(limitOf(() => run(full, { from: 'html', maxDepth: 1 }))).toBe('depth')
      expect(run(full, { from: 'html', maxDepth: 2 }).source).toBe(run(full, { from: 'html' }).source)
      expect(limitOf(() => run('text only', { from: 'html', maxDepth: 0 }))).toBe('none')
    })

    it(`${name}: checks the caller budgets before the engine depth guard (carve-js#5906)`, () => {
      const deep = `${'<div>'.repeat(1000)}x${'</div>'.repeat(1000)}`
      expect(limitOf(() => run(deep, { from: 'html', maxDepth: 1 }))).toBe('depth')
      expect(limitOf(() => run(deep, { from: 'html', maxNodes: 10 }))).toBe('nodes')
    })

    it(`${name}: refuses a maxDepth that is not a count`, () => {
      for (const value of [-1, 1.5, '3']) {
        expect(() => run('<p>x</p>', { from: 'html', maxDepth: value as never })).toThrow(CarveOptionError)
      }
    })

    // carve#8001: data/options.json gives maxDepth the default null, which sets no limit, as for maxNodes.
    it(`${name}: reads a null maxDepth as no limit`, () => {
      const input = '<div><p><b>x</b></p></div>'
      expect(run(input, { from: 'html', maxDepth: null }).source).toBe(run(input, { from: 'html' }).source)
    })
  }

  it('refuses maxDepth for a format other than HTML', () => {
    expect(() => importFormats('# x\n', { from: 'gfm', maxDepth: 3 })).toThrow(CarveOptionError)
  })
})
