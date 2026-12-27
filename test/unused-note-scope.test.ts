// A reference in a note that no reference uses reads the definitions of its own file (C2-A-109, C2-N-053, C2-N-092).
import { describe, expect, it } from 'vitest'
import { parse } from '../src/index.ts'
import { toMarkdown, toPlainText } from '../src/export/index.ts'
import { includes } from './support/includes.ts'
import { LINEARITY_LIMIT, linearityExcess } from './support/linearity.ts'

const read = (source: string, files: Record<string, string>): ReturnType<typeof parse> => parse(source, { includes: includes(files) })
const SNIPPET = '{$t}: [l][r]\n\n[r]: /c\n'

describe('a reference in an unused note', () => {
  it.each(['x', 'x[^n]'])('resolves a snippet copy in the file of the snippet, with the text %s', (text) => {
    const tree = read(`{{ c }}\n\n${text}\n\n[^n]: note {{ $t }}\n`, { c: SNIPPET })
    expect(toMarkdown(tree).output).toBe(`${text}\n\n[^n]: note [l](/c)\n`)
    expect(toPlainText(tree).output).toContain('[^n]: note l\n')
  })

  it.each(['x', 'x[^n]'])('resolves an included file in its own scope, with the text %s', (text) => {
    const tree = read(`${text}\n\n[^n]: note\n\n    {{ d }}\n\n[r]: /root\n`, { d: '[l][r]\n\n[r]: /d\n' })
    expect(toMarkdown(tree).output).toContain('[l](/d)')
  })

  it('leaves the scope of a snippet copy behind it', () => {
    const tree = read('{{ e }}\n\n{$t}: [l][r]\n\n[r]: /root\n', { e: 'y\n\n[^n]: {{ $t }} [r][]\n\n[r]: /e\n' })
    expect(toMarkdown(tree).output).toBe('y\n\n[^n]: [l](/root) [r](/e)\n')
  })

  it('reads the definitions of an included file once for all its snippet copies', () => {
    const treeOf = (count: number): ReturnType<typeof parse> => {
      const definitions = Array.from({ length: count }, (_, at) => `[r${at}]: /c${at}\n`).join('')
      return read('x\n\n[^n]: note\n\n    {{ d }}\n', { d: `{$t}: [l][r0]\n\n${definitions}\n${'{{ $t }} '.repeat(count)}\n` })
    }
    const small = treeOf(500)
    const large = treeOf(4000)
    expect(toMarkdown(large).output.split('[l](/c0)')).toHaveLength(4001)
    expect(linearityExcess(() => toMarkdown(small), () => toMarkdown(large), 8)).toBeLessThan(LINEARITY_LIMIT)
  })
})
