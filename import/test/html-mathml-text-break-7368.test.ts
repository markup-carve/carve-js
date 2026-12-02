import { expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

it('carve#7368: MathML text uses inline line-break normalization and attributes its loss', () => {
  const result = importDocument('<math><mi>c \nd</mi></math>', { from: 'html' })
  expect(result.source).toBe('c\nd\n')
  expect(result.diagnostics.map(({ code, foreignType, range }) => ({ code, foreignType, range })))
    .toEqual([
      { code: 'import-element-mapped', foreignType: 'math', range: { startOffset: 0, endOffset: 26 } },
      { code: 'import-whitespace-normalized', foreignType: '#text', range: { startOffset: 10, endOffset: 14 } },
    ])
})

it('normalizes 1000 nested MathML text variants across line-edge whitespace', () => {
  for (let depth = 0; depth < 10; depth++) {
    for (let before = 0; before < 10; before++) {
      for (let after = 0; after < 10; after++) {
        const open = '<mrow>'.repeat(depth)
        const close = '</mrow>'.repeat(depth)
        const input = `<math>${open}<mi>c${' '.repeat(before)}\n${'\t'.repeat(after)}d</mi>${close}</math>`
        const result = importDocument(input, { from: 'html' })
        expect(result.source, input).toBe('c\nd\n')
        expect(result.diagnostics.map(entry => entry.code), input).toEqual(before || after
          ? ['import-element-mapped', 'import-whitespace-normalized'] : ['import-element-mapped'])
      }
    }
  }
})
