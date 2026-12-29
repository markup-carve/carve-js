import { describe, expect, it } from 'vitest'
import type { Block, DocumentNode, Inline } from '../src/ast.ts'
import { parse, writeWithDiagnostics } from '../src/index.ts'
import { LINEARITY_LIMIT, linearityExcess } from './support/linearity.ts'

const text = (value: string): Inline => ({ type: 'text', value })
const cited = (raw: string): Inline => ({ type: 'citation_group', raw, children: [{ type: 'citation', key: 'k', namespace: 'citation' }] })
const mention = (target = 'bob'): Inline => ({ type: 'mention', kind: 'user', target })
const tag = (name = 't'): Inline => ({ type: 'tag', name })
const paragraph = (...children: Inline[]): Block => ({ type: 'paragraph', children })
const tree = (...children: Block[]): DocumentNode => ({ type: 'document', astVersion: '3.0', children })

/** The source of `document`, and the reports for its mentions and tags. */
function write(document: DocumentNode, names: readonly string[]): [source: string, reports: string[]] {
  const { source, diagnostics } = writeWithDiagnostics(document)
  const isNamed = (path: string): boolean => names.some((name) => path === name || path.startsWith(`${name}/`))
  return [source, diagnostics.flatMap(({ code, path = '' }) => isNamed(path) ? [`${code} ${path}`] : [])]
}

function namesIn(source: string): string[] {
  return parse(source).children.flatMap((block) => block.type !== 'paragraph' ? [] : block.children.flatMap((node) =>
    node.type === 'mention' ? [`@${node.target}`] : node.type === 'tag' ? [`#${node.name}`] : []))
}

const at = (place: number): string => `/children/0/children/${place}`
const lost = (place: number): string[] => [`structure-unspellable ${at(place)}`]

describe('C2-W-117: a lost mention or tag beside a copied citation (carve#8974)', () => {
  it.each(['[z]: q', 'q', '1. q', '[^1]: q'])('is reported where the citation gives an equal one, in front of %s', (raw) => {
    for (const [name, copied, spelled] of [[mention(), '[@bob]', '@bob'], [tag(), '[@k #t]', '#t']] as const) {
      const document = tree(paragraph(cited(copied), text(' x'), name), paragraph(cited(raw)))
      const [source, reports] = write(document, [at(2)])
      expect(source).toBe(`${copied} x${spelled}\n\n${raw}\n`)
      expect(namesIn(source).filter((found) => found === spelled)).toHaveLength(1)
      expect(reports).toEqual(lost(2))
    }
  })

  it.each<[string, Inline[], number[], string, string[]]>([
    ['without an equal one', [cited('[@k]'), text(' x'), mention()], [2], '[@k] x@bob', lost(2)],
    ['behind one that is kept', [cited('[@bob]'), text(' '), mention(), text(' x'), mention()], [2, 4], '[@bob] @bob x@bob', lost(4)],
    ['in front of one that is kept', [cited('[@bob]'), text(' x'), mention(), text(' '), mention()], [2, 4], '[@bob] x@bob @bob', lost(2)],
    ['in front of the citation', [text('x'), mention(), text(' '), cited('[@bob]')], [1], 'x@bob [@bob]', lost(1)],
    ['behind a text that spells it', [cited('[@k]'), text(' @bob x'), mention()], [2], '[@k] \\@bob x@bob', lost(2)],
    ['behind one that grew to an equal one', [mention(), text('s '), cited('x'), mention('bobs')], [0, 3], '@bobs x@bobs',
      [`field-unspellable ${at(0)}/target`, ...lost(3)]],
    ['that no source gives', [cited('[@k]'), text(' '), mention('12')], [2], '[@k] @12', lost(2)],
  ])('is reported %s', (_, children, names, line, reports) => {
    expect(write(tree(paragraph(...children)), names.map(at))).toEqual([`${line}\n`, reports])
  })

  it('is reported at each place of a node that stands twice', () => {
    const shared = mention()
    const document = tree(paragraph(cited('[@bob]'), text(' '), shared, text(' x'), shared, text(' y'), shared))
    expect(write(document, [at(2), at(4), at(6)])).toEqual(['[@bob] @bob x@bob y@bob\n', [...lost(4), ...lost(6)]])
  })

  it('has no report where the source gives it back', () => {
    const pair: Inline = { type: 'strong', children: [mention()] }
    const names = [at(2), `${at(4)}/children/0`]
    expect(write(tree(paragraph(cited('[@bob]'), text(' '), mention(), text(' x'), pair)), names)).toEqual(['[@bob] @bob x{*@bob*}\n', []])
  })

  it('has a report for its value where the letters behind it join it', () => {
    const document = tree(paragraph(cited('[@bob]'), text(' x'), mention(), text(' '), mention(), text('s')))
    expect(write(document, [at(2), at(4)])).toEqual(['[@bob] x@bob @bobs\n', [...lost(2), `field-unspellable ${at(4)}/target`]])
  })

  it('costs linear time', () => {
    const build = (size: number): DocumentNode =>
      tree(...Array.from({ length: size }, () => paragraph(cited('[@bob]'), text(' x'), mention(), text(' '), mention())))
    const [small, large] = [build(50), build(400)]
    expect(linearityExcess(() => writeWithDiagnostics(small), () => writeWithDiagnostics(large), 8)).toBeLessThan(LINEARITY_LIMIT)
  }, 60_000)
})
