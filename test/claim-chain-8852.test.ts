// carve#8852: a transform may keep the node it was given; the claim pass does not claim that node again.
import { describe, expect, it } from 'vitest'
import { parse, renderWithDiagnostics } from '../src/api.ts'
import { type Inline, type InlineExtensionNode, type Node, forEachSlot } from '../src/ast.ts'
import type { ExtensionClaim, ExtensionDefinition } from '../src/extensions/types.ts'
import { write } from '../src/write.ts'

type Transform = NonNullable<ExtensionDefinition['transform']>

const extension = (name: string, form: ExtensionClaim['form'], source: string, transform: Transform): ExtensionDefinition =>
  ({ name, version: '1', props: {}, slots: {}, matcher: { form, name: source }, transform })
const inline = (name: string, children: Inline[]): InlineExtensionNode =>
  ({ type: 'inline_extension', name, version: '1', fallback: [], children })
const core = (name: string, children: Inline[] = []): InlineExtensionNode => ({ type: 'inline_extension', name, children })
const text = (value: string): Inline => ({ type: 'text', value })

const keep = (name: string, form: ExtensionClaim['form'], source: string, copy = false): ExtensionDefinition =>
  extension(name, form, source, (claim) => {
    const node = copy ? structuredClone(claim.node) : claim.node
    return node.type === 'inline_extension' ? inline(name, [node])
      : { type: 'block_extension', name, version: '1', fallback: [], children: [node] }
  })
const grow = (name: string, source: string, next = source): ExtensionDefinition => extension(name, 'inline', source,
  (claim) => inline(name, [core(next, [text('q'), ...claim.form === 'inline' ? claim.children : []])]))

/** The tree as `name(children)`, each text as its value. */
function shape(node: Node): string {
  if (node.type === 'text') return node.value
  const parts: string[] = []
  forEachSlot(node, (nodes, step) => { if (step !== 'fallback') parts.push(...nodes.map(shape)) })
  return `${'name' in node ? node.name : node.type}(${parts.join(' ')})`
}

function claimed(source: string, extensions: ExtensionDefinition[]): string {
  return parse(source, { extensions }).children.map(shape).join(' ')
}

function failures(source: string, extensions: ExtensionDefinition[]): string[] {
  return renderWithDiagnostics(source, { extensions }).diagnostics
    .filter(({ code }) => code === 'extension-transform-failed').map(({ message }) => message)
}

const failed = (name: string): string =>
  `The extension ${name} transform failed: its result is claimed again without end; the core source node was retained`

describe.each([['the claimed node', false], ['a copy of it', true]])('a transform that keeps %s', (_, copy) => {
  it.each([
    ['inline', 'a :foo[b]\n', 'paragraph(a  o.x(foo(b)))'],
    ['leaf', '::foo[b]\n', 'o.x(foo(b))'],
    ['div', '::: foo\nb\n:::\n', 'o.x(div(paragraph(b)))'],
    ['fence', '```foo\nb\n```\n', 'o.x(code_block())'],
  ] as const)('gives a tree with it as the child: %s', (form, source, expected) => {
    const extensions = [keep('o.x', form, 'foo', copy)]
    expect(claimed(source, extensions)).toBe(expected)
    expect(failures(source, extensions)).toEqual([])
    expect(write(parse(source, { extensions }), { extensions })).toBe(source)
  })

  it('claims the nodes in it', () => {
    expect(claimed('a :foo[b :foo[c] :bar[d]]\n', [keep('o.x', 'inline', 'foo', copy), keep('o.y', 'inline', 'bar', copy)]))
      .toBe('paragraph(a  o.x(foo(b  o.x(foo(c))   o.y(bar(d)))))')
  })
})

it('claims a div in the body of a kept div', () => {
  expect(claimed(':::: foo\n::: foo\nb\n:::\n::::\n', [keep('o.x', 'div', 'foo')])).toBe('o.x(div(o.x(div(paragraph(b)))))')
})

it('claims a node with the same content but other attributes', () => {
  const extensions = [extension('o.x', 'inline', 'foo', (claim) => claim.attrs === undefined ? inline('o.x', [])
    : inline('o.x', [core('foo', [text('b')])]))]
  expect(claimed('a :foo[b]{.k}\n', extensions)).toBe('paragraph(a  o.x(o.x()))')
})

it('claims a node with the same source text but another tree', () => {
  const image = (rest: object): Inline => ({ type: 'image', src: 'x', ...rest } as Inline)
  const extensions = [extension('o.x', 'inline', 'foo', (claim) => inline('o.x',
    JSON.stringify(claim.node).includes('decorative') ? [] : [core('foo', [image({ decorative: true })])]))]
  expect(claimed('a :foo[![](x)]\n', extensions)).toBe('paragraph(a  o.x(o.x()))')
})

it('leaves a copy core where the pass has replaced a node in the kept one', () => {
  const both = extension('o.x', 'inline', 'foo', (claim) => inline('o.x', [claim.node, structuredClone(claim.node)] as Inline[]))
  expect(claimed('a :foo[b :bar[c]]\n', [both, keep('o.y', 'inline', 'bar')]))
    .toBe('paragraph(a  o.x(foo(b  o.y(bar(c))) foo(b  o.y(bar(c)))))')
})

it('ends for results in results that nest deeper than the call stack', () => {
  let level = 0
  const deep = extension('o.x', 'inline', 'foo', () => {
    let node: Inline = core('foo', [text(String(level++))])
    for (let at = 0; at < 200; at++) node = { type: 'strong', children: [node] }
    return inline('o.x', [node])
  })
  expect(claimed('a :foo[b]\n', [deep])).toBe('paragraph(a  foo(b))')
})

it('ends where two extensions claim the result of each other', () => {
  const extensions = [extension('o.x', 'inline', 'foo', () => inline('o.x', [core('bar')])),
    extension('o.y', 'inline', 'bar', () => inline('o.y', [core('foo', [text('b')])]))]
  expect(claimed('a :foo[b]\n', extensions)).toBe('paragraph(a  o.x(o.y(foo(b))))')
  expect(failures('a :foo[b]\n', extensions)).toEqual([])
})

it('claims a chain that ends', () => {
  const count = extension('o.x', 'inline', 'foo', (claim) => {
    const rest = claim.source.body.slice(1)
    return inline('o.x', rest === '' ? [] : [core('foo', [text(rest)])])
  })
  expect(claimed(`a :foo[${'b'.repeat(32)}]\n`, [count])).toBe(`paragraph(a  ${'o.x('.repeat(32)}${')'.repeat(32)})`)
  expect(claimed(`a :foo[${'b'.repeat(33)}]\n`, [count])).toBe(`paragraph(a  foo(${'b'.repeat(33)}))`)
})

describe('a transform that never ends', () => {
  it('keeps the core node and names the extension', () => {
    expect(claimed('a :foo[b]\n', [grow('o.x', 'foo')])).toBe('paragraph(a  foo(b))')
    expect(failures('a :foo[b]\n', [grow('o.x', 'foo')])).toEqual([failed('o.x')])
  })

  it('names the extension that claims the source node of the chain', () => {
    const extensions = [grow('o.x', 'foo', 'bar'), grow('o.y', 'bar', 'foo')]
    expect(failures('a :foo[b]\n\n:bar[c]\n', extensions)).toEqual([failed('o.x'), failed('o.y')])
  })

  it('leaves the claims around it and in it', () => {
    const extensions = [keep('o.k', 'inline', 'keep'), grow('o.x', 'foo')]
    expect(claimed('a :keep[:foo[b :keep[c]]]\n', extensions)).toBe('paragraph(a  o.k(keep(foo(b  o.k(keep(c))))))')
    expect(failures('a :keep[:foo[b :keep[c]]]\n', extensions)).toEqual([failed('o.x')])
  })
})

describe('a transform that uses the claimed children twice', () => {
  const bar = keep('o.y', 'inline', 'bar')
  const children = (claim: ExtensionClaim): Inline[] => claim.form === 'inline' ? claim.children as Inline[] : []
  const strong = (nodes: Inline[]): Inline => ({ type: 'strong', children: nodes })

  it.each([
    ['the node twice', (claim: ExtensionClaim) => [claim.node, claim.node] as Inline[],
      'foo(b  o.y(bar(c))) foo(b  o.y(bar(c)))'],
    ['the node and its children', (claim: ExtensionClaim) => [claim.node as Inline, strong(children(claim))],
      'foo(b  o.y(bar(c))) strong(b  o.y(bar(c)))'],
    ['its children twice', (claim: ExtensionClaim) => [strong(children(claim)), strong(children(claim))],
      'strong(b  o.y(bar(c))) strong(b  o.y(bar(c)))'],
  ])('claims each node once: %s', (_, make, expected) => {
    const extensions = [extension('o.x', 'inline', 'foo', (claim) => inline('o.x', make(claim))), bar]
    expect(claimed('a :foo[b :bar[c]]\n', extensions)).toBe(`paragraph(a  o.x(${expected}))`)
  })

  it('takes back the claims in a result that fails', () => {
    let count = 0
    const endless = extension('o.x', 'inline', 'foo', (claim) =>
      inline('o.x', [strong(children(claim)), core('foo', [text(`q${count++}`)])]))
    const invalid = extension('o.z', 'inline', 'baz', () => inline('o.other', []))
    const extensions = [endless, bar, invalid]
    expect(claimed('a :foo[b :bar[:baz[c]]]\n', extensions)).toBe('paragraph(a  foo(b  o.y(bar(baz(c)))))')
    count = 0
    expect(renderWithDiagnostics('a :foo[b :bar[:baz[c]]]\n', { extensions }).diagnostics
      .filter(({ message }) => message.startsWith('Invalid'))).toHaveLength(1)
  })
})

it('calls the transforms of nested endless claims a bounded number of times', () => {
  let calls = 0
  const endless = extension('o.x', 'inline', 'foo', (claim) => {
    calls++
    const own = claim.form === 'inline' ? claim.children : []
    return inline('o.x', [...own, core('foo', [text('q '), ...own])])
  })
  const source = (depth: number): string => `a ${':foo['.repeat(depth)}b${']'.repeat(depth)}\n`
  expect(claimed(source(6), [endless])).toBe(`paragraph(a  ${'foo('.repeat(6)}b${')'.repeat(6)})`)
  expect(calls).toBeLessThan(1000)
})

it('does not count the source nodes between nodes that transforms build', () => {
  const extensions = [extension('o.x', 'inline', 'foo', (claim) =>
    inline('o.x', [core('bar', claim.form === 'inline' ? claim.children as Inline[] : [])])),
  extension('o.y', 'inline', 'bar', (claim) => inline('o.y', claim.form === 'inline' ? claim.children as Inline[] : []))]
  const nest = (depth: number): string => `a ${':foo['.repeat(depth)}b${']'.repeat(depth)}\n`
  expect(claimed(nest(15), extensions)).toBe(`paragraph(a  ${'o.x(o.y('.repeat(15)}b${'))'.repeat(15)})`)
  expect(failures(nest(17), extensions)).toEqual([])
})

it('counts a built node that has the position of a source node', () => {
  let count = 0
  const extensions = [extension('o.x', 'inline', 'foo', ({ node }) => {
    const [first] = node.type === 'inline_extension' ? node.children : []
    return inline('o.x', [{ ...first?.type === 'inline_extension' ? first : node, children: [text(`q${count++}`)] } as Inline])
  })]
  expect(claimed('a :foo[:foo[b]]\n', extensions)).toBe('paragraph(a  foo(foo(b)))')
  expect(failures('a :foo[:foo[b]]\n', extensions)).toEqual([failed('o.x'), failed('o.x')])
})

it('counts a built node that names another file each time', () => {
  let count = 0
  const pos = { startLine: 1, endLine: 1, startColumn: 1, endColumn: 1, startOffset: 0, endOffset: 0 }
  const out = extension('o.o', 'inline', 'out', (claim) => inline('o.o', claim.form === 'inline' ? claim.children as Inline[] : []))
  const extensions = [out, extension('o.x', 'inline', 'foo', () =>
    inline('o.x', [{ ...core('foo', [text('b')]), pos: { ...pos, file: `f${count++}` } }]))]
  expect(claimed('a :out[:foo[b]]\n', extensions)).toBe('paragraph(a  o.o(foo(b)))')
  expect(count).toBeLessThan(100)
})

it('claims a node as if it stood alone after an equal one failed', () => {
  const shorter = extension('o.x', 'inline', 'foo', (claim) => {
    const rest = claim.source.body.slice(1)
    return inline('o.x', rest === '' ? [] : [core('foo', [text(rest)])])
  })
  const out = extension('o.o', 'inline', 'out', (claim) => inline('o.o', claim.form === 'inline' ? claim.children as Inline[] : []))
  const [long, short] = [':foo[' + 'b'.repeat(40) + ']', ':foo[' + 'b'.repeat(20) + ']']
  const alone = claimed(`a :out[${long} ${short}]\n`, [shorter, out])
  expect(alone).toContain('o.x(')
  expect(claimed(`a ${long}\n\na :out[${long} ${short}]\n`, [shorter, out])).toBe(`paragraph(a  foo(${'b'.repeat(40)})) ${alone}`)
})

it('claims a nest of the source deeper than the chain limit', () => {
  const nest = (depth: number): string => {
    let source = 'b'
    for (let level = 0; level < depth; level++) source = `${':'.repeat(3 + level)} foo\n${source}\n${':'.repeat(3 + level)}`
    return `${source}\n`
  }
  const passOn = extension('o.x', 'div', 'foo', (claim) =>
    ({ type: 'block_extension', name: 'o.x', version: '1', fallback: [], children: claim.form === 'div' ? claim.body : [] }))
  expect(claimed(nest(70), [passOn])).toBe(`${'o.x('.repeat(70)}paragraph(b)${')'.repeat(70)}`)
  expect(claimed(nest(70), [keep('o.x', 'div', 'foo')])).toBe(`${'o.x(div('.repeat(70)}paragraph(b)${'))'.repeat(70)}`)
})
