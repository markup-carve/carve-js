// carve#7850 (C2-T-080): every error carries the fields of its row in data/errors.json, and a reason is one code of
// that row. Shapes beside the clause cases CC-3358 to CC-3382 and CC-3393 to CC-3409.
import { describe, expect, it } from 'vitest'
import {
  applyPatch, applySourcePatch, CarveError, decodeTree, format, importDocument, ImportInputError, ImportLimitError,
  parse, parseWithLayout, render, sourceFingerprint, treeFingerprint, write,
} from '../public/index.ts'

function thrown(run: () => unknown): Record<string, unknown> {
  try {
    run()
  } catch (error) {
    expect(error).toBeInstanceOf(CarveError)
    return error as unknown as Record<string, unknown>
  }
  throw new Error('expected a refusal')
}

function fields(error: Record<string, unknown>, ...names: string[]): Record<string, unknown> {
  return Object.fromEntries(names.map(name => [name, error[name]]))
}

const doc = (children: unknown[], extra: Record<string, unknown> = {}) =>
  JSON.stringify({ type: 'document', astVersion: '3.0', children, ...extra })
const para = (children: unknown[]) => ({ type: 'paragraph', children })

describe('CarveTreeError codes of data/errors.json', () => {
  it.each([
    ['a root that is no document', JSON.stringify({ type: 'paragraph', children: [] }), 'not-a-tree'],
    ['a root without children', JSON.stringify({ type: 'document', astVersion: '3.0' }), 'not-a-tree'],
    ['a child that is no object', doc([1]), 'invalid-value'],
    ['an undeclared qualified extension', doc([{ type: 'block_extension', name: 'ex.box', version: '1', children: [],
      fallback: [] }]), 'invalid-extension'],
    ['a declaration whose name is no string', doc([], { extensions: [{ name: 1, required: false, version: '1', slots: [] }] }),
      'invalid-extension'],
    ['a version on an unqualified extension', doc([para([{ type: 'inline_extension', name: 'k', version: '1',
      children: [] }])]), 'invalid-extension'],
    ['an autolink whose text is its href', doc([para([{ type: 'autolink', href: 'https://a.example',
      text: 'https://a.example' }])]), 'reader-check'],
    ['a duplicate annotation id', doc([para([{ type: 'text', value: 'a',
      data: { 'carve.annotation': { ids: ['x', 'x'] } } }])],
    { extensions: [{ name: 'carve.annotation', required: false, version: '1', slots: [] }] }), 'invalid-annotations'],
  ])('%s', (_name, json, reason) => {
    expect(thrown(() => decodeTree(json)).reason).toBe(reason)
  })

  it('a tree nested past the parser limit is too-deep', () => {
    let node: unknown = { type: 'text', value: 'x' }
    for (let level = 0; level < 300; level++) node = { type: 'emphasis', children: [node] }
    expect(thrown(() => decodeTree(doc([para([node])]))).reason).toBe('too-deep')
  })
})

describe('the other rows', () => {
  it('a second insertion at one offset is ambiguous-insertion', () => {
    const source = 'ab'
    const patch = { version: 2 as const, sourceBytes: 2, sourceFingerprint: sourceFingerprint(source),
      targetTreeFingerprint: treeFingerprint(parse(source)),
      edits: [{ startOffset: 1, endOffset: 1, replacement: 'x' }, { startOffset: 1, endOffset: 1, replacement: 'y' }] }
    expect(fields(thrown(() => applySourcePatch(source, patch)), 'path', 'reason'))
      .toEqual({ path: '/edits/1/startOffset', reason: 'ambiguous-insertion' })
  })

  it('tree patch codes: invalid-patch, invalid-operation, missing-member, result-invalid', () => {
    const tree = parse('a')
    const reason = (patch: unknown) => thrown(() => applyPatch(tree, patch as never)).reason
    expect(reason({})).toBe('invalid-patch')
    expect(reason([{ op: 'add', path: '/children/0' }])).toBe('invalid-operation')
    expect(reason([{ op: 'remove', path: 'children' }])).toBe('invalid-operation')
    expect(reason([{ op: 'copy', from: '/nope', path: '/children/0' }])).toBe('missing-member')
    expect(reason([{ op: 'add', path: '/children/0', value: { type: 'nope' } }])).toBe('result-invalid')
  })

  it('option codes: unread-option for a catalog option, invalid-value with a pointer below a nested value', () => {
    expect(fields(thrown(() => format('a', { sourceLines: true } as never)), 'option', 'path', 'reason'))
      .toEqual({ option: 'sourceLines', path: '/sourceLines', reason: 'unread-option' })
    expect(fields(thrown(() => format('a', { nope: 1 } as never)), 'option', 'reason'))
      .toEqual({ option: 'nope', reason: 'unknown-option' })
    expect(fields(thrown(() => render('a', { urlPolicy: { block: [] } } as never)), 'option', 'path', 'reason'))
      .toEqual({ option: 'urlPolicy', path: '/urlPolicy/block', reason: 'invalid-value' })
    expect(fields(thrown(() => render('a', { urlPolicy: { deny: 1 } } as never)), 'path', 'reason'))
      .toEqual({ path: '/urlPolicy/deny', reason: 'invalid-value' })
    expect(fields(thrown(() => render('a', { social: { mentionUrl: 1 } } as never)), 'path', 'reason'))
      .toEqual({ path: '/social/mentionUrl', reason: 'invalid-value' })
  })

  it('layout codes name the failing check', () => {
    const { layout, tree } = parseWithLayout('a\n\nb\n')
    const record = layout as unknown as Record<string, unknown> & { nodes: Record<string, unknown>[] }
    const reason = (value: unknown) => thrown(() => write(tree, { layout: value as never })).reason
    expect(reason({ ...record, extra: 1 })).toBe('invalid-record')
    expect(reason({ ...record, version: 99 })).toBe('unsupported-version')
    expect(reason({ ...record, nodes: [...record.nodes].reverse() })).toBe('entry-order')
    expect(reason({ ...record, encoding: 'base64', source: '*' })).toBe('invalid-encoding')
    const first = record.nodes[0]!
    expect(reason({ ...record, nodes: [{ ...first, startOffset: 99, endOffset: 100 }, ...record.nodes.slice(1)] }))
      .toBe('invalid-range')
  })

  it('import refusals carry from and reason, limits carry from, option and limit', () => {
    const deep = `${'<div>'.repeat(400)}x${'</div>'.repeat(400)}`
    const input = thrown(() => importDocument(deep, { from: 'html' }))
    expect(input).toBeInstanceOf(ImportInputError)
    expect(fields(input, 'from', 'reason')).toEqual({ from: 'html', reason: 'too-deep' })
    expect(fields(thrown(() => importDocument(new Uint8Array([0xff]), { from: 'html' })), 'from', 'reason'))
      .toEqual({ from: 'html', reason: 'invalid-encoding' })
    const limit = thrown(() => importDocument('<p>a</p><p>b</p>', { from: 'html', maxDepth: 0 }))
    expect(limit).toBeInstanceOf(ImportLimitError)
    expect(limit).not.toBeInstanceOf(ImportInputError)
    expect(fields(limit, 'from', 'option', 'limit')).toEqual({ from: 'html', option: 'maxDepth', limit: 0 })
  })
})
