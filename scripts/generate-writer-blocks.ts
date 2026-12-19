// C2-W-092. Derive line-start candidates from the same shapes as parser dispatch.
// The planner still decides which candidates are legal in the current container.
import type { DataReader, WriterCatalog } from './generate-writer-tables.ts'
import { literal, named } from './writer-table-utils.ts'

type Part =
  | { part: 'literal', text: string }
  | { part: 'run', chars: string[], min: number, max?: number }
  | { part: 'ref', ref: string }
  | { part: 'space', min: number, max?: number }
  | { part: 'choice', options: Part[][] }
  | { part: 'optional', sequence: Part[] }
  | { part: 'content' | 'end' | 'trailing_whitespace' }
export interface LineShapes {
  shapes: { name: string, first: string[], sequence?: Part[] }[]
  refs: { name: string, roman_chars?: string[], max?: number }[]
}
interface Styles {
  styles: { name: string, style: string }[]
  delimiters: { name: string, char: string }[]
}

function required<T>(value: T | undefined, field: string): T {
  if (value === undefined) throw new Error(`Missing line shape field ${field}`)
  return value
}

function constants(values: Record<string, string | number>): string[] {
  return Object.entries(values).map(([name, value]) => `export const ${name} = ${JSON.stringify(value)}`)
}

function codeTest(name: string, chars: string): string[] {
  return [
    `export function ${name}(code: number): boolean {`,
    `  return ${[...new Set(chars)].map(char => `code === ${char.charCodeAt(0)}`).join(' || ')}`,
    '}', '',
  ]
}

class BlockCatalog {
  private readonly lines: LineShapes
  private readonly styles: Styles
  private readonly catalog: WriterCatalog
  private readonly firsts: Map<string, string[]>
  private readonly dot: string
  private readonly paren: string
  private readonly task: { opener: string, closer: string }

  constructor(read: DataReader, catalog: WriterCatalog) {
    this.catalog = catalog
    this.lines = JSON.parse(read('line-shapes.json')) as LineShapes
    this.styles = JSON.parse(read('ordered-styles.json')) as Styles
    this.task = (JSON.parse(read('task-states.json')) as { box: { opener: string, closer: string } }).box
    this.firsts = new Map()
    for (const { parser_row: name, opener } of catalog.kind('line_first').predicates) {
      if (!named(this.lines.shapes, name).first.includes(opener)) throw new Error(`Inconsistent line opener ${name}`)
      const starts = this.firsts.get(name) ?? []
      starts.push(opener)
      this.firsts.set(name, starts)
    }
    this.checkCoverage()
    this.dot = this.delimiter('dot')
    this.paren = this.delimiter('paren')
  }

  private checkCoverage(): void {
    // Ordered markers use ordered_delimiter and the alphanumeric scanner instead of line_first.
    for (const { name, first } of this.lines.shapes) {
      const expected = name === 'ordered' ? [] : first
      const actual = this.firsts.get(name) ?? []
      if (expected.length !== actual.length || expected.some(char => !actual.includes(char))) {
        throw new Error(`Incomplete line openers for ${name}`)
      }
    }
  }

  private delimiter(name: string): string {
    const char = named(this.styles.delimiters, name).char
    if (char !== this.catalog.row('ordered_delimiter', name).opener) throw new Error(`Inconsistent ordered delimiter ${name}`)
    return char
  }

  private starts(name: string): string {
    return required(this.firsts.get(name), name).join('')
  }

  private sequence(name: string): Part[] {
    return required(named(this.lines.shapes, name).sequence, name)
  }

  private text(name: string): string {
    const first = this.sequence(name)[0]
    if (first?.part !== 'literal') throw new Error(`Expected a literal for ${name}`)
    return first.text
  }

  private run(name: string): Extract<Part, { part: 'run' }> {
    const first = this.sequence(name)[0]
    if (first?.part !== 'run') throw new Error(`Expected a run for ${name}`)
    return first
  }

  private fence(name: string): string {
    const run = this.starts(name).repeat(this.run(name).min)
    if (!this.catalog.triggers('fence_run').includes(run)) throw new Error(`Inconsistent fence ${name}`)
    return run
  }

  private ordered(): string[] {
    const first = this.sequence('ordered')[0]
    if (first?.part !== 'choice') throw new Error('Expected ordered alternatives')
    const numeric = first.options.map(row => row[0]).find(part => part?.part === 'run')
    const digits = required(numeric?.max, 'ordered digits')
    const upper = first.options.find(([part]) => part?.part === 'ref' && part.ref === 'letter_or_roman_number_uppercase')
    const gap = required(upper?.find(part => part.part === 'space')?.min, 'uppercase dot gap')
    const roman = (suffix: string) => named(this.lines.refs, 'letter_or_roman_number' + suffix)
    const letters = required(roman('').max, 'ordered letters')
    const style = (name: string) => literal(named(this.styles.styles, name).style)
    const cases = (prefix: string) => `[${style(prefix + '_alpha')}${style(prefix + '_roman')}]`
    const both = `[${literal(this.dot + this.paren)}]`
    const lower = `(?:${style('decimal')}|${cases('lower')})${both}[ \\t]+`
    const hanging = `${cases('upper')}(?:${literal(this.paren)}[ \\t]+|${literal(this.dot)}[ \\t]{${gap},})`
    return [
      ...constants({
        ORDERED_DOT: this.dot, DOT_CODE: this.dot.charCodeAt(0), PAREN_CODE: this.paren.charCodeAt(0),
        ORDERED_DIGITS: digits, ORDERED_LETTERS: letters, UPPER_DOT_GAP: gap,
        ROMAN_LOWER: required(roman('_lowercase').roman_chars, 'lower roman').join(''),
        ROMAN_UPPER: required(roman('_uppercase').roman_chars, 'upper roman').join(''),
      }),
      `export const ORDERED_INTERRUPT = /^[ \\t]*(?:${lower}|${hanging})/u`,
      `export const DECIMAL_LINE = /^\\d{1,${digits}}${both}[ \\t]/u`,
      'export function isOrderedDelimiter(char: string | undefined): boolean {',
      '  return char?.length === 1 && ORDERED_DELIMITERS.includes(char)',
      '}', '',
      ...codeTest('isOrderedCode', this.dot + this.paren),
    ]
  }

  private markers(): string[] {
    const headings = this.starts('heading')
    const bullet = this.starts('bullet')
    const star = this.starts('thematic_break')
    const dash = required([...bullet].find(char => char !== star), 'dash bullet')
    const plus = this.starts('continuation_row')
    const caption = this.starts('caption')
    const quote = this.starts('quote')
    const div = this.starts('description')
    const all = [...new Set([...this.firsts.values()].flat().concat(this.dot))].sort().join('')
    const endings = [...new Set(bullet + plus + this.dot + this.paren + div + quote)].map(char => char.charCodeAt(0))
    const tail = this.sequence('link_definition').filter(part => part.part === 'literal').at(-1)
    if (tail?.text.length !== 2) throw new Error('Missing definition end')
    const definition = tail.text
    const maximum = required(this.run('heading').max, 'heading')
    return [
      ...constants({
        LINE_FIRST: all, HEADING_MAX: maximum, BULLET_STAR: star, STAR_CODE: star.charCodeAt(0), BULLET_CODE: dash.charCodeAt(0),
        CAPTION_MARK: caption, CAPTION_CODE: caption.charCodeAt(0), QUOTE_CODE: quote.charCodeAt(0), COLON_MARK: div,
        COLON_CODE: div.charCodeAt(0), TERM_MARK: this.text('term'), CONTINUATION_CODE: plus.charCodeAt(0),
        ROW_CODE: this.starts('table_row').charCodeAt(0), BLOCK_IMAGE_CODE: this.starts('block_image').charCodeAt(0),
        INCLUDE_OPEN: this.text('include'), DEFINITION_END: definition.charCodeAt(1),
        TASK_OPEN_CODE: this.task.opener.charCodeAt(0), TASK_CLOSE_CODE: this.task.closer.charCodeAt(0),
      }),
      `export const CONTAINER_MARKS: ReadonlySet<number> = new Set(${JSON.stringify(endings)})`,
      ...codeTest('isHeadingCode', headings),
      ...codeTest('isItemCode', bullet + this.dot),
      ...codeTest('isSpacedLineCode', quote + caption),
      ...codeTest('isRepeatedLineCode', this.starts('code_fence_opener') + this.starts('comment_only')),
      ...this.linePatterns(quote, caption, definition, maximum),
    ]
  }

  private linePatterns(quote: string, caption: string, definition: string, maximum: number): string[] {
    const q = literal(quote)
    const caret = literal(caption)
    const slash = literal(this.catalog.row('inline_run', 'backslash_escape').opener)
    const open = literal(this.starts('link_definition'))
    const close = literal(definition.charAt(0))
    const end = literal(definition)
    const counter = ['heading', 'bullet', 'continuation_row', 'description', 'quote', 'table_row', 'code_fence_opener',
      'comment_only', 'caption', 'block_image', 'attribute_line'].map(name => this.starts(name)).join('')
    const marks = literal(this.starts('bullet') + this.starts('continuation_row'))
    const comment = literal(this.text('comment_only'))
    const div = literal(this.fence('div_opener'))
    // The code-value repair only probes the hash spelling of the heading.
    const hash = required([...this.starts('heading')].find(mark => mark === '#'), 'hash heading')
    const interrupt = `${comment}|${div}|${literal(hash)}{1,${maximum}}[ \\t]|[${marks}][ \\t]`
    return [
      `export const QUOTE_PREFIX = /^.*${q}[ \\t]?/u`,
      `export const BLANK_IN_CONTAINERS = /^[ \\t${q}]*\\r?$/`,
      `export const QUOTE_CHAIN = /^(?:[ \\t]*${q})*/`,
      `export const CARET_LINE = /^${caret} [ \\t]*[^ \\t]/`,
      `export const CARET_ALONE = /^${caret} [ \\t]*$/`,
      `export const COUNTER_MARK = /^[${literal(counter)}]/u`,
      `export const DEFINITION_LINE = /^${open}(?:${slash}.|[^${slash}${close}])*${end}[ \\t]/u`,
      `export const CODE_INTERRUPT = /^[ \\t]*(?:${interrupt})/u`,
      `export const NEXT_LINE_CONTROL = /${comment} carve-lint-disable-next-line(?![^ ,])/`,
    ]
  }

  private fences(): string[] {
    const div = this.fence('div_opener')
    const code = this.fence('code_fence_opener')
    const comment = this.fence('comment_block_opener')
    const colon = literal(this.starts('div_bare_run'))
    const percent = literal(this.starts('comment_block_opener'))
    const bare = `${colon}{${this.run('div_bare_run').min},}[ \\t]*`
    const metadata = this.text('frontmatter_opener')
    if (!this.catalog.triggers('frontmatter_opener').includes(metadata)) throw new Error('Inconsistent frontmatter opener')
    return [
      ...constants({
        DIV_FENCE: div, CODE_FENCE_MARK: code.charAt(0), COMMENT_FENCE: comment, CODE_FENCE_CODE: code.charCodeAt(0),
        DIV_MIN: div.length, CODE_MIN: code.length, COMMENT_MIN: comment.length, BREAK_MIN: this.run('thematic_break').min,
        FRONTMATTER_OPEN: metadata, FRONTMATTER_CLOSE: this.text('frontmatter_closer'), LINE_COMMENT: this.text('comment_only'),
      }),
      `export const DIV_PREFIX = /^${colon}*/`,
      `export const BARE_DIV_LINE = /^[ \\t]*${bare}$/u`,
      `export const STANZA_FENCE = /\\n[ \\t]*(?:${percent}{${comment.length},}|${bare}\\r?\\n)/u`,
      '',
    ]
  }

  generate(): string[] {
    return ['/** C2-W-092. Line-start and interruption tests for the planner, repairs and checks. */',
      ...this.ordered(), ...this.markers(), ...this.fences()]
  }
}

export function blockTables(read: DataReader, catalog: WriterCatalog): string[] {
  return new BlockCatalog(read, catalog).generate()
}
