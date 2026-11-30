// carve#7053: ports the 0.1.18 PHP test `tests/TestCase/Converter/DjotFootnoteHeadingIdsTest.php`. A heading inside a
// Djot footnote keeps the id djot.js gives it, on every path of the Djot import.
import { describe, expect, it } from 'vitest'
import { render } from '../../src/index.ts'
import { importDocument } from '../src/index.ts'

const input = '# a\n\n- r[^n]\n\n  [^n]: # a\n\n# a\n'

describe('Djot note heading ids (carve#7053)', () => {
  it('keeps the Djot id of a heading in a note defined inside a list', () => {
    const { source } = importDocument(input, { from: 'djot' })
    expect(source).toBe('= a\n\n- r[^n]\n\n[^n]: {#a-1}\n  = a\n\n= a\n')
    expect(render(source)).toBe([
      '<section id="a">',
      '  <h1>a</h1>',
      '  <ul>',
      '    <li>r<a id="fnref1" href="#fn1" role="doc-noteref"><sup>1</sup></a></li>',
      '  </ul>',
      '</section>',
      '<section id="a-2">',
      '  <h1>a</h1>',
      '</section>',
      '<section role="doc-endnotes" aria-label="Footnotes">',
      '  <hr>',
      '  <ol>',
      '    <li id="fn1">',
      '      <h1 id="a-1">a</h1>',
      '      <p><a href="#fnref1" role="doc-backlink" aria-label="Back to reference">↩</a></p>',
      '    </li>',
      '  </ol>',
      '</section>',
    ].join('\n'))
  })

  it('keeps it when the import records constructs', () => {
    expect(importDocument(input, { from: 'djot', constructs: true }).source).toContain('[^n]: {#a-1}\n  = a\n')
  })

  it('keeps it for a heading nested in a note', () => {
    expect(importDocument('# a\n\n- r[^n]\n\n  [^n]: > # a\n\n# a\n', { from: 'djot' }).source)
      .toContain('[^n]: > {#a-1}\n  > = a\n')
  })

  it('strips the Djot id of a body heading, which Carve generates', () => {
    expect(importDocument(input, { from: 'djot' }).source).not.toContain('{#a}')
  })
})
