import { describe, expect, it } from 'vitest'
import { parse, render } from '../src/api.ts'
import { toAnsi, toMarkdown, toPlainText } from '../src/export/index.ts'

describe('the attribute run of an unresolved reference in the exports (carve#7145)', () => {
  const source = 'See [a][]{.c} and ![b][]{.c}.\n'

  it('keeps the run in plain text and ANSI, as the HTML writes it', () => {
    expect(render(source)).toBe('<p>See [a][]{.c} and ![b][]{.c}.</p>')
    for (const write of [toPlainText, toAnsi]) expect(write(parse(source)).output).toBe('See [a][]{.c} and ![b][]{.c}.\n')
  })

  it('keeps the run in Markdown', () => {
    expect(toMarkdown(parse(source)).output).toBe('See [a\\][\\]{.c} and ![b\\][\\]{.c}.\n')
  })

  it('writes ids, classes and key-value attributes of every reference form in the fixed order', () => {
    const tree = parse('[t][k]{.a #i k="x y"} [s][]{#j} ![alt][k]{k=v}\n')
    expect(toPlainText(tree).output).toBe('[t][k]{#i .a k="x y"} [s][]{#j} ![alt][k]{k=v}\n')
    expect(toMarkdown(tree).output).toBe('[t\\][k\\]{#i .a k="x y"} [s\\][\\]{#j} ![alt\\][k\\]{k=v}\n')
  })
})
