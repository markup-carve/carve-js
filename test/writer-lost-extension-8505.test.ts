// C2-X-049 and C2-W-117: the one loss of an extension covers its attributes and a fallback that is not written.
import { expect, it } from 'vitest'
import type { DocumentNode, Inline } from '../src/ast.ts'
import type { ExtensionDefinition } from '../src/extensions/types.ts'
import { writeWithDiagnostics } from '../src/index.ts'

const WIKI: ExtensionDefinition = { name: 'carve.wiki', version: '1', props: {}, slots: {}, matcher: { form: 'inline', name: 'wiki' },
  transform: () => ({ type: 'inline_extension', name: 'carve.wiki', version: '1', children: [], fallback: [{ type: 'text', value: 'other' }] }) }

const text = (value: string): Inline => ({ type: 'text', value })
const wiki = (fallback: Inline[], fields: Partial<Inline> = {}): Inline => ({ type: 'inline_extension', name: 'carve.wiki', version: '1',
  children: [], fallback, source: { form: 'inline', name: 'wiki', body: 'a' }, ...fields }) as Inline
const CLASS = { attrs: { classes: ['k'] } }

function written(children: Inline[], extensions?: ExtensionDefinition[]): [source: string, losses: string[]] {
  const document: DocumentNode = { type: 'document', astVersion: '3.0', children: [{ type: 'paragraph', children }],
    extensions: [{ name: 'carve.wiki', version: '1', required: false, slots: [] }] }
  const { source, diagnostics } = writeWithDiagnostics(document, extensions === undefined ? {} : { extensions })
  return [source, diagnostics.map(({ code, path }) => `${code} ${path ?? ''}`)]
}

it.each<[string, Inline[], string, number]>([
  ['a text', [wiki([text('b')], CLASS)], 'b', 0],
  ['nothing, behind a code span', [{ type: 'code', value: 'c' }, wiki([], CLASS)], '`c`', 1],
  ['nothing, behind strong text', [{ type: 'strong', children: [text('q')] }, wiki([], CLASS), text(' z')], '*q* z', 1],
  ['strong text', [wiki([{ type: 'strong', children: [text('b')] }], { ...CLASS, lang: 'de' })], '*b*', 0],
])('writes no attributes behind a fallback that is %s', (_, children, source, at) => {
  expect(written(children, [WIKI])).toEqual([`${source}\n`, [`structure-unspellable /children/0/children/${at}`]])
})

it('reports a field in the fallback that the source holds, with and without the matcher (carve#8532)', () => {
  const different = { ...text('different'), lang: 'de' } as Inline
  const lost = 'structure-unspellable /children/0/children/1'
  const children = [text('A'), wiki([different]), text('B')]
  const both = ['AdifferentB\n', [lost, 'field-unspellable /children/0/children/1/fallback/0/lang']]
  expect(written(children)).toEqual(both)
  expect(written(children, [WIKI])).toEqual(both)
})
