import { describe, expect, it } from 'vitest'
import { parse, render, renderDiff, type RenderOptions } from '../src/index.ts'

const tree = (source: string) => parse(source, { positions: false })
const F = '```'

/** The after side of a diff: generated block markers and deleted runs removed, inserted runs unwrapped. */
function afterView(html: string): string {
  const lines: string[] = []
  let deleted = 0
  for (const line of html.split('\n')) {
    const bare = line.trim()
    if (bare === '<del class="carve-diff">') { deleted++; continue }
    if (deleted > 0) { if (bare === '</del>') deleted--; continue }
    if (bare === '<ins class="carve-diff">' || bare === '</ins>') continue
    lines.push(line)
  }
  return lines.join('\n').replace(/<del class="carve-diff">[\s\S]*?<\/del>/g, '').replace(/<\/?ins\b[^>]*>/g, '')
}

/** Markup lines compared without their indentation, which a block marker moves; text and code lines compared as they are. */
function layout(html: string): string {
  let pre = false
  const out: string[] = []
  for (const line of html.split('\n')) {
    const markup = !pre && /^\s*(?:<|$)/.test(line)
    for (const match of line.matchAll(/<(\/?)pre[\s>]/g)) pre = match[1] === ''
    if (!markup) out.push(line)
    else if (line.trim() !== '') out.push(line.trim())
  }
  return out.join('\n')
}

function check(before: string, after: string, options?: RenderOptions): void {
  const diff = renderDiff(tree(before), tree(after), options)
  expect(layout(afterView(diff)), JSON.stringify([before, after, options])).toBe(layout(render(after, options)))
}

describe('renderDiff keeps code content and the render layout (carve#7954)', () => {
  it('a changed list item writes its code block as render does', () => {
    expect(renderDiff(tree(`- old\n\n  ${F}\n  x\n    y\n  ${F}\n`), tree(`- new\n\n  ${F}\n  x\n    y\n  ${F}\n`))).toBe(
      '<ul>\n  <li><del class="carve-diff">old</del><ins class="carve-diff">new</ins>\n    <pre><code>x\n  y\n</code></pre>\n' +
      '  </li>\n</ul>')
  })

  it('an unchanged multi-line item next to a changed one keeps its depth', () => {
    expect(renderDiff(tree('- a\n\n  b\n- c\n'), tree('- a\n\n  b\n- d\n'))).toBe(render('- a\n\n  b\n- d\n')
      .replace('<li>d</li>', '<li><del class="carve-diff">c</del><ins class="carve-diff">d</ins></li>'))
  })

  it('a soft break before inline markup stays at column 0', () => {
    expect(renderDiff(tree('> a\n> `b`\n\n> q\n'), tree('> a\n> `c`\n\n> q\n'))).toBe(
      '<blockquote><p>a\n<del class="carve-diff"><code>b</code></del><ins class="carve-diff"><code>c</code></ins></p></blockquote>\n' +
      '<blockquote><p>q</p></blockquote>')
  })

  it('a description that holds blocks is compared block by block', () => {
    check(`:: t\n: d\n\n  ${F}\n  x\n    y\n  ${F}\n`, `:: t\n: e\n\n  ${F}\n  x\n    y\n  z\n  ${F}\n`)
  })

  const bodies = [['x', '  y'], ['  a', 'b', '    c'], ['<b>', '  </b>']]
  const wraps: ((code: (indent: string) => string) => string)[] = [
    (code) => `- T\n\n${code('  ')}\n`,
    (code) => `1. T\n\n${code('   ')}\n`,
    (code) => `- [ ] T\n\n${code('  ')}\n`,
    (code) => `- a\n- T\n\n${code('  ')}\n- z\n`,
    (code) => `- a\n  - T\n\n${code('    ')}\n`,
    (code) => `> - T\n>\n${code('>   ')}\n`,
    (code) => `# H\n\n- T\n\n${code('  ')}\n`,
    (code) => `- T\n\n  para\n\n${code('  ')}\n`,
    (code) => `:: T\n: d\n\n${code('  ')}\n`,
  ]
  const fence = (indent: string, lines: string[]) => [F, ...lines, F].map((line) => indent + line).join('\n')
  for (const [index, wrap] of wraps.entries()) {
    it(`code blocks in container shape ${index} keep their content under every edit`, () => {
      for (const body of bodies) {
        for (const profile of [undefined, 'comment', 'minimal'] as const) {
          const options = profile === undefined ? undefined : { profile }
          const before = wrap((indent) => fence(indent, body))
          check(before.replace('T', 'old'), before.replace('T', 'new'), options)
          check(before.replace('T', 'old'), wrap((indent) => fence(indent, [...body, 'z'])).replace('T', 'old'), options)
          check(before.replace('T', 'old'), `${before.replace('T', 'old')}\nadded\n`, options)
        }
      }
    })
  }
})

describe('renderDiff compares the blocks a profile writes (carve#7955)', () => {
  it('a degraded description list diffs as its paragraphs', () => {
    expect(renderDiff(tree(':: t\n: d\n'), tree(':: t\n: e\n'), { profile: 'comment' }))
      .toBe('<p>t</p>\n<p><del class="carve-diff">d</del><ins class="carve-diff">e</ins></p>')
  })

  it('a task item keeps the label of its authored blocks', () => {
    const after = `- [ ] one three\n\n  ${F}\n  c\n  ${F}\n`
    const diff = renderDiff(tree(`- [ ] one two\n\n  ${F}\n  c\n  ${F}\n`), tree(after), { profile: 'minimal' })
    expect(/aria-label="[^"]*"/.exec(diff)?.[0]).toBe(/aria-label="[^"]*"/.exec(render(after, { profile: 'minimal' }))?.[0])
  })

  it('leaves both trees as they were', () => {
    const before = tree(':: t\n: d\n')
    const after = tree(':: t\n: e\n')
    const snapshot = JSON.stringify([before, after])
    renderDiff(before, after, { profile: 'comment' })
    expect(JSON.stringify([before, after])).toBe(snapshot)
  })

  const shapes = [':: t\n: T\n', ':: t\n: T\n:: u\n: v\n', '- a\n\n  :: t\n  : T\n', '> :: t\n> : T\n', '|= h |= k |\n| T | 2 |\n',
    '- T\n  - deep\n    - deeper\n      - deepest\n', '> > > T\n', '# T\n\npara\n', '::: note\nT\n:::\n', ':: t\n: - T\n  - b\n']
  for (const profile of ['comment', 'minimal', 'article'] as const) {
    it(`blocks the ${profile} profile degrades diff as render writes them`, () => {
      for (const shape of shapes) {
        check(shape.replace('T', 'old'), shape.replace('T', 'new'), { profile })
        check(shape.replace('T', 'one two'), shape.replace('T', 'one three'), { profile })
        check(shape.replace('T', 'x'), `first\n\n${shape.replace('T', 'x')}`, { profile })
      }
    })
  }
})
