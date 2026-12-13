import { isMap, isNode, isScalar, type YAMLMap } from 'yaml'

export type Range = readonly [from: number, to: number]

export interface Entry {
  /** The key as text, or null when it is not a plain name (a list, a mapping, empty). */
  name: string | null
  keyNode: unknown
  value: unknown
}

/** Text of a scalar used as a name. Numbers and booleans keep their spelling from the source. */
export function nameOf(node: unknown): string | null {
  if (!isScalar(node) || node.value === null || node.value === undefined) return null
  if (typeof node.value === 'string') return node.value === '' ? null : node.value
  return typeof node.source === 'string' && node.source !== '' ? node.source : String(node.value)
}

/** True for a missing value (`key:`) as well as an explicit `null` or `~`. */
export const isNullish = (node: unknown) =>
  node === null || node === undefined || (isScalar(node) && node.value === null)

export function entriesOf(map: YAMLMap): Entry[] {
  return map.items.map((pair) => ({ name: nameOf(pair.key), keyNode: pair.key, value: pair.value }))
}

export function findEntry(map: unknown, name: string): Entry | undefined {
  return isMap(map) ? entriesOf(map).find((entry) => entry.name === name) : undefined
}

/** Source range of the node's own text, without trailing comments or whitespace. */
export function rangeOf(node: unknown): Range | undefined {
  if (!isNode(node) || !node.range) return undefined
  return [node.range[0], node.range[1]]
}

const PLAIN_NAME = /^[A-Za-z_][\w.-]*$/
const RESERVED = /^(?:true|false|null|yes|no|on|off)$/i

/** Writes a name as YAML, quoting it only when a plain scalar would be misread. */
export const formatName = (name: string) =>
  PLAIN_NAME.test(name) && !RESERVED.test(name) ? name : JSON.stringify(name)
