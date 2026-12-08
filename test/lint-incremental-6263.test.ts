import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { createIncrementalLintSession, lint } from '../public/index.ts'

const SAMPLES = [
  '= Alpha\n', '== Beta\n', 'See [missing][r] and </#alpha>.\n', '[r]: https://example.test\n',
  '[^n]: Text.\n', 'See [^n].\n', '%% carve-lint-disable-next-line bare-html-tag\n',
  'A <span> tag.\n', '|= Name |= Value |\n| a | b |\n', '- first\n- second\n',
  '> A quote\n> and more\n', '::: note\nNested text.\n:::\n', '```js\ncode\n```\n',
  '{$name}: Value.\n', 'Use {{ $name }}.\n', 'Caption: Figure 1\n', '🙂 text with /emphasis/.\n',
]
const CORPUS = ['links', 'containers', 'tabs', 'unicode', 'coverage-gaps'].map((name) =>
  readFileSync(new URL(`../proptest/corpus/${name}.crv`, import.meta.url), 'utf8').slice(0, 180))

function generator(seed: number): () => number {
  let state = seed + 1
  return () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0)
}

function sourceOf(blocks: readonly string[]): string { return `${blocks.join('\n\n')}\n` }

describe('incremental lint', () => {
  it('matches full lint after 1,000 generated edit sequences', () => {
    for (let sequence = 0; sequence < 1000; sequence++) {
      const next = generator(sequence)
      const blocks = [SAMPLES[next() % SAMPLES.length]!, SAMPLES[next() % SAMPLES.length]!,
        SAMPLES[next() % SAMPLES.length]!, CORPUS[next() % CORPUS.length]!]
      const session = createIncrementalLintSession({ platforms: ['github'] })
      for (let edit = 0; edit < 4; edit++) {
        const source = sourceOf(blocks)
        expect(session.analyze(source).diagnostics, `${sequence}:${edit}`).toEqual(lint(source, { platforms: ['github'] }))
        const at = next() % (blocks.length + 1)
        if (edit === 0) blocks.splice(at, 0, SAMPLES[next() % SAMPLES.length]!)
        else if (edit === 1 && blocks.length > 1) blocks.splice(Math.min(at, blocks.length - 1), 1)
        else blocks[Math.min(at, blocks.length - 1)] = SAMPLES[next() % SAMPLES.length]!
      }
    }
  })

  it('shifts UTF-8 byte ranges and top-level paths after an insertion', () => {
    const session = createIncrementalLintSession()
    session.analyze('= One\n\nA <span> tag.\n')
    const source = '= One\n\n🙂 Added.\n\nA <span> tag.\n'
    expect(session.analyze(source).diagnostics).toEqual(lint(source))
  })

  it('reapplies suppression and upgrade rules after edits above a cached block', () => {
    const session = createIncrementalLintSession()
    session.analyze('Regular text.\n\nA <span> tag.\n')
    for (const source of [
      '%% carve-lint-disable bare-html-tag\n\nA <span> tag.\n',
      '---\ncarve-version: 0.1\n---\n\nA <span> tag.\n',
      '%% carve-lint-enable bare-html-tag\n\nA <span> tag.\n',
    ]) expect(session.analyze(source).diagnostics).toEqual(lint(source))
  })

  it('keeps neighbor facts beyond the recomputed margin', () => {
    const session = createIncrementalLintSession()
    session.analyze('A\n\nX\n\ni. one\n\na. two\n\nZ')
    const source = 'A\n\nY\n\ni. one\n\na. two\n\nZ'
    expect(session.analyze(source).diagnostics).toEqual(lint(source))
  })

  it('recomputes messages that mention shifted source lines', () => {
    const session = createIncrementalLintSession()
    session.analyze('A\n\nB\n\nC\n\n```js\nx\n  ```\n')
    const source = 'A\n\nB\nD\n\nC\n\n```js\nx\n  ```\n'
    expect(session.analyze(source).diagnostics).toEqual(lint(source))
  })

  it('rechecks separators and comments that bridge neighbor rules', () => {
    const caption = createIncrementalLintSession()
    caption.analyze('Caption: test\nC\n| a | b |\n')
    const separated = 'Caption: test\nC\n\n| a | b |\n'
    expect(caption.analyze(separated).diagnostics).toEqual(lint(separated))

    const definition = createIncrementalLintSession()
    definition.analyze('[id]: http://x\n%% comment\nD\n')
    const continued = '[id]: http://x\n%% comment\n  continued\nD\n'
    expect(definition.analyze(continued).diagnostics).toEqual(lint(continued))
  })

  it('rechecks abbreviation-expanded paths when definitions change', () => {
    const session = createIncrementalLintSession()
    session.analyze('A\n\nHTML ![](x)\n\n*[HTML]: Hypertext Markup Language\n')
    const source = 'A\n\nHTML ![](x)\n'
    expect(session.analyze(source).diagnostics).toEqual(lint(source))
  })

  it('rechecks an unclosed comment when its later closer changes across blocks', () => {
    const session = createIncrementalLintSession()
    const prefix = 'a {% oops\n| b |\n\nC\n\nD\n\n'
    const withCloser = `${prefix}c %}\n`
    const withoutCloser = `${prefix}plain\n`
    expect(session.analyze(withCloser).diagnostics).toEqual(lint(withCloser))
    expect(session.analyze(withoutCloser).diagnostics).toEqual(lint(withoutCloser))
    expect(session.analyze(withCloser).diagnostics).toEqual(lint(withCloser))
  })

  it('does not let callers mutate cached findings', () => {
    const session = createIncrementalLintSession()
    const source = 'A\n\nB <span> text.\n\nC\n'
    const first = session.analyze(source).diagnostics[0]!
    first.message = 'changed'
    first.range!.startOffset = 1000
    expect(session.analyze(source).diagnostics).toEqual(lint(source))
  })
})
