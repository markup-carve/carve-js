import { unusedMark } from './unused-mark.ts'

/** carve#2804: a raw span cannot end a content line in this whitespace. */
export const RAW_LINE_END_SPACE = /[ \t]+(?=\r\n?|\n)/gu

export interface RawEntry { format: string, value: string }

/**
 * The raw blocks the hub sets aside, each behind a placeholder comment (C2-M-065) it swaps back after the import.
 * carve#7764: the comment spells a mark the input does not hold, so no authored comment is taken for a placeholder.
 */
export class RawPlaceholders {
  readonly entries: RawEntry[] = []
  readonly #mark: string

  constructor(input: string) {
    this.#mark = unusedMark(input, 'carve-hub-raw')
  }

  get size(): number { return this.entries.length }

  /** Sets the content aside and returns the comment that stands for it. */
  add(format: string, value: string): string {
    this.entries.push({ format, value })
    return `<!--${this.#mark}-${this.entries.length - 1}-->`
  }

  /** The content behind a comment's text, such as a parsed comment node's data. */
  fromCommentData(data: string): RawEntry | undefined {
    if (!data.startsWith(`${this.#mark}-`)) return undefined
    const digits = data.slice(this.#mark.length + 1)
    return /^\d+$/u.test(digits) ? this.entries[Number(digits)] : undefined
  }

  /** The content behind a whole comment, `<!--...-->`, followed by a line ending when `lineEnd` is set. */
  fromComment(text: string, lineEnd: boolean): RawEntry | undefined {
    const body = lineEnd ? (text.endsWith('\n') ? text.slice(0, -1) : undefined) : text
    if (body === undefined || !body.startsWith('<!--') || !body.endsWith('-->')) return undefined
    return this.fromCommentData(body.slice(4, -3))
  }
}
