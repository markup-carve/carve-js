import { describe, expect, it } from 'vitest'
import { parse } from '../public/index.ts'
import { exportDocument } from '../public/export.ts'
import { createWriterRegistry, type Writer, type WriterOptions, writeDocument } from '../public/writers.ts'

/** The uncalled body is checked by the production TypeScript test configuration. */
function writerOptionTypes(): void {
  const tree = parse('a')
  writeDocument('html', tree, { sourceLines: true })
  writeDocument('carve', tree, { alignTables: true })
  exportDocument('markdown', tree, { roundtrip: true })
  exportDocument('ansi', tree, { useColors: true })
  createWriterRegistry().write('custom', tree, { customOption: 1 })
  const writer: Writer = { target: 'custom', write: () => ({ output: '', diagnostics: [] }) }
  const options: WriterOptions = { customOption: 1 }
  writer.write(tree, options)
  // @ts-expect-error HTML does not take a Carve writer option.
  writeDocument('html', tree, { alignTables: true })
  // @ts-expect-error Carve does not take an HTML render option.
  writeDocument('carve', tree, { sourceLines: true })
  // @ts-expect-error Markdown does not take an ANSI option.
  exportDocument('markdown', tree, { useColors: true })
}

describe('writer target options', () => {
  it('keeps the built-in and extension target routes available', () => {
    expect(typeof writerOptionTypes).toBe('function')
    expect(writeDocument('html', parse('a')).output).toBe('<p>a</p>')
    const writer: Writer = {
      target: 'custom',
      write(_tree, options) { return { output: String(options?.customOption), diagnostics: [] } },
    }
    const registry = createWriterRegistry()
    registry.register(writer)
    expect(registry.write('custom', parse('a'), { customOption: 1 }).output).toBe('1')
  })
})
