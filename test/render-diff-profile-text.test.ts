import { describe, expect, it } from 'vitest'
import { parse, render, renderDiff, type RenderOptions } from '../public/index.ts'

type Profile = NonNullable<RenderOptions['profile']>

const PROFILES: readonly Profile[] = ['full', 'article', 'comment', 'minimal']
const DEL = '<del class="carve-diff">'
const INS = '<ins class="carve-diff">'
const ONE_TWO = `${DEL}one</del>${INS}two</ins>`

/** Each inline node that holds inline nodes, around `x`. */
const NODES: Record<string, (x: string) => string> = {
  strong: (x) => `*${x}*`,
  emphasis: (x) => `/${x}/`,
  underline: (x) => `_${x}_`,
  strike: (x) => `~${x}~`,
  superscript: (x) => `{^${x}^}`,
  subscript: (x) => `{,${x},}`,
  insert: (x) => `{+${x}+}`,
  delete: (x) => `{-${x}-}`,
  highlight: (x) => `{=${x}=}`,
  span: (x) => `[${x}]{.x}`,
  'small caps': (x) => `[${x}]{.smallcaps}`,
  link: (x) => `[${x}](/u)`,
  'refused link': (x) => `[${x}](javascript:x)`,
  'unresolved link': (x) => `[${x}][zz]`,
  note: (x) => `^[${x}]`,
  extension: (x) => `:foo[${x}]`,
  'qualified extension': (x) => `:a.b[${x}]`,
  'index entry': (x) => `:index[${x}]`,
}

function diff(before: string, after: string, options: RenderOptions): string {
  return renderDiff(parse(before), parse(after), options)
}

/** The change view with every deletion dropped and every insertion accepted. */
function accepted(html: string): string {
  return html.replaceAll(/<del class="carve-diff">(?:(?!<\/?del)[^]|<del>[^]*?<\/del>)*<\/del>/g, '')
    .replaceAll(/<ins class="carve-diff">((?:(?!<\/?ins)[^]|<ins>[^]*?<\/ins>)*)<\/ins>/g, '$1')
}

function text(html: string): string {
  return html.replaceAll(/<[^>]*>|\s/g, '')
}

function check(shape: (x: string) => string, profile: Profile): void {
  const before = shape('the *big* one')
  const after = shape('the *big* two')
  const html = diff(before, after, { profile })
  const next = render(after, { profile })
  expect(text(accepted(html)), `${after} under ${profile}`).toBe(text(next))
  if (render(before, { profile }) !== next) expect(html, `${after} under ${profile}`).toContain('class="carve-diff"')
}

describe('renderDiff of a node outside the profile (carve#8822)', () => {
  it.each<[string, string, Profile, string]>([
    ['a [the one]{.x} b', 'a [the two]{.x} b', 'comment', `a the ${ONE_TWO} b`],
    ['a [the *big* one]{.x} b', 'a [the *big* two]{.x} b', 'comment', `a the big ${ONE_TWO} b`],
    ['a [the *big* one]{.x} b', 'a [the *big* two]{.x} b', 'minimal', `a the big ${ONE_TWO} b`],
    ['a {=the one=} b', 'a {=the two=} b', 'minimal', `a the ${ONE_TWO} b`],
    ['a {=the one=} b', 'a {=the two=} b', 'comment', `a <mark>the ${ONE_TWO}</mark> b`],
    ['a [p [n *one*]{.y} q]{.x} b', 'a [p [n *two*]{.y} q]{.x} b', 'comment', `a p n ${ONE_TWO} q b`],
    ['a [n *one*](javascript:x) b', 'a [n *two*](javascript:x) b', 'comment', `a n ${ONE_TWO} b`],
    ['a *n [the one]{.x}* b', 'a *n [the two]{.x}* b', 'comment', `a <strong>n the ${ONE_TWO}</strong> b`],
  ])('%s to %s under %s', (before, after, profile, expected) => {
    expect(diff(before, after, { profile })).toBe(`<p>${expected}</p>`)
  })

  it('marks the old text where the new node writes none', () => {
    for (const [before, after] of [['a [one]{.x} b', 'a []{.x} b'], ['a [one](javascript:x) b', 'a [{% c %}](javascript:x) b']]) {
      expect(diff(before!, after!, { profile: 'comment' }), after).toBe(`<p>a ${DEL}one</del> b</p>`)
    }
  })

  it('marks a link as a whole when its definition is refused now', () => {
    const link = (word: string, href: string): string => `a [n ${word} *k*][r]\n\n[r]: ${href}\n`
    expect(diff(link('one', '/u'), link('two', 'javascript:x'), { profile: 'comment' })).toBe(
      `<p>a ${DEL}<a href="/u" rel="nofollow ugc">n one <strong>k</strong></a></del>${INS}n two k</ins></p>`)
  })

  it('keeps the element of an admitted link around it and in it', () => {
    expect(diff('[a [n *one*]{.x} b](/u)', '[a [n *two*]{.x} b](/u)', { profile: 'comment' }))
      .toBe(`<p><a href="/u" rel="nofollow ugc">a n ${ONE_TWO} b</a></p>`)
    expect(diff('[a [n *one*](javascript:x) b](/u)', '[a [n *two*](javascript:x) b](/u)', { profile: 'comment' }))
      .toBe(`<p><a href="/u" rel="nofollow ugc">a n <strong>${ONE_TWO}</strong> b</a></p>`)
  })

  it.each(Object.keys(NODES))('marks a change in: %s', (name) => {
    const outer = NODES[name]!
    for (const profile of PROFILES) {
      check((x) => `a ${outer(x)} b`, profile)
      for (const inner of Object.values(NODES)) check((x) => `a ${outer(`p ${inner(x)} q`)} b`, profile)
    }
  })

  it('marks it in every block', () => {
    const blocks: ((x: string) => string)[] = [
      (x) => `= ${x}`, (x) => `- ${x}`, (x) => `- a\n\n  ${x}`, (x) => `- [x] ${x}`, (x) => `> ${x}`, (x) => `:: ${x}\n: ${x}`,
      (x) => `|= H |\n| ${x} |\n^ cap ${x}`, (x) => `::: w\n${x}\n:::`, (x) => `::: note "T ${x}"\n${x}\n:::`,
      (x) => `![i](i.png)\n^ cap ${x}`, (x) => `::: |\n${x}\nc\n:::`,
    ]
    for (const block of blocks) for (const profile of PROFILES) check((x) => block(NODES['span']!(x)), profile)
  })
})
