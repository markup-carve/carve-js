import type { Event, Token, TokenizeContext } from 'micromark-util-types'

const CODE = new Set<Token['type']>(['codeFenced', 'codeIndented'])

/** The flow events of every container; the document tokenizer holds them in its chunks until `postprocess`. */
function flowTokenizers(events: readonly Event[]): Set<TokenizeContext> {
  const found = new Set<TokenizeContext>()
  for (const [, token] of events) if (token._tokenizer !== undefined) found.add(token._tokenizer)
  return found
}

/** The 1-based lines of the code blocks in the events of a document tokenizer. */
export function codeBlockLines(events: readonly Event[]): Set<number> {
  const lines = new Set<number>()
  for (const { events: flow } of flowTokenizers(events)) {
    for (const [kind, token] of flow) {
      if (kind !== 'exit' || !CODE.has(token.type)) continue
      // An unclosed fence ends at the start of the line behind it.
      const last = token.end.column === 1 ? token.end.line - 1 : token.end.line
      for (let line = token.start.line; line <= last; line++) lines.add(line)
    }
  }
  return lines
}
