import { expect, it } from 'vitest'
import { writeWithDiagnostics, writeWithLinkKeys, writeWithLossBudget } from '../src/write.ts'
import { format, lint, write } from '../src/index.ts'

it('escapes a text caret when only the hard break writes content after it', () => {
  for (const [prefix, continuation] of [['', ''], ['> ', '> '], ['- ', '  '], ['a\n', '']] as const) {
    for (const tail of ['', '\n', '\n' + continuation + 'b\n']) {
      const expected = prefix + '\\^ \\' + (tail || '\n')
      expect(format(prefix + '^ \\' + tail)).toBe(expected)
      expect(format(expected)).toBe(expected)
      expect(lint(expected).some(entry => entry.code === 'unattached-caption')).toBe(false)
    }
  }
})

it('keeps continuation carets bare inside an attached caption', () => {
  const source = '![x](u)\n^ abc\n  ^ \\\n'
  expect(format(source)).toBe(source)
})

it('checks heading continuations in a hard-break div', () => {
  const expected = '::: \\\n= a\n  \\^ \\\n:::\n'
  expect(format('::: \\\n= a\n  ^ \\\n:::\n')).toBe(expected)
  expect(format(expected)).toBe(expected)
})

it('reads adjacent text as one run before a hard break', () => {
  const source = write({
    type: 'document', astVersion: '3.0', children: [{
      type: 'div', attrs: { classes: ['hardbreaks'] }, children: [{
        type: 'paragraph', children: [
          { type: 'text', value: '^' }, { type: 'text', value: ' ' }, { type: 'hard_break' }, { type: 'text', value: 'b' },
        ],
      }],
    }],
  })
  expect(source).toBe('::: \\\n\\^ \\\nb\n:::\n')
  expect(format(source)).toBe(source)
})

it.each(['plain', 'proxy', 'null', 'extension'])('escapes only reused continuation text (%s)', kind => {
  const record = { type: 'text', value: '^ x' } as const
  const text = kind === 'proxy' ? new Proxy(record, {}) : record
  if (kind === 'null') Object.setPrototypeOf(text, null)
  const { source, diagnostics } = writeWithDiagnostics({
    type: 'document', astVersion: '3.0', children: [
      { type: 'heading', level: 1, children: [text, { type: 'soft_break' }, text] },
    ],
    ...(kind === 'extension' ? {
      extensions: [{ name: 'x.y', version: '1', required: false, slots: [] }],
      data: { 'x.y': { ['__proto__']: 'x' } },
    } : {}),
  })
  expect(source).toBe('= ^ x\n  \\^ x\n')
  expect(diagnostics.map((entry) => entry.path)).toEqual(kind === 'extension' ? ['/extensions', '/data/x.y'] : [])
  expect(format(source)).toBe(source)
})

it('keeps inherited children and isolates text for all writer options', () => {
  const text = { type: 'text', value: '^ x' } as const
  class SuppliedDocument {
    readonly type = 'document'
    readonly astVersion = '3.0'
    get children() {
      return [{ type: 'heading' as const, level: 1 as const, children: [text, { type: 'soft_break' as const }, text] }]
    }
  }
  const doc = new SuppliedDocument()
  Object.defineProperty(text, 'parent', { value: doc })
  const expected = '= ^ x\n  \\^ x\n'
  expect(write(doc)).toBe(expected)
  expect(writeWithLinkKeys(doc, new Set())).toBe(expected)
  expect(writeWithLossBudget(doc, { allowed: new Set(), keep: Infinity }).output.source).toBe(expected)
})

it('keeps proxy children and getter-backed attributes when isolating a text run', () => {
  class Attributes {
    readonly classes = ['hi']
    get id() { return 'hidden' }
  }
  const text = { type: 'text', value: '^ x' } as const
  const children = [{ type: 'heading' as const, level: 1 as const, attrs: new Attributes(),
    children: [text, { type: 'soft_break' as const }, text] }]
  const doc = new Proxy({ type: 'document' as const, astVersion: '3.0' as const, children }, {
    has: (target, key) => key !== 'children' && Reflect.has(target, key),
    ownKeys: () => ['type', 'astVersion'],
  })
  const result = writeWithDiagnostics(doc)
  expect(result.source).toContain('{#hidden .hi}')
  expect(result).toEqual(writeWithDiagnostics({ ...doc, children: children.map(heading => ({
    ...heading, children: heading.children.map(child => ({ ...child })),
  })) }))
})

it('preserves getter-backed metadata lists when copying shared text', () => {
  class Field {
    readonly kind = 'list'
    readonly #entries = [{ kind: 'inlines' as const, value: [{ type: 'text' as const, value: 'a' }] }]
    get value() { return this.#entries }
  }
  const text = { type: 'text', value: 'a' } as const
  const doc = { type: 'document' as const, astVersion: '3.0' as const, metadata: { fields: { foo: new Field() } } }
  const result = (second: typeof text) => writeWithDiagnostics({
    ...doc, children: [{ type: 'paragraph', children: [text, second] }],
  })
  expect(result(text)).toEqual(result({ ...text }))
})

it('isolates visible text from heading continuations in text metadata', () => {
  const text = { type: 'text', value: '^ x' } as const
  const result = writeWithDiagnostics({
    type: 'document', astVersion: '3.0', children: [{ type: 'heading', level: 1, children: [
      text, { type: 'soft_break' }, { type: 'text', value: 'end', metadata: { title: [
        { type: 'image', src: 'u', alt: 'x', longDescription: [
          { type: 'heading', level: 1, children: [{ type: 'text', value: 'Title' }, { type: 'soft_break' }, text] },
        ] },
      ] } },
    ] }],
  }, { check: false })
  expect(result.source).toBe('= ^ x\n  end\n')
})

it('keeps a heading label key without rolling back other caret escapes', () => {
  const source = '::: \\\n= [a\n  ^ x][]\n\n^ hello\n:::\n'
  const expected = source.replace('^ hello', '\\^ hello')
  expect(format(source)).toBe(expected)
  expect(format(expected)).toBe(expected)
})

it('keeps shared hyphen positions when a heading also reuses caret text', () => {
  const dash = { type: 'text', value: '-' } as const
  const caret = { type: 'text', value: '^ x' } as const
  const source = write({
    type: 'document', astVersion: '3.0', children: [
      { type: 'paragraph', children: [{ ...dash }, dash, { ...dash }, dash] },
      { type: 'heading', level: 1, children: [caret, { type: 'soft_break' }, caret] },
    ],
  })
  expect(source).toContain('-\\--\\-\n')
  expect(source).toContain('= ^ x\n  \\^ x\n')
})
