import { expect, it } from 'vitest'
import { type DocumentNode, type Inline } from '../src/ast.ts'
import { writeWithDiagnostics } from '../src/index.ts'

function write(children: Inline[]): { source: string; losses: string[] } {
  const tree: DocumentNode = { type: 'document', astVersion: '3.0',
    children: [{ type: 'paragraph', children }] }
  const result = writeWithDiagnostics(tree)
  return { source: result.source, losses: result.diagnostics.map(item => `${item.code} ${item.path ?? ''}`) }
}

it('reports separator text absorbed by an empty code run (#8230)', () => {
  expect(write([{ type: 'code', value: '' }, { type: 'code', value: '' },
    { type: 'text', value: 'x' }, { type: 'code', value: '' }])).toEqual({
    source: '``x``\n', losses: [
      'field-unspellable /children/0/children/0/value',
      'structure-unspellable /children/0/children/1',
      'structure-unspellable /children/0/children/2',
      'structure-unspellable /children/0/children/3',
    ],
  })
})

it('aligns empty code runs separately across a hard break (#8231)', () => {
  expect(write([{ type: 'code', value: '', attrs: { classes: ['a'] } },
    { type: 'code', value: '' }, { type: 'hard_break' },
    { type: 'code', value: '', attrs: { classes: ['b'] } },
    { type: 'code', value: '' }])).toEqual({
    source: '``{.a}``\\\n``{.b}``\n', losses: [
      'field-unspellable /children/0/children/0/value',
      'field-unspellable /children/0/children/0/attrs',
      'structure-unspellable /children/0/children/1',
      'field-unspellable /children/0/children/3/value',
      'field-unspellable /children/0/children/3/attrs',
      'structure-unspellable /children/0/children/4',
    ],
  })
})

it('keeps the first attribute loss when a hard break is absorbed', () => {
  const losses = write([{ type: 'code', value: '', attrs: { classes: ['c'] } },
    { type: 'hard_break' }, { type: 'code', value: '', attrs: { classes: ['c'] } }]).losses
  expect(losses).toContain('field-unspellable /children/0/children/0/attrs')
})

it('keeps a later code after synthetic text behind a hard break', () => {
  const losses = write([{ type: 'hard_break' }, { type: 'code', value: '', attrs: { classes: ['c'] } },
    { type: 'code', value: 'x' }, { type: 'code', value: '' }]).losses
  expect(losses).not.toContain('structure-unspellable /children/0/children/2')
})

it('reports a code node that acquires attributes after a hard break', () => {
  const losses = write([{ type: 'code', value: '' }, { type: 'hard_break' },
    { type: 'code', value: 'x' }, { type: 'code', value: '', attrs: { classes: ['a'] } }]).losses
  expect(losses).toContain('structure-unspellable /children/0/children/2')
})

it('keeps original paths across 1,000 text and hard-break run variants', () => {
  for (let seed = 0; seed < 1000; seed++) {
    const text = `x${seed}`
    const left = 2 + seed % 3
    const right = 1 + seed % 3
    const nodes: Inline[] = seed % 2 === 0
      ? [...Array.from({ length: left }, () => ({ type: 'code' as const, value: '' })),
        { type: 'text', value: text }, ...Array.from({ length: right }, () => ({ type: 'code' as const, value: '' }))]
      : [...Array.from({ length: left }, (_, at) => ({ type: 'code' as const, value: '',
        ...(at === 0 ? { attrs: { classes: [`a${seed}`] } } : {}) })),
        { type: 'hard_break' }, ...Array.from({ length: right + 1 }, (_, at) => ({ type: 'code' as const,
          value: '', ...(at === 0 ? { attrs: { classes: [`b${seed}`] } } : {}) }))]
    const losses = write(nodes).losses
    const expected: string[] = []
    if (seed % 2 === 0) {
      expected.push('field-unspellable /children/0/children/0/value')
      for (let at = 1; at < nodes.length; at++) expected.push(`structure-unspellable /children/0/children/${at}`)
    } else {
      expected.push('field-unspellable /children/0/children/0/attrs',
        'field-unspellable /children/0/children/0/value',
        `field-unspellable /children/0/children/${left + 1}/attrs`,
        `field-unspellable /children/0/children/${left + 1}/value`)
      for (let at = 1; at < left; at++) expected.push(`structure-unspellable /children/0/children/${at}`)
      for (let at = left + 2; at < nodes.length; at++) expected.push(`structure-unspellable /children/0/children/${at}`)
    }
    expect(losses.sort(), `seed ${seed}`).toEqual(expected.sort())
  }
})

it('aligns two code-bearing paragraphs after an omitted empty paragraph', () => {
  const tree: DocumentNode = { type: 'document', astVersion: '3.0', children: [
    { type: 'paragraph', children: [{ type: 'text', value: '' }] },
    ...[1, 2].map(() => ({ type: 'paragraph' as const, children: [
      { type: 'code' as const, value: '', attrs: { classes: ['c'] } },
      { type: 'code' as const, value: '' },
    ] })),
  ] }
  const result = writeWithDiagnostics(tree)
  const losses = result.diagnostics.map(({ code, path }) => `${code} ${path ?? ''}`)
  for (const at of [1, 2]) {
    expect(losses).toContain(`field-unspellable /children/${at}/children/0/attrs`)
    expect(losses).toContain(`field-unspellable /children/${at}/children/0/value`)
    expect(losses).toContain(`structure-unspellable /children/${at}/children/1`)
  }
})

it('aligns an attributed shifted run when another code paragraph reads as text', () => {
  const tree: DocumentNode = { type: 'document', astVersion: '3.0', children: [
    { type: 'paragraph', children: [{ type: 'text', value: '' }] },
    { type: 'paragraph', children: [{ type: 'code', value: '' }, { type: 'code', value: '' }] },
    { type: 'paragraph', children: [
      { type: 'code', value: '', attrs: { classes: ['c'] } }, { type: 'code', value: '' },
    ] },
  ] }
  const losses = writeWithDiagnostics(tree).diagnostics.map(({ code, path }) => `${code} ${path ?? ''}`)
  expect(losses).toContain('field-unspellable /children/2/children/0/attrs')
  expect(losses).toContain('field-unspellable /children/2/children/0/value')
  expect(losses).toContain('structure-unspellable /children/2/children/1')
})

it('C2-W-011: empty attributed code loses its attributes and value before another empty code', () => {
  const nodes: Inline[] = [{ type: 'code', value: '', attrs: { classes: ['c'] } }, { type: 'code', value: '' }]
  expect(write(nodes)).toEqual({ source: '``{.c}``\n', losses: [
    'field-unspellable /children/0/children/0/value',
    'field-unspellable /children/0/children/0/attrs',
    'structure-unspellable /children/0/children/1',
  ] })
})

it('repeated attribute spelling belongs to the later empty code', () => {
  const nodes: Inline[] = [{ type: 'code', value: '', attrs: { classes: ['c'] } },
    { type: 'code', value: '', attrs: { classes: ['c'] } }]
  expect(write(nodes)).toEqual({ source: '``{.c}``{.c}\n', losses: [
    'field-unspellable /children/0/children/0/value',
    'field-unspellable /children/0/children/0/attrs',
    'structure-unspellable /children/0/children/1',
  ] })
})

it('C2-W-011: three empty code nodes retain every original loss path', () => {
  const nodes: Inline[] = [{ type: 'code', value: '', attrs: { classes: ['c'] } },
    { type: 'code', value: '', attrs: { classes: ['c'] } }, { type: 'code', value: '' }]
  expect(write(nodes)).toEqual({ source: '``{.c}``{.c}``\n', losses: [
    'field-unspellable /children/0/children/0/value',
    'field-unspellable /children/0/children/0/attrs',
    'structure-unspellable /children/0/children/1',
    'structure-unspellable /children/0/children/2',
  ] })
})

it('C2-W-011: an omitted empty text sibling loses its structure before a code run', () => {
  const nodes: Inline[] = [{ type: 'text', value: '' },
    { type: 'code', value: '', attrs: { classes: ['c'] } },
    { type: 'code', value: '', attrs: { classes: ['c'] } }, { type: 'code', value: '' }]
  expect(write(nodes)).toEqual({ source: '``{.c}``{.c}``\n', losses: [
    'structure-unspellable /children/0/children/0',
    'field-unspellable /children/0/children/1/value',
    'field-unspellable /children/0/children/1/attrs',
    'structure-unspellable /children/0/children/2',
    'structure-unspellable /children/0/children/3',
  ] })
})

it('earlier matching attributes do not preserve a later empty code attribute', () => {
  const nodes: Inline[] = [{ type: 'code', value: 'a', attrs: { classes: ['c'] } },
    { type: 'code', value: '', attrs: { classes: ['c'] } },
    { type: 'code', value: '', attrs: { classes: ['c'] } }]
  expect(write(nodes)).toEqual({ source: '`a`{.c}``{.c}``{.c}\n', losses: [
    'field-unspellable /children/0/children/1/value',
    'field-unspellable /children/0/children/1/attrs',
    'structure-unspellable /children/0/children/2',
  ] })
})

it('C2-W-011: each empty code node after attributed nonempty code loses its boundary', () => {
  const nodes: Inline[] = [{ type: 'code', value: 'a', attrs: { classes: ['c'] } },
    { type: 'code', value: '' }, { type: 'code', value: '' }]
  expect(write(nodes)).toEqual({ source: '`a`{.c}``\n', losses: [
    'structure-unspellable /children/0/children/1',
    'structure-unspellable /children/0/children/2',
  ] })
})

it('does not lose an empty code node shifted by an omitted text sibling', () => {
  const tree: DocumentNode = { type: 'document', astVersion: '3.0', children: [
    { type: 'paragraph', children: [{ type: 'text', value: '' }, { type: 'code', value: '' }] },
  ] }
  const result = writeWithDiagnostics(tree)
  expect(result.source).toBe('``\n')
  expect(result.diagnostics.map(item => `${item.code} ${item.path ?? ''}`)).toEqual([
    'structure-unspellable /children/0/children/0',
  ])
})

it('keeps code loss alignment on either side of nonempty text', () => {
  const nodes: Inline[] = [
    { type: 'code', value: '', attrs: { classes: ['a'] } },
    { type: 'code', value: '', attrs: { classes: ['b'] } },
    { type: 'text', value: 'x' },
    { type: 'code', value: '{.a}', attrs: { classes: ['b'] } },
  ]
  expect(write(nodes)).toEqual({ source: '``{.a}``{.b}x`{.a}`{.b}\n', losses: [
    'field-unspellable /children/0/children/0/value',
    'field-unspellable /children/0/children/0/attrs',
    'structure-unspellable /children/0/children/1',
  ] })
})

it('does not split a supplied code run at text created by lost code spelling', () => {
  const nodes: Inline[] = [
    { type: 'code', value: '', attrs: { classes: ['a'] } },
    { type: 'code', value: 'a' },
  ]
  const result = write(nodes)
  expect(result.source).toBe('``{.a}`a`\n')
  expect(result.losses).not.toContain('structure-unspellable /children/0/children/1')
})

it('keeps an attribute loss when text between code nodes is absorbed', () => {
  const nodes: Inline[] = [
    { type: 'code', value: '', attrs: { classes: ['c'] } },
    { type: 'text', value: 'x' },
    { type: 'code', value: '' },
  ]
  const result = write(nodes)
  expect(result.source).toBe('``{.c}x``\n')
  expect(result.losses).toContain('field-unspellable /children/0/children/0/attrs')
})

it('keeps the first loss when absorbed text separates identical attributes', () => {
  const losses = write([
    { type: 'code', value: '', attrs: { classes: ['c'] } },
    { type: 'text', value: 'x' },
    { type: 'code', value: '', attrs: { classes: ['c'] } },
  ]).losses
  expect(losses).toContain('field-unspellable /children/0/children/0/attrs')
})

it('preserves attributes on a nonempty code span before absorbed text', () => {
  const losses = write([
    { type: 'code', value: 'a', attrs: { classes: ['c'] } },
    { type: 'text', value: 'x' },
    { type: 'code', value: '', attrs: { classes: ['c'] } },
  ]).losses
  expect(losses).not.toContain('field-unspellable /children/0/children/0/attrs')
  expect(losses).toContain('structure-unspellable /children/0/children/2')
})

it('does not lose surviving code attributes solely because its parent shifts', () => {
  const tree: DocumentNode = { type: 'document', astVersion: '3.0', children: [
    { type: 'paragraph', children: [{ type: 'text', value: '' }] },
    { type: 'paragraph', children: [{ type: 'code', value: 'a', attrs: { classes: ['c'] } },
      { type: 'code', value: '' }] },
    { type: 'paragraph', children: [{ type: 'code', value: '' }, { type: 'code', value: '' }] },
    { type: 'paragraph', children: [{ type: 'code', value: 'z' }] },
  ] }
  const losses = writeWithDiagnostics(tree).diagnostics.map(item => `${item.code} ${item.path ?? ''}`)
  expect(losses).not.toContain('field-unspellable /children/1/children/0/attrs')
})

it('does not add broad attributes over a precise shifted loss', () => {
  const tree: DocumentNode = { type: 'document', astVersion: '3.0', children: [
    { type: 'paragraph', children: [{ type: 'text', value: '' }] },
    { type: 'paragraph', children: [{ type: 'code', value: 'a',
      attrs: { keyValues: [['k', 'v\nw']] } }, { type: 'code', value: '' }] },
    { type: 'paragraph', children: [{ type: 'code', value: 'z' }] },
  ] }
  const losses = writeWithDiagnostics(tree).diagnostics.map(item => `${item.code} ${item.path ?? ''}`)
  expect(losses).toContain('field-unspellable /children/1/children/0/attrs/keyValues/0/1')
  expect(losses).not.toContain('field-unspellable /children/1/children/0/attrs')
})

it('does not add attribute loss for structurally lost code', () => {
  const losses = write([{ type: 'code', value: '' },
    { type: 'code', value: '', attrs: { classes: ['c'] } },
    { type: 'text', value: 'x' }]).losses
  expect(losses).toContain('structure-unspellable /children/0/children/1')
  expect(losses).not.toContain('field-unspellable /children/0/children/1/attrs')
})

it('matches a surviving code span even when its attributes are lost', () => {
  const tree: DocumentNode = { type: 'document', astVersion: '3.0', children: [
    { type: 'paragraph', children: [
      { type: 'code', value: '' },
      { type: 'emphasis', children: [{ type: 'text', value: 'x' }] },
      { type: 'code', value: 'a', attrs: { classes: [''] } },
    ] },
  ] }
  const losses = writeWithDiagnostics(tree).diagnostics.map(item => `${item.code} ${item.path ?? ''}`)
  expect(losses).toContain('field-unspellable /children/0/children/2/attrs')
  expect(losses).not.toContain('structure-unspellable /children/0/children/2')
})

it('matches a later repeated code value when an earlier copy is absorbed', () => {
  const losses = write([
    { type: 'code', value: '', attrs: { classes: ['c'] } },
    { type: 'code', value: 'a', attrs: { classes: ['c'] } },
    { type: 'code', value: '', attrs: { classes: ['c'] } },
    { type: 'code', value: 'a' },
  ]).losses
  expect(losses).toContain('structure-unspellable /children/0/children/1')
  expect(losses).not.toContain('structure-unspellable /children/0/children/3')
})

it('reports empty code attributes beside a code node with a base field', () => {
  const losses = write([{ type: 'code', value: '', attrs: { classes: ['c'] } },
    { type: 'code', value: '', lang: 'de' }]).losses
  expect(losses).toContain('field-unspellable /children/0/children/0/attrs')
})

it('keeps attribute losses when only some shifted code parents read back', () => {
  const paragraph = (name?: string): DocumentNode['children'][number] => ({
    type: 'paragraph', children: [
      { type: 'code', value: '', ...(name === undefined ? {} : { attrs: { classes: [name] } }) },
      { type: 'code', value: '' },
    ],
  })
  const tree: DocumentNode = { type: 'document', astVersion: '3.0', children: [
    { type: 'paragraph', children: [{ type: 'text', value: '' }] },
    paragraph('c'), paragraph(), paragraph('d'),
  ] }
  const losses = writeWithDiagnostics(tree).diagnostics.map(item => `${item.code} ${item.path ?? ''}`)
  expect(losses).toContain('field-unspellable /children/1/children/0/attrs')
  expect(losses).toContain('field-unspellable /children/3/children/0/attrs')
})

it('keeps existing losses when an earlier block disappears on readback', () => {
  const tree: DocumentNode = { type: 'document', astVersion: '3.0', children: [
    { type: 'paragraph', children: [{ type: 'text', value: '' }] },
    { type: 'paragraph', children: [{ type: 'code', value: '', attrs: { classes: ['c'] } },
      { type: 'code', value: '', attrs: { classes: ['c'] } }, { type: 'code', value: '' }] },
  ] }
  const losses = writeWithDiagnostics(tree).diagnostics.map(item => `${item.code} ${item.path ?? ''}`)
  expect(losses).toContain('field-unspellable /children/1/children/0/value')
  expect(losses).not.toContain('structure-unspellable /children/1/children/0')
  expect(losses).toContain('structure-unspellable /children/1/children/2')
})

it('compares attribute contents independent of object key order', () => {
  const attrs = { keyValues: [['k', 'v']] as [string, string][], classes: ['c'] }
  const losses = write([{ type: 'code', value: 'a', attrs }, { type: 'code', value: '' }]).losses
  expect(losses).not.toContain('field-unspellable /children/0/children/0/attrs')
})

it('keeps a precise attribute-field loss without adding a broad one', () => {
  const attrs = { keyValues: [['k', 'v\nw']] as [string, string][] }
  const losses = write([{ type: 'code', value: 'a', attrs }, { type: 'code', value: '' }]).losses
  expect(losses).toContain('field-unspellable /children/0/children/0/attrs/keyValues/0/1')
  expect(losses).not.toContain('field-unspellable /children/0/children/0/attrs')
})

it('keeps the first attribute loss when ordinary text follows the code run', () => {
  const losses = write([{ type: 'code', value: '', attrs: { classes: ['c'] } },
    { type: 'code', value: '' }, { type: 'text', value: 'x' }]).losses
  expect(losses).toContain('field-unspellable /children/0/children/0/attrs')
})

it('keeps a surviving code span when a later sibling matches its readback', () => {
  const losses = write([
    { type: 'code', value: 'a', attrs: { classes: [''] } },
    { type: 'code', value: 'a' },
    { type: 'code', value: '', attrs: { classes: ['c'] } },
    { type: 'code', value: '' },
  ]).losses
  expect(losses).toContain('field-unspellable /children/0/children/0/attrs')
  expect(losses).not.toContain('structure-unspellable /children/0/children/0')
})

it('does not align a shifted empty run with unrelated later code', () => {
  const tree: DocumentNode = { type: 'document', astVersion: '3.0', children: [
    { type: 'paragraph', children: [{ type: 'text', value: '' }] },
    { type: 'paragraph', children: [{ type: 'code', value: '' }, { type: 'code', value: '' }] },
    { type: 'paragraph', children: [{ type: 'code', value: 'z' }] },
  ] }
  const losses = writeWithDiagnostics(tree).diagnostics.map(item => `${item.code} ${item.path ?? ''}`)
  expect(losses).not.toContain('field-unspellable /children/1/children/0/value')
})
