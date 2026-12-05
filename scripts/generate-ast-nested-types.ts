// Writes the finite nested record types from the AST schema used by the tree reader.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

interface EnumField { enum: string[] }
interface MarkerVariant {
  properties: { kind: { const: string }, char?: EnumField, style?: EnumField, delimiter?: EnumField }
}
interface NestedSchema {
  $defs: {
    list: { properties: { marker: { oneOf: MarkerVariant[] } } }
    list_item: { properties: { task: { properties: { mark: EnumField } } } }
  }
}

function literals(values: readonly string[]): string {
  return values.map((value) => JSON.stringify(value)).join(' | ')
}

export function generateAstNestedTypes(json: string): string {
  const schema = JSON.parse(json) as NestedSchema
  const variants = schema.$defs.list.properties.marker.oneOf
  const bullet = variants.find((variant) => variant.properties.kind.const === 'bullet')
  const ordered = variants.find((variant) => variant.properties.kind.const === 'ordered')
  if (bullet?.properties.char === undefined || ordered?.properties.style === undefined ||
    ordered.properties.delimiter === undefined) throw new Error('AST schema marker domains are missing')
  const task = schema.$defs.list_item.properties.task.properties.mark.enum
  return [
    '// Generated from data/ast-schema.json by scripts/generate-ast-nested-types.ts. Do not edit.',
    "import { TASK_STATUS } from './tree-tables.ts'",
    '',
    '/** C2-A-054 to C2-A-058: the finite values of marker fields. */',
    'export interface Marker {',
    '  kind: "bullet" | "ordered"',
    `  char?: ${literals(bullet.properties.char.enum)}`,
    `  style?: ${literals(ordered.properties.style.enum)}`,
    `  delimiter?: ${literals(ordered.properties.delimiter.enum)}`,
    '  start?: number',
    '}',
    '',
    '/** C2-A-060, C2-A-061: each task mark the tree reader accepts. */',
    `export interface Task { mark: ${literals(task)} }`,
    `export const TASK_MARKS: readonly Task["mark"][] = [${task.map((mark) => JSON.stringify(mark)).join(', ')}]`,
    'export function isTaskMark(value: string): value is Task["mark"] {',
    '  return TASK_STATUS.has(value)',
    '}',
    '',
  ].join('\n')
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = join(import.meta.dirname, '..')
  const schema = readFileSync(join(root, 'data/ast-schema.json'), 'utf8')
  writeFileSync(join(root, 'src/ast-nested-types.ts'), generateAstNestedTypes(schema))
}
