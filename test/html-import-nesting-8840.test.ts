// carve#8840: the HTML import stops parsing once its tree is certain to exceed the depth limit, since parse5 walks its
// open elements for each block start tag. An input the import accepts is still parsed to its end.
import { describe, expect, it } from 'vitest'
import { importDocument, ImportLimitError } from '../import/src/index.ts'

const REFUSED = 'Foreign input exceeds the engine tree depth limit of 616'
const source = (input: string): string => importDocument(input, { from: 'html' }).source

describe('deeply nested HTML (carve#8840)', () => {
  // Parsed to the end, each of these takes minutes or runs out of memory.
  for (const [name, input] of [
    ['blocks', '<div>'.repeat(100_000)],
    ['blocks in a formatting element', `<b>${'<div>'.repeat(100_000)}`],
    ['lists', '<ul><li>'.repeat(50_000)],
    ['tables', '<table><tr><td>'.repeat(30_000)],
    ['links around blocks', '<a href="x"><div>'.repeat(50_000)],
    ['open formatting elements in paragraphs', Array.from({ length: 20_000 }, (_, at) => `<p><b id="${at}">x`).join('')],
    ['a full document', `<!doctype html><title>t</title><body>${'<div>'.repeat(100_000)}<frameset>`],
  ] as const) {
    it(`refuses ${name}`, () => { expect(() => source(`${input}<img src="g.png">`)).toThrow(REFUSED) })
  }

  it('names a caller limit before the engine limit', () => {
    const deep = `<!doctype html>${'<div>'.repeat(20_000)}`
    for (const limit of [{ maxDepth: 5 }, { maxDepth: 616 }, { maxNodes: 100 }]) {
      expect(() => importDocument(deep, { from: 'html', ...limit })).toThrow(ImportLimitError)
    }
  })

  it('accepts a tree that a later token makes shallower', () => {
    // `</b>` moves the blocks out of the spans.
    const chain = `<b>${'<span>'.repeat(600)}<div>${'<span>'.repeat(100)}`
    expect(source(`${chain}x</b>`)).toContain('x')
    expect(() => source(`${chain}x`)).toThrow(REFUSED)
    // A frameset replaces the body.
    expect(source(`<!doctype html>${'<div>'.repeat(700)}<frameset>`)).toBe('\n')
    expect(() => source(`${'<div>'.repeat(700)}<frameset>`)).toThrow(REFUSED)
    // The white space before it opens the elements that pass the limit.
    const bold = Array.from({ length: 610 }, (_, at) => `<b id="${at}">`).join('')
    expect(source(`<!doctype html><p>${bold}</p>${'<div>'.repeat(100)} <frameset></frameset><noframes>hello</noframes>`))
      .toBe('[hello]{}\n')
  })

  it('counts an SVG or MathML `template` element as one without content', () => {
    for (const tag of ['svg', 'math']) {
      const input = `<${tag}><template>x</template></${tag}>`
      expect(importDocument(input, { from: 'html', maxDepth: 9 }).source).toBe(source(input))
    }
  })
})
