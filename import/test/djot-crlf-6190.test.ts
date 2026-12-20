// carve-js#6190 (ruled): a CRLF is one Djot line ending, so a CRLF input imports as its LF twin, with no diagnostic.
import { expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

function imported(input: string): [string, string[]] {
  const result = importDocument(input, { from: 'djot' })
  return [result.source, result.diagnostics.map(entry => `${entry.code}: ${entry.message}`)]
}

it('imports the wrapped attribute line of the ticket with no diagnostic', () => {
  expect(imported('{a="b\r\nc"}\nx\n')).toEqual(['\\{a=“b\nc”\nx\n', []])
})

it.each([
  '{a="b\nc"}\nx\n',
  '{a="b\n\nc"}\n',
  '{a="b\nc\nd"}\n',
  '- {a="b\n\n   c"}\n',
  '- {a=b\n   c}\n',
  '1. {a="b\n   c"}\n   x\n',
  '> {a="b\n> c"}\n',
  'p\n\n{#i .c\nk=v}\n',
  '[t]{a="b\nc"}\n',
  '_{a="b\nc"}_\n',
  'x {a="b\nc"} y\nz\n',
])('imports CRLF as the LF twin of %j', (lf) => {
  const twin = imported(lf)
  expect(imported(lf.replaceAll('\n', '\r\n'))).toEqual(twin)
  expect(imported(lf.replace('\n', '\r\n'))).toEqual(twin)
})

it('keeps construct ranges on the CRLF input', () => {
  const input = '# h\r\n\r\n> q\r\n> r\r\n\r\n`a`\r\n'
  const constructs = importDocument(input, { from: 'djot', constructs: true }).constructs ?? []
  expect(constructs.map(entry => input.slice(entry.range.startOffset, entry.range.endOffset)))
    .toEqual(['# h\r\n', '> q\r\n> r\r\n\r\n', '`a`'])
})
