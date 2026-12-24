import { expect, it } from 'vitest'
import { renderWithDiagnostics } from '../src/index.ts'

const raw = '> ```=latex\n> x\n> ```\n'
const denied = '> [x](javascript:a)\n'

const losses = (source: string, maxLosses?: number): string[] =>
  renderWithDiagnostics(source, maxLosses === undefined ? {} : { maxLosses }).diagnostics
    .map(({ code, range }) => `${code} ${range?.startOffset}`)

it('reports a dropped raw block of a quote at its place among its siblings (C2-H-205)', () => {
  expect(losses(`${denied}>\n${raw}`)).toEqual(['destination-denied 6', 'raw-format-dropped 24'])
  expect(losses(`${raw}>\n${denied}>\n${raw}`)).toEqual([
    'raw-format-dropped 2', 'destination-denied 30', 'raw-format-dropped 48',
  ])
})

it('keeps the loss of the paragraph under maxLosses 1', () => {
  expect(losses(`${denied}>\n${raw}`, 1)).toEqual(['destination-denied 6'])
})
