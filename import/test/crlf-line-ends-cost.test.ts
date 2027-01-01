import { expect, it } from 'vitest'
import { importDocument, type Format } from '../src/index.ts'

const body = 'b\r\n'.repeat(3000)
const inputs: [string, Format, string][] = [
  ['an unclosed fence', 'gfm', `---\r\nk: a\r\n${body}`],
  ['an unclosed TOML fence', 'gfm', `+++\r\nk = 1\r\n${body}`],
  ['an unclosed typed fence', 'gfm', `--- yaml\r\nk: a\r\n${body}`],
  ['an unclosed fence in Djot', 'djot', `---\r\nk: a\r\n${body}`],
  ['a definition between two indented code blocks', 'gfm', `    a\r\n${'\r\n'.repeat(3000)}[r]: /u\r\n\r\n    b\r\n`],
]

it.each(inputs)('reads %s with CRLF line ends like LF', (_, from, input) => {
  const { tree, source } = importDocument(input, { from })
  const plain = importDocument(input.replaceAll('\r\n', '\n'), { from })
  expect(tree.children.length).toBeGreaterThan(0)
  expect(source).toBe(plain.source)
}, 10_000)
