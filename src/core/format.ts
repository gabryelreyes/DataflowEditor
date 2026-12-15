import { isMap, isNode, isSeq, parseDocument, visit, type Document } from 'yaml'
import { nameOf } from './yaml-util'

/**
 * Rewrites a spec in a uniform style: two-space indentation, one space after
 * colons, `{ a: b }` and `[a, b]` for one-line collections, at most one blank
 * line in a row, and the ports of every node in alphabetical order. Comments,
 * the order of everything else and the choice between one-line and multi-line
 * forms are kept.
 *
 * Returns null when the text has YAML syntax errors, since there is then no
 * reliable structure to format.
 */
export function formatSpec(text: string): string | null {
  const doc = parseDocument(text)
  if (doc.errors.length > 0) return null
  if (doc.contents === null) return text // empty, or comments only
  sortPorts(doc)
  const formatted = tightenLists(doc.toString({ indent: 2, lineWidth: 0 }))
  return sameData(text, formatted) ? formatted : null
}

/** Alphabetical as a reader expects it: `a` before `B`, `in2` before `in10`. */
const byName = new Intl.Collator('en', { numeric: true })

/**
 * Puts the inputs of every node in alphabetical order, and its outputs. A
 * comment stays with its port; blank lines stay where they were.
 */
function sortPorts(doc: Document) {
  const nodes = isMap(doc.contents) ? doc.contents.get('nodes', true) : null
  if (!isMap(nodes)) return
  for (const node of nodes.items) {
    if (!isMap(node.value)) continue
    for (const part of node.value.items) {
      const side = nameOf(part.key)
      const ports = part.value
      if ((side !== 'requires' && side !== 'produces') || !isMap(ports)) continue

      const names = new Map(ports.items.map((port) => [port, nameOf(port.key)]))
      if ([...names.values()].includes(null)) continue
      // A comment above the first port is read as one about the whole list. It is about that port.
      const first = ports.items[0]?.key
      if (ports.commentBefore && isNode(first) && !first.commentBefore) {
        first.commentBefore = ports.commentBefore
        ports.commentBefore = undefined
      }
      const blankBefore = ports.items.map((port) => isNode(port.key) && port.key.spaceBefore === true)
      ports.items.sort((a, b) => byName.compare(names.get(a) ?? '', names.get(b) ?? ''))
      ports.items.forEach((port, index) => {
        if (isNode(port.key)) port.key.spaceBefore = blankBefore[index]
      })
    }
  }
}

/** The YAML library pads `[ a, b ]`; this editor writes `[a, b]`. */
function tightenLists(text: string): string {
  const doc = parseDocument(text)
  const drop = new Set<number>()
  visit(doc, {
    Seq(_key, node) {
      if (!isSeq(node) || !node.flow || !node.range) return
      const open = node.range[0]
      const close = node.range[1] - 1
      if (text[open] !== '[' || text[close] !== ']') return
      if (text[open + 1] === ' ') drop.add(open + 1)
      if (text[close - 1] === ' ') drop.add(close - 1)
    },
  })
  let result = text
  for (const index of [...drop].sort((a, b) => b - a)) {
    result = result.slice(0, index) + result.slice(index + 1)
  }
  return result
}

/** Formatting must never change what the spec says, apart from the order of the ports. */
function sameData(before: string, after: string): boolean {
  const read = (text: string) => {
    const doc = parseDocument(text)
    if (doc.errors.length > 0) return null
    sortPorts(doc)
    return JSON.stringify(doc.toJS())
  }
  const a = read(before)
  return a !== null && a === read(after)
}
