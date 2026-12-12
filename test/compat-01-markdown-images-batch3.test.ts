import { expect, it } from 'vitest'
import { parse } from '../src/index.js'
import { exportTo, toMarkdown } from '../src/export/index.js'
import first from './fixtures/compat-01-markdown-images-batch3-1.json'
import second from './fixtures/compat-01-markdown-images-batch3-2.json'

const cases = [...first, ...second]

it.each(cases)('compat 0.1 markdown image $index', ({ source, expected }) => {
  const document = parse(source)
  for (const result of [toMarkdown(document), exportTo('markdown', document)]) {
    expect(result.output).toBe(expected)
    expect(result.diagnostics).toEqual([])
    expect(result.suppressedDiagnostics).toBe(0)
  }
})
