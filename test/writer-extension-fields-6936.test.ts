import { describe, expect, it } from 'vitest'
import { type ExtensionDefinition, parse, wikiExtension, writeWithDiagnostics } from '../src/index.ts'

const above = (block: string): string => block === '' ? '' : `${block}\n`

const FORMS = {
  div: { source: { form: 'div', name: 'foo', body: 'q\n' }, text: (block: string) => above(block) + '::: foo\nq\n:::\n' },
  fence: { source: { form: 'fence', name: 'foo', body: 'q\n' }, text: (block: string) => above(block) + '```foo\nq\n```\n' },
  leaf: { source: { form: 'leaf', name: 'foo', body: 'q' }, text: (block: string) => `::foo[q]${block}\n` },
  inline: { source: { form: 'inline', name: 'foo', body: 'q' }, text: (block: string) => `a :foo[q]${block} b\n` },
} as const

type Form = keyof typeof FORMS

function text(value: string): object {
  return { type: 'text', value }
}

function extension(form: Form, fields: object): object {
  const node = { type: form === 'inline' ? 'inline_extension' : 'block_extension', name: 'x.y', version: '1', children: [],
    fallback: [], source: FORMS[form].source, ...fields }
  return form === 'inline' ? { type: 'paragraph', children: [text('a '), node, text(' b')] } : node
}

function write(...children: object[]): { source: string, reports: string[] } {
  const document = { type: 'document', astVersion: '3.0',
    extensions: [{ name: 'x.y', version: '1', required: false, slots: ['s'] }], children }
  const { source, diagnostics } = writeWithDiagnostics(document as never)
  return { source, reports: diagnostics.map(({ code, path }) => `${code} ${path}`) }
}

// Each row: the fields of the node, the attribute block of the source, the names of the lost fields.
const FIELDS: [string, object, string, string[]][] = [
  ['no field', {}, '', []],
  ['a direction', { dir: 'rtl' }, '', ['dir']],
  ['a direction beside a language', { lang: 'de', dir: 'rtl' }, '{:de}', ['dir']],
  ['a direction beside attributes', { attrs: { id: 'i', classes: ['c'] }, dir: 'ltr' }, '{#i .c}', ['dir']],
  ['metadata', { metadata: { title: [text('m')] } }, '', ['metadata']],
  ['a class with a space', { attrs: { classes: ['a b'] } }, '{class="a b"}', ['attrs']],
  ['a class with a line feed', { attrs: { classes: ['a\nb'] } }, '{class="a b"}', ['attrs']],
  ['an id with a line feed', { attrs: { id: 'i\nj' } }, '{id="i j"}', ['attrs']],
  ['a value with a line feed', { attrs: { keyValues: [['k', 'a\nb']] } }, '{k="a b"}', ['attrs/keyValues/0/1']],
  ['a language with a space beside an id', { attrs: { id: 'i' }, lang: 'a b' }, '{#i}', ['lang']],
  ['a value with a line feed beside a direction', { attrs: { keyValues: [['k', 'a\nb']] }, dir: 'rtl' }, '{k="a b"}',
    ['dir', 'attrs/keyValues/0/1']],
  ['a language that ends the block', { lang: 'de}' }, '', ['lang']],
  ['a language with a line feed', { lang: 'de\n', dir: 'rtl' }, '', ['lang', 'dir']],
  ['a slot and a host id', { id: 'n1', slots: { s: [] } }, '', []],
]

describe.each(Object.keys(FORMS) as Form[])('the %s source of an extension (carve-js#6936)', (form) => {
  const path = form === 'inline' ? '/children/0/children/1' : '/children/0'

  it.each(FIELDS)('stays with %s, which is reported alone', (_, fields, block, lost) => {
    expect(write(extension(form, fields))).toEqual({
      source: FORMS[form].text(block), reports: lost.map((name) => `field-unspellable ${path}/${name}`),
    })
  })

  it('stays with a direction and a fallback', () => {
    const fallback = form === 'inline' ? [text('f')] : [{ type: 'paragraph', children: [text('f')] }]
    expect(write(extension(form, { dir: 'rtl', fallback }))).toEqual({
      source: FORMS[form].text(''), reports: [`field-unspellable ${path}/dir`],
    })
  })
})

describe('an extension that loses a field', () => {
  it('is reported where it stands', () => {
    const list = { type: 'list', marker: { kind: 'bullet', char: '-' }, spacing: 'tight',
      children: [{ type: 'list_item', children: [extension('div', { dir: 'rtl' })] }] }
    expect(write({ type: 'block_quote', children: [list] })).toEqual({
      source: '> - ::: foo\n>   q\n>   :::\n', reports: ['field-unspellable /children/0/children/0/children/0/children/0/dir'],
    })
  })

  it('keeps the caption of its fence', () => {
    const caption = { type: 'caption', children: [{ type: 'paragraph', children: [text('cap')] }] }
    const fallback = [{ type: 'code_block', syntax: 'foo', value: 'q\n', caption }]
    expect(write(extension('fence', { dir: 'rtl', fallback }))).toEqual({
      source: '```foo\nq\n```\n^ cap\n', reports: ['field-unspellable /children/0/dir'],
    })
  })

  it('keeps its source in a table cell', () => {
    const { children } = extension('inline', { lang: 'de k="x|y"', dir: 'rtl' }) as { children: object[] }
    const cell = { type: 'table_cell', header: false, children: [{ type: 'cell_paragraph', children }] }
    const table = { type: 'table', columns: [{ type: 'table_column' }],
      children: [{ type: 'table_body', children: [{ type: 'table_row', children: [cell] }] }] }
    const path = '/children/0/children/0/children/0/children/0/children/0/children/1'
    expect(write(table)).toEqual({ source: '| a :foo[q] b |\n', reports: [`field-unspellable ${path}/lang`, `field-unspellable ${path}/dir`] })
  })

  it.each([['{:de}', '\\{\\:de\\}'], ['{}', '\\{\\}']])('keeps the text %s behind its source', (value, spelled) => {
    for (const [fields, block, lost] of [[{ dir: 'rtl' }, '', 'dir'], [{ lang: 'fr', dir: 'rtl' }, '{:fr}', 'dir'], [{ lang: 'a b' }, '', 'lang']] as const) {
      const { children } = extension('inline', fields) as { children: object[] }
      expect(write({ type: 'paragraph', children: [children[0], children[1], text(value)] })).toEqual({
        source: `a :foo[q]${block}${spelled}\n`, reports: [`field-unspellable /children/0/children/1/${lost}`],
      })
    }
  })

  it.each([{ dir: 'rtl' }, { metadata: { title: [text('m')] } }] as const)('loses nothing where its matcher gives the field (C2-X-049)', (fields) => {
    const extensions = [{ ...wikiExtension, name: 'x.y', matcher: { ...wikiExtension.matcher, name: 'foo' },
      transform: () => ({ type: 'inline_extension', name: 'x.y', version: '1', children: [], fallback: [text('f')], ...fields }) } as ExtensionDefinition]
    const { source, diagnostics } = writeWithDiagnostics(parse('a :foo[A] b\n', { extensions }), { extensions })
    expect({ source, diagnostics }).toEqual({ source: 'a :foo[A] b\n', diagnostics: [] })
  })

  it('is not refused for a body that has its spelling without the last line feed', () => {
    const source = { form: 'div', name: 'foo', body: '```\n:::\n```' }
    const fallback = [{ type: 'paragraph', children: [text('f')] }]
    const spelled = { ...source, body: `${source.body}\n` }
    expect(write(extension('div', { source, fallback }), extension('div', { source: spelled, fallback }))).toEqual({
      source: 'f\n\n:::: foo\n```\n:::\n```\n::::\n', reports: ['structure-unspellable /children/0'],
    })
  })

  it('is lost as a whole where its source reads as something else', () => {
    const source = { form: 'fence', name: 'foo', body: 'q' }
    expect(write(extension('fence', { dir: 'rtl', source }))).toEqual({ source: '\n', reports: ['structure-unspellable /children/0'] })
  })
})
