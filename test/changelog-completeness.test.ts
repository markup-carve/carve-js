import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, copyFileSync, chmodSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { it, expect } from 'vitest'

it('names uncited PRs changing package files and build inputs', () => {
  const root = mkdtempSync(join(tmpdir(), 'carve-changelog-check-'))
  const bin = join(root, 'bin')
  for (const dir of ['bin', 'scripts', 'public', 'import/src', 'docs', 'data', 'src', 'upgrade/engine-0.1/nested']) {
    mkdirSync(join(root, dir), { recursive: true })
  }
  copyFileSync(join(import.meta.dirname, '../scripts/changelog-completeness.mjs'), join(root, 'scripts/changelog-completeness.mjs'))
  writeFileSync(join(root, 'package.json'), JSON.stringify({
    version: '0.2.0', files: ['dist', 'docs'], scripts: {
      build: 'tsx scripts/generate-package-info.ts && tsc -p upgrade/engine-0.1/tsconfig.json && tsc && node public/build.mjs',
      prepack: 'npm run build:browser', 'build:browser': 'node scripts/build-browser.mjs',
    },
  }))
  writeFileSync(join(root, 'public/build.mjs'), "const entries = { import: 'public/formats.ts' }; const config = 'public/tsconfig.build.json'\n")
  writeFileSync(join(root, 'public/tsconfig.build.json'), '{"files":["formats.ts"]}\n')
  writeFileSync(join(root, 'tsconfig.json'), '{"include":["src/**/*.ts"]}\n')
  writeFileSync(join(root, 'src/core.ts'), 'export const core = 1\n')
  writeFileSync(join(root, 'scripts/build-browser.mjs'), "const entry = 'public/formats.ts'\n")
  writeFileSync(join(root, 'scripts/generate-package-info.ts'), "const pin = read('data/spec-pin.json')\n")
  writeFileSync(join(root, 'data/spec-pin.json'), '{"commit":"old"}\n')
  writeFileSync(join(root, 'upgrade/engine-0.1/tsconfig.json'), '{"include":["**/*.ts"]}\n')
  writeFileSync(join(root, 'upgrade/engine-0.1/index.ts'), 'export const old = 1\n')
  writeFileSync(join(root, 'upgrade/engine-0.1/nested/read.ts'), 'export const nested = 1\n')
  writeFileSync(join(root, 'public/formats.ts'), "export { read } from '../import/src/read.ts'\n")
  writeFileSync(join(root, 'import/src/read.ts'), 'export const read = 1\n')
  writeFileSync(join(root, 'docs/guide.md'), 'Guide\n')
  writeFileSync(join(root, 'CHANGELOG.md'), '## [0.2.0]\n\nNo entries.\n')
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\nprintf \'{"data":{"repository":{"p17":{"number":17,"title":"Import fix","closingIssuesReferences":{"nodes":[]}},"p18":{"number":18,"title":"Guide fix","closingIssuesReferences":{"nodes":[]}},"p19":{"number":19,"title":"Pin fix","closingIssuesReferences":{"nodes":[]}},"p20":{"number":20,"title":"Upgrade fix","closingIssuesReferences":{"nodes":[]}},"p21":{"number":21,"title":"Browser fix","closingIssuesReferences":{"nodes":[]}},"p22":{"number":22,"title":"Nested upgrade fix","closingIssuesReferences":{"nodes":[]}},"p23":{"number":23,"title":"Declaration fix","closingIssuesReferences":{"nodes":[]}},"p24":{"number":24,"title":"Core fix","closingIssuesReferences":{"nodes":[]}}}}}\'\n')
  chmodSync(join(bin, 'gh'), 0o755)
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
  git('init', '-q')
  git('config', 'user.name', 'Test')
  git('config', 'user.email', 'test@example.invalid')
  git('add', '.')
  git('commit', '-qm', 'base')
  git('tag', '0.1.0')
  writeFileSync(join(root, 'import/src/read.ts'), 'export const read = 2\n')
  git('add', '.')
  git('commit', '-qm', 'Import fix (#17)')
  writeFileSync(join(root, 'docs/guide.md'), 'New guide\n')
  git('add', '.')
  git('commit', '-qm', 'Guide fix (#18)')
  writeFileSync(join(root, 'data/spec-pin.json'), '{"commit":"new"}\n')
  git('add', '.')
  git('commit', '-qm', 'Pin fix (#19)')
  writeFileSync(join(root, 'upgrade/engine-0.1/index.ts'), 'export const old = 2\n')
  git('add', '.')
  git('commit', '-qm', 'Upgrade fix (#20)')
  writeFileSync(join(root, 'scripts/build-browser.mjs'), "const entry = 'public/index.ts'\n")
  git('add', '.')
  git('commit', '-qm', 'Browser fix (#21)')
  writeFileSync(join(root, 'upgrade/engine-0.1/nested/read.ts'), 'export const nested = 2\n')
  git('add', '.')
  git('commit', '-qm', 'Nested upgrade fix (#22)')
  writeFileSync(join(root, 'public/tsconfig.build.json'), '{"files":["formats.ts"],"compilerOptions":{"strict":true}}\n')
  git('add', '.')
  git('commit', '-qm', 'Declaration fix (#23)')
  writeFileSync(join(root, 'src/core.ts'), 'export const core = 2\n')
  git('add', '.')
  git('commit', '-qm', 'Core fix (#24)')

  const result = spawnSync(process.execPath, ['scripts/changelog-completeness.mjs', '0.2.0',
    '--at', 'HEAD', '--previous', '0.1.0', '--repo', 'markup-carve/carve-js'], {
    cwd: root, encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH ?? ''}` },
  })
  expect(result.status).toBe(1)
  expect(result.stdout).toContain('#17 is not cited in the 0.2.0 section: Import fix')
  expect(result.stdout).toContain('#18 is not cited in the 0.2.0 section: Guide fix')
  expect(result.stdout).toContain('#19 is not cited in the 0.2.0 section: Pin fix')
  expect(result.stdout).toContain('#20 is not cited in the 0.2.0 section: Upgrade fix')
  expect(result.stdout).toContain('#21 is not cited in the 0.2.0 section: Browser fix')
  expect(result.stdout).toContain('#22 is not cited in the 0.2.0 section: Nested upgrade fix')
  expect(result.stdout).toContain('#23 is not cited in the 0.2.0 section: Declaration fix')
  expect(result.stdout).toContain('#24 is not cited in the 0.2.0 section: Core fix')
})
