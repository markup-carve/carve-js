// carve#8931: the range of a denied destination in an included file is the destination, as in a file rendered alone
// (C2-W-138), counted in that file (C2-N-063).
import { describe, expect, it } from 'vitest'
import { headingNumbers } from '../public/extensions.ts'
import { type Diagnostic, type RenderOptions, renderWithDiagnostics } from '../public/index.ts'
import { virtualResolver } from './support/includes.ts'

const BOM = '\ufeff'

function denied(source: string | Uint8Array, files: Record<string, string> = {}, options: RenderOptions = {}): Diagnostic[] {
  return renderWithDiagnostics(source, { urlPolicy: { allow: ['https'] }, ...options, includes: { resolver: virtualResolver(files) } }).diagnostics
    .filter(({ code }) => code === 'destination-denied')
}

/** The text each entry covers in its file. */
function covered(source: string, files: Record<string, string>, options?: RenderOptions): [string | undefined, string][] {
  return denied(source, files, options).map(({ file, range }) =>
    [file, Buffer.from(file === undefined ? source : files[file]!).subarray(range!.startOffset, range!.endOffset).toString()])
}

const CASES: [string, string, string][] = [
  ['a link', 'ü [a](javascript:x) b\n', 'javascript:x'],
  ['a link with the same URL in its label', '[`file:x` c](file:x)\n', 'file:x'],
  ['an escaped destination', '[a](file:x\\(y\\) "t")\n', 'file:x\\(y\\)'],
  ['an image', 'ü ![a](file:x)\n', 'file:x'],
  ['an autolink', 'ü <file:x>\n', 'file:x'],
  ['a reference', '[a][r]\n\nü\n\n[r]: file:x "t"\n', 'file:x'],
  ['an image reference', '![a][r]\n\n[r]: file:x\n', 'file:x'],
  ['a URL list', 'ü [a](/u){ping="/ok ftp:x"}\n', 'ftp:x'],
  ['a URL list of a definition', '[a][r]\n\nü\n\n[r]: /u {ping="ftp:x"}\n', 'ftp:x'],
  ['a snippet use', '{$s}: [a](file:x)\n\nü {{ $s }}\n', 'file:x'],
  ['a file behind a byte order mark', `${BOM}ü [a](file:x)\n`, 'file:x'],
  ['a file with CRLF', 'ü\r\n\r\n[a](file:x)\r\n', 'file:x'],
  ['a link in a container', '> - ü [a](file:x)\n', 'file:x'],
]

describe('the range of a denied destination in an included file', () => {
  it.each(CASES)('%s', (_, text, destination) => {
    const alone = denied(text).map(({ range }) => range)
    const included = denied('ö\n\n{{ p }}\n', { p: text })
    expect(included.map(({ range }) => range)).toEqual(alone)
    expect(included.map(({ file, includedBy }) => ({ file, includedBy })))
      .toEqual(alone.map(() => ({ file: 'p', includedBy: [{ range: { startOffset: 4, endOffset: 11 } }] })))
    expect(covered('ö\n\n{{ p }}\n', { p: text })).toEqual([['p', destination]])
  })

  it('counts a selection in its file', () => {
    const p = 'ü [a](file:one)\n\n[b](file:two) [c][r]\n\n[r]: file:ref\n'
    expect(covered('{{ p @lines:3-3 }}\n', { p })).toEqual([['p', 'file:two'], ['p', 'file:ref']])
  })

  it('keeps the files apart', () => {
    const files = { p: 'ü [a](file:p1)\n\n{{ q }}\n\n[b](file:p2)\n', q: '[c](file:q)\n' }
    expect(covered('[x](file:top)\n\n{{ p }}\n\n[y](file:end)\n\n{{ q }}\n', files)).toEqual(
      [[undefined, 'file:top'], ['p', 'file:p1'], ['q', 'file:q'], ['p', 'file:p2'], [undefined, 'file:end'], ['q', 'file:q']])
  })

  it('holds after a document transform, under a profile and for a source of bytes', () => {
    const files = { p: '= H\n\nü [a](file:x)\n' }
    expect(covered('{{ p }}\n', files, headingNumbers())).toEqual([['p', 'file:x']])
    expect(covered('{{ p }}\n', files, { profile: 'article' })).toEqual([['p', 'file:x']])
    expect(denied(new TextEncoder().encode('{{ p }}\n'), files).map(({ range }) => range)).toEqual([{ startOffset: 12, endOffset: 18 }])
  })

  it('stays on the reference where the definition stands in another file', () => {
    expect(covered('{{ p }}\n\n[r]: file:x\n', { p: 'ü [a][r]\n' })).toEqual([['p', '[a][r]']])
    expect(covered('{{ p }}\n\n[r]: /u {ping="ftp:x"}\n', { p: 'ü [a][r]\n' })).toEqual([['p', '[a][r]']])
  })
})
