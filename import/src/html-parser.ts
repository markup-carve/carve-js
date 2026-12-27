// C2-M-002: the HTML Standard removed the "in select" insertion modes; parse5 still runs them and drops tags inside
// `<select>`. This parser follows the current in-body rules instead (html5ever, which carve-rs uses, is the reference).
import { defaultTreeAdapter, html, Parser, Token, type DefaultTreeAdapterMap, type DefaultTreeAdapterTypes as Html } from 'parse5'
import { type FormattingElements, formattingElementsClass } from './html-formatting-elements.ts'
import { type OpenElements, openElementsClass } from './html-open-elements.ts'
import { settledDepth } from './html-settled-depth.ts'
import { ManyAttributesTokenizer } from './html-tokenizer.ts'

const $ = html.TAG_ID

// parse5 does not export `InsertionMode`; these are its values.
const IN_BODY = 6
const IN_TABLE = 8
const IN_TABLE_TEXT = 9
const IN_TABLE_BODY = 12
const IN_ROW = 13

type TagToken = Token.TagToken

/** The token that popped an element inserted without a source tag. */
export const impliedClose: WeakMap<Html.Element, number> = new WeakMap()

const SELECT_RULES = new Set([$.SELECT, $.OPTION, $.OPTGROUP, $.HR, $.INPUT])

function isHtmlSelect(node: Html.ParentNode): boolean {
  const element = node as Html.Element
  return element.tagName === 'select' && element.namespaceURI === html.NS.HTML
}

function isHiddenInput(token: TagToken): boolean {
  return Token.getTokenAttr(token, html.ATTRS.TYPE)?.toLowerCase() === 'hidden'
}

export class SelectParser extends Parser<DefaultTreeAdapterMap> {
  declare openElements: OpenElements
  declare activeFormattingElements: FormattingElements
  /** Open HTML selects, so tags outside one skip the scope walk. */
  private selects = 0
  /** The parse stops once an element is certain to stay deeper than this. */
  private depthLimit = Infinity
  /** The stack size past which the depth is looked at next. */
  private depthCheck = Infinity

  constructor(...args: ConstructorParameters<typeof Parser<DefaultTreeAdapterMap>>) {
    super(...args)
    this.tokenizer = new ManyAttributesTokenizer(this)
    this.openElements = new (openElementsClass(this.openElements))(this.document, defaultTreeAdapter, this)
    this.activeFormattingElements = new (formattingElementsClass(this.activeFormattingElements))(defaultTreeAdapter)
  }

  override onItemPush(node: Html.ParentNode, tid: number, isTop: boolean): void {
    if (tid === $.SELECT && defaultTreeAdapter.getNamespaceURI(node as Html.Element) === html.NS.HTML) {
      this.selects++
    }
    super.onItemPush(node, tid, isTop)
    if (this.openElements.stackTop > this.depthCheck) this.checkDepth(node)
  }

  /**
   * The import refuses a tree that is deeper than the limit. Stops the parse with the tree built so far, which is
   * already too deep, when nothing that follows can make it shallower.
   */
  limitDepth(limit: number): this {
    this.depthLimit = limit
    this.depthCheck = limit
    return this
  }

  private checkDepth(node: Html.ParentNode): void {
    const { items, stackTop } = this.openElements
    const root = this.fragmentContext === null ? this.document : items[0]!
    const depth = settledDepth(root, node, items.slice(0, stackTop + 1), (element, tag) => this._isSpecialElement(element, tag))
    this.depthCheck = Math.ceil(stackTop * 9 / 8)
    if (depth > this.depthLimit && !this.mayDropBody()) this.tokenizer.pause()
  }

  /**
   * A `<frameset>` start tag replaces the body of a document and all that is in it. The whole source is searched: the
   * tokenizer can be past that tag when it hands over the white space before it.
   */
  private mayDropBody(): boolean {
    return this.fragmentContext === null && this.framesetOk && /<frameset/iu.test(this.tokenizer.preprocessor.html)
  }

  override onItemPop(node: Html.ParentNode, isTop: boolean): void {
    if (this.selects > 0 && isHtmlSelect(node)) this.selects--
    this.openElements.closed(node)
    const token = this.currentToken
    if (defaultTreeAdapter.isElementNode(node) && !node.sourceCodeLocation && token?.location) {
      const close = token.type === Token.TokenType.END_TAG && token.tagName === node.tagName
        ? token.location.endOffset : token.location.startOffset
      impliedClose.set(node, close)
    }
    super.onItemPop(node, isTop)
  }

  // C2-M-081: parse5 sets `currentToken` only for tags, so an element popped by text, a comment or the end of
  // the input took its end from the last tag. Every token handler records its token for `onItemPop`.
  override onCharacter(token: Token.CharacterToken): void {
    this.currentToken = token
    super.onCharacter(token)
  }

  override onNullCharacter(token: Token.CharacterToken): void {
    this.currentToken = token
    super.onNullCharacter(token)
  }

  override onWhitespaceCharacter(token: Token.CharacterToken): void {
    this.currentToken = token
    super.onWhitespaceCharacter(token)
  }

  override onComment(token: Token.CommentToken): void {
    this.currentToken = token
    super.onComment(token)
  }

  override onDoctype(token: Token.DoctypeToken): void {
    this.currentToken = token
    super.onDoctype(token)
  }

  override onEof(token: Token.EOFToken): void {
    this.currentToken = token
    super.onEof(token)
  }

  override _startTagOutsideForeignContent(token: TagToken): void {
    // In table text the token is reprocessed in the original mode after the pending text, so the rules wait for that.
    if (this.selects > 0 && SELECT_RULES.has(token.tagID) && this.insertionMode !== IN_TABLE_TEXT
      && this.openElements.hasInScope($.SELECT) && this.closedBySelect(token)) return
    if (token.tagID === $.SELECT) {
      if (this.fragmentContextID === $.SELECT) return
      token.tagID = $.UNKNOWN
    }
    super._startTagOutsideForeignContent(token)
  }

  /** parse5 walks the open SVG and MathML elements for each end tag among them; the stack knows the one it closes. */
  override onEndTag(token: TagToken): void {
    if (!this.currentNotInHTML || token.tagID === $.P || token.tagID === $.BR) {
      super.onEndTag(token)
      return
    }
    this.skipNextNewLine = false
    this.currentToken = token
    const closed = this.openElements.foreignElement(token.tagName)
    if (closed !== undefined) {
      token.tagName = closed.tagName
      this.openElements.shortenToLength(closed.at)
    } else if (this.openElements.htmlIndex() > 0) this._endTagOutsideForeignContent(token)
  }

  override _endTagOutsideForeignContent(token: TagToken): void {
    if (token.tagID === $.SELECT && this.selects > 0 && this.insertionMode !== IN_TABLE_TEXT && this.openElements.hasInScope($.SELECT)) {
      this.openElements.generateImpliedEndTags()
      this.openElements.popUntilTagNamePopped($.SELECT)
      return
    }
    super._endTagOutsideForeignContent(token)
  }

  /** A `select` start tag reaches the generic in-body rule with `UNKNOWN`; the open element stack keeps it a select. */
  override _insertElement(token: TagToken, namespaceURI: html.NS): void {
    const select = token.tagID === $.UNKNOWN && namespaceURI === html.NS.HTML && token.tagName === 'select'
    if (select) token.tagID = $.SELECT
    super._insertElement(token, namespaceURI)
    if (select) this.framesetOk = false
  }

  /** The reset skips a select and goes on with the elements below it. */
  override _resetInsertionMode(): void {
    const top = this.openElements.stackTop
    this.openElements.stackTop = this.openElements.modeIndex()
    super._resetInsertionMode()
    this.openElements.stackTop = top
  }

  /** Only the context of a fragment gets here. */
  override _resetInsertionModeForSelect(): void {
    this.insertionMode = IN_BODY
  }

  /** The steps a start tag takes while a select is in scope; true when the token is consumed. */
  private closedBySelect(token: TagToken): boolean {
    const stack = this.openElements
    const tag = token.tagID
    if (tag === $.SELECT) {
      if (this.fragmentContextID !== $.SELECT) stack.popUntilTagNamePopped($.SELECT)
      return true
    }
    if (tag === $.OPTION) stack.generateImpliedEndTagsWithExclusion($.OPTGROUP)
    else if (tag === $.OPTGROUP) stack.generateImpliedEndTags()
    else if (tag === $.HR) {
      if (stack.hasInButtonScope($.P)) this._closePElement()
      stack.generateImpliedEndTags()
    } else if (tag === $.INPUT && this.fragmentContextID !== $.SELECT && !(this.inTableMode() && isHiddenInput(token))) {
      stack.popUntilTagNamePopped($.SELECT)
    }
    return false
  }

  private inTableMode(): boolean {
    return this.insertionMode === IN_TABLE || this.insertionMode === IN_TABLE_BODY || this.insertionMode === IN_ROW
  }
}

/**
 * A full document, as `parse5.parse` builds it but with the current select rules. Past `depthLimit` the parse may stop
 * early; the tree is then deeper than the limit.
 */
export function parseHtmlDocument(input: string, sourceCodeLocationInfo: boolean, depthLimit = Infinity): Html.Document {
  const parser = new SelectParser({ sourceCodeLocationInfo }).limitDepth(depthLimit)
  parser.tokenizer.write(input, true)
  return parser.document
}

/** A fragment parser for `context`, as `Parser.getFragmentParser` builds it but with the current select rules. */
export function htmlFragmentParser(
  context: Html.Element, sourceCodeLocationInfo: boolean, depthLimit = Infinity,
): Parser<DefaultTreeAdapterMap> {
  const parser = SelectParser.getFragmentParser<DefaultTreeAdapterMap>(context, { sourceCodeLocationInfo }) as SelectParser
  return parser.limitDepth(depthLimit)
}
