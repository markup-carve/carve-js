// A parse5 tokenizer that reads a tag with many attributes in linear time.
import { Tokenizer, type DefaultTreeAdapterMap, type Parser } from 'parse5'

/** The number of attributes from which the names of a tag are kept in a set. */
const MANY = 32

/** parse5 compares each new attribute name with all names of the tag. Past `MANY`, a set answers that. */
export class ManyAttributesTokenizer extends Tokenizer {
  private tag: Tokenizer['currentToken'] = null
  private names = new Set<string>()

  /** For a parser that parse5 has set up already. */
  constructor(parser: Parser<DefaultTreeAdapterMap>) {
    super(parser.options, parser)
    this.inForeignNode = parser.tokenizer.inForeignNode
  }

  override _leaveAttrName(): void {
    const token = this.currentToken
    if (token === null || !('attrs' in token) || token.attrs.length < MANY) {
      super._leaveAttrName()
      return
    }
    const { attrs } = token
    if (this.tag !== token) {
      this.tag = token
      this.names = new Set(attrs.map((attr) => attr.name))
    }
    // A duplicate is dropped; parse5 would only report it as a parse error, and nothing here listens to those.
    if (this.names.has(this.currentAttr.name)) return
    this.names.add(this.currentAttr.name)
    // parse5 adds it, without the other attributes to compare it with.
    token.attrs = []
    super._leaveAttrName()
    attrs.push(...token.attrs)
    token.attrs = attrs
  }
}
