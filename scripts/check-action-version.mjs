import { readFileSync } from 'node:fs'

const version = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version
const action = readFileSync(new URL('../action.yml', import.meta.url), 'utf8')
const declared = action.match(/^  version:\n(?:    .*\n)*?    default: '([^']+)'/m)?.[1]
if (declared !== version) {
  console.error(`action.yml default version ${declared ?? '(missing)'} differs from package.json ${version}`)
  process.exitCode = 1
} else console.log(`Action and package version agree: ${version}`)
