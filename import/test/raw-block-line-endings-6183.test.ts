import { expect, it } from 'vitest'
import { importDocument, type Format } from '../src/index.ts'

const read = (input: string, from: Format) => {
  const { source, diagnostics } = importDocument(input, { from })
  return { source, codes: diagnostics.map(({ code }) => code) }
}

const BLOCKS = [
  'a\n\n<div>\nb\n</div>\n\nc\n', '<!-- a\nb -->\n\nc\n', '<details>\n<summary>s</summary>\n\nx\n\n</details>\n', '<pre>\na\n\nb\n</pre>\n',
  '> <div>\n> b\n> </div>\n', '- a\n\n  <div>\n  b\n  </div>\n', '[^1]\n\n[^1]: a\n\n    <div>\n    b\n    </div>\n', '<?php\nx\n?>\n',
]

it.each(['markdown', 'gfm'] as const)('C2-B-010: a raw block of %s is the same with any line ending (#6183)', from => {
  expect(read(BLOCKS[0]!, from).source).toBe('a\n\n```=html\n<div>\nb\n</div>\n```\n\nc\n')
  for (const block of BLOCKS) for (const end of ['\r\n', '\r']) {
    expect(read(block.replaceAll('\n', end), from), JSON.stringify([block, end])).toEqual(read(block, from))
  }
})

it('C2-B-010: a Djot raw block is the same with CRLF (#6183)', () => {
  const block = '``` =html\n<b>\nx\n```\n'
  expect(read(block.replaceAll('\n', '\r\n'), 'djot')).toEqual(read(block, 'djot'))
})
