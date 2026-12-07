import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { fromMarkdown } from 'mdast-util-from-markdown'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
function isolatedConsumer() {
  const candidates = new Set([tmpdir(), ...(process.platform === 'win32' ? [] : ['/var/tmp'])])
  for (const base of candidates) {
    let isolated = true
    for (let parent = resolve(base); ; parent = dirname(parent)) {
      if (existsSync(join(parent, 'node_modules'))) {
        isolated = false
        break
      }
      if (dirname(parent) === parent) break
    }
    if (isolated) return mkdtempSync(join(base, 'carve-package-check-'))
  }
  throw new Error('Set TMPDIR to a directory with no ancestor node_modules for the consumer check.')
}

const consumer = isolatedConsumer()
const run = (command, args, cwd = root) => execFileSync(command, args, { cwd, stdio: 'inherit' })
function packedReport(args) {
  const report = JSON.parse(execFileSync('npm', args, { cwd: root, encoding: 'utf8' }))
  // npm 10 reports a list of packages, npm 12 an object keyed by package name.
  return Array.isArray(report) ? report[0] : Object.values(report)[0]
}

function checkReadmeLinks() {
  const packed = packedReport(['pack', '--dry-run', '--json', '--ignore-scripts'])
  const files = new Set(packed.files.map((file) => file.path))
  const markdown = fromMarkdown(readFileSync(join(root, 'README.md'), 'utf8'))
  const definitions = new Map()
  const references = []
  const targets = []
  function visit(node) {
    if (node.type === 'definition') definitions.set(node.identifier, node.url)
    if (node.type === 'link' || node.type === 'image') targets.push(node.url)
    if (node.type === 'linkReference' || node.type === 'imageReference') references.push(node.identifier)
    for (const child of node.children ?? []) visit(child)
  }
  visit(markdown)
  for (const identifier of references) {
    const target = definitions.get(identifier)
    if (target !== undefined) targets.push(target)
  }
  const missing = new Set()
  for (const target of targets) {
    if (target.startsWith('#') || target.startsWith('/') || /^[a-z][a-z\d+.-]*:/i.test(target)) continue
    const path = decodeURIComponent(new URL(target, 'https://package.invalid/README.md').pathname.slice(1))
    if (!files.has(path)) missing.add(path)
  }
  if (missing.size !== 0) throw new Error(`README links missing from npm package: ${[...missing].join(', ')}`)
  console.log(`All ${targets.length} README link targets resolve in the dry-run package or externally.`)
}

/** An unused format entry must disappear, while a live format call must stay in the packed browser bundle. */
async function checkTreeShaking() {
  const bundle = async (contents) => build({
    stdin: { contents, resolveDir: consumer, sourcefile: 'shake.mjs' },
    bundle: true, platform: 'browser', format: 'esm', write: false, metafile: true, logLevel: 'error',
  })
  const hasImporter = (result) => Object.values(result.metafile.outputs).some(output =>
    Object.entries(output.inputs).some(([path, input]) => /(?:^|\/)dist\/import\.js$/u.test(path) && input.bytesInOutput > 0))
  const unused = await bundle("import '@markup-carve/carve/import'\nimport { render } from '@markup-carve/carve'\nglobalThis.out = render('a')\n")
  if (hasImporter(unused)) throw new Error('an unused format import remains in the render bundle')
  const used = await bundle("import { importDocument } from '@markup-carve/carve/import'\nglobalThis.out = importDocument('a ![b](c)', { from: 'djot' }).source\n")
  if (!hasImporter(used)) throw new Error('a live format import was dropped from the bundle')
}
try {
  run('npm', ['run', 'build'])
  checkReadmeLinks()
  const packed = packedReport(['pack', '--json', '--ignore-scripts', '--pack-destination', consumer])
  writeFileSync(join(consumer, 'package.json'), JSON.stringify({ type: 'module', private: true }))
  run('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund', '--package-lock=false',
    join(consumer, packed.filename),
  ], consumer)
  copyFileSync(join(root, 'scripts/package-consumer.ts'), join(consumer, 'consumer.ts'))
  copyFileSync(join(root, 'scripts/migration-package-consumer.ts'), join(consumer, 'migration-consumer.ts'))
  copyFileSync(join(root, 'scripts/public-contract-consumer.ts'), join(consumer, 'public-contract-consumer.ts'))
  writeFileSync(join(consumer, 'tsconfig.json'), JSON.stringify({
    compilerOptions: {
      module: 'NodeNext', moduleResolution: 'NodeNext', target: 'ES2022',
      strict: true, exactOptionalPropertyTypes: true, types: [], outDir: 'out',
    },
    files: ['consumer.ts', 'migration-consumer.ts', 'public-contract-consumer.ts'],
  }))
  for (const compiler of ['typescript', 'typescript-5-9']) {
    run(process.execPath, [join(root, 'node_modules', compiler, 'bin/tsc'), '-p', 'tsconfig.json'], consumer)
  }
  run(process.execPath, ['out/consumer.js'], consumer)
  run(process.execPath, ['out/migration-consumer.js'], consumer)
  run(process.execPath, ['out/public-contract-consumer.js'], consumer)
  // The import hub's linear-time EditMap path (carve-js#5419) must leave the host's copy untouched.
  writeFileSync(join(consumer, 'edit-map.mjs'), [
    "import { existsSync } from 'node:fs'",
    "const nested = './node_modules/micromark/node_modules/micromark-util-edit-map/index.js'",
    "const { EditMap } = await import(existsSync(nested) ? nested : 'micromark-util-edit-map')",
    "const consume = EditMap.prototype.consume",
    "const { importDocument } = await import('@markup-carve/carve/import')",
    "importDocument('- [x] task\\n', { from: 'markdown' })",
    "if (EditMap.prototype.consume !== consume || 'carveSplice' in EditMap.prototype) throw new Error('import changed the host EditMap prototype')",
  ].join('\n'))
  run(process.execPath, ['edit-map.mjs'], consumer)
  writeFileSync(join(consumer, 'djot-host.mjs'), [
    "import { parse, parseEvents } from '@djot/djot'",
    "const events = parseEvents('x\\ny\\n')",
    "events[Symbol.iterator]().next()",
    "const prototype = Object.getPrototypeOf(events.containers.at(-1).inlineParser)",
    "const addMatch = prototype.addMatch",
    "const input = 'a ![b](c)'",
    "const before = JSON.stringify(parse(input))",
    "const { importDocument } = await import('@markup-carve/carve/import')",
    "importDocument(input, { from: 'djot' })",
    "if (prototype.addMatch !== addMatch || JSON.stringify(parse(input)) !== before) throw new Error('import changed the host Djot parser')",
  ].join('\n'))
  run(process.execPath, ['djot-host.mjs'], consumer)
  // The parser wrapper that merges micromark's text data runs in one pass (carve-js#5950) must ship in the import entry.
  writeFileSync(join(consumer, 'text-runs.mjs'), [
    "import { cpuUsage } from 'node:process'",
    "const { importDocument } = await import('@markup-carve/carve/import')",
    "const cpu = run => { const start = cpuUsage(); run(); const used = cpuUsage(start); return used.user + used.system }",
    "const small = '[a](x '.repeat(1366)",
    "const large = small.repeat(16)",
    "importDocument(large, { from: 'gfm' })",
    "let excess = Infinity",
    "for (let round = 0; round < 3; round++) {",
    "  const batch = cpu(() => { for (let index = 0; index < 16; index++) importDocument(small, { from: 'gfm' }) })",
    "  excess = Math.min(excess, cpu(() => importDocument(large, { from: 'gfm' })) / Math.max(1, batch))",
    "}",
    "if (excess >= 3) throw new Error(`importing a line of unclosed links grows ${excess.toFixed(1)} times faster than linear`)",
  ].join('\n'))
  run(process.execPath, ['text-runs.mjs'], consumer)
  // Hosts include browsers: the root entry bundles for the browser with no Node built-in.
  await build({
    stdin: { contents: "import { render } from '@markup-carve/carve'\nglobalThis.out = render('a')\n", resolveDir: consumer },
    bundle: true, platform: 'browser', format: 'esm', write: false, logLevel: 'error',
  })
  await checkTreeShaking()
  // The bin carries the 0.1 reader of `carve upgrade` inside its bundle.
  writeFileSync(join(consumer, 'legacy.crv'), '| a | b |\n|---|---|\n| 1 | 2 |\n')
  run(join(consumer, 'node_modules/.bin/carve'), ['--version'], consumer)
  run(join(consumer, 'node_modules/.bin/carve'), ['upgrade', '--write', 'legacy.crv'], consumer)
  run(join(consumer, 'node_modules/.bin/carve'), ['fmt', '--check', 'legacy.crv'], consumer)
  console.log('Packed root, Node, import and extensions entry points and the carve bin passed the consumer check.')
} finally {
  rmSync(consumer, { recursive: true, force: true })
}
