import { expect, it } from 'vitest'
import { importDocument } from '../import/src/index.ts'
import { writtenAs } from './support/written-as.ts'

it('C2-W-088: Markdown import escapes a dash behind a literal footnote-shaped label', () => {
  const imported = importDocument('[^x]: - text\n', { from: 'markdown' })
  expect(imported.source).toBe('\\[^x]: \\- text\n')
  expect(imported.diagnostics.filter(entry => entry.code === 'structure-unspellable')).toEqual([])
})

it('repairs an unresolved nested bracket run in Djot import', () => {
  const imported = importDocument('[text][[l](u) m] z\n', { from: 'djot' })
  expect(imported.source).toEqual(writtenAs('\\[text]\\[\\[l](u) m] z\n'))
  expect(imported.diagnostics.filter(entry => entry.code === 'structure-unspellable')).toEqual([])
})
