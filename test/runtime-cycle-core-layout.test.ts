import { expect, it } from 'vitest'
import { parse, parseWithLayout, render } from '../src/api.ts'
import { readCoreWithLayout } from '../src/core-read.ts'
import { format } from '../src/format.ts'
import { writeTree } from '../src/write.ts'
import { decodeTree, writeWithDiagnostics } from '../src/index.ts'
import { smartQuotes, withExtensions } from '../public/extensions.ts'

it('keeps authored list spelling through the lower-level layout reader', () => {
  const source = '1. one\n2. two\n'
  const publicRead = parseWithLayout(source)
  const coreRead = readCoreWithLayout(source)
  expect(coreRead).toEqual({ tree: publicRead.tree, layout: publicRead.layout })
  expect(writeTree(coreRead.tree, { layout: coreRead.layout }, true, source).source).toBe(format(source))
  expect(format(source)).toBe(source)
})

it('resets typography when writer readback runs inside a renderer callback', () => {
  const tree = parse('= "Hi"\n\n[t]["Hi"]\n')
  expect(writeWithDiagnostics(tree).diagnostics).toEqual([])
  const options = withExtensions(smartQuotes({ openDoubleQuote: 'Ab', closeDoubleQuote: 'Cd',
    openSingleQuote: 'Ef', closeSingleQuote: 'Gh' }))
  let diagnostics: ReturnType<typeof writeWithDiagnostics>['diagnostics'] = []
  render('```\ncode\n```\n', { ...options, codeBlockRenderer: (_node, defaultHtml) => {
    diagnostics = writeWithDiagnostics(tree).diagnostics
    return defaultHtml
  } })
  expect(diagnostics).toEqual([])
})

it('preserves an authored numbered list inside an extension source', () => {
  const tree = decodeTree(JSON.stringify({ type: 'document', astVersion: '2.0', extensions: [
    { name: 'ex.box', version: '1', required: false, slots: [] },
  ], children: [{ type: 'block_extension', name: 'ex.box', version: '1', children: [], fallback: [],
    source: { form: 'div', name: 'box', body: '1. one\n2. two\n' } }] }))
  const written = writeWithDiagnostics(tree)
  expect(written.source).toBe('::: box\n1. one\n2. two\n:::\n')
  expect(written.diagnostics).toEqual([])
})
