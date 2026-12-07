// Run against the installed package, not the source tree. Both supported TypeScript versions compile this file.
import {
  CarveInputError, CarveOptionError, CarveRenderError, CarveTreeError, decodeTree, encodeTree, format,
  formatWithDiagnostics, importDocument, lint, parse, parseWithDiagnostics, render, renderWithDiagnostics,
  validateTree, write, writeWithDiagnostics, treesEqual,
} from '@markup-carve/carve'
import { fileSystemResolver } from '@markup-carve/carve/node'
import { importDocument as importFormat, ImportInputError } from '@markup-carve/carve/import'
import { exportDocument, toMarkdown } from '@markup-carve/carve/export'
import { tableOfContents, tocRenderers } from '@markup-carve/carve/extensions'
import * as prettier from '@markup-carve/carve/prettier'
import { upgrade } from '@markup-carve/carve/upgrade'

const assert = {
  equal(actual: string, expected: string): void {
    if (actual !== expected) throw new Error(`expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)
  },
  deepEqual(actual: object, expected: object): void {
    if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`public outputs differ: ${JSON.stringify(actual).slice(0, 600)} != ${JSON.stringify(expected).slice(0, 600)}`)
  },
  match(actual: string, expected: RegExp): void {
    if (!expected.test(actual)) throw new Error(`unexpected output: ${actual}`)
  },
}

function rejects(run: () => void, errorType: new (...args: never[]) => Error, message: RegExp): void {
  try { run() }
  catch (error) {
    if (error instanceof errorType && message.test(error.message)) return
    throw error
  }
  throw new Error(`expected ${errorType.name}`)
}

const source = '= Title\n\nA /word/.\n'
const tree = parse(source)
const html = '<section id="Title">\n  <h1>Title</h1>\n  <p>A <em>word</em>.</p>\n</section>'

// A source, its parsed tree and the diagnostic forms must pass through the same public behavior.
assert.equal(render(source), html)
assert.equal(render(tree), html)
assert.equal(renderWithDiagnostics(source).html, html)
assert.deepEqual(parseWithDiagnostics(source).tree, tree)
assert.equal(write(tree), format(source))
assert.equal(writeWithDiagnostics(tree).source, formatWithDiagnostics(source).source)
if (!treesEqual(decodeTree(encodeTree(tree)), tree)) throw new Error('decoded public tree differs')
validateTree(tree)
assert.deepEqual(lint(source), [])

// Options are checked by the wrapper, including options that the underlying operation does not accept.
rejects(() => parse(source, { sections: false } as never), CarveOptionError, /sections/)
rejects(() => render(source, { headingIds: 'upper' } as never), CarveOptionError, /headingIds/)
rejects(() => write(tree, { alignTables: 'yes' } as never), CarveOptionError, /alignTables/)
rejects(() => decodeTree(encodeTree(tree), { source: 1 } as never), CarveOptionError, /source/)
rejects(() => render('x'.repeat(10_001), { profile: 'minimal' }), CarveInputError, /input|length|limit|cap/i)
rejects(() => render('`x`{=latex}', { strictLosses: true }), CarveRenderError, /loss|render/i)
rejects(() => decodeTree('{'), CarveTreeError, /json|tree|parse|syntax/i)

// The root HTML import and the import subpath share the HTML contract and error classes.
const paragraph = '<p>A <em>word</em>.</p>'
assert.deepEqual(importDocument(paragraph, { from: 'html' }), importFormat(paragraph, { from: 'html' }))
rejects(() => importDocument(paragraph, { from: 'gfm' } as never), CarveOptionError, /\/import/)
rejects(() => importFormat(paragraph, { from: 'unknown' } as never), CarveOptionError, /from/)
rejects(() => importFormat(1 as never, { from: 'html' }), ImportInputError, /input|text/i)
assert.equal(importFormat('# Title', { from: 'gfm' }).source, '= Title\n')

// Export calls agree with the registry route for the same target.
assert.equal(exportDocument('markdown', tree).output, toMarkdown(tree).output)
rejects(() => exportDocument('unknown', tree), CarveOptionError, /unknown|target/i)

// Node, extension, Prettier and upgrade subpaths have executable public contracts too.
const resolver = fileSystemResolver('/')
assert.equal(typeof resolver, 'function')
rejects(() => fileSystemResolver('relative'), CarveOptionError, /root/)
assert.match(render('= Title', { extensions: [tableOfContents()], renderers: tocRenderers }), /^<nav class="toc"/)
const parsed = prettier.parsers.carve.parse('a')
assert.equal(prettier.printers['carve-source'].print({ node: parsed }, {}), format('a'))
assert.equal(upgrade('_word_\n').output, '{_word_}\n')
rejects(() => upgrade('a', { edits: 'yes' } as never), CarveOptionError, /edits/)

console.log('Packed public wrapper contracts passed.')
