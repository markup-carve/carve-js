// Generated from data/ast-schema.json by scripts/generate-ast-nested-types.ts. Do not edit.
import { TASK_STATUS } from './tree-tables.ts'

/** C2-A-054 to C2-A-058: the finite values of marker fields. */
export interface Marker {
  kind: "bullet" | "ordered"
  char?: "-" | "*"
  style?: "1" | "a" | "A" | "i" | "I"
  delimiter?: "." | ")"
  start?: number
}

/** C2-A-060, C2-A-061: each task mark the tree reader accepts. */
export interface Task { mark: " " | "x" | "_" | "-" | "/" | "!" | ">" | "?" }
export const TASK_MARKS: readonly Task["mark"][] = [" ", "x", "_", "-", "/", "!", ">", "?"]
export function isTaskMark(value: string): value is Task["mark"] {
  return TASK_STATUS.has(value)
}
