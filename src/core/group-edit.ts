import { isMap, isScalar, parseDocument } from 'yaml'
import {
  layoutEntries,
  rebuiltGroups,
  rebuiltLayout,
  rename,
  replaceAll,
  sameGroups,
  samePositions,
  sortedSources,
  targetedGroups,
  targetedLayout,
  type Replacement,
} from './edit'
import type { Graph, XY } from './model'
import { parseSpec } from './parse'
import { entriesOf, findEntry } from './yaml-util'

// What the canvas does with groups, as edits of the spec text.
//
// Grouping only ever touches `groups` and `layout`. Positions are given and
// kept as places on the canvas: a node that joins or leaves a group has its
// position written anew (as an offset from its group, or not), so that it
// stays where it is. Without saved positions none are written, and the diagram
// is arranged again.
//
// Like the edits in `edit.ts`, each first changes only the lines involved and
// is checked by parsing the result; null means it could not be done.

type Groups = Map<string, string[]>
type Places = ReadonlyMap<string, XY>

/** The first of `group1`, `group2`, … that names neither a group nor a node. */
export function freeGroupName(graph: Pick<Graph, 'groups' | 'nodes'>): string {
  for (let n = 1; ; n++) {
    const name = `group${n}`
    if (!graph.groups.has(name) && !graph.nodes.has(name)) return name
  }
}

/** Puts the nodes in a new group, in the order given. They leave the groups they were in. */
export function groupNodes(text: string, nodes: readonly string[], positions?: Places): string | null {
  const before = parseSpec(text).graph
  if (!before || nodes.length === 0 || !known(before, nodes)) return null
  const members = [...new Set(nodes)]
  const wanted = without(before.groups, members)
  wanted.set(freeGroupName(before), members)
  return setGroups(text, before, wanted, positions)
}

/** Adds the nodes to the end of a group. They leave the groups they were in. */
export function joinGroup(text: string, group: string, nodes: readonly string[], positions?: Places): string | null {
  const before = parseSpec(text).graph
  const members = before?.groups.get(group)
  if (!before || !members || !known(before, nodes)) return null
  const joining = [...new Set(nodes)].filter((node) => !members.includes(node))
  const wanted = without(before.groups, joining)
  wanted.set(group, [...members, ...joining])
  return setGroups(text, before, wanted, positions)
}

/** Takes the nodes out of their groups. */
export function leaveGroup(text: string, nodes: readonly string[], positions?: Places): string | null {
  const before = parseSpec(text).graph
  if (!before || !known(before, nodes)) return null
  return setGroups(text, before, without(before.groups, nodes), positions)
}

/** Dissolves a group. Its nodes stay. */
export function ungroup(text: string, group: string): string | null {
  const before = parseSpec(text).graph
  if (!before || !before.groups.has(group)) return null
  const wanted = new Map(before.groups)
  wanted.delete(group)
  return setGroups(text, before, wanted)
}

/** Renames a group, in `groups` and in `layout`. Null when the name is empty or taken by a group or a node. */
export function renameGroup(text: string, from: string, to: string): string | null {
  const before = parseSpec(text).graph
  if (!before || !before.groups.has(from)) return null
  if (to === from) return text
  // Groups and nodes share the keys of `layout`.
  if (to === '' || before.groups.has(to) || before.nodes.has(to)) return null

  const wanted: Groups = new Map([...before.groups].map(([group, members]) => [group === from ? to : group, members]))
  const accept = (candidate: string | null) => verified(candidate, before, wanted, before.positions)

  const targeted = () => {
    const root = parseDocument(text).contents
    const edits: Replacement[] = []
    for (const section of ['groups', 'layout']) {
      const entry = findEntry(findEntry(root, section)?.value, from)
      if (entry && !rename(edits, entry.keyNode, to)) return null
    }
    return replaceAll(text, edits)
  }
  const rebuilt = () => {
    const doc = parseDocument(text)
    for (const section of ['groups', 'layout']) {
      const map = findEntry(doc.contents, section)?.value
      for (const entry of isMap(map) ? entriesOf(map) : []) {
        if (entry.name === from && isScalar(entry.keyNode)) entry.keyNode.value = to
      }
    }
    return doc.toString()
  }
  return accept(targeted()) ?? accept(rebuilt())
}

// --- the edit itself -------------------------------------------------------------

const known = (graph: Graph, nodes: readonly string[]) => nodes.every((node) => graph.nodes.has(node))

/** The groups without the given nodes, and without the groups that leaves empty. */
function without(groups: ReadonlyMap<string, readonly string[]>, nodes: readonly string[]): Groups {
  const leaving = new Set(nodes)
  const result: Groups = new Map()
  for (const [group, members] of groups) {
    const left = members.filter((member) => !leaving.has(member))
    if (left.length > 0 || members.length === 0) result.set(group, left)
  }
  return result
}

/**
 * Makes the spec list the groups `wanted` (those it has now in their order,
 * then new ones), with every node at the same place on the canvas as before,
 * or at the place given in `positions`.
 */
function setGroups(text: string, before: Graph, wanted: Groups, positions?: Places): string | null {
  const regrouped = !sameGroups(wanted, before.groups)
  const given = positions !== undefined && positions.size > 0
  if (!regrouped && !given) return text

  const places = new Map<string, XY>()
  for (const [node, { x, y }] of given ? positions : before.positions) {
    if (before.nodes.has(node)) places.set(node, { x: Math.round(x), y: Math.round(y) })
  }
  // Without positions, saved or given, none are written: the layout stays automatic.
  const layout = places.size > 0 ? layoutEntries(wanted, places) : null
  const accept = (candidate: string | null) => verified(candidate, before, wanted, places)

  const targeted = () => {
    const result = regrouped ? targetedGroups(text, before.groups, wanted) : text
    return result !== null && layout ? targetedLayout(result, layout) : result
  }
  const rebuilt = () => {
    const result = regrouped ? rebuiltGroups(text, wanted) : text
    return result !== null && layout ? rebuiltLayout(result, layout) : result
  }
  return accept(targeted()) ?? accept(rebuilt())
}

/** The candidate, if it reads as the spec before with these groups and places and nothing else changed. */
function verified(candidate: string | null, before: Graph, groups: Groups, places: Places): string | null {
  if (candidate === null) return null
  const after = parseSpec(candidate).graph
  const rest = (graph: Graph) => JSON.stringify([[...graph.types], [...graph.nodes], sortedSources(graph)])
  return after &&
    rest(after) === rest(before) &&
    JSON.stringify([...after.groups]) === JSON.stringify([...groups]) &&
    samePositions(after.positions, places)
    ? candidate
    : null
}
