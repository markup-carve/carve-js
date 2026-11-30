import { expect, it } from 'vitest'
import { importDocument } from '../src/index.ts'
import { render } from '../../src/index.ts'

// Port of 0.1 test/a-noparse-run-opens-no-block.test.ts.
it('keeps blank paragraph boundaries inside a BBCode noparse run', () => {
  const input = '[noparse]\n- a\n\n\n\n- b\n[/noparse]'
  const imported = importDocument(input, { from: 'bbcode' })
  expect(imported.source).toBe('\\- a\n\n\\- b\n')
  expect(render(imported.source)).toBe('<p>- a</p>\n<p>- b</p>')
  expect(imported.diagnostics).toEqual([])
})
