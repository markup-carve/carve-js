import { lint } from '../../src/index.ts'

// C2-W-146: the reported text openers and the length of the run each one escapes (carve#8355).
const PAIR_RULES = new Map([
  ['deprecated-bare-underline', 1], ['deprecated-bare-strike', 1], ['deprecated-bare-highlight', 1],
  ['markdown-strikethrough-double-tilde', 2], ['markdown-strong-double-star', 2], ['unattached-caption', 1],
  ['bare-html-tag', 1], ['unclosed-inline-emphasis', 1], ['emphasis-marker-before-attributes', 1],
  ['block-marker-as-text', 1], ['table-shaped-paragraph', 1],
])
const PAIR_RULES_ON = { rules: Object.fromEntries([...PAIR_RULES.keys()].map((id) => [id, 'on' as const])) }

/** C2-W-146: the bare offsets of the marks of each opening run that a pair rule of lint reports in `form`. */
export function pairSeeds(form: string, toBare: readonly number[], seeds: readonly number[], offsets: Map<number, number>): number[] {
  const found: number[] = []
  // C2-W-146 runs these rules whatever their default (C2-W-156).
  for (const entry of lint(form, PAIR_RULES_ON)) {
    // Case two covers only a formed closer, while case one includes the following block.
    if (entry.code === 'emphasis-marker-before-attributes' && entry.range !== undefined &&
      entry.range.endOffset - entry.range.startOffset === 1) continue
    const run = PAIR_RULES.get(entry.code)
    const start = entry.range === undefined ? undefined : offsets.get(entry.range.startOffset)
    if (run === undefined || start === undefined) continue
    for (let at = start; at < start + run; at++) {
      const bare = toBare[at]
      if (bare !== undefined && !seeds.includes(bare) && !found.includes(bare)) found.push(bare)
    }
  }
  return found
}
