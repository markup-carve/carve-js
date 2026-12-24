// C2-M-038: a `<br>` in a cell without blocks is a hard break, which the writer spells with a continuation row.
import { expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'

const cells = (html: string): string => `<table><tr>${html}</tr></table>`
const SPACE = 'import-whitespace-normalized'

it.each([
  ['<td>a<br>b<br>c</td><td>x<br>y</td>', '| a\\ | x\\ |\n+ b\\ | y |\n+ c | |\n', []],
  ['<th>a<br>b</th>', '|= a\\ |\n+ b |\n', []],
  ['<td>a<br><br>b</td>', '| a\\ |\n+ \\ |\n+ b |\n', []],
  ['<td><b>a</b><br><i>b</i></td>', '| *a*\\ |\n+ /b/ |\n', []],
  ['<td><b>a<br>b</b></td>', '| *a*\\ |\n+ *b* |\n', ['structure-unspellable']],
  ['<td>a<br>\nb</td>', '| a\\ |\n+ b |\n', [SPACE]],
  ['<td>a\n<br>b</td>', '| a\\ |\n+ b |\n', [SPACE]],
  ['<td>a\nb</td>', '| a b |\n', [SPACE]],
  ['<td>a\nb<br>c</td>', '| a b\\ |\n+ c |\n', [SPACE]],
  ['<td><br>a</td>', '| a |\n', [SPACE]],
  ['<td>a<br></td>', '| a |\n', [SPACE]],
  ['<td><br></td>', '| |\n', [SPACE]],
  ['<td><p>a<br>b</p></td>', '| a b |\n', ['structure-unspellable']],
])('imports %j', (html, source, codes) => {
  const result = importDocument(cells(html), { from: 'html' })
  expect(result.source).toBe(source)
  expect(result.diagnostics.map(entry => entry.code)).toEqual(codes)
})
