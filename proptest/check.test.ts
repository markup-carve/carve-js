import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { CarveWriteError, type DocumentNode, type ExtensionDefinition, format, formatWithDiagnostics, parse,
  tabsExtensions, write } from '../src/index.ts'
import { checkGates } from '../test/support/writer-checks.ts'
import { check, growth } from './check.ts'
import { random } from './generate.ts'

function optionRandom(name: string): { int(limit: number): number, bool(): boolean } {
  const data = JSON.parse(readFileSync(join(import.meta.dirname, '../data/options.json'), 'utf8')) as { options: { name: string }[] }
  const index = data.options.findIndex((entry) => entry.name === name)
  assert.notEqual(index, -1)
  return { int(limit) { assert.equal(limit, data.options.length); return index }, bool() { return true } }
}

void test('C2-W-022: an empty document has one final line feed', () => {
  assert.equal(format(''), '\n')
  assert.equal(check('format', '', random(1)), null)
})

void test('C2-A-167: the saved inline import case does not return an invalid tree', () => {
  const source = readFileSync(join(import.meta.dirname, 'regressions/import-inline-timeout.crv'), 'utf8')
  assert.equal(check('import', source, random(1286657655)), null)
})

void test('C2-H-130: strict losses may reject a document while accepting the option', () => {
  assert.equal(check('render', '{{ e }}', optionRandom('strictLosses')), null)
})

void test('C2-H-128: a host URL policy can permit a URL denied by the default', () => {
  assert.equal(check('render', '[](data:)', optionRandom('urlPolicy')), null)
})

void test('C2-H-002: href text inside a quoted attribute is not an href attribute', () => {
  assert.equal(check('render', '`L`HTML\n\n*[HTML]: H href=h', random(762805509)), null)
})

void test('C2-W-022: fmt --check recognizes an empty file as noncanonical', () => {
  const directory = mkdtempSync(join(tmpdir(), 'carve-empty-'))
  try {
    const path = join(directory, 'empty.crv')
    writeFileSync(path, '')
    const result = spawnSync(process.execPath, ['cli/main.ts', 'fmt', '--check', path], {
      cwd: join(import.meta.dirname, '..'), encoding: 'utf8',
    })
    assert.equal(result.status, 1)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

void test('C2-W-088: needless bracket and brace escapes are removed', () => {
  for (const source of [String.raw`x[[^](/u)`, String.raw`x:n[[^](/u)`, String.raw`x{#a\_}`, String.raw`x{#a\_-}`]) {
    assert.equal(format(source), `${source}\n`)
  }
})

void test('C2-W-125: ordered repairs keep required bracket and brace escapes', () => {
  const cases: readonly (readonly [string, string])[] = [
    // C2-I-017: the backtick behind the escaped one has no closer, so the footnote closes at the bracket.
    // C2-W-088 (carve-js#5283, option B): the reported backtick kind escapes the second backtick as well.
    ['x^[\\`a`]', 'x^[\\`a\\`]\n'],
    ['x{#a\\--}', 'x{#a\\--}\n'],
    ['x{#\\---}', 'x\\{#\\---}\n'],
    ['x<a:b>{#\\--}', 'x<a:b>\\{#-\\-}\n'],
    ['x`a`{#\\--}', 'x`a`\\{#-\\-}\n'],
  ]
  for (const [source, expected] of cases) assert.equal(format(source), expected)
})

void test('C2-W-088: an escape before a dash run is removed when unasked', () => {
  const cases = [
    ['x^[----\\--------', 'x^\\[----\\--------'],
    ['x[-----\\---*a', 'x\\[-----\\---*a'],
  ] as const
  for (const [source, expected] of cases) assert.equal(format(source), `${expected}\n`)
  // C2-W-088 (carve-js#5283, option B): the text run behind two dashes reports the hyphen-run kind, whose opener is
  // the second hyphen of the run.
  assert.equal(format('x[----\\--'), 'x\\[----\\-\\-\n')
  assert.equal(format('x[----\\--a<a:b>'), 'x\\[----\\-\\-a<a:b>\n')
  // C2-W-088 Stage B keeps the authored bracket escape because the bounded candidate reads back.
  assert.equal(format('x[\\[----\\--'), 'x[\\[----\\-\\-\n')
})

void test('C2-W-088: a former repair cycle reaches its canonical form', () => {
  const source = readFileSync(join(import.meta.dirname, 'fixtures/writer-cycle.crv'), 'utf8')
  const output = formatWithDiagnostics(source)
  assert.deepEqual(output.diagnostics, [])
  assert.equal(format(source), output.source)
  assert.equal(write(parse(source)), output.source)
  assert.equal(checkGates(source).refused, false)
})

void test('C2-W-134: source-only writer calls refuse an unspellable field', () => {
  const source = '\r'
  assert.equal(formatWithDiagnostics(source).diagnostics[0]?.code, 'field-unspellable')
  assert.throws(() => format(source), (error: unknown) => error instanceof CarveWriteError &&
    error.diagnostics.some((entry) => entry.code === 'field-unspellable'))
  assert.throws(() => write(parse(source)), CarveWriteError)
})

void test('C2-W-134: a source-only write refuses an unspellable structure', () => {
  const document: DocumentNode = { type: 'document', astVersion: '3.0', children: [
    { type: 'paragraph', children: [] }, { type: 'paragraph', children: [{ type: 'text', value: 'x' }] },
  ] }
  assert.throws(() => write(document), (error: unknown) => error instanceof CarveWriteError &&
    error.diagnostics.some((entry) => entry.code === 'structure-unspellable'))
})

void test('C2-X-051, D2: a line comment consuming every closer makes the tabs claim spellable', () => {
  const body = readFileSync(join(import.meta.dirname, '../test/fixtures/plan-quote-depth.crv'), 'utf8').trimEnd()
  const source = `:::: tabs\n::: tab "One"\n${body}\n:::\n::::\n`
  const result = formatWithDiagnostics(source, { extensions: tabsExtensions })
  // C2-I-089 (carve#6463): `![^[[^][]]()` in the body is a note, so a later `:n[...]` forms an inline extension;
  // the fallback lowers it to its span (C2-X-022, carve-js#5775), so the claim stands and the write stays spellable.
  assert.deepEqual(result.diagnostics.map((entry) => entry.code), [])
  assert.equal(format(source, { extensions: tabsExtensions }), result.source)
  assert.equal(parse(source, { extensions: tabsExtensions }).children[0]?.type, 'block_extension')
})

void test('C2-X-051: a failed claim retains its core div and reports the extension', () => {
  const broken: ExtensionDefinition = { name: 'ex.throw', version: '1', matcher: { form: 'div', name: 'box' },
    props: {}, children: 'none', slots: {}, transform() { throw new Error('broken') } }
  const source = '::: box\nx\n:::\n'
  const result = formatWithDiagnostics(source, { extensions: [broken] })
  assert.equal(result.diagnostics.some((entry) => entry.code === 'extension-transform-failed' &&
    entry.message.includes('ex.throw')), true)
  assert.equal(parse(source, { extensions: [broken] }).children[0]?.type, 'div')
})

void test('C2-X-051: a lossy tabs claim keeps its core fallback', () => {
  assert.equal(check('extensions', '\r\r', random(1902500671)), null)
})

void test('C2-W-007: a space in an image alt value is content', () => {
  assert.equal(check('format', '![ \n`a`]()', random(1)), null)
})

void test('C2-W-011: an unspellable field is reported before checking stability', () => {
  assert.equal(check('format', '\r', random(1))?.kind, 'writer-accounting')
})

void test('C2-W-091: a note whose bracket trial a later closer escape makes harmful formats with no loss (#5482)', () => {
  assert.equal(check('format', '^[ [^[b][[^b]\\[]]', random(1)), null)
})

void test('C2-W-066: a bare CSV cell whose value is a space is valid', () => {
  assert.equal(check('format', '{table}\n```csv\n \n`', random(1)), null)
})

void test('C2-W-080: a hard break keeps text before it in a hard-break block', () => {
  assert.equal(check('format', '::: \\\n: \\\nt', random(1)), null)
})

/** A cost model in milliseconds by the number of copies of a 1,000-character source. */
function modeled(cost: (copies: number) => number): (input: string) => number {
  return (input) => cost(input.length / 1000)
}

void test('a cost per byte that a depth cap stops rising is linear, not superlinear', () => {
  const source = 'x'.repeat(1000)
  assert.equal(growth(source, modeled((copies) => copies * Math.min(copies, 3))), null)
  assert.equal(growth(source, modeled((copies) => copies)), null)
})

void test('a quadratic cost stays a finding at four times the size', () => {
  const found = growth('x'.repeat(1000), modeled((copies) => copies * copies))
  assert.equal(found, '1.00, 4.00, 16.00 ms; 16.00, 64.00, 256.00 ms')
})

void test('a retry budget that fills up between 4 and 8 copies is linear, not superlinear', () => {
  const steps = new Map([[1, 0.6], [2, 1.6], [4, 6], [8, 31], [16, 79]])
  assert.equal(growth('x'.repeat(1000), modeled((copies) => steps.get(copies) ?? 0)), null)
})

// The case of carve-js#5716, whose instructions per byte are the same at 64 KB and 128 KB.
void test('a retry budget that fills up between 8 and 16 copies is linear, not superlinear', () => {
  const steps = new Map([[1, 0.63], [2, 2.2], [4, 8.5], [8, 33], [16, 105], [32, 215]])
  assert.equal(growth('x'.repeat(1000), modeled((copies) => steps.get(copies) ?? 0)), null)
})

// The same case on a slower runner: 1,359 ms up to 16 copies left no time for 32 in a shared budget.
void test('a plateau is still asked for when the confirmation took most of its time', () => {
  const steps = new Map([[1, 2.4], [2, 3.67], [4, 26.94], [8, 104], [16, 323.74], [32, 690]])
  assert.equal(growth('x'.repeat(1000), modeled((copies) => steps.get(copies) ?? 0)), null)
  // Behind the same start, a cost that keeps its ratio stays a finding.
  steps.set(32, 1007)
  assert.notEqual(growth('x'.repeat(1000), modeled((copies) => steps.get(copies) ?? 0)), null)
})

// Run 51711657904 took 375.69 ms for 16 copies, a hair over what a quadratic step may cost.
void test('a step short of a quadratic one gets the time to ask for a plateau on a slow runner', () => {
  const plateau: [number, number][] = [[1, 2], [2, 3.67], [4, 19], [8, 113.98], [16, 375.69], [32, 751]]
  for (const slower of [1, 1.5, 1.9]) {
    const steps = new Map<number, number>(plateau.map(([copies, ms]) => [copies, ms * slower]))
    assert.equal(growth('x'.repeat(1000), modeled((copies) => steps.get(copies) ?? 0)), null, `${slower}`)
    steps.set(32, 1239 * slower)
    assert.notEqual(growth('x'.repeat(1000), modeled((copies) => steps.get(copies) ?? 0)), null, `${slower}`)
  }
})

void test('the doubling behind 16 copies stays within the time for a confirmation', () => {
  let spent = 0
  const found = growth('x'.repeat(1000), (input) => {
    const copies = input.length / 1000
    const ms = 1.9 * copies ** 2
    if (copies > 4) spent += ms
    return ms
  })
  assert.notEqual(found, null)
  assert.ok(spent <= 1500, `${spent} ms`)
})

void test('a slow case is confirmed at four times the size with the rounds that fit', () => {
  const calls: number[] = []
  const slow = (large: number) => (input: string): number => {
    const copies = input.length / 1000
    calls.push(copies)
    return new Map([[1, 5], [2, 18], [4, 60], [8, large / 4]]).get(copies) ?? large
  }
  assert.equal(growth('x'.repeat(1000), slow(300)), null)
  assert.equal(calls.filter((copies) => copies === 16).length, 1)
  assert.equal(growth('x'.repeat(1000), slow(960)), '5.00, 18.00, 60.00 ms; 60.00, 240.00, 960.00 ms')
})

void test('a cubic case too slow to confirm within the case timeout repeats the small measurement', () => {
  const lengths: number[] = []
  const found = growth('x'.repeat(1000), (input) => {
    lengths.push(input.length)
    return (input.length / 1000) ** 3 * 2
  })
  assert.equal(found, '2.00, 16.00, 128.00 ms')
  assert.equal(Math.max(...lengths), 4000)
})
