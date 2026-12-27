// C2-T-077: a bracket that opens no tag is text, and only its own closer ends a protected tag.
import { expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

const source = (input: string, from: 'bbcode' | 'html' = 'bbcode'): string => importDocument(input, { from }).source

it.each([
  ['[code]s = "[a b";[/code]\n\n[b]Next[/b]', '```\ns = "[a b";\n```\n\n*Next*\n'],
  ['[code]print("[")[/code]\n[b]OK[/b]', '```\nprint("[")\n```\n\n*OK*\n'],
  ['[c][b=[/c] [i]y[/i]', '`[b=` /y/\n'],
  ['a [ [b]x[/b] c', 'a [ *x* c\n'],
  ['see [1 [b]x[/b]', 'see [1 *x*\n'],
  ['[url http://x.org]t[/url]', '[t](http://x.org)\n'],
  ['[c]x[/c ] y', '`x` y\n'],
  ['[b]x[/b] [a "[a "', '*x* [a \\"[a \\"\n'],
])('reads %j', (input, output) => {
  expect(source(input)).toBe(output)
})

it.each(['[a "', '[b=x'])('reads 60,000 open %j without a scan to the end from each', (opener) => {
  const started = process.cpuUsage()
  source(opener.repeat(60_000))
  const used = process.cpuUsage(started)
  // Quadratic, this took more than 20 seconds; linear, it takes well under one.
  expect((used.user + used.system) / 1_000).toBeLessThan(6_000)
}, 60_000)

it('C2-M-039: a span number may stand behind a form feed', () => {
  expect(source('<table><tr><td colspan="&#12;2">x<td>y</tr></table>', 'html')).toBe('| x | < | y |\n')
})
