import { isMap, isScalar, isSeq, parseDocument, type Document, type YAMLMap } from 'yaml'
import {
  emptyGraph,
  findPort,
  inputKey,
  parseRef,
  refText,
  type Graph,
  type PortRef,
  type WireRef,
  type XY,
} from './model'
import { parseSpec } from './parse'
import { entriesOf, findEntry, formatName, isNullish, nameOf, rangeOf, type Entry, type Range } from './yaml-util'

// Edits the canvas makes to the spec text.
//
// Each edit first tries to change only the characters involved, so the user's
// comments and formatting stay as they wrote them. The result is checked by
// parsing it again. If that check fails (unusual YAML the targeted edit does
// not understand), the spec is rewritten through the YAML library instead,
// which is always correct but normalises formatting. Null means neither worked.

/** Wires `wire.from` to the input `wire.to` under `wires:`, replacing whatever fed it before. */
export function setSource(text: string, wire: Pick<WireRef, 'from' | 'to'>): string | null {
  const before = parseSpec(text).graph
  if (!before) return null
  const key = inputKey(wire.to.node, wire.to.port)
  const accept = (candidate: string | null) => {
    if (candidate === null) return null
    const after = parseSpec(candidate).graph
    const source = after?.sources.get(key)
    return after && source && refText(source) === refText(wire.from) && sameExcept(before, after, { source: key })
      ? candidate
      : null
  }
  return accept(targetedSource(text, wire.to, wire.from)) ?? accept(rebuiltSource(text, wire.to, wire.from))
}

/** Removes the wire of the input, leaving it open. */
export function clearSource(text: string, input: PortRef): string | null {
  const before = parseSpec(text).graph
  if (!before) return null
  const key = inputKey(input.node, input.port)
  if (!before.sources.has(key)) return text
  const accept = (candidate: string | null) => {
    if (candidate === null) return null
    const after = parseSpec(candidate).graph
    return after && !after.sources.has(key) && sameExcept(before, after, { source: key }) ? candidate : null
  }
  const written = refText(input)
  return (
    accept(targetedRemoveWires(text, (entry) => entry.name === written)) ??
    accept(rebuiltRemoveWires(text, (entry) => entry.name === written))
  )
}

/** What is selected on the canvas when the user presses Delete. */
export interface Selection {
  nodes: readonly string[]
  /** Inputs whose wire is to be removed. */
  inputs: readonly PortRef[]
  /** Groups to dissolve. Their nodes stay, unless they are among `nodes`. */
  groups?: readonly string[]
}

/**
 * Removes the nodes, every wire from or to them and their positions, and the
 * wires of `inputs`, as one edit. Wires that name a removed node go even when
 * they are in error, so nothing is left pointing at a node that is gone.
 */
export function deleteSelection(text: string, selection: Selection): string | null {
  const before = parseSpec(text).graph
  if (!before) return null
  const nodes = new Set(selection.nodes.filter((node) => before.nodes.has(node)))
  const inputs = new Set(selection.inputs.map(refText))

  const dropWire = (entry: Entry) => {
    if (entry.name === null) return false
    if (inputs.has(entry.name)) return true
    const written = nameOf(entry.value)
    const ends = [parseRef(entry.name), written === null ? null : parseRef(written)]
    return ends.some((end) => end !== null && nodes.has(end.node))
  }
  // The groups that are left: without the nodes that go, the groups that are
  // dissolved, and the groups this leaves empty.
  const dissolved = new Set(selection.groups)
  const groups = new Map<string, string[]>()
  for (const [group, members] of before.groups) {
    const left = members.filter((member) => !nodes.has(member))
    if (!dissolved.has(group) && (left.length > 0 || members.length === 0)) groups.set(group, left)
  }
  const regrouped = !sameGroups(groups, before.groups)
  const positions = inWholeGroups(
    groups,
    new Map([...before.positions].filter(([node]) => !nodes.has(node))),
  )
  // Positions in a group are offsets from the box around its nodes, so they
  // are written again whenever a group changes.
  const moved = positions.size !== before.positions.size || (regrouped && positions.size > 0)

  // What must be left: everything, minus the selection and what hangs on it.
  const expected = emptyGraph()
  expected.groups = groups
  for (const [node, def] of before.nodes) {
    if (nodes.has(node)) continue
    expected.nodes.set(node, def)
    for (const input of def.requires) {
      const key = inputKey(node, input.name)
      const source = before.sources.get(key)
      if (source && !nodes.has(source.node) && !inputs.has(refText({ node, port: input.name }))) {
        expected.sources.set(key, source)
      }
    }
  }
  const shape = (graph: Graph) => JSON.stringify([[...graph.nodes], sortedSources(graph), [...graph.groups]])
  const accept = (candidate: string | null) => {
    if (candidate === null) return null
    const after = parseSpec(candidate).graph
    return after && shape(after) === shape(expected) && samePositions(after.positions, positions) ? candidate : null
  }
  const layout = positions.size > 0 ? layoutEntries(groups, positions) : null

  const targeted = () => {
    let result = targetedRemoveWires(text, dropWire)
    if (result !== null && nodes.size > 0) result = targetedRemoveNodes(result, nodes)
    if (result !== null && regrouped) result = targetedGroups(result, before.groups, groups)
    if (result !== null && moved) result = targetedLayout(result, layout)
    return result
  }
  const rebuilt = () => {
    let result = rebuiltRemoveWires(text, dropWire)
    if (result !== null && nodes.size > 0) result = rebuiltRemoveNodes(result, nodes)
    if (result !== null && regrouped) result = rebuiltGroups(result, groups)
    if (result !== null && moved) result = rebuiltLayout(result, layout)
    return result
  }
  return accept(targeted()) ?? accept(rebuilt())
}

/**
 * Renames a node: under `nodes`, in every wire from or to it, and under
 * `layout`. Null when the new name is empty, has a dot or is taken.
 *
 * A rename only swaps names for names, so unlike the other edits it has no
 * rewrite through the YAML library to fall back on.
 */
export function renameNode(text: string, from: string, to: string): string | null {
  const before = parseSpec(text).graph
  if (!before?.nodes.has(from)) return null
  if (to === from) return text
  // Groups and nodes share the keys of `layout`.
  if (to === '' || to.includes('.') || before.nodes.has(to) || before.groups.has(to)) return null

  const swap = (node: string) => (node === from ? to : node)
  const expected = renamed(before, (ref) => ({ node: swap(ref.node), port: ref.port }))

  const doc = parseDocument(text)
  const root = doc.contents
  const edits: Replacement[] = []
  const node = findEntry(findEntry(root, 'nodes')?.value, from)
  if (!node || !rename(edits, node.keyNode, to)) return null
  for (const wire of wireEntries(root)) {
    for (const end of [wire.keyNode, wire.value]) {
      const ref = parseRef(nameOf(end) ?? '')
      if (ref?.node === from) rename(edits, end, refText({ node: to, port: ref.port }))
    }
  }
  const place = findEntry(findEntry(root, 'layout')?.value, from)
  if (place) rename(edits, place.keyNode, to)
  const groups = findEntry(root, 'groups')?.value
  for (const group of isMap(groups) ? entriesOf(groups) : []) {
    for (const member of isSeq(group.value) ? group.value.items : []) {
      if (nameOf(member) === from) rename(edits, member, to)
    }
  }

  return checked(replaceAll(text, edits), expected)
}

export type PortSide = 'requires' | 'produces'

/**
 * Renames a port of a node: where the node lists it, and in every wire to it
 * (an input) or from it (an output). The type stays, so a port that was named
 * after its type gets the type written out. Null when the new name is empty or
 * the node already has such an input, or such an output.
 */
export function renamePort(text: string, port: PortRef, side: PortSide, to: string): string | null {
  const before = parseSpec(text).graph
  const existing = before && findPort(before, port, side)
  if (!before || !existing) return null
  if (to === port.port) return text
  if (to === '' || findPort(before, { node: port.node, port: to }, side)) return null

  const expected = renamed(before, (ref, refSide) =>
    refSide === side && ref.node === port.node && ref.port === port.port ? { node: ref.node, port: to } : ref,
  )
  const entryOf = (source: string) => {
    const node = findEntry(findEntry(parseDocument(source).contents, 'nodes')?.value, port.node)
    return findEntry(findEntry(node?.value, side)?.value, port.port)
  }

  // `pose:` is a port named after its type: write the type first, so it survives the new name.
  let typed: string | null = text
  const untyped = entryOf(text)
  if (untyped && isNullish(untyped.value)) typed = replaceValue(text, untyped, formatName(existing.type))
  if (typed === null) return null

  const edits: Replacement[] = []
  const entry = entryOf(typed)
  if (!entry || !rename(edits, entry.keyNode, to)) return null
  const written = refText(port)
  for (const wire of wireEntries(parseDocument(typed).contents)) {
    const end = side === 'requires' ? wire.keyNode : wire.value
    if (nameOf(end) === written) rename(edits, end, refText({ node: port.node, port: to }))
  }
  return checked(replaceAll(typed, edits), expected)
}

/**
 * The lines of `layout` for nodes at the given places on the canvas, in the
 * order they are written: each group with a placed node, followed by its nodes;
 * then the nodes that are in no group.
 *
 * A group is placed at the top-left corner of the box around its nodes, and
 * its nodes at their offset from that corner, in whole pixels. The nodes in no
 * group are written as given.
 */
export function layoutEntries(
  groups: ReadonlyMap<string, readonly string[]>,
  positions: ReadonlyMap<string, XY>,
): Map<string, XY> {
  const places = inWholeGroups(groups, positions)
  const at = (node: string) => places.get(node)
  const entries = new Map<string, XY>()
  const grouped = new Set<string>()
  for (const [group, members] of groups) {
    const placed = members.flatMap((member) => {
      const position = at(member)
      return position ? [{ member, position }] : []
    })
    if (placed.length === 0) continue
    const corner = {
      x: Math.min(...placed.map(({ position }) => position.x)),
      y: Math.min(...placed.map(({ position }) => position.y)),
    }
    entries.set(group, corner)
    for (const { member, position } of placed) {
      entries.set(member, { x: position.x - corner.x, y: position.y - corner.y })
      grouped.add(member)
    }
  }
  for (const node of positions.keys()) {
    const position = at(node)
    if (position && !grouped.has(node)) entries.set(node, position)
  }
  return entries
}

/**
 * The positions with the nodes of groups moved to whole pixels: a group and
 * the offsets in it are written as whole numbers, which add up exactly when
 * they are read back.
 */
function inWholeGroups(
  groups: ReadonlyMap<string, readonly string[]>,
  positions: ReadonlyMap<string, XY>,
): Map<string, XY> {
  const result = new Map(positions)
  for (const members of groups.values()) {
    for (const member of members) {
      const position = positions.get(member)
      if (position) result.set(member, { x: Math.round(position.x), y: Math.round(position.y) })
    }
  }
  return result
}

/**
 * Replaces the `layout` section so that the nodes are at the given places on
 * the canvas (rounded to whole pixels). Nodes in a group are written relative
 * to it; see `layoutEntries`.
 */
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
  const entries = layoutEntries(before.groups, wanted)
  return accept(targetedLayout(text, entries)) ?? accept(rebuiltLayout(text, entries))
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

// --- names --------------------------------------------------------------------

export type Replacement = [range: Range, text: string]

/** Notes that the name written at `node` is to become `name`. False when it is not written as plain text. */
export function rename(edits: Replacement[], node: unknown, name: string): boolean {
  const range = isScalar(node) ? rangeOf(node) : undefined
  if (range) edits.push([range, formatName(name)])
  return range !== undefined
}

export function replaceAll(text: string, edits: Replacement[]): string {
  let result = text
  // Last first, so the offsets of the ones still to go stay valid.
  for (const [range, insert] of [...edits].sort((a, b) => b[0][0] - a[0][0])) {
    result = splice(result, range[0], range[1], insert)
  }
  return result
}

const wireEntries = (root: unknown): Entry[] => {
  const wires = findEntry(root, 'wires')?.value
  return isMap(wires) ? entriesOf(wires) : []
}

/** The graph with every port passed through `to`, which says what it is called afterwards. */
function renamed(graph: Graph, to: (ref: PortRef, side: PortSide) => PortRef): Graph {
  const result = emptyGraph()
  result.types = graph.types
  const nodeName = (node: string) => to({ node, port: '' }, 'requires').node // only the node part matters here
  for (const [group, members] of graph.groups) result.groups.set(group, members.map(nodeName))
  for (const [node, def] of graph.nodes) {
    const ports = (side: PortSide) =>
      def[side].map((port) => ({ name: to({ node, port: port.name }, side).port, type: port.type }))
    const name = nodeName(node)
    result.nodes.set(name, { requires: ports('requires'), produces: ports('produces') })
    const position = graph.positions.get(node)
    if (position) result.positions.set(name, position)
    for (const input of def.requires) {
      const source = graph.sources.get(inputKey(node, input.name))
      const target = to({ node, port: input.name }, 'requires')
      if (source) result.sources.set(inputKey(target.node, target.port), to(source, 'produces'))
    }
  }
  return result
}

/** Wires by input. A graph lists them in the order they are written, which need not be that of the nodes. */
export const sortedSources = (graph: Graph) => [...graph.sources].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))

/** The candidate when it reads as exactly the graph that was wanted, otherwise null. */
function checked(candidate: string, expected: Graph): string | null {
  const shape = (graph: Graph) =>
    JSON.stringify([
      [...graph.types],
      [...graph.nodes],
      sortedSources(graph),
      [...graph.groups],
    ])
  const after = parseSpec(candidate).graph
  return after && shape(after) === shape(expected) && samePositions(after.positions, expected.positions)
    ? candidate
    : null
}

// --- sections -----------------------------------------------------------------

interface Section {
  entry: Entry
  /** Start of the line with the section's key. */
  start: number
  /** End of the line that holds the last of the section's content. */
  end: number
}

/** A top-level section written as a block at the left margin. Null when it is missing or written otherwise. */
function findSection(text: string, doc: Document, name: string): Section | null {
  const root = doc.contents
  if (!isMap(root) || root.flow) return null
  const entry = findEntry(root, name)
  const keyRange = entry && rangeOf(entry.keyNode)
  if (!entry || !keyRange || !isScalar(entry.keyNode)) return null
  const start = keyRange[0]
  if (start !== 0 && text[start - 1] !== '\n') return null

  // A block value's range runs on past its final newline, so step back over that first.
  const valueRange = rangeOf(entry.value)
  let end = Math.max(keyRange[1], valueRange?.[1] ?? 0)
  while (end > keyRange[1] && /\s/.test(text[end - 1] ?? '')) end--
  return { entry, start, end: lineEnd(text, end) }
}

/** Takes the section out, leaving one blank line between its neighbours. */
function removeSection(text: string, section: Section): string {
  const before = text.slice(0, section.start).trimEnd()
  const after = text.slice(section.end).replace(/^\n+/, '')
  if (before === '') return after
  return after === '' ? `${before}\n` : `${before}\n\n${after}`
}

const lineStart = (text: string, offset: number) => text.lastIndexOf('\n', offset - 1) + 1

function lineEnd(text: string, offset: number): number {
  const end = text.indexOf('\n', offset)
  return end === -1 ? text.length : end
}

/**
 * Removes the lines of an entry, which must start a line of its own. With
 * `squeeze`, an entry that stood between two blank lines leaves only one.
 */
function removeLines(text: string, entry: Entry, squeeze = false): string | null {
  const keyRange = rangeOf(entry.keyNode)
  if (!keyRange) return null
  const from = lineStart(text, keyRange[0])
  if (text.slice(from, keyRange[0]).trim() !== '') return null
  const valueRange = rangeOf(entry.value)
  let end = Math.max(keyRange[1], valueRange?.[1] ?? 0)
  while (end > keyRange[1] && /\s/.test(text[end - 1] ?? '')) end--
  let head = text.slice(0, from)
  const tail = text.slice(Math.min(lineEnd(text, end) + 1, text.length))
  if (squeeze && head.endsWith('\n\n') && (tail === '' || tail.startsWith('\n'))) head = head.slice(0, -1)
  return head + tail
}

// --- nodes --------------------------------------------------------------------

function targetedRemoveNodes(text: string, nodes: ReadonlySet<string>): string | null {
  const section = findSection(text, parseDocument(text), 'nodes')
  const map = section?.entry.value
  if (!isMap(map) || map.flow) return null
  let result: string | null = text
  // Last first, so the offsets of the entries still to go stay valid.
  for (const entry of entriesOf(map).reverse()) {
    if (result !== null && entry.name !== null && nodes.has(entry.name)) result = removeLines(result, entry, true)
  }
  return result
}

/** Takes the nodes out of `nodes` and `layout` through the YAML library. */
function rebuiltRemoveNodes(text: string, nodes: ReadonlySet<string>): string | null {
  const doc = parseDocument(text)
  if (!isMap(doc.contents)) return null
  for (const name of ['nodes', 'layout']) {
    const section = doc.get(name)
    if (!isMap(section)) continue
    for (const node of nodes) section.delete(node)
    if (name === 'layout' && section.items.length === 0) doc.delete('layout')
  }
  return doc.toString()
}

// --- wires --------------------------------------------------------------------

function targetedSource(text: string, to: PortRef, from: PortRef): string | null {
  const doc = parseDocument(text)
  const root = doc.contents
  if (!isMap(root) || root.flow) return null
  const key = formatName(refText(to))
  const value = formatName(refText(from))

  if (!findEntry(root, 'wires')) {
    const nodes = findSection(text, doc, 'nodes')
    return nodes ? splice(text, nodes.end, nodes.end, `\n\nwires:\n  ${key}: ${value}`) : null
  }

  const section = findSection(text, doc, 'wires')
  if (!section) return null
  const wires = section.entry.value
  if (isNullish(wires)) return splice(text, section.end, section.end, `\n  ${key}: ${value}`)
  if (!isMap(wires) || wires.flow) return null

  const entry = findEntry(wires, refText(to))
  if (entry) return replaceValue(text, entry, value)

  // A new wire goes below the last one, indented like the first.
  const first = rangeOf(wires.items[0]?.key)
  const lead = first ? text.slice(lineStart(text, first[0]), first[0]) : '  '
  const indent = /^[ \t]+$/.test(lead) ? lead : '  '
  return splice(text, section.end, section.end, `\n${indent}${key}: ${value}`)
}

function rebuiltSource(text: string, to: PortRef, from: PortRef): string | null {
  const doc = parseDocument(text)
  if (!isMap(doc.contents)) return null
  const wires = doc.get('wires')
  if (isMap(wires)) wires.set(refText(to), refText(from))
  else doc.set('wires', doc.createNode({ [refText(to)]: refText(from) }))
  return doc.toString()
}

/** Removes the wires that `drop` picks, and the whole section when none is left. */
function targetedRemoveWires(text: string, drop: (entry: Entry) => boolean): string | null {
  const doc = parseDocument(text)
  const root = doc.contents
  if (!isMap(root) || root.flow) return null
  if (!findEntry(root, 'wires')) return text

  const section = findSection(text, doc, 'wires')
  if (!section) return null
  const wires = section.entry.value
  if (isNullish(wires)) return text
  if (!isMap(wires) || wires.flow) return null

  const entries = entriesOf(wires)
  const doomed = entries.filter(drop)
  if (doomed.length === 0) return text
  if (doomed.length === entries.length) return removeSection(text, section)

  let result: string | null = text
  for (const entry of doomed.reverse()) {
    if (result !== null) result = removeLines(result, entry)
  }
  return result
}

function rebuiltRemoveWires(text: string, drop: (entry: Entry) => boolean): string | null {
  const doc = parseDocument(text)
  if (!isMap(doc.contents)) return null
  const wires = doc.get('wires')
  if (!isMap(wires)) return text
  const doomed = new Set(entriesOf(wires).filter(drop).map((entry) => entry.keyNode))
  wires.items = wires.items.filter((item) => !doomed.has(item.key))
  if (wires.items.length === 0) doc.delete('wires')
  return doc.toString()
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

// --- groups -------------------------------------------------------------------

const sameList = (a: readonly string[] | undefined, b: readonly string[] | undefined) =>
  a !== undefined && b !== undefined && a.length === b.length && a.every((item, index) => item === b[index])

export function sameGroups(
  a: ReadonlyMap<string, readonly string[]>,
  b: ReadonlyMap<string, readonly string[]>,
): boolean {
  return a.size === b.size && [...a].every(([group, members]) => sameList(members, b.get(group)))
}

const groupList = (members: readonly string[]) => `[${members.map(formatName).join(', ')}]`

/**
 * Makes the `groups` section list the groups `wanted`, given that it reads as
 * `before` now. A group whose nodes stay the same keeps its line as it is; one
 * whose nodes change gets its list replaced; one that is gone loses its line;
 * a new one gets a line at the end. The section comes and goes with its
 * groups: a new one is put after the wires. Lines that are in error, and so
 * were never groups, are left alone.
 */
export function targetedGroups(
  text: string,
  before: ReadonlyMap<string, readonly string[]>,
  wanted: ReadonlyMap<string, readonly string[]>,
): string | null {
  const added = [...wanted].filter(([group]) => !before.has(group))
  const lines = (indent: string) =>
    added.map(([group, members]) => `\n${indent}${formatName(group)}: ${groupList(members)}`).join('')

  let doc = parseDocument(text)
  if (!isMap(doc.contents) || doc.contents.flow) return null
  if (!findEntry(doc.contents, 'groups')) {
    if (added.length === 0) return text
    const above = findSection(text, doc, 'wires') ?? findSection(text, doc, 'nodes')
    return above ? splice(text, above.end, above.end, `\n\ngroups:${lines('  ')}`) : null
  }

  let section = findSection(text, doc, 'groups')
  if (!section) return null
  if (!isNullish(section.entry.value) && !(isMap(section.entry.value) && !section.entry.value.flow)) return null
  const entries = isMap(section.entry.value) ? entriesOf(section.entry.value) : []
  if (wanted.size === 0 && entries.every((entry) => entry.name !== null && before.has(entry.name))) {
    return removeSection(text, section)
  }

  // Last first, so the offsets of the entries still to go stay valid.
  let result: string | null = text
  let indent = '  '
  for (const entry of [...entries].reverse()) {
    const keyRange = rangeOf(entry.keyNode)
    if (keyRange) indent = text.slice(lineStart(text, keyRange[0]), keyRange[0])
    if (result === null || entry.name === null || !before.has(entry.name)) continue
    const members = wanted.get(entry.name)
    if (members === undefined) result = removeLines(result, entry)
    else if (!sameList(members, before.get(entry.name))) result = replaceList(result, entry, groupList(members))
  }
  if (result === null || added.length === 0) return result

  doc = parseDocument(result)
  section = findSection(result, doc, 'groups')
  return section ? splice(result, section.end, section.end, lines(/^[ \t]+$/.test(indent) ? indent : '  ')) : null
}

/** Replaces everything after `key:` up to the end of its value with the list, keeping a comment after it. */
function replaceList(text: string, entry: Entry, list: string): string | null {
  const keyRange = rangeOf(entry.keyNode)
  if (!keyRange) return null
  let colon = keyRange[1]
  while (text[colon] === ' ' || text[colon] === '\t') colon++
  if (text[colon] !== ':') return null
  let end = Math.max(colon + 1, rangeOf(entry.value)?.[1] ?? 0)
  while (end > colon + 1 && /\s/.test(text[end - 1] ?? '')) end--
  return splice(text, colon + 1, end, ` ${list}`)
}

/** Writes the `groups` section through the YAML library. */
export function rebuiltGroups(text: string, wanted: ReadonlyMap<string, readonly string[]>): string | null {
  const doc = parseDocument(text)
  if (!isMap(doc.contents)) return null
  if (wanted.size === 0) {
    doc.delete('groups')
  } else {
    const groups = doc.createNode(Object.fromEntries(wanted)) as YAMLMap
    for (const item of groups.items) if (isSeq(item.value)) item.value.flow = true
    doc.set('groups', groups)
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
export function targetedLayout(text: string, positions: ReadonlyMap<string, XY> | null): string | null {
  const doc = parseDocument(text)
  const root = doc.contents
  if (root !== null && !(isMap(root) && !root.flow)) return null

  if (!findEntry(root, 'layout')) {
    if (positions === null) return text
    const body = text.trimEnd()
    return `${body}${body === '' ? '' : '\n\n'}${layoutBlock(positions)}\n`
  }

  const section = findSection(text, doc, 'layout')
  if (!section) return null
  return positions === null
    ? removeSection(text, section)
    : splice(text, section.start, section.end, layoutBlock(positions))
}

export function rebuiltLayout(text: string, positions: ReadonlyMap<string, XY> | null): string | null {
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

export function samePositions(a: ReadonlyMap<string, XY>, b: ReadonlyMap<string, XY>): boolean {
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
      [...graph.groups],
    ])
  if (shape(a) !== shape(b)) return false
  return changed.layout === true || samePositions(a.positions, b.positions)
}
