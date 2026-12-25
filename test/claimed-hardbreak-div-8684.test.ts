// carve#8684: a claimed hard-break div keeps its name on its opener, and then takes a backslash at its line ends (C2-W-081).
import { describe, expect, it } from 'vitest'
import { type BlockExtensionNode, type DocumentNode, formatWithDiagnostics, parse, writeWithDiagnostics } from '../src/index.ts'
import { detailsExtension, spoilerBlockExtension } from '../src/extensions/standard/details.ts'

const details = { extensions: [detailsExtension] }
const both = { extensions: [spoilerBlockExtension, detailsExtension] }
const breaks = [{ type: 'paragraph', children: [{ type: 'text', value: 'a' }, { type: 'hard_break' }, { type: 'text', value: 'b' }] }]

function record(document: DocumentNode): BlockExtensionNode['source'] {
  return (document.children[0] as BlockExtensionNode).source
}

describe('carve#8684: a claimed hard-break div', () => {
  it('C2-W-081: keeps the inner claim, with a backslash at the line end and no report', () => {
    const output = formatWithDiagnostics(':::: details\n{.hardbreaks}\n::: details\nterm\n: para\n:::\n::::\n', details)
    expect(output.source).toBe(':::: details\n{.hardbreaks}\n::: details\nterm\\\n: para\n:::\n::::\n')
    expect(output.diagnostics).toEqual([])
  })

  it('C2-X-023: keeps the claim around a titled hard-break div, both with the class (carve#8674)', () => {
    const output = formatWithDiagnostics('{.hardbreaks}\n:::: details\n{.hardbreaks}\n::: box "t"\na\nb\n:::\n::::\n', both)
    expect(output.source).toBe('{.hardbreaks}\n:::: details\n{.hardbreaks}\n::: box "t"\na\\\nb\n:::\n::::\n')
    expect(output.diagnostics).toEqual([])
  })

  it('C2-X-026: records the outer and the inner div with the name on the opener', () => {
    const outer = parse(':::: spoiler\n{.hardbreaks}\n::: details\nterm\n: para\n:::\n::::\n', both)
    expect(record(outer)?.body).toBe('{.hardbreaks}\n::: details\nterm\\\n: para\n:::\n')
    const inner = (outer.children[0] as BlockExtensionNode).slots?.body?.[0] as BlockExtensionNode
    expect(inner.source?.body).toBe('term\\\n: para\n')
  })

  it('C2-L-034: writes a supplied div with a name in the class form', () => {
    const tree = { type: 'document', astVersion: '3.0', children: [{ type: 'div', attrs: { classes: ['box', 'hardbreaks'] }, children: breaks }] }
    expect(writeWithDiagnostics(tree as DocumentNode).source).toBe('{.hardbreaks}\n::: box\na\\\nb\n:::\n')
  })

  it.each([
    ['a div with only the class', '{.x}\n::: \\\na\nb\n:::\n', {}],
    ['an authored opener below a claimable class', '{.details}\n::: \\\nterm\n: para\n:::\n', details],
    ['the same inside a claimed div', ':::: spoiler\n{.details}\n::: \\\nterm\n: para\n:::\n::::\n', both],
  ])('C2-W-039: keeps the opener of %s', (_name, source, options) => {
    const output = formatWithDiagnostics(source, options)
    expect(output.source).toBe(source)
    expect(output.diagnostics).toEqual([])
  })

  it('C2-W-039: records an unclaimed div whose first class a matcher claims without a name', () => {
    expect(record(parse(':::: spoiler\n{.details}\n:::\nx\n:::\n::::\n', both))?.body).toBe('{.details}\n:::\nx\n:::\n')
  })

  it('C2-W-079: keeps the opener where a line comment would take the backslash of the class form', () => {
    const source = '{.x}\n::: \\\na %% comment\nb\n:::\n'
    expect(writeWithDiagnostics(parse(source))).toEqual({ source, diagnostics: [] })
  })

  it('C2-W-039: a write inside a transform reads no claims of the pass', () => {
    const tree = { type: 'document', astVersion: '3.0', children: [{ type: 'div', attrs: { classes: ['details'] },
      children: [{ type: 'paragraph', children: [{ type: 'text', value: 'x' }] }] }] } as DocumentNode
    const inside: string[] = []
    const spy = { ...detailsExtension, transform: (claim: Parameters<NonNullable<typeof detailsExtension.transform>>[0]) => {
      inside.push(writeWithDiagnostics(tree).source)
      return detailsExtension.transform!(claim)
    } }
    parse('::: details\nterm\n: para\n:::\n', { extensions: [spy] })
    expect(inside).toEqual([writeWithDiagnostics(tree).source])
  })
})
