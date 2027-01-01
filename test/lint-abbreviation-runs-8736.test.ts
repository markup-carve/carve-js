// carve#8736: an abbreviation is plain text in the source, so the marks around it are text beside text (C2-I-049).
import { describe, expect, it } from 'vitest'
import { fix, lint } from '../public/index.ts'

const DEFINITION = '\n\n*[HTML]: H\n'
const findings = (text: string): [string, number, number][] => lint(text + DEFINITION)
  .map(({ code, range }) => [code, range!.startOffset, range!.endOffset])

describe('foreign marks around an abbreviation', () => {
  it.each([
    ['**HTML**', 'markdown-strong-double-star', 0, 8, '*HTML*'],
    ['x **a HTML**', 'markdown-strong-double-star', 2, 12, 'x *a HTML*'],
    ['~~HTML b~~', 'markdown-strikethrough-double-tilde', 0, 10, '{~HTML b~}'],
  ] as const)('%s', (text, code, from, to, fixed) => {
    expect(findings(text)).toEqual([[code, from, to]])
    expect(fix(text + DEFINITION).output).toBe(fixed + DEFINITION)
  })

  it.each(['HTML', '*HTML*', '**`HTML` HTML', 'a ** HTML ** b'])('reports nothing for %j', (text) => {
    expect(findings(text)).toEqual([])
  })
})
