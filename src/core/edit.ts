import { isMap, isScalar, isSeq, parseDocument, type Document, type YAMLMap, type YAMLSeq } from 'yaml'
import { inputKey, type Graph, type WireRef, type XY } from './model'
import { parseSpec } from './parse'
import { findEntry, formatName, nameOf, rangeOf, type Entry } from './yaml-util'

// Edits the canvas makes to the spec text.
//
// Each edit first tries to change only the characters involved, so the user's
// comments and formatting stay as they wrote them. The result is checked by
// parsing it again. If that check fails (unusual YAML the targeted edit does
// not understand), the spec is rewritten through the YAML library instead,
// which is always correct but normalises formatting. Null means neither worked.

/** Makes `wire.from` the producer of the input, replacing any previous one. */
export function setSource(text: string, wire: WireRef): string | null {
  const before = parseSpec(text).graph
  if (!before) return null
  const key = inputKey(wire.to, wire.type)
  const accept = (candidate: string | null) => {
    if (candidate === null) return null
    const after = parseSpec(candidate).graph
    return after && after.sources.get(key) === wire.from && sameExcept(before, after, { source: key })
      ? candidate
      : null
  }
  return accept(targetedSource(text, wire, wire.from)) ?? accept(rebuiltSource(text, wire, wire.from))
}

/** Leaves the input without a producer. */
export function clearSource(text: string, wire: Pick<WireRef, 'to' | 'type'>): string | null {
  const before = parseSpec(text).graph
  if (!before) return null
  const key = inputKey(wire.to, wire.type)
  if (!before.sources.has(key)) return text
  const accept = (candidate: string | null) => {
    if (candidate === null) return null
    const after = parseSpec(candidate).graph
    return after && !after.sources.has(key) && sameExcept(before, after, { source: key }) ? candidate : null
  }
  return accept(targetedSource(text, wire, null)) ?? accept(rebuiltSource(text, wire, null))
}

/** Replaces the `layout` section with the given positions (rounded to whole pixels). */
export function writeLayout(text: string, positions: ReadonlyMap<string, XY>): string | null {
  const before = parseSpec(text).graph
  if (!before) return null
  const wanted = new Map<string, XY>()
  for (const [node, { x, y }] of positions) {
    if (before.nodes.has(node)) wanted.set(node, { x: Math.round(x), y: Math.round(y) })
  }
  if (wanted.size === 0) return clearLayout(text)

  const accept = (candidate: string | null) => {
    if (candidate === null) return null
    const after = parseSpec(candidate).graph
    return after && samePositions(after.positions, wanted) && sameExcept(before, after, { layout: true })
      ? candidate
      : null
  }
  return accept(targetedLayout(text, wanted)) ?? accept(rebuiltLayout(text, wanted))
}

/** Removes the `layout` section, returning the diagram to automatic layout. */
export function clearLayout(text: string): string | null {
  const before = parseSpec(text).graph
  if (!before) return null
  const accept = (candidate: string | null) => {
    if (candidate === null) return null
    const after = parseSpec(candidate).graph
    return after && after.positions.size === 0 && sameExcept(before, after, { layout: true })
      ? candidate
      : null
  }
  return accept(targetedLayout(text, null)) ?? accept(rebuiltLayout(text, null))
}

// --- sources ------------------------------------------------------------------

function findRequires(doc: Document, node: string): unknown {
  const nodes = findEntry(doc.contents, 'nodes')?.value
  const def = findEntry(nodes, node)?.value
  return findEntry(def, 'requires')?.value
}

function targetedSource(text: string, wire: Pick<WireRef, 'to' | 'type'>, from: string | null): string | null {
  const requires = findRequires(parseDocument(text), wire.to)
  if (isMap(requires)) {
    const entry = findEntry(requires, wire.type)
    return entry ? replaceValue(text, entry, from === null ? null : formatName(from)) : null
  }
  // A list has no room for a source, so it becomes a mapping.
  if (isSeq(requires) && from !== null) {
    return requires.flow
      ? flowListToMap(text, requires, wire.type, from)
      : blockListToMap(text, requires, wire.type, from)
  }
  return null
}

/** Sets or removes the value of `key: value`, touching nothing else on the line. */
function replaceValue(text: string, entry: Entry, value: string | null): string | null {
  const keyRange = rangeOf(entry.keyNode)
  if (!keyRange) return null
  let colon = keyRange[1]
  while (text[colon] === ' ' || text[colon] === '\t') colon++
  const hasColon = text[colon] === ':'

  const valueRange = rangeOf(entry.value)
  const hasValue = valueRange !== undefined && valueRange[1] > valueRange[0]

  if (value === null) {
    if (!hasValue || !hasColon) return text
    return splice(text, colon + 1, valueRange[1], '')
  }
  if (hasValue) return splice(text, valueRange[0], valueRange[1], value)
  if (hasColon) return splice(text, colon + 1, colon + 1, ` ${value}`)
  return splice(text, keyRange[1], keyRange[1], `: ${value}`)
}

/** `[a, b]` becomes `{ a: source, b: }`. */
function flowListToMap(text: string, list: YAMLSeq, type: string, from: string): string | null {
  const range = rangeOf(list)
  const names = list.items.map(nameOf)
  if (!range || names.some((name) => name === null)) return null
  const parts = (names as string[]).map((name) =>
    name === type ? `${formatName(name)}: ${formatName(from)}` : `${formatName(name)}:`,
  )
  return splice(text, range[0], range[1], `{ ${parts.join(', ')} }`)
}

/** Each `- a` line becomes `a:` (or `a: source`), keeping indentation and comments. */
function blockListToMap(text: string, list: YAMLSeq, type: string, from: string): string | null {
  let result = text
  for (const item of [...list.items].reverse()) {
    const name = nameOf(item)
    const range = rangeOf(item)
    if (name === null || !range) return null
    let dash = range[0] - 1
    while (dash >= 0 && (text[dash] === ' ' || text[dash] === '\t')) dash--
    if (text[dash] !== '-') return null
    const line = name === type ? `${formatName(name)}: ${formatName(from)}` : `${formatName(name)}:`
    result = splice(result, dash, range[1], line)
  }
  return result
}

function rebuiltSource(text: string, wire: Pick<WireRef, 'to' | 'type'>, from: string | null): string | null {
  const doc = parseDocument(text)
  const requires = findRequires(doc, wire.to)
  if (isSeq(requires)) {
    const map = doc.createNode({}) as YAMLMap
    for (const item of requires.items) {
      const name = nameOf(item)
      if (name === null) return null
      map.set(name, name === wire.type ? from : null)
    }
    doc.setIn(['nodes', wire.to, 'requires'], map)
  } else if (isMap(requires)) {
    const pair = requires.items.find((item) => nameOf(item.key) === wire.type)
    if (!pair) return null
    pair.value = doc.createNode(from)
  } else {
    return null
  }
  return doc.toString()
}

// --- layout -------------------------------------------------------------------

function layoutBlock(positions: ReadonlyMap<string, XY>): string {
  const lines = ['layout:']
  for (const [node, { x, y }] of positions) lines.push(`  ${formatName(node)}: { x: ${x}, y: ${y} }`)
  return lines.join('\n')
}

/** Writes the section as a block at the left margin, or removes it when `positions` is null. */
function targetedLayout(text: string, positions: ReadonlyMap<string, XY> | null): string | null {
  const doc = parseDocument(text)
  const root = doc.contents
  if (root !== null && !(isMap(root) && !root.flow)) return null

  const entry = findEntry(root, 'layout')
  if (!entry) {
    if (positions === null) return text
    const body = text.trimEnd()
    return `${body}${body === '' ? '' : '\n\n'}${layoutBlock(positions)}\n`
  }

  const keyRange = rangeOf(entry.keyNode)
  if (!keyRange || !isScalar(entry.keyNode)) return null
  const start = keyRange[0]
  if (start !== 0 && text[start - 1] !== '\n') return null

  // The section ends with the line that holds the last of its content. A block
  // value's range runs on past its final newline, so step back over that first.
  const valueRange = rangeOf(entry.value)
  let end = Math.max(keyRange[1], valueRange?.[1] ?? 0)
  while (end > keyRange[1] && /\s/.test(text[end - 1] ?? '')) end--
  while (end < text.length && text[end] !== '\n') end++

  if (positions !== null) return splice(text, start, end, layoutBlock(positions))

  const before = text.slice(0, start).trimEnd()
  const after = text.slice(end).replace(/^\n+/, '')
  if (before === '') return after
  return after === '' ? `${before}\n` : `${before}\n\n${after}`
}

function rebuiltLayout(text: string, positions: ReadonlyMap<string, XY> | null): string | null {
  const doc = parseDocument(text)
  if (!isMap(doc.contents)) return null
  if (positions === null) {
    doc.delete('layout')
  } else {
    const layout = doc.createNode(Object.fromEntries(positions)) as YAMLMap
    for (const item of layout.items) if (isMap(item.value)) item.value.flow = true
    doc.set('layout', layout)
  }
  return doc.toString()
}

// --- checks -------------------------------------------------------------------

const splice = (text: string, from: number, to: number, insert: string) =>
  text.slice(0, from) + insert + text.slice(to)

function samePositions(a: ReadonlyMap<string, XY>, b: ReadonlyMap<string, XY>): boolean {
  if (a.size !== b.size) return false
  for (const [node, position] of a) {
    const other = b.get(node)
    if (!other || other.x !== position.x || other.y !== position.y) return false
  }
  return true
}

/** True when two graphs differ in nothing but the part the edit was meant to change. */
function sameExcept(a: Graph, b: Graph, changed: { source?: string; layout?: boolean }): boolean {
  const shape = (graph: Graph) =>
    JSON.stringify([
      [...graph.types],
      [...graph.nodes],
      [...graph.sources].filter(([key]) => key !== changed.source),
    ])
  if (shape(a) !== shape(b)) return false
  return changed.layout === true || samePositions(a.positions, b.positions)
}
