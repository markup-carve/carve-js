import { describe, expect, it } from 'vitest'
import { type Block, type DocumentNode } from '../src/ast.ts'
import { parse, writeWithDiagnostics } from '../src/index.ts'
import { writeTreeWithStats } from '../src/write.ts'

const codePath = '/children/0/children/0/children/0/children/3/value'
const tree: DocumentNode = {
  type: 'document', astVersion: '3.0', children: [{
    type: 'list', marker: { kind: 'bullet', char: '-' }, spacing: 'tight', children: [{
      type: 'list_item', children: [{ type: 'paragraph', children: [
        { type: 'text', value: 'a' }, { type: 'soft_break' }, { type: 'text', value: '1. ' },
        { type: 'code', value: '\n1. ' },
      ] }],
    }],
  }],
}

describe('carve#7991: unspellable line feed in code value', () => {
  it('counts work from the initial pass and the retained retry', () => {
    const list: DocumentNode = { type: 'document', astVersion: '3.0', children: [{
      type: 'list', marker: { kind: 'bullet', char: '-' }, spacing: 'tight', children: [{
        type: 'list_item', children: [{ type: 'paragraph', children: [
          { type: 'text', value: 'p ' }, { type: 'code', value: 'x\n1. ' },
        ] }],
      }],
    }] }
    const before = writeTreeWithStats(list, undefined, 'plan', true, undefined, null, undefined, undefined,
      undefined, undefined, false)
    const after = writeTreeWithStats(list, undefined)
    expect(after.output.source).toBe('- p `x 1. `\n')
    expect(after.stats.repaired).toBeGreaterThanOrEqual(before.stats.repaired)
    expect(after.stats.work).toEqual(expect.arrayContaining(before.stats.work))
    expect(after.stats.parses).toBeGreaterThanOrEqual(before.stats.parses)
  })

  it('keeps the code and list with a field loss', () => {
    const result = writeWithDiagnostics(tree)
    expect(result.source).toBe('- a\n  1\\. ` 1. `\n')
    expect(result.diagnostics.map(({ code, path }) => [code, path])).toEqual([['field-unspellable', codePath]])
    expect(parse(result.source).children[0]?.type).toBe('list')
  })

  it('keeps a spellable multiline code value in a plain paragraph', () => {
    const source = 'x `\n1. `\n'
    expect(writeWithDiagnostics(parse(source))).toMatchObject({ source, diagnostics: [] })
  })

  it.each(['- a\n  1\\. `x\n  2. y`\n', '> p `x\n> 1. y`\n'])('keeps a non-interrupting code break in %s', (source) => {
    expect(writeWithDiagnostics(parse(source))).toMatchObject({ source, diagnostics: [] })
  })

  it('keeps a spellable break before the unspellable one', () => {
    const mixed = structuredClone(tree)
    const list = mixed.children[0]
    if (list?.type !== 'list') throw new Error('test list is missing')
    const paragraph = list.children[0]?.children[0]
    if (paragraph?.type !== 'paragraph') throw new Error('test paragraph is missing')
    const code = paragraph.children[3]
    if (code?.type !== 'code') throw new Error('test code is missing')
    code.value = 'first\nsecond\n1. '
    const output = writeWithDiagnostics(mixed)
    expect(output.source).toBe('- a\n  1\\. `first\n  second 1. `\n')
    expect(output.diagnostics.map(({ code, path }) => [code, path])).toEqual([['field-unspellable', codePath]])
  })

  it.each(['%% x', '    x'])('keeps an earlier break before %s', (lastLine) => {
    const mixed = structuredClone(tree)
    const list = mixed.children[0]
    if (list?.type !== 'list') throw new Error('test list is missing')
    const paragraph = list.children[0]?.children[0]
    if (paragraph?.type !== 'paragraph') throw new Error('test paragraph is missing')
    const code = paragraph.children[3]
    if (code?.type !== 'code') throw new Error('test code is missing')
    code.value = `first\nsecond\n${lastLine}`
    const output = writeWithDiagnostics(mixed)
    expect(output.source).toContain(`\`first\n  second ${lastLine}\``)
    expect(output.diagnostics.map(({ code, path }) => [code, path])).toEqual([['field-unspellable', codePath]])
  })

  it.each([
    ['x\n1. \n2. ', '`x 1.  2. `'],
    ['first\nsecond\n1. \n2. \nthird', '`first\n  second 1.  2.  third`'],
    ['x\n```\n1. ', '`x\n  ``` 1. `'],
  ])('repairs interacting ordered lines in %s', (value, spelling) => {
    const mixed = structuredClone(tree)
    const list = mixed.children[0]
    if (list?.type !== 'list') throw new Error('test list is missing')
    const paragraph = list.children[0]?.children[0]
    if (paragraph?.type !== 'paragraph') throw new Error('test paragraph is missing')
    const code = paragraph.children[3]
    if (code?.type !== 'code') throw new Error('test code is missing')
    code.value = value
    const output = writeWithDiagnostics(mixed)
    expect(output.source).toContain(spelling)
    expect(output.diagnostics.map(({ code, path }) => [code, path])).toEqual([['field-unspellable', codePath]])
  })

  it('keeps a plain paragraph break that becomes spellable after the later join', () => {
    const plain: DocumentNode = { type: 'document', astVersion: '3.0', children: [{
      type: 'paragraph', children: [{ type: 'text', value: 'p ' }, { type: 'code', value: 'x\n1. \nthird' }],
    }] }
    const output = writeWithDiagnostics(plain)
    expect(output.source).toBe('p `x\n1.  third`\n')
    expect(output.diagnostics.map(({ code, path }) => [code, path])).toEqual([
      ['field-unspellable', '/children/0/children/1/value'],
    ])
  })

  it('keeps the first break when a code value begins with backticks', () => {
    const plain: DocumentNode = { type: 'document', astVersion: '3.0', children: [{
      type: 'paragraph', children: [{ type: 'text', value: 'p ' }, { type: 'code', value: '`\n1. \nx' }],
    }] }
    const output = writeWithDiagnostics(plain)
    expect(output.source).toBe('p `` `\n1.  x``\n')
    expect(output.diagnostics.map(({ code, path }) => [code, path])).toEqual([
      ['field-unspellable', '/children/0/children/1/value'],
    ])
  })

  it('moves a join after a fence line to keep the preceding break', () => {
    const plain: DocumentNode = { type: 'document', astVersion: '3.0', children: [{
      type: 'paragraph', children: [{ type: 'text', value: 'p ' }, { type: 'code', value: '\n```\nx' }],
    }] }
    const output = writeWithDiagnostics(plain)
    expect(output.source).toBe('p `\n``` x`\n')
    expect(output.diagnostics.map(({ code, path }) => [code, path])).toEqual([
      ['field-unspellable', '/children/0/children/1/value'],
    ])
  })

  it('keeps a spellable final break when the first retry still loses the code value', () => {
    const plain: DocumentNode = { type: 'document', astVersion: '3.0', children: [{
      type: 'paragraph', children: [{ type: 'text', value: 'p ' }, { type: 'code', value: '2. \n2. \n> x\n2. ' }],
    }] }
    const output = writeWithDiagnostics(plain)
    expect(output.source).toBe('p `2.  2.  > x\n2. `\n')
    expect(output.diagnostics.map(({ code, path }) => [code, path])).toEqual([
      ['field-unspellable', '/children/0/children/1/value'],
    ])
  })

  it('does not restore a break after trailing whitespace while shifting a join', () => {
    const plain: DocumentNode = { type: 'document', astVersion: '3.0', children: [{
      type: 'paragraph', children: [{ type: 'text', value: 'p ' }, { type: 'code', value: '2. \n1. x\na\na' }],
    }] }
    const output = writeWithDiagnostics(plain)
    expect(output.source).toBe('p `2.  1. x\na\na`\n')
    expect(output.diagnostics.map(({ code, path }) => [code, path])).toEqual([
      ['field-unspellable', '/children/0/children/1/value'],
    ])
  })

  it('keeps a backtick-only line inside a longer code value', () => {
    const plain: DocumentNode = { type: 'document', astVersion: '3.0', children: [{
      type: 'paragraph', children: [{ type: 'text', value: 'p ' }, { type: 'code', value: 'x\n    x\n`\na' }],
    }] }
    const output = writeWithDiagnostics(plain)
    expect(output.source).toBe('p ``x     x\n`\na``\n')
    expect(output.diagnostics.map(({ code, path }) => [code, path])).toEqual([
      ['field-unspellable', '/children/0/children/1/value'],
    ])
  })

  it('pads a backtick only at the span edge after joining an unsafe break', () => {
    const quoted: DocumentNode = { type: 'document', astVersion: '3.0', children: [{
      type: 'block_quote', children: [{ type: 'paragraph', children: [
        { type: 'text', value: 'p ' }, { type: 'code', value: '1. a\n```\n`\na' },
      ] }],
    }] }
    const output = writeWithDiagnostics(quoted)
    expect(output.source).toBe('> p ``1. a ```\n> `\n> a``\n')
    expect(output.diagnostics.map(({ code, path }) => [code, path])).toEqual([
      ['field-unspellable', '/children/0/children/0/children/1/value'],
    ])
  })

  it('probes the immediate quote inside a list', () => {
    const nested: DocumentNode = { type: 'document', astVersion: '3.0', children: [{
      type: 'list', marker: { kind: 'bullet', char: '-' }, spacing: 'tight', children: [{
        type: 'list_item', children: [{ type: 'block_quote', children: [{
          type: 'paragraph', children: [{ type: 'text', value: 'p ' }, { type: 'code', value: 'x\n1. y\n%% x' }],
        }] }],
      }],
    }] }
    const output = writeWithDiagnostics(nested)
    expect(output.source).toContain('`x\n  > 1. y %% x`')
    expect(output.diagnostics.map(({ code }) => code)).toContain('field-unspellable')
  })

  it('tries the first break when later lines must join', () => {
    const plain: DocumentNode = { type: 'document', astVersion: '3.0', children: [{
      type: 'paragraph', children: [{ type: 'text', value: 'p ' }, { type: 'code', value: '\n```\n> x\na' }],
    }] }
    const output = writeWithDiagnostics(plain)
    expect(output.source).toBe('p `\n``` > x a`\n')
    expect(output.diagnostics.map(({ code }) => code)).toEqual(['field-unspellable'])
  })

  it('keeps the code in a loose list when the nearest retry still reports its value lost', () => {
    const loose = structuredClone(tree)
    const list = loose.children[0]
    if (list?.type !== 'list') throw new Error('test list is missing')
    list.spacing = 'loose'
    const paragraph = list.children[0]?.children[0]
    if (paragraph?.type !== 'paragraph') throw new Error('test paragraph is missing')
    const code = paragraph.children[3]
    if (code?.type !== 'code') throw new Error('test code is missing')
    code.value = 'x\n```\n1. '
    const output = writeWithDiagnostics(loose)
    expect(output.source).toContain('`x\n  ``` 1. `')
    expect(output.diagnostics.map(({ code, path }) => [code, path])).toEqual([
      ['field-unspellable', '/children/0/spacing'], ['field-unspellable', codePath],
    ])
  })

  it('keeps the surrounding quote when the list is quoted', () => {
    const quoted: DocumentNode = { type: 'document', astVersion: '3.0', children: [{
      type: 'block_quote', children: [structuredClone(tree.children[0] as Block)],
      caption: { type: 'caption', children: [{ type: 'paragraph', children: [{ type: 'text', value: 'cap' }] }],
        short: [{ type: 'text', value: 's' }] },
    }] }
    const result = writeWithDiagnostics(quoted)
    expect(result.source).toContain('` 1. `')
    expect(result.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'field-unspellable', path: `/children/0${codePath}` }),
    ]))
    const paths = result.diagnostics.map(({ path }) => path)
    expect(paths.indexOf(`/children/0${codePath}`)).toBeLessThan(paths.indexOf('/children/0/caption/short'))
  })

  it('repairs several code values in one write', () => {
    const many = structuredClone(tree)
    const list = many.children[0]
    if (list?.type !== 'list') throw new Error('test list is missing')
    list.children.push(structuredClone(list.children[0]!), structuredClone(list.children[0]!))
    const output = writeWithDiagnostics(many)
    expect(output.source.match(/` 1\. `/gu)).toHaveLength(3)
    expect(output.diagnostics.map(({ code }) => code)).toEqual([
      'field-unspellable', 'field-unspellable', 'field-unspellable',
    ])
  })
})
