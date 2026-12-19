import { afterEach, describe, expect, it, vi } from 'vitest'
import * as api from '../public/index.ts'
import * as blocks from '../src/ast-blocks.ts'
import { detailsExtension } from '../public/extensions.ts'
import * as include from '../src/include.ts'
import * as opener from '../src/opener.ts'
import * as lines from '../src/lines.ts'
import * as core from '../src/core-read.ts'
import * as rules from '../src/write-plan-block-rules.ts'
import { COMMENT_BEFORE_BRACKET } from '../src/write-tables.ts'
import * as reader from '../src/write-readback.ts'
import { conformance, conformanceRows, frozenRow } from '../scripts/one-pass/inputs.ts'
import { baselineEngine, checkRefusal, rounds } from '../scripts/one-pass/measure.ts'
import { onePass } from '../scripts/one-pass/writer.ts'

afterEach(() => { vi.restoreAllMocks() })

describe('carve#7021 direct escape experiment', () => {
  it('keeps the switch out of both public writer paths', () => {
    const options = { alignTables: false, directSpelling: true }
    expect(api).not.toHaveProperty('onePass')
    expect(() => api.format('a', options)).toThrow(api.CarveOptionError)
    expect(() => api.write(api.parse('a'), options)).toThrow(api.CarveOptionError)
  })

  it('does not probe a candidate or change the supplied tree and layout', () => {
    const parsed = api.parseWithLayout('[a][] and ![a][] and ![a \\] b](url)\n\n[a]: /u\n')
    const candidates = api.parse('[a\\!][] and ![a \\] (b](url)\n')
    const original = structuredClone(parsed)
    const chunk = vi.spyOn(reader, 'parseChunk')
    const label = vi.spyOn(blocks, 'inlineContent')
    const document = vi.spyOn(core, 'readCore')
    onePass(parsed.tree, { layout: parsed.layout })
    onePass(candidates)
    expect(chunk).not.toHaveBeenCalled()
    expect(label).not.toHaveBeenCalled()
    expect(document).not.toHaveBeenCalled()
    expect(parsed).toEqual(original)
  })

  it('uses no label trial or include reparse during block emission', () => {
    const { tree, layout } = api.parseWithLayout('::a[[x] `[`\\]]\n\n{{ file.crv }}\n')
    expect(tree.children.map(node => node.type)).toEqual(['leaf_extension', 'include'])
    const label = vi.spyOn(lines, 'leafExtensionParts')
    const field = vi.spyOn(include, 'unreadField')
    onePass(tree, { layout })
    expect(label).not.toHaveBeenCalled()
    expect(field).not.toHaveBeenCalled()
  })

  it('uses registered div names when choosing the form of a plain div', () => {
    const extensions = [detailsExtension]
    const { tree, layout } = api.parseWithLayout('{.details}\n:::\nx\n:::\n', { extensions })
    const direct = onePass(tree, { layout, extensions })
    expect(api.treesEqual(tree, api.parse(direct, { extensions }))).toBe(true)
  })

  it('closes empty link scopes before trailing text', () => {
    const input = '[]() ]\n'
    expect(onePass(api.parse(input))).toBe(input)
  })

  it('scans long snippet candidates without spreading a leaf into call arguments', () => {
    const input = 'x {{' + 'a'.repeat(150000) + '}}\n'
    expect(onePass(api.parse(input))).toBe(input)
  })

  it('bounds overlapping attribute candidates around an atom', () => {
    const input = '\\{a='.repeat(8000) + '`x`}\n'
    const tree = api.parse(input)
    expect(onePass(tree)).toContain('`x`')
  })

  it.each([
    '![a\n' + '^\ta\n'.repeat(2000) + 'b](url)\n',
    '![a' + '\\</#'.repeat(2000) + '](u)\n',
    '![a' + '[]('.repeat(2000) + '](u)\n',
  ])('spells multiline and overlapping alt content without retrying ($#)', input => {
    const tree = api.parse(input)
    expect(api.treesEqual(tree, api.parse(onePass(tree)))).toBe(true)
  })

  it('rejects unsupported kinds and malformed measurement sources', () => {
    expect(() => frozenRow('{"kind":"future","input":"a","id":"x"}')).toThrow()
    expect(() => frozenRow('{"kind":"import","id":"x"}')).toThrow()
    expect(() => conformanceRows('{"cases":[{"id":"x","input":42,"expected":{}}]}', 'cases')).toThrow()
  })

  it('checks a stanza fence just once for a line with embedded newlines', () => {
    const fence = vi.spyOn(rules, 'lineBlockFenceEscape')
    const value = ' '.repeat(2000) + 'x' + '\na'.repeat(2000)
    onePass({ type: 'document', astVersion: '3.0', children: [
      { type: 'line_block', children: [{ type: 'line', children: [{ type: 'text', value }] }] },
    ] })
    expect(fence).toHaveBeenCalledTimes(1)
  })

  it('requires a single matching conformance payload', () => {
    for (const fields of [
      { kind: 'import', input: 'foreign' }, { kind: 'format' }, { kind: 'format', input: 'a', options: undefined },
      { kind: 'write', input: 'source', tree: {} }, { kind: 'parse', inputBytes: '61' },
    ]) {
      const row = { id: 'x', options: {}, expected: {}, ...fields }
      expect(() => conformanceRows(JSON.stringify({ cases: [row] }), 'cases')).toThrow()
    }
  })

  it('rejects invalid write trees before they can count as refusal cases', () => {
    const row = { id: 'x', kind: 'write', options: {}, expected: {}, tree: {} }
    const rows = conformanceRows(JSON.stringify({ cases: [row] }), 'cases')
    expect(() => [...conformance('Clauses', rows)]).toThrow(api.CarveTreeError)
  })

  it.each([
    '![' + 'a'.repeat(2000) + '](u)\n' + '^\tx\n'.repeat(2000),
    'x [^abc\n' + '%% ]\n'.repeat(2000) + 'z\n',
  ])('protects continued captions and comment brackets in one pass ($#)', input => {
    const tree = api.parse(input)
    expect(api.treesEqual(tree, api.parse(onePass(tree)))).toBe(true)
  })

  it('keeps planner eligibility checks out of image placement', () => {
    const tree = api.parse('![a' + '%'.repeat(8000) + 'b](u)')
    const trial = vi.spyOn(COMMENT_BEFORE_BRACKET, 'test')
    const direct = onePass(tree)
    expect(trial).not.toHaveBeenCalled()
    expect(api.treesEqual(tree, api.parse(direct))).toBe(true)
  })

  it('checks shared settings and file metadata for source fixtures', () => {
    for (const fields of [{ options: { check: 'false' } }, { files: 'invalid' }]) {
      const row = { id: 'x', input: 'a', kind: 'format', options: {}, expected: {}, ...fields }
      expect(() => frozenRow(JSON.stringify(row))).toThrow()
      expect(() => conformanceRows(JSON.stringify({ cases: [row] }), 'cases')).toThrow()
    }
  })

  it('emits nested fallback children once behind a trailing backslash', () => {
    let child: api.Node = { type: 'small_caps', children: [{ type: 'text', value: 'b' }] }
    for (let depth = 0; depth < 32; depth++) {
      child = { type: 'small_caps', children: [{ type: 'text', value: 'a\\' }, child] }
    }
    const tree: api.DocumentNode = { type: 'document', astVersion: '3.0', children: [{ type: 'paragraph', children: [child] }] }
    api.validateTree(tree)
    expect(onePass(tree)).toBe('a\\\\'.repeat(32) + 'b\n')
  })

  it('passes leading byte order marks through to the parser', () => {
    const row = { id: 'x', kind: 'position', options: {}, expected: {}, inputBytes: 'EF BB BF EF BB BF 61' }
    const rows = conformanceRows(JSON.stringify({ cases: [row] }), 'cases')
    expect([...conformance('Clauses', rows)]).toEqual([{ group: 'Clauses', id: 'x', input: '\uFEFF\uFEFFa' }])
  })

  it('forwards writer checking and validates the loaded result', () => {
    const sample = { group: 'Supplied trees', id: 'x', tree: api.parse('a'), options: { check: false } }
    const write = vi.fn(api.writeWithDiagnostics)
    const engine = { formatWithDiagnostics: api.formatWithDiagnostics, writeWithDiagnostics: write }
    rounds(engine, sample, {})
    expect(write).toHaveBeenCalledWith(sample.tree, expect.objectContaining({ check: false }))
    expect(() => rounds(baselineEngine({ ...engine, writeWithDiagnostics: () => ({ source: 'a', diagnostics: [{}] }) }), sample, {}))
      .toThrow('Invalid writer result')
  })

  it('checks the reason as well as the refused layout path', () => {
    const sample = { group: 'Supplied trees', id: 'x', tree: api.parse('a'),
      refusal: { error: 'CarveLayoutError', path: '/source', reason: 'invalid-encoding' } } as const
    expect(() => checkRefusal(sample, {
      refusal: 'CarveLayoutError', path: '/source', reason: 'invalid-record', message: 'invalid',
    })).toThrow('Unexpected CarveLayoutError')
  })

  it('protects table title ticks before spelling a row', () => {
    const input = '|= [a](/x "t\\`") |= `b` |\n'
    const { tree, layout } = api.parseWithLayout(input)
    const separators = vi.spyOn(lines, 'separatorPipes')
    expect(onePass(tree, { layout })).toBe(input)
    expect(separators).not.toHaveBeenCalled()
  })

  it('uses the same extension title decision inside a fence without an opener trial', () => {
    const extensions = [detailsExtension]
    const { tree, layout } = api.parseWithLayout('::::\n::: details "X"\ny\n:::\n::::\n', { extensions })
    const probe = vi.spyOn(opener, 'readOpenerInfo')
    expect(onePass(tree, { layout, extensions })).toContain('::: details "X"')
    expect(probe).not.toHaveBeenCalled()
  })

  it('protects a colon after a shortcut label without a sidecar', () => {
    const tree = api.parse('[a]\\: x\n\n[a]: /u\n')
    expect(api.treesEqual(tree, api.parse(onePass(tree)))).toBe(true)
  })

  it('checks nested attribute candidates against their own window', () => {
    const tree = api.parse('x \\{a=' + 'a'.repeat(247) + '\\{b=`x`}')
    expect(api.treesEqual(tree, api.parse(onePass(tree)))).toBe(true)
  })

  it.each([
    '  [^n]: y\n',
    '*[guide]\\: x* y\n\n[guide]: /guide\n',
    'x \\{#a} z\n',
    'A{/B \\[A/}B](/u)\n',
    'a ----> b <====> c\n',
    '::: figure\n![a](a.png)\n^ A \\#\n:::\n',
    '*a {/b\\*/}\n',
  ])('keeps the tree at a context boundary in %j', input => {
    const { tree, layout } = api.parseWithLayout(input)
    expect(api.treesEqual(tree, api.parse(onePass(tree, { layout })))).toBe(true)
  })

  it('measures a different spelling without making it the default', () => {
    const input = '![a][ ]\n\\^ cap\n'
    const { tree, layout } = api.parseWithLayout(input)
    const direct = onePass(tree, { layout })
    expect(direct).toBe('!\\[a][ ]\n\\^ cap\n')
    expect(api.treesEqual(tree, api.parse(direct))).toBe(true)
    expect(api.format(input)).toBe(input)
  })
})
