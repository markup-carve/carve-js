// Port of the 0.1.18 caption control in carve-php tests/TestCase/Converter/ACaptionSlotFlattensBlocksTest.php.
import { describe, expect, it } from 'vitest'
import { importDocument } from '../public/import.ts'
import { writeWithDiagnostics } from '../src/write.ts'

const figure = (caption: string): string =>
  `<figure><img src=i alt=x><figcaption>${caption}</figcaption></figure>`

function result(html: string): { source: string; paths: string[]; messages: string[] } {
  const imported = importDocument(html, { from: 'html' })
  return { source: imported.source, paths: imported.diagnostics.map((entry) => entry.path ?? ''),
    messages: imported.diagnostics.map((entry) => entry.message) }
}

describe('carve#7119: flattened caption wrappers', () => {
  it('reports exactly the div, not its surviving paragraph', () => {
    const imported = importDocument(figure('<div>y</div>'), { from: 'html' })
    expect(imported.source).toBe('![x](i)\n^ y\n')
    expect(imported.diagnostics).toEqual([{ code: 'structure-unspellable', severity: 'warning', channel: 'render-loss',
      message: 'Carve source cannot spell a div node here', path: '/children/0/caption/children/0' }])
  })

  it('preserves losses of nested wrappers in a table caption', () => {
    const imported = result('<table><caption><div><blockquote><p>y</p></blockquote></div></caption><tr><td>x</td></tr></table>')
    expect(imported.source).toBe('| x |\n^ y\n')
    expect(imported.paths).toEqual(['/children/0/caption/children/0', '/children/0/caption/children/0/children/0'])
  })

  it('keeps both paragraph losses when they share the caption line', () => {
    const imported = result(figure('<div><p>x</p><p>y</p></div>'))
    expect(imported.source).toBe('![x](i)\n^ x y\n')
    expect(imported.paths).toEqual(['/children/0/caption/children/0', '/children/0/caption/children/0/children/0',
      '/children/0/caption/children/0/children/1'])
  })

  it('reports the wrapper and paragraph when sibling caption blocks merge', () => {
    const imported = result(figure('<div><p>x</p></div><p>y</p>'))
    expect(imported.source).toBe('![x](i)\n^ x y\n')
    expect(imported.paths).toEqual(['/children/0/caption', '/children/0/caption/children/0',
      '/children/0/caption/children/0/children/0'])
  })

  it('keeps the paragraph loss when other text joins it', () => {
    const imported = result(figure('<div><p>x!</p><h1>y</h1></div>'))
    expect(imported.source).toBe('![x](i)\n^ x! y\n')
    expect(imported.paths).toEqual(['/children/0/caption/children/0', '/children/0/caption/children/0/children/0',
      '/children/0/caption/children/0/children/1'])
  })

  it('keeps the paragraph loss when the text of a code block joins it', () => {
    const imported = result(figure('<div><p>x!</p><pre>y</pre></div>'))
    expect(imported.source).toBe('![x](i)\n^ x! y\n')
    expect(imported.paths).toEqual(['/children/0/caption/children/0', '/children/0/caption/children/0/children/0',
      '/children/0/caption/children/0/children/1'])
  })

  it('keeps paragraph fields that source cannot spell', () => {
    const imported = result(figure('<div><p id=a>y</p></div>'))
    expect(imported.source).toBe('![x](i)\n^ y\n')
    expect(imported.paths).toEqual(['/children/0/caption/children/0', '/children/0/caption/children/0/children/0'])
  })

  it('checks punctuation through readback before dropping a paragraph loss', () => {
    const imported = result(figure('<div><p>x!</p></div>'))
    expect(imported.source).toBe('![x](i)\n^ x!\n')
    expect(imported.paths).toEqual(['/children/0/caption/children/0'])
  })

  it('checks an autolink paragraph through readback', () => {
    const document = importDocument(figure('<div><p>x</p></div>'), { from: 'html' }).tree
    const host = document.children[0]
    const block = host && 'caption' in host ? host.caption?.children[0] : undefined
    const paragraph = block?.type === 'div' ? block.children[0] : undefined
    if (paragraph?.type !== 'paragraph') throw new Error('expected imported paragraph')
    paragraph.children = [{ type: 'autolink', href: 'https://a.test' }]
    const written = writeWithDiagnostics(document)
    expect(written.source).toBe('![x](i)\n^ <https://a.test>\n')
    expect(written.diagnostics.map((entry) => entry.path)).toEqual(['/children/0/caption/children/0'])
  })

  it('keeps the paragraph loss when its plain text has an unspellable field', () => {
    const document = importDocument(figure('<div>cap</div>'), { from: 'html' }).tree
    const host = document.children[0]
    const block = host && 'caption' in host ? host.caption?.children[0] : undefined
    const paragraph = block?.type === 'div' ? block.children[0] : undefined
    if (paragraph?.type !== 'paragraph') throw new Error('expected imported paragraph')
    Object.assign(paragraph.children[0]!, { dir: 'rtl' })
    const written = writeWithDiagnostics(document)
    expect(written.source).toBe('![x](i)\n^ cap\n')
    expect(written.diagnostics.map((entry) => entry.path)).toEqual([
      '/children/0/caption/children/0', '/children/0/caption/children/0/children/0/children/0/dir',
    ])
  })

  it('checks plain text through readback when an abbreviation is defined', () => {
    const document = importDocument(figure('<div>HTML</div>'), { from: 'html' }).tree
    document.children.push({ type: 'abbreviation_def', key: 'HTML', namespace: 'abbr', expansion: 'Hyper Text' })
    const written = writeWithDiagnostics(document)
    expect(written.source).toContain('^ HTML\n')
    expect(written.diagnostics.map((entry) => entry.path)).toEqual([
      '/children/0/caption/children/0', '/children/0/caption/children/0/children/0',
    ])
  })

  it('reports one wrapper per repeated caption', () => {
    const imported = result(figure('<div>y</div>').repeat(64))
    expect(imported.paths).toEqual(Array.from({ length: 64 }, (_, at) => `/children/${at}/caption/children/0`))
    expect(imported.messages).toEqual(Array.from({ length: 64 }, () => 'Carve source cannot spell a div node here'))
  })
})
