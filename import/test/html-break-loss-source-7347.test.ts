import { expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

function normalized(input: string): { foreignType?: string, range?: unknown }[] {
  return importDocument(input, { from: 'html' }).diagnostics
    .filter(entry => entry.code === 'import-whitespace-normalized')
}

it('carve#7347: attributes a line-ending loss to the changed text node', () => {
  const input = '<em>a\nb</em> c \nd'
  const result = importDocument(input, { from: 'html' })
  expect(result.source).toBe('/a\nb/ c\nd\n')
  expect(normalized(input)).toMatchObject([{
    foreignType: '#text', range: { startOffset: 12, endOffset: 17 },
  }])
})

it('uses the leading text source after an unwrapped element joins the next text node', () => {
  const input = '<p>x<br><picture> a</picture>b</p>'
  const startOffset = input.indexOf(' a')
  expect(normalized(input)).toMatchObject([{
    foreignType: '#text', range: { startOffset, endOffset: startOffset + 2 },
  }])
})

it('keeps the changed text range across 1000 inline, container, and column variants', () => {
  const formats = ['em', 'strong', 's', 'mark', 'span']
  const containers = [['', ''], ['<p>', '</p>'], ['<div>', '</div>'], ['<blockquote><p>', '</p></blockquote>']]
  for (let index = 0; index < 1000; index++) {
    const tag = formats[index % formats.length]!
    const [open, close] = containers[Math.floor(index / 5) % containers.length]!
    const shift = 'x'.repeat(Math.floor(index / 20) % 10)
    const tail = ` c${Math.floor(index / 200)} \nd${index % 5}`
    const input = `${open}${shift}<${tag}>a\nb</${tag}>${tail}${close}`
    const startOffset = Buffer.byteLength(input.slice(0, input.indexOf(tail)))
    expect(normalized(input)).toMatchObject([{
      foreignType: '#text', range: { startOffset, endOffset: startOffset + Buffer.byteLength(tail) },
    }])
  }
})
