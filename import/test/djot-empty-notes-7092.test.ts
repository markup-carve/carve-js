import { expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'
import { render } from '../../src/index.ts'

// Port of 0.1 test/a-djot-table-caption-and-an-empty-note-body-survive-import.test.ts.
it('spells empty Djot footnote bodies as comments', () => {
  const imported = importDocument('[^a]\n[^b]\n\n[^b]:', { from: 'djot' })
  expect(imported.source).toBe('[^a]\n[^b]\n\n[^a]: %%\n\n[^b]: %%\n')
  expect(imported.diagnostics).toEqual([])
  expect(render(imported.source)).toContain('role="doc-endnotes"')
})
