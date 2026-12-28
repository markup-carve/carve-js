// C2-W-040, C2-W-088, C2-W-117: the text below a lost title keeps its escapes (carve#8888).
import { describe, expect, it } from 'vitest'
import type { Block, DocumentNode, Inline } from '../src/ast.ts'
import { render, writeWithDiagnostics } from '../src/index.ts'
import { writeWithLossBudget } from '../src/write.ts'

const text = (value: string): Inline => ({ type: 'text', value })
const raw: Inline = { type: 'raw_inline', format: 'html', value: 'a' }
const paragraph = (...children: Inline[]): Block => ({ type: 'paragraph', children })
const below = paragraph(text('`}'), raw)
const title = [text('a\n')]

function write(...children: Block[]): [string, string[]] {
  const tree: DocumentNode = { type: 'document', astVersion: '3.0', children }
  const { source, diagnostics } = writeWithDiagnostics(tree)
  return [source, diagnostics.map(({ code, path }) => `${code} ${path}`)]
}

const losses = ['field-unspellable /children/0/title', 'field-unspellable /children/0/title/0/value']

describe('below a title that is lost', () => {
  it('a backtick keeps its escape', () => {
    const [source, reports] = write({ type: 'div', title, children: [below] })
    expect(source).toBe(':::\n\\`}`a`{=html}\n:::\n')
    expect(reports).toEqual(losses)
    expect(render(source).trim()).toBe('<div>\n  <p>`}a</p>\n</div>')
  })

  it('each block keeps its escapes', () => {
    const [source, reports] = write({ type: 'div', title, children: [paragraph(text('x')), paragraph(text('- x')), below] })
    expect(source).toBe(':::\nx\n\n\\- x\n\n\\`}`a`{=html}\n:::\n')
    expect(reports).toEqual(losses)
  })

  it('so does the text where the title holds a break, and in an admonition and a quote', () => {
    const broken: Inline[] = [text('a'), { type: 'soft_break' }, text('b')]
    expect(write({ type: 'div', title: broken, children: [below] })).toEqual([':::\n\\`}`a`{=html}\n:::\n', losses.slice(0, 1)])
    expect(write({ type: 'admonition', kind: 'note', title, children: [below] })).toEqual(['::: note\n\\`}`a`{=html}\n:::\n', losses])
    expect(write({ type: 'block_quote', children: [{ type: 'div', title, children: [below] }] })[0])
      .toBe('> :::\n> \\`}`a`{=html}\n> :::\n')
  })

  it('the opener keeps its class and its label', () => {
    const lines = paragraph(text('a'), { type: 'hard_break' }, text('b`'), raw)
    expect(write({ type: 'div', attrs: { classes: ['hardbreaks'] }, title, children: [lines] }))
      .toEqual(['::: hardbreaks\na\\\nb\\``a`{=html}\n:::\n', losses])
    expect(write({ type: 'div', title, groupLabel: 'l', children: [below] })).toEqual(['::: [l]\n\\`}`a`{=html}\n:::\n', losses])
  })

  it('the reports of the blocks stay beside those of each title', () => {
    const lost = (): Block => ({ type: 'div', title: [text('a\n')], children: [paragraph(text('`}'), raw)] })
    const [source, reports] = write(lost(), { type: 'div', title: [text('t')], children: [paragraph(text('q\nr'))] }, lost())
    expect(source).toBe(':::\n\\`}`a`{=html}\n:::\n\n::: "t"\nq\nr\n:::\n\n:::\n\\`}`a`{=html}\n:::\n')
    expect(reports).toEqual([...losses, 'field-unspellable /children/1/children/0/children/0/value',
      'field-unspellable /children/2/title', 'field-unspellable /children/2/title/0/value'])
  })

  it('the reports of one opener keep their order', () => {
    expect(write({ type: 'div', title, groupLabel: ']', children: [below] })[1])
      .toEqual([losses[0], 'field-unspellable /children/0/groupLabel', losses[1]])
  })

  it('a budget counts each dropped loss once', () => {
    const strong = (): Inline => ({ type: 'strong', attrs: { keyValues: [['k', 'a\nb']] }, children: [text('c')] })
    const tree = (): DocumentNode => ({ type: 'document', astVersion: '3.0', children: [
      { type: 'div', title: [text('a\n'), strong()], children: [paragraph(strong()), paragraph(strong())] }] })
    const all = writeWithDiagnostics(tree()).diagnostics.map(({ path }) => path)
    const values = all.filter((path) => path?.includes('/keyValues/'))
    expect(values).toHaveLength(3)
    for (const keep of [0, 1, 2, 3]) {
      const { output, dropped } = writeWithLossBudget(tree(), { allowed: new Set(), keep })
      const paths = output.diagnostics.map(({ path }) => path)
      expect(paths.length + dropped).toBe(all.length)
      expect(paths.filter((path) => path?.includes('/keyValues/')).slice(0, keep)).toEqual(values.slice(0, keep))
    }
  })

  it('a run of private-use characters stays', () => {
    const run = Array.from({ length: 6000 }, (_, at) => String.fromCodePoint(0xe100 + at)).join('')
    expect(write({ type: 'div', title, children: [paragraph(text(run)), below] })[0])
      .toBe(`:::\n${run}\n\n\\\`}\`a\`{=html}\n:::\n`)
  })
})
