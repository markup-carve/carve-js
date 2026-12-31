import { execFileSync } from 'node:child_process'
import { Worker } from 'node:worker_threads'
import { describe, expect, it } from 'vitest'

/** A chain of `files` files, each inside the containers that `open` starts and `rest` continues; the last one holds the notes. */
const chain = (open: string, rest: string, files: number): { source: string, options: object } => {
  const texts = Array.from({ length: files }, (_, at) => `${open}lead${at}\n${rest.trimEnd()}\n${rest}${at < files - 1
    ? `{{ l${at + 1}.crv }}\n` : `INNERMOST [link][r] note[^n]\n${rest.trimEnd()}\n${rest}# Head\n\n[r]: https://e.example\n\n[^n]: NOTE\n`}`)
  const resolver = ({ path }: { path: string }): object => ({ id: path, text: texts[Number(path.slice(1, -4))] })
  return { source: texts[0]!, options: { includes: { file: 'main.crv', resolver } } }
}

const setup = `const { parse, render, renderDiff, renderWithDiagnostics } = await import('./src/index.ts')
const { toAnsi, toMarkdown, toPlainText } = await import('./src/export/index.ts')
const chain = ${chain.toString()}
const quotes = (files) => chain('> '.repeat(199), '> '.repeat(199), files)
const count = (html, part) => html.split(part).length - 1
const facts = (html) => [count(html, '<blockquote>'), count(html, 'INNERMOST'), count(html, 'href="https://e.example"'),
  count(html, 'id="fnref1"'), count(html, 'NOTE')]
const refusal = (run) => { try { run(); return 'written' } catch (error) { return error.name + ': ' + error.message } }
`

/** Runs `code` in a new process with the default stack: a warmed-up one has smaller frames, which hides an overflow. */
const fresh = (code: string): unknown => JSON.parse(execFileSync(process.execPath,
  ['--import', 'tsx', '--input-type=module', '-e', `${setup}\nconsole.log(JSON.stringify(${code}))`], { encoding: 'utf8' }))

describe('HTML of a chain of deeply nested includes (C2-A-171)', () => {
  it.each([[5, 995], [17, 3383]])('holds every block of %i files', (files, blocks) => {
    expect(fresh(`(({ source, options }) => [render(source, options), renderWithDiagnostics(source, options).html,
      render(parse(source, options)), render(source, { ...options, profile: 'article' }), render(source, { ...options, headingShift: 1 }),
      render(source, { ...options, roundtrip: true }), render(source, { ...options, extensions: [{ name: 'a.b', version: '1', props: {}, slots: {} }] })].map(facts))(quotes(${files}))`))
      .toEqual(Array.from({ length: 7 }, () => [blocks, 1, 1, 1, 1]))
  }, 60_000)

  it('holds every item of nested lists, whose items read an include as their own blocks', () => {
    expect(fresh(`[['- ', '  '], ['1. ', '   '], ['- [ ] ', '  ']].map(([open, rest]) => {
      const { source, options } = chain(open.repeat(99), rest.repeat(99), 17)
      const html = render(source, options)
      return [count(html, '<li'), count(html, 'INNERMOST [') + count(html, 'INNERMOST <a')]
    })`)).toEqual([[1684, 1], [1684, 1], [1684, 1]])
  }, 60_000)

  it('runs the document transforms and a diff over it', () => {
    expect(fresh(`(({ source, options }) => {
      const transform = (view) => { view.children.push({ type: 'paragraph', children: [{ type: 'text', value: 'ADDED' }] }); return view }
      const html = render(source, { ...options, extensions: [{ name: 'a.b', version: '1', props: {}, slots: {}, documentTransform: { transform } }] })
      return [count(html, 'ADDED'), facts(html), facts(renderDiff(parse(source, options), parse(source, options)))]
    })(quotes(17))`)).toEqual([1, [3383, 1, 1, 1, 1], [3383, 1, 1, 1, 1]])
  }, 60_000)

  it('is the same in a worker thread', async () => {
    const code = `const { parentPort } = require('node:worker_threads')
      import('tsx/esm/api').then(async ({ register }) => { register(); ${setup.replaceAll("import('./", `import('${process.cwd()}/`)}
        const { source, options } = quotes(17)
        parentPort.postMessage(facts(render(source, options))) })`
    const found = await new Promise((resolve, reject) => {
      new Worker(code, { eval: true }).once('message', resolve).once('error', reject)
    })
    expect(found).toEqual([3383, 1, 1, 1, 1])
  }, 60_000)

  it('is the same block for block as that of a shallow chain', () => {
    const lines = fresh(`(({ source, options }) => render(source, options).split('\\n').map((line) => line.trim())
      )(chain('> '.repeat(150), '> '.repeat(150), 3))`) as string[]
    expect(lines.slice(0, 450).filter((line) => line === '<blockquote>')).toHaveLength(448)
    expect(lines.indexOf('<p>lead1</p>')).toBe(301)
  }, 60_000)
})

const REFUSED: unknown = expect.stringMatching(/^CarveOptionError: option document: nested deeper than /)

describe('the exports of a chain of deeply nested includes', () => {
  it('write four files and refuse a deeper tree with a clear error', () => {
    expect(fresh(`[4, 5, 17].map((files) => {
      const { source, options } = quotes(files)
      const tree = parse(source, options)
      return [toMarkdown, toPlainText, toAnsi].map((write) => refusal(() => {
        if (!write(tree).output.includes('INNERMOST')) throw new Error('content lost')
      }))
    })`)).toEqual([['written', 'written', 'written'],
      ...[5, 17].map(() => [REFUSED, REFUSED, REFUSED])])
  }, 60_000)
})
