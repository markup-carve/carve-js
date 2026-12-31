import { type CompileContext, type Event, type HtmlExtension } from 'micromark-util-types'
import { fenceLineOptions, type FenceLineOptions } from '../../src/fence-line-options.ts'
import { byteOffsetTable, type ImportDiagnostic } from './kit.ts'

const TRAILING_SPACE = /[ \t]+$/u

/** carve#7851: the info string after a fence's language does not reach the tree, so each one is reported. */
export function fenceMetaLosses(events: readonly Event[], input: string, originalOffset: (at: number) => number):
  ImportDiagnostic[] {
  const losses: ImportDiagnostic[] = []
  let bytes: Uint32Array | undefined
  for (const [kind, token] of events) {
    if (kind !== 'enter' || token.type !== 'codeFencedFenceMeta') continue
    const start = originalOffset(token.start.offset)
    const end = start + input.slice(start, originalOffset(token.end.offset)).replace(TRAILING_SPACE, '').length
    if (end === start || fenceLineOptions(input.slice(start, end)) !== null) continue
    bytes ??= byteOffsetTable(input)
    losses.push({ code: 'import-attribute-dropped', severity: 'warning', channel: 'render-loss',
      message: 'Code fence info after the language dropped', foreignType: 'codeFencedFenceMeta',
      sourceLine: token.start.line, fidelity: 'dropped', confidence: 'exact',
      range: { startOffset: bytes[start] ?? start, endOffset: bytes[end] ?? end } })
  }
  return losses
}

interface FenceRecord { lang?: string, info: string, meta: string, options?: FenceLineOptions }

function recordFenceToken(records: FenceRecord[], kind: Event[0], token: Event[1], source: string): void {
  if (kind !== 'enter') return
  if (token.type === 'codeFenced') records.push({ info: '', meta: '' })
  const record = records.at(-1)
  if (record === undefined) return
  if (token.type === 'codeFencedFenceInfo') record.info = source.slice(token.start.offset, token.end.offset)
  if (token.type === 'codeFencedFenceMeta') record.meta = source.slice(token.start.offset, token.end.offset)
}

function fenceRecords(events: readonly Event[], source: string): FenceRecord[] {
  const records: FenceRecord[] = []
  // micromark drops a leading byte-order mark and counts from the character behind it.
  const text = source.charCodeAt(0) === 0xFEFF ? source.slice(1) : source
  for (const [kind, token] of events) recordFenceToken(records, kind, token, text)
  for (const record of records) {
    const glued = /^([A-Za-z0-9_+.-]+)(:line-numbers(?:=[1-9][0-9]*)?|\{[^}]+\})$/u.exec(record.info)
    const options = fenceLineOptions([glued?.[2], record.meta].filter(Boolean).join(' '))
    if (options === null) continue
    record.options = options
    if (glued?.[1] !== undefined) record.lang = glued[1]
  }
  return records
}

function preTag(value: FenceLineOptions | undefined): string {
  let pre = '<pre'
  if (value?.lineNumbers) pre += ' class="line-numbers"'
  if (value?.highlight !== undefined) pre += ` data-highlight="${value.highlight}"`
  if (value?.start !== undefined) pre += ` data-line-start="${value.start}"`
  return `${pre}><code`
}

/** Attach only complete, recognized info options to the imported code block. */
export function fenceLineOptionsHtml(events: readonly Event[], source: string): HtmlExtension {
  const records = fenceRecords(events, source)
  let at = 0
  let current: (typeof records)[number] | undefined
  return { enter: { codeFenced(this: CompileContext) {
    this.lineEndingIfNeeded()
    current = records[at++]
    this.tag(preTag(current?.options))
    this.setData('fencesCount', 0)
  }, codeFencedFenceInfo(this: CompileContext) { this.buffer() } },
  exit: { codeFencedFenceInfo(this: CompileContext) {
    const value = this.resume()
    this.tag(` class="language-${current?.lang ?? value}"`)
  } } }
}
