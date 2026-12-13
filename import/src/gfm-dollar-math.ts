// Opt-in dollar math with the 0.1.17 rules (carve#7155), in place of micromark's code-span-like math.
import { codeText } from 'micromark-core-commonmark'
import type { Code, CompileContext, Construct, Event, Extension, HtmlExtension, State, Token, TokenizeContext } from 'micromark-util-types'

declare module 'micromark-util-types' {
  interface TokenTypeMap {
    mathText: 'mathText'
    mathTextData: 'mathTextData'
    mathTextSequence: 'mathTextSequence'
  }
}

const DOLLAR = 36
const BACKTICK = 96
const BACKSLASH = 92

interface Formula { display: boolean, value: string, rawValue?: string }
interface MathFlow { token: Token, width: number, columns: Map<number, number> }

// Beside the token, not on it: an extra property gives micromark's tokens a second shape everywhere.
const FORMULAS = new WeakMap<Token, Formula>()

/** A JavaScript `\s`: micromark spells tab, virtual space and line endings as negative codes. */
function whitespace(code: Code): boolean {
  if (code === null || code < 0 || code === 32 || (code >= 9 && code <= 13)) return true
  return code > 127 && /^\s$/u.test(String.fromCodePoint(code))
}

function asciiPunctuation(code: Code): boolean {
  return code !== null && code > 32 && code < 127 && /^[!-/:-@[-`{-~]$/u.test(String.fromCharCode(code))
}

function lineEnding(code: Code): boolean {
  return code !== null && code < -2
}

/**
 * `$$x$$` is display math, `$x$` inline math whose body neither starts nor ends with whitespace and whose closer
 * no digit follows. Code spans and escapes inside the body hide their dollars, as 0.1 protected them first.
 */
function tokenizeDollarMath(this: TokenizeContext, effects: Parameters<Construct['tokenize']>[0], ok: State,
  nok: State): State {
  let display = false
  let inData = false
  let last: Code = null

  const exitData = (): void => {
    if (inData) effects.exit('mathTextData')
    inData = false
  }
  const enterData = (): void => {
    if (!inData) effects.enter('mathTextData')
    inData = true
  }

  const afterClose: State = code => {
    if (code !== null && code >= 48 && code <= 57) return nok(code)
    effects.exit('mathText')
    return ok(code)
  }
  const closeSecond: State = code => {
    if (code !== DOLLAR) return nok(code)
    effects.consume(code)
    effects.exit('mathTextSequence')
    effects.exit('mathText')
    return ok
  }
  const close = (code: Code): State | undefined => {
    if (!display && whitespace(last)) return nok(code)
    exitData()
    effects.enter('mathTextSequence')
    effects.consume(code)
    if (display) return closeSecond
    effects.exit('mathTextSequence')
    return afterClose
  }
  const literalBackticks: State = code => {
    if (code !== BACKTICK) return body(code)
    enterData()
    effects.consume(code)
    last = code
    return literalBackticks
  }
  const afterCode: State = code => {
    last = BACKTICK
    return body(code)
  }
  const escaped: State = code => {
    if (!asciiPunctuation(code)) return body(code)
    effects.consume(code)
    last = code
    return body
  }
  const body: State = code => {
    if (code === null) return nok(code)
    if (code === DOLLAR) return close(code)
    if (code === BACKTICK) {
      exitData()
      return effects.attempt(codeText, afterCode, literalBackticks)(code)
    }
    if (lineEnding(code)) {
      exitData()
      effects.enter('lineEnding')
      effects.consume(code)
      effects.exit('lineEnding')
      last = code
      return body
    }
    enterData()
    effects.consume(code)
    last = code
    return code === BACKSLASH ? escaped : body
  }
  const afterOpen: State = code => {
    if (code === DOLLAR && !display) {
      display = true
      effects.consume(code)
      return afterOpen
    }
    effects.exit('mathTextSequence')
    if (code === null || code === DOLLAR || (!display && whitespace(code))) return nok(code)
    return body(code)
  }
  return code => {
    effects.enter('mathText')
    effects.enter('mathTextSequence')
    effects.consume(code)
    return afterOpen
  }
}

/** CommonMark's code span content: line endings as spaces, one padding space stripped from both ends. */
/** A display body loses its edge line endings, then one padding space per side as a 0.1 code span did. */
function displayValue(value: string): string {
  const trimmed = value.replace(/^[ \t]*(?:\r\n|\r|\n)|(?:\r\n|\r|\n)[ \t]*$/gu, '')
  return /^ [^]*[^ ][^]* $/u.test(trimmed) ? trimmed.slice(1, -1) : trimmed
}

function bodyText(token: Token, onlyCode: boolean, context: TokenizeContext): string {
  if (!onlyCode || token.type === 'codeTextData') return context.sliceSerialize(token)
  return token.type === 'lineEnding' ? ' ' : ''
}

/** Flattens the body to data and line endings, records the formula, and turns a currency pair back into text. */
function resolveDollarMath(events: Event[], context: TokenizeContext): Event[] {
  const math = events[0]![1]
  const open = events[1]![1]
  const display = open.end.offset - open.start.offset === 2
  const last = events.length - 3
  // A body that is one code span is the span's content, as CommonMark reads it: `$`x`$` is x.
  const onlyCode = events[3]![1].type === 'codeText' && events[last - 1]![1] === events[3]![1]
  let value = ''
  let code = false
  for (let index = 3; index < last; index++) {
    const [kind, token] = events[index]!
    if (token.type === 'codeText') { code = true; continue }
    if (kind !== 'exit') continue
    value += bodyText(token, onlyCode, context)
    if (token.type !== 'lineEnding') token.type = 'mathTextData'
  }
  if (!display && !onlyCode && /^[\d.,]+$/u.test(value)) {
    math.type = 'data'
    return [['enter', math, context], ['exit', math, context]]
  }
  FORMULAS.set(math, { display, value: display ? displayValue(value) : value, ...(display ? { rawValue: value } : {}) })
  return code ? events.filter(event => event[1].type !== 'codeText') : events
}

const DOLLAR_MATH: Construct = { name: 'mathText', tokenize: tokenizeDollarMath, resolve: resolveDollarMath }

export function dollarMath(): Extension {
  return { text: { [DOLLAR]: DOLLAR_MATH } }
}

export function dollarMathValue(token: Token): Formula | undefined {
  return FORMULAS.get(token)
}

/** Remove visual columns, counting a tab from its source column and keeping the unconsumed part as spaces. */
function stripIndentColumns(indent: string, width: number, startColumn: number): string {
  let column = startColumn
  let removed = 0
  for (let at = 0; at < indent.length && removed < width; at++) {
    const span = indent[at] === '\t' ? 4 - column % 4 : 1
    column += span
    removed += span
    if (removed > width) return ' '.repeat(removed - width) + indent.slice(at + 1)
    if (removed === width) return indent.slice(at + 1)
  }
  return ''
}

/** Dedent the body lines before applying display-math edge padding. */
function stripFlowLines(value: string, width: number, openerLine: number, columns: ReadonlyMap<number, number>): string {
  const lines = value.split(/(\r\n|\r|\n)/u)
  for (let index = 2; index < lines.length; index += 2) {
    const line = lines[index]!
    const indent = /^[ \t]*/u.exec(line)![0]
    lines[index] = stripIndentColumns(indent, width, columns.get(openerLine + index / 2) ?? 0) + line.slice(indent.length)
  }
  return lines.join('')
}

function beginMathFlow(token: Token, prefix: { token: Token, width: number } | undefined): MathFlow | undefined {
  if (prefix?.token.end.line !== token.start.line || prefix.token.end.column !== token.start.column) return undefined
  return { token, width: prefix.width, columns: new Map() }
}

function recordFlowColumn(token: Token, flow: MathFlow | undefined): void {
  if (flow !== undefined && !flow.columns.has(token.start.line)) flow.columns.set(token.start.line, token.start.column - 1)
}

function finishMathFlow(token: Token, context: TokenizeContext, flow: MathFlow): void {
  const math = FORMULAS.get(token)
  if (math?.display !== true || math.rawValue === undefined ||
    !/^\$\$[ \t]*(?:\r\n|\r|\n)[^]*?(?:\r\n|\r|\n)[ \t]*\$\$$/u.test(context.sliceSerialize(token))) return
  const dedented = stripFlowLines(math.rawValue, flow.width, token.start.line, flow.columns)
  FORMULAS.set(token, { display: true, value: displayValue(dedented) })
}

/** A flow fence loses up to its opening line prefix from each value line, as micromark's math-flow tokenizer does. */
export function stripDollarMathFlowIndent(events: readonly Event[]): void {
  let prefix: { token: Token, width: number } | undefined
  let active: MathFlow | undefined
  for (const [kind, token, context] of events) {
    if (kind === 'exit' && token.type === 'linePrefix') prefix = { token, width: context.sliceSerialize(token, true).length }
    if (kind === 'enter' && token.type === 'mathText') active = beginMathFlow(token, prefix)
    if (kind === 'enter' && token.type === 'mathTextData') recordFlowColumn(token, active)
    if (kind !== 'exit' || token !== active?.token) continue
    finishMathFlow(token, context, active)
    active = undefined
  }
}

/** The formula as the Carve render spells it, which the HTML importer reads back as a typed formula. */
export function dollarMathHtml(escape: (value: string) => string): HtmlExtension {
  return {
    enter: { mathText(this: CompileContext) { this.buffer() } },
    exit: {
      mathText(this: CompileContext, token: Token) {
        this.resume()
        const math = dollarMathValue(token)
        if (math === undefined) return
        this.tag(math.display ? '<span class="math display">\\[' : '<span class="math inline">\\(')
        this.raw(escape(math.value))
        this.tag(math.display ? '\\]</span>' : '\\)</span>')
      },
    },
  }
}
