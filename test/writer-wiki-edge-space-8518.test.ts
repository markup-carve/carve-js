import { expect, it } from 'vitest'
import { parse, wikiExtension, writeWithDiagnostics } from '../src/index.ts'

it.each([':wiki[a ]', ':wiki[ a]', ':wiki[  ]', ':wiki[# a]', ':wiki[- a]'])(
  'reports no loss for the source form %s of an unknown extension (carve#8518)', (source) => {
    const tree = parse(source, { extensions: [wikiExtension] })
    expect(tree.children[0]).toMatchObject({ children: [{ type: 'inline_extension', name: 'carve.wiki' }] })
    expect(writeWithDiagnostics(tree)).toMatchObject({ source: `${source}\n`, diagnostics: [] })
  })
