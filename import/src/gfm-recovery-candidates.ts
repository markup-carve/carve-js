import type { Event } from 'micromark-util-types'

export interface LinkCandidate { at: number, label: number, eligible: boolean, lineStart: number }
interface Brackets { line: number, lineStart: number, labels: { at: number, line: number }[], candidates: LinkCandidate[] }

const EXCLUDED = new Set(['codeText', 'codeFenced', 'codeIndented', 'htmlFlow', 'htmlText',
  'yaml', 'toml', 'mathFlow', 'mathText', 'autolink'])

function excludedRanges(events: readonly Event[]): (readonly [number, number])[] {
  return events.filter(([kind, token]) => kind === 'enter' && EXCLUDED.has(token.type))
    .map(([, token]) => [token.start.offset, token.end.offset] as const).sort((a, b) => a[0] - b[0])
}

function skipHidden(input: string, start: number, end: number, state: Brackets): number {
  for (let at = start; at < end; at++) {
    if (input[at] === '\n' || (input[at] === '\r' && input[at + 1] !== '\n')) {
      state.line++
      state.lineStart = at + 1
    }
  }
  return end
}

function scanVisible(input: string, at: number, state: Brackets): number {
  const char = input[at]
  if (char === '\\' && input[at + 1] !== '\n' && input[at + 1] !== '\r') return at + 2
  if (char === '\n') { state.line++; state.lineStart = at + 1 }
  else if (char === '\r') {
    state.line++
    state.lineStart = input[at + 1] === '\n' ? at + 2 : at + 1
    return state.lineStart
  }
  else if (char === '[') state.labels.push({ at, line: state.line })
  else if (char === ']') {
    const label = state.labels.pop()
    if (label !== undefined && input[at + 1] === '(') {
      state.candidates.push({ at, label: label.at, eligible: label.line === state.line, lineStart: state.lineStart })
    }
  }
  return at + 1
}

function allowParagraphLabels(candidates: LinkCandidate[], events: readonly Event[]): void {
  if (!candidates.some(candidate => !candidate.eligible)) return
  const paragraphs = events.filter(([kind, token]) => kind === 'enter' && token.type === 'paragraph')
    .map(([, token]) => ({ start: token.start.offset, end: token.end.offset }))
  let paragraph = 0
  for (const candidate of candidates) {
    if (candidate.eligible) continue
    while (paragraph < paragraphs.length && paragraphs[paragraph]!.end <= candidate.at) paragraph++
    const current = paragraphs[paragraph]
    if (current !== undefined && current.start <= candidate.label && candidate.at < current.end) candidate.eligible = true
  }
}

/** Match label brackets once so recovery never scans unrelated text as a destination. */
export function linkCandidates(input: string, events: readonly Event[]): LinkCandidate[] {
  if (!input.includes('](')) return []
  const excluded = excludedRanges(events)
  const state: Brackets = { line: 1, lineStart: 0, labels: [], candidates: [] }
  let excludedAt = 0
  for (let at = 0; at < input.length;) {
    while (excludedAt < excluded.length && excluded[excludedAt]![1] <= at) excludedAt++
    const hidden = excluded[excludedAt]
    at = hidden !== undefined && hidden[0] <= at
      ? skipHidden(input, at, hidden[1], state) : scanVisible(input, at, state)
  }
  allowParagraphLabels(state.candidates, events)
  return state.candidates
}
