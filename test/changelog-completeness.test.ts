import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, copyFileSync, chmodSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { it, expect } from 'vitest'

it('names an uncited PR changing only built import source and directly shipped files', () => {
  const root = mkdtempSync(join(tmpdir(), 'carve-changelog-check-'))
  const bin = join(root, 'bin')
  for (const dir of ['bin', 'scripts', 'public', 'import/src', 'docs']) mkdirSync(join(root, dir), { recursive: true })
  copyFileSync(join(import.meta.dirname, '../scripts/changelog-completeness.mjs'), join(root, 'scripts/changelog-completeness.mjs'))
  writeFileSync(join(root, 'package.json'), JSON.stringify({
    version: '0.2.0', files: ['dist', 'docs'], scripts: { build: 'node public/build.mjs' },
  }))
  writeFileSync(join(root, 'public/build.mjs'), "const entries = { import: 'public/formats.ts' }\n")
  writeFileSync(join(root, 'public/formats.ts'), "export { read } from '../import/src/read.ts'\n")
  writeFileSync(join(root, 'import/src/read.ts'), 'export const read = 1\n')
  writeFileSync(join(root, 'docs/guide.md'), 'Guide\n')
  writeFileSync(join(root, 'CHANGELOG.md'), '## [0.2.0]\n\nNo entries.\n')
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\nprintf \'{"data":{"repository":{"p17":{"number":17,"title":"Import fix","closingIssuesReferences":{"nodes":[]}},"p18":{"number":18,"title":"Guide fix","closingIssuesReferences":{"nodes":[]}}}}}\'\n')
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

  const result = spawnSync(process.execPath, ['scripts/changelog-completeness.mjs', '0.2.0',
    '--at', 'HEAD', '--previous', '0.1.0', '--repo', 'markup-carve/carve-js'], {
    cwd: root, encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH ?? ''}` },
  })
  expect(result.status).toBe(1)
  expect(result.stdout).toContain('#17 is not cited in the 0.2.0 section: Import fix')
  expect(result.stdout).toContain('#18 is not cited in the 0.2.0 section: Guide fix')
})
