#!/usr/bin/env node
import { readFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { ImportInputError, ImportLimitError, importDocument, type Format } from './index.ts'
import { importText } from './kit.ts'
import { CarveOptionError } from '../../src/options.ts'

function isFormat(value: string | undefined): value is Format {
  return value === 'markdown' || value === 'gfm' || value === 'djot' || value === 'bbcode' || value === 'html'
}
async function readInput(file: string): Promise<Uint8Array | undefined> {
  try { return await readFile(file) } catch (error) {
    process.stderr.write(`carve[input-unreadable]: ${file}: ${String(error)}\n`)
    process.exitCode = 2
    return undefined
  }
}

const parsed = parseArgs({
  options: { from: { type: 'string' }, 'raw-html': { type: 'boolean' }, 'list-table': { type: 'boolean' }, math: { type: 'boolean' },
    highlight: { type: 'boolean' }, superscript: { type: 'boolean' } },
  allowPositionals: true,
})
const from = parsed.values.from
const file = parsed.positionals[0]
if (!isFormat(from) || file === undefined || parsed.positionals.length !== 1) {
  process.stderr.write('Usage: carve-import --from markdown|gfm|djot|bbcode|html [--raw-html] [--list-table] '
    + '[--math] [--highlight] [--superscript] FILE\n')
  process.exitCode = 2
} else {
  const input = await readInput(file)
  if (input !== undefined) {
    try {
      // C2-T-078: malformed BBCode bytes are refused; the other formats decode with U+FFFD.
      const text = from === 'bbcode' ? importText(input, from) : new TextDecoder('utf-8', { ignoreBOM: true }).decode(input)
      const result = importDocument(text, { from,
        ...(parsed.values['raw-html'] === true ? { rawHtml: true } : {}),
        ...(parsed.values['list-table'] === true ? { listTable: true } : {}),
        ...(parsed.values.math === true ? { math: true } : {}),
        ...(parsed.values.highlight === true ? { highlight: true } : {}),
        ...(parsed.values.superscript === true ? { superscript: true } : {}) })
      process.stdout.write(result.source)
      const losses = result.diagnostics.filter(entry => entry.channel !== 'import-assessment')
      if (losses.length) process.stderr.write(`${JSON.stringify(losses, null, 2)}\n`)
    } catch (error) {
      if (!(error instanceof ImportInputError) && !(error instanceof ImportLimitError) && !(error instanceof CarveOptionError)) {
        throw error
      }
      const category = error instanceof CarveOptionError ? 'usage' : 'import-input-invalid'
      process.stderr.write(`carve[${category}]: ${file}: ${error.message}\n`)
      process.exitCode = 2
    }
  }
}
