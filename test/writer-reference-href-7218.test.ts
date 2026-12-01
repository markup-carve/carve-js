import { expect, it } from 'vitest'
import { CarveWriteError, parse, write, writeWithDiagnostics } from '../src/index.ts'
import type { LinkNode, Node } from '../src/ast.ts'
import { childNodes } from '../src/ast.ts'
import { writeWithLinkKeys } from '../src/write.ts'

function links(node: Node): LinkNode[] {
  const found: LinkNode[] = []
  const pending = [node]
  while (pending.length > 0) {
    const current = pending.pop()!
    if (current.type === 'link') found.push(current)
    pending.push(...[...childNodes(current)].reverse())
  }
  return found
}

it('C2-B-085, C2-W-117: a supplied reference href different from the first definition reports its loss', () => {
  const tree = parse('[t][x]\n\n[x]: /a\n')
  links(tree)[0]!.href = '/b'
  const result = writeWithDiagnostics(tree)
  expect(result.source).toBe('[t][x]\n\n[x]: /a\n')
  expect(result.diagnostics.map(({ code, path }) => [code, path]))
    .toEqual([['field-unspellable', '/children/0/children/0/href']])
  expect(() => write(tree)).toThrowError(CarveWriteError)
  try { write(tree) } catch (error) {
    expect((error as CarveWriteError).diagnostics.map(({ code }) => code)).toEqual(['field-unspellable'])
  }
})

it('C2-B-085: a later matching definition does not change the first definition that wins', () => {
  const tree = parse('[t][x]\n\n[x]: /a\n[x]: /b\n')
  links(tree)[0]!.href = '/b'
  expect(writeWithDiagnostics(tree).diagnostics.map(({ path }) => path))
    .toEqual(['/children/0/children/0/href'])
})

it('C2-W-117: a supplied href on an unresolved keyed link is also reported', () => {
  const tree = parse('[t][x]\n')
  links(tree)[0]!.href = '/b'
  expect(writeWithDiagnostics(tree).diagnostics.map(({ code, path }) => [code, path]))
    .toEqual([['field-unspellable', '/children/0/children/0/href']])
})

it('matching and nested references remain lossless while only mismatched siblings report', () => {
  const tree = parse('> [a][x] [b][x]\n\n[x]: /a\n')
  links(tree)[0]!.href = '/b'
  expect(writeWithDiagnostics(tree).diagnostics.map(({ code, path }) => [code, path]))
    .toEqual([['field-unspellable', '/children/0/children/0/children/0/href']])
})

it('every sibling with the same conflicting key and href gets its own loss path', () => {
  const tree = parse('[a][x] [b][x]\n\n[x]: /a\n')
  for (const link of links(tree)) link.href = '/b'
  expect(writeWithDiagnostics(tree).diagnostics.map(({ code, path }) => [code, path]))
    .toEqual([['field-unspellable', '/children/0/children/0/href'],
      ['field-unspellable', '/children/0/children/2/href']])
})

it('definition labels are case sensitive and whitespace folds on reread', () => {
  const tree = parse('[t][x]\n\n[x]: /a\n')
  const definition = tree.children[1]
  if (definition?.type !== 'link_reference_definition') throw new Error('expected definition')
  definition.key = 'X'
  expect(writeWithDiagnostics(tree).diagnostics.map(({ path }) => path)).toEqual(['/children/0/children/0/href'])
  definition.key = ' x '
  expect(writeWithDiagnostics(tree).diagnostics.map(({ path }) => path)).toEqual(['/children/1/key'])
})

it('an empty first definition does not silently keep a supplied link href', () => {
  const tree = parse('[t][x]\n\n[x]: /a\n')
  const definition = tree.children[1]
  if (definition?.type !== 'link_reference_definition') throw new Error('expected definition')
  definition.href = ''
  links(tree)[0]!.href = ''
  expect(writeWithDiagnostics(tree).diagnostics.map(({ path }) => path))
    .toEqual(['/children/0/children/0/href', '/children/1/href'])
})

it('a later spellable definition wins when the empty first one is written as text', () => {
  const tree = parse('[t][x]\n\n[x]: /a\n[x]: /b\n')
  const first = tree.children[1]
  if (first?.type !== 'link_reference_definition') throw new Error('expected definition')
  first.href = ''
  links(tree)[0]!.href = '/b'
  expect(writeWithDiagnostics(tree).diagnostics.map(({ path }) => path)).toEqual(['/children/1/href'])
})

it('references with externally supplied definition keys retain the writer context', () => {
  const tree = parse('[t][x]\n\n[x]: /a\n')
  tree.children.pop()
  expect(writeWithLinkKeys(tree, new Set(['x']))).toBe('[t][x]\n')
})

it('C2-I-084: a heading target is kept, and a conflicting supplied href is reported', () => {
  const tree = parse('# Heading\n\n[t][Heading]\n')
  expect(writeWithDiagnostics(tree).diagnostics).toEqual([])
  links(tree)[0]!.href = '/other'
  expect(writeWithDiagnostics(tree).diagnostics.map(({ code, path }) => [code, path]))
    .toEqual([['field-unspellable', '/children/1/children/0/href']])
})

it('C2-I-084: a supplied heading without a generated id uses the written heading target', () => {
  const tree = parse('# Heading\n\n[t][Heading] [u][Heading]\n')
  const heading = tree.children[0]
  if (heading?.type !== 'heading') throw new Error('expected heading')
  delete heading.generatedId
  expect(writeWithDiagnostics(tree).diagnostics).toEqual([])
})

it('C2-I-084: an edited heading cannot keep a stale generated target silently', () => {
  const tree = parse('# Old\n\n[t][Old]\n')
  const heading = tree.children[0]
  if (heading?.type !== 'heading' || heading.children[0]?.type !== 'text') throw new Error('expected heading')
  heading.children[0].value = 'New'
  const link = links(tree)[0]!
  link.key = 'New'
  expect(writeWithDiagnostics(tree).diagnostics.map(({ code, path }) => [code, path]))
    .toEqual([['field-unspellable', '/children/1/children/0/href']])
})

it('C2-I-084: an unused footnote heading cannot keep a supplied href', () => {
  const tree = parse('[t][Hidden]\n\n[^n]: {#h}\n  = Hidden\n')
  links(tree)[0]!.href = '#h'
  const output = writeWithDiagnostics(tree)
  expect(output.source).toBe('[t][Hidden]\n\n[^n]: {#h}\n  = Hidden\n')
  expect(output.diagnostics.map(({ code, path }) => [code, path]))
    .toEqual([['field-unspellable', '/children/0/children/0/href']])
  expect(links(parse(output.source))[0]!.href).toBeUndefined()
  expect(() => write(tree)).toThrowError(CarveWriteError)
})

it('C2-I-084: body headings precede used footnote headings, regardless of definition placement', () => {
  const source = '[t][Hidden] [^n]\n\n[^n]: {#note}\n  = Hidden\n\n{#body}\n= Hidden\n'
  const tree = parse(source)
  expect(links(tree)[0]!.href).toBe('#body')
  expect(writeWithDiagnostics(tree).diagnostics).toEqual([])
  links(tree)[0]!.href = '#note'
  expect(writeWithDiagnostics(tree).diagnostics.map(({ path }) => path))
    .toEqual(['/children/0/children/0/href'])
})

it('C2-I-084: a heading in a nested used footnote is visible, but an unused outer footnote hides it', () => {
  const active = parse('[t][Hidden] [^outer]\n\n[^outer]: [^inner]\n[^inner]: {#h}\n  = Hidden\n')
  expect(links(active)[0]!.href).toBe('#h')
  expect(writeWithDiagnostics(active).diagnostics).toEqual([])
  const inactive = parse('[t][Hidden]\n\n[^outer]: [^inner]\n[^inner]: {#h}\n  = Hidden\n')
  links(inactive)[0]!.href = '#h'
  expect(writeWithDiagnostics(inactive).diagnostics.map(({ path }) => path))
    .toEqual(['/children/0/children/0/href'])
})

it('C2-I-084: a quote body note precedes its caption note for a heading reference', () => {
  const source = '[t][Hidden]\n\n> x [^b]\n^ cap [^a]\n\n[^a]: {#a}\n  = Hidden\n\n[^b]: {#b}\n  = Hidden\n'
  const tree = parse(source)
  expect(links(tree)[0]!.href).toBe('#b')
  const output = writeWithDiagnostics(tree)
  expect(output.source).toBe(source)
  expect(output.diagnostics).toEqual([])
  links(tree)[0]!.href = '#a'
  expect(writeWithDiagnostics(tree).diagnostics.map(({ code, path }) => [code, path]))
    .toEqual([['field-unspellable', '/children/0/children/0/href']])
})

it('C2-I-084: 1000 body and caption note mixes match the parsed heading target', () => {
  const hosts = [
    (body: string, caption: string) => `> x [^${body}]\n^ cap [^${caption}]`,
    (body: string, caption: string) => `> x [^${body}]\n> y [^${body}]\n^ cap [^${caption}]`,
    (body: string, caption: string) => `| x [^${body}] |\n^ cap [^${caption}]`,
    (body: string, caption: string) => `| x [^${body}] |\n| y [^${body}] |\n^ cap [^${caption}]`,
  ]
  for (let variant = 0; variant < 1000; variant++) {
    const label = `Hidden${variant}`
    const body = Math.floor(variant / hosts.length) % 2 === 0 ? 'b' : 'a'
    const caption = body === 'b' ? 'a' : 'b'
    const host = hosts[variant % hosts.length]!(body, caption)
    const source = `[t][${label}]\n\n${host}\n\n[^a]: {#a}\n  = ${label}\n[^b]: {#b}\n  = ${label}\n`
    const tree = parse(source)
    const link = links(tree)[0]!
    expect(link.href).toBe(`#${body}`)
    const output = writeWithDiagnostics(tree)
    expect(output.diagnostics).toEqual([])
    expect(links(parse(output.source))[0]!.href).toBe(link.href)
  }
})

it('C2-I-084: 1000 heading and note variants report every supplied href that differs on readback', () => {
  const shapes = [
    (label: string, id: string) => `[t][${label}]\n\n[^n]: {#${id}}\n  = ${label}\n`,
    (label: string, id: string) => `[t][${label}] [^n]\n\n[^n]: {#${id}}\n  = ${label}\n`,
    (label: string, id: string) => `[t][${label}]\n\n[^n]: {#${id}}\n  = ${label}\n\n{#body}\n= ${label}\n`,
    (label: string, id: string) => `[t][${label}] [^n]\n\n[^n]: {#${id}}\n  = ${label}\n\n{#body}\n= ${label}\n`,
    (label: string, id: string) => `> [t][${label}]\n\n[^n]: {#${id}}\n  = ${label}\n`,
  ]
  for (let variant = 0; variant < 1000; variant++) {
    const label = `Hidden${Math.floor(variant / 10) % 20}`
    const id = `note${variant % 10}`
    const source = shapes[Math.floor(variant / 200)]!(label, id)
    const tree = parse(source)
    const link = links(tree)[0]!
    link.href = variant % 2 === 0 ? `#${id}` : '#other'
    const output = writeWithDiagnostics(tree)
    const readback = links(parse(output.source))[0]!.href
    expect(output.diagnostics.some(({ code, path }) =>
      code === 'field-unspellable' && path?.endsWith('/href') === true)).toBe(link.href !== readback)
  }
})
