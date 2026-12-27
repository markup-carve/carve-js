// C2-I-024, C2-W-117: a line comment that starts a paragraph is lost as a node, and each node that it takes has a report (carve#8886).
import { describe, expect, it } from 'vitest'
import type { Block, DocumentNode, Inline } from '../src/ast.ts'
import { writeWithDiagnostics } from '../src/index.ts'

const text = (value: string): Inline => ({ type: 'text', value })
const comment = (value = 'q'): Inline => ({ type: 'comment', form: 'line', value })
const image: Inline = { type: 'image', src: 'u', alt: 'a' }
const raw: Inline = { type: 'raw_inline', format: 'html', value: '<b>' }
const soft: Inline = { type: 'soft_break' }
const hard: Inline = { type: 'hard_break' }
const link: Inline = { type: 'link', href: 'u', children: [text('a')] }
const paragraph = (...children: Inline[]): Block => ({ type: 'paragraph', children })

/** The source of the blocks, and their losses with the paths below the first block. */
function write(...children: DocumentNode['children']): [string, string[]] {
  const tree: DocumentNode = { type: 'document', astVersion: '3.0', children }
  const { source, diagnostics } = writeWithDiagnostics(tree)
  return [source, diagnostics.map(({ code, path }) => `${code[0]} ${path?.replace('/children/0/children/', '')}`)]
}

describe('a line comment that starts a paragraph', () => {
  it.each<[string, Inline[], string, string[]]>([
    ['an image', [comment(), image], '%% q![a](u)', ['s 0', 's 1']],
    ['a raw node', [comment(), raw], '%% q`<b>`{=html}', ['s 0', 's 1']],
    ['a link and its text', [comment(), link], '%% q[a](u)', ['s 0', 's 1', 'f 1/children/0/value']],
    ['another comment and an image', [comment(), comment('r'), image], '%% q %% r![a](u)', ['s 0', 's 1', 's 2']],
    ['a hard break', [comment(), hard, image], '%% q\\\n![a](u)', ['s 0', 's 1']],
    ['an image and the hard break behind it', [comment(), image, hard, raw], '%% q![a](u)\\\n`<b>`{=html}', ['s 0', 's 1', 's 2']],
  ])('takes %s', (_name, children, source, losses) => {
    expect(write(paragraph(...children))).toEqual([`${source}\n`, losses])
  })

  it('takes nothing below its line', () => {
    expect(write(paragraph(comment(), soft, image))).toEqual(['%% q\n![a](u)\n', ['s 0']])
    expect(write(paragraph(comment(), image, soft, raw))).toEqual(['%% q![a](u)\n`<b>`{=html}\n', ['s 0', 's 1']])
    expect(write(paragraph(comment()), paragraph(text('b'), image))).toEqual(['%% q\n\nb![a](u)\n', ['s 0']])
  })

  it('takes the nodes on a later line as well', () => {
    expect(write(paragraph(comment(), image, soft, comment('r'), image)))
      .toEqual(['%% q![a](u)\n%% r![a](u)\n', ['s 0', 's 1', 's 3', 's 4']])
  })

  it('takes all that stands behind it in a snippet, whose breaks are spaces', () => {
    const snippet = (...children: Inline[]): DocumentNode['children'][number] => ({ type: 'snippet_definition', name: 'n', children })
    expect(write(snippet(text('a'), comment(), image, soft, image)))
      .toEqual(['{$n}: a %% q![a](u) ![a](u)\n', ['f 1/value', 's 2', 's 3', 's 4']])
    expect(write(snippet(text('a'), comment(), text('b\nc'), image)))
      .toEqual(['{$n}: a %% qb c![a](u)\n', ['f 1/value', 'f 2/value', 's 3']])
  })

  it('takes nothing where a code span in front takes its percent signs', () => {
    const group: Inline = { type: 'citation_group', raw: '`', children: [] }
    expect(write(paragraph(group, comment('hi`'), image, comment(), image)))
      .toEqual(['` %% hi`![a](u) %% q![a](u)\n', ['s 0', 's 1', 'f 3/value', 's 4']])
  })

  it('takes the nodes in a container', () => {
    expect(write({ type: 'block_quote', children: [paragraph(comment(), image)] }))
      .toEqual(['> %% q![a](u)\n', ['s 0/children/0', 's 0/children/1']])
  })
})

it('takes nothing where a caption leaves the comment block out', () => {
  const children: Block[] = [{ type: 'comment', form: 'line', value: 'q' }, paragraph(text('b'), image)]
  const [source, losses] = write({
    type: 'paragraph', role: 'image', children: [{ type: 'image', src: 'i', alt: 'x' }], caption: { type: 'caption', children },
  })
  expect(source).toBe('![x](i)\n^ b![a](u)\n')
  expect(losses.filter((loss) => loss.endsWith('/caption/children/1/children/1'))).toEqual([])
})
