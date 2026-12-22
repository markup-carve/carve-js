// C2-A-082, C2-B-138 (carve#8511): the comment between a closed quote and its caption is the last child of the quote.
import { describe, expect, it } from 'vitest'
import type { BlockQuoteNode, DocumentNode, DivNode } from '../src/ast.ts'
import { format, parse, render } from '../src/index.ts'

const types = (nodes: readonly { type: string }[]) => nodes.map((node) => node.type)

function quoteOf(document: DocumentNode): BlockQuoteNode {
  const quote = document.children[0]
  if (quote?.type !== 'block_quote') throw new Error('expected a quote')
  return quote
}

function divOf(document: DocumentNode): DivNode {
  const div = document.children[0]
  if (div?.type !== 'div') throw new Error('expected a div')
  return div
}

describe('a comment between a closed quote and its caption', () => {
  it.each([
    ['> ```\n%% k\n^ c\n', ['code_block', 'comment'], '> ```\n> ```\n> %% k\n^ c\n'],
    ['::: >\nx\n:::\n%% k\n^ c\n', ['paragraph', 'comment'], '::: >\nx\n\n%% k\n:::\n^ c\n'],
    ['> ```\n%% k\n%% l\n^ c\n', ['code_block', 'comment', 'comment'], '> ```\n> ```\n> %% k\n> %% l\n^ c\n'],
    ['::: >\n:::\n%% k\n^ c\n', ['comment'], '::: >\n%% k\n:::\n^ c\n'],
    // C2-B-138: inside the fence the list would read the comment in, so it keeps its place below the closer.
    ['::: >\n- x\n:::\n%% k\n%% l\n^ c\n', ['list', 'comment', 'comment'], '::: >\n- x\n:::\n%% k\n%% l\n^ c\n'],
    ['::: >\n:: t\n: d\n:::\n%% k\n^ c\n', ['definition_list', 'comment'], '::: >\n:: t\n: d\n:::\n%% k\n^ c\n'],
    ['> ::: >\n> - x\n> :::\n> %% k\n> ^ c\n', ['block_quote'], '> ::: >\n> - x\n> :::\n> %% k\n> ^ c\n'],
  ])('is a child of the quote in %j', (source, children, formatted) => {
    const document = parse(source)
    expect(types(document.children)).toEqual(['block_quote'])
    const quote = quoteOf(document)
    expect(types(quote.children)).toEqual(children)
    expect(format(source)).toBe(formatted)
    expect(format(formatted)).toBe(formatted)
    expect(render(formatted)).toBe(render(source))
    expect(render(source)).toContain('<figcaption>c</figcaption>')
  })

  it('stays after the quote when no caption follows', () => {
    expect(types(parse('::: >\nx\n:::\n%% k\n').children)).toEqual(['block_quote', 'comment'])
    expect(types(parse('::: >\nx\n:::\n%% k\n\n^ c\n').children)).toEqual(['block_quote', 'comment', 'paragraph'])
  })

  // C2-A-144, C2-A-154: the div reaches to the end of the caption, also below a code block, whose comment is its sibling.
  it.each([
    [':::\n> ```\n%% k\n^ c\n', ['block_quote']],
    [':::\n```\nx\n```\n%% k\n^ c\n', ['code_block', 'comment']],
    [':::\n```\nx\n```\n%% k\n%% l\n^ c\n', ['code_block', 'comment', 'comment']],
    [':::\n``` csv {table}\n1,2\n```\n%% k\n^ c\n', ['table', 'comment']],
  ])('lies inside an unclosed div in %j', (source, children) => {
    const div = divOf(parse(source))
    expect(types(div.children)).toEqual(children)
    expect(div.pos?.endOffset).toBe(source.length - 1)
  })
})
