// C2-W-088, C2-W-117: a backtick in front of a line comment does not pair with one that the comment takes (carve#8887).
import { describe, expect, it } from 'vitest'
import type { Block, DocumentNode, Inline } from '../src/ast.ts'
import { render, writeWithDiagnostics } from '../src/index.ts'

const text = (value: string): Inline => ({ type: 'text', value })
const comment: Inline = { type: 'comment', form: 'line', value: 'q' }
const image: Inline = { type: 'image', src: 'u', alt: 'a' }
const code: Inline = { type: 'code', value: 'b' }
const raw: Inline = { type: 'raw_inline', format: 'html', value: '<b>' }
const strong = (...children: Inline[]): Inline => ({ type: 'strong', children })
const paragraph = (...children: Inline[]): Block => ({ type: 'paragraph', children })

function write(block: DocumentNode['children'][number]): [string, string[]] {
  const tree: DocumentNode = { type: 'document', astVersion: '3.0', children: [block] }
  const { source, diagnostics } = writeWithDiagnostics(tree)
  return [source, diagnostics.map(({ code: name, path }) => `${name} ${path}`)]
}

describe('a backtick in front of a line comment', () => {
  it('takes a backslash, so the image behind it stays', () => {
    const [source, losses] = write(paragraph(text('`x`'), image, comment, code, strong(text('a'))))
    expect(source).toBe('\\`x\\`![a](u) %% q`b`*a*\n')
    expect(render(source).trim()).toBe('<p>`x`<img src="u" alt="a"></p>')
    const at = '/children/0/children'
    expect(losses).toEqual([`field-unspellable ${at}/2/value`, `structure-unspellable ${at}/3`, `structure-unspellable ${at}/4`,
      `field-unspellable ${at}/4/children/0/value`])
  })

  it.each<[string, Inline[], string]>([
    ['a code span and an image', [text('`x`w'), comment, code, image], '\\`x\\`w %% q`b`![a](u)'],
    ['a raw node and an image', [text('`x`w'), comment, raw, image], '\\`x\\`w %% q`<b>`{=html}![a](u)'],
    ['a code span and a strong node', [text('`x`w'), comment, code, strong(text('a'))], '\\`x\\`w %% q`b`*a*'],
    ['the closer of the node around it', [text('`x`w'), strong(comment, code), image], '\\`x\\`w{* %% q`b`*}![a](u)'],
  ])('takes one where the comment takes %s', (_name, children, source) => {
    expect(write(paragraph(...children))[0]).toBe(`${source}\n`)
  })

  it('takes one in a heading and in a cell', () => {
    const children = [text('`x`w'), comment, code, image]
    expect(write({ type: 'heading', level: 1, children })[0]).toBe('= \\`x\\`w %% q`b`![a](u)\n')
    expect(write({
      type: 'table',
      columns: [{ type: 'table_column' }],
      children: [{ type: 'table_body', children: [{ type: 'table_row', children: [
        { type: 'table_cell', header: false, children: [{ type: 'cell_paragraph', children }] },
      ] }] }],
    })[0]).toBe('| \\`x\\`w %% q`b`![a](u) |\n')
  })

  it('takes one where the cell goes on in a continuation row', () => {
    const children: Inline[] = [text('`x`w'), comment, code, { type: 'hard_break' }, image, { type: 'code', value: 'y' }]
    expect(write({
      type: 'table',
      columns: [{ type: 'table_column' }],
      children: [{ type: 'table_body', children: [{ type: 'table_row', children: [
        { type: 'table_cell', header: false, children: [{ type: 'cell_paragraph', children }] },
      ] }] }],
    })[0]).toBe('| \\`x\\`w %% q`b`\\ |\n+ ![a](u)`y` |\n')
  })

  it('takes one in a snippet, where the comment takes the nodes behind a break too', () => {
    const children: Inline[] = [text('`x`w'), comment, code, image, { type: 'soft_break' }, image]
    const [source, losses] = write({ type: 'snippet_definition', name: 'n', children })
    expect(source).toBe('{$n}: \\`x\\`w %% q`b`![a](u) ![a](u)\n')
    expect(losses.map((loss) => loss.replace('-unspellable /children/0/children/', ' ')))
      .toEqual(['field 1/value', 'structure 2', 'structure 3', 'structure 4', 'structure 5'])
  })

  it('takes one where metadata that is not written holds a comment and a break', () => {
    const [source] = write(paragraph(
      { type: 'text', value: '`x`w', metadata: { title: [comment] } }, image, image, comment,
      { type: 'code', value: 'b', metadata: { title: [{ type: 'soft_break' }] } }, strong(text('z')),
    ))
    expect(source).toBe('\\`x\\`w![a](u)![a](u) %% q`b`*z*\n')
  })

  it('leaves the nodes on the next line as they are', () => {
    expect(write(paragraph(text('`x`w'), comment, code, image, { type: 'soft_break' }, text('z`y'), code))[0])
      .toBe('\\`x\\`w %% q`b`![a](u)\nz\\`y`b`\n')
  })
})
