import { isSeq, parseDocument, visit } from 'yaml'

/**
 * Rewrites a spec in a uniform style: two-space indentation, one space after
 * colons, `{ a: b }` and `[a, b]` for one-line collections, at most one blank
 * line in a row. Comments, key order and the choice between one-line and
 * multi-line forms are kept.
 *
 * Returns null when the text has YAML syntax errors, since there is then no
 * reliable structure to format.
 */
export function formatSpec(text: string): string | null {
  const doc = parseDocument(text)
  if (doc.errors.length > 0) return null
  if (doc.contents === null) return text // empty, or comments only
  const formatted = tightenLists(doc.toString({ indent: 2, lineWidth: 0 }))
  return sameData(text, formatted) ? formatted : null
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

/** Formatting must never change what the spec says. */
function sameData(before: string, after: string): boolean {
  const read = (text: string) => {
    const doc = parseDocument(text)
    return doc.errors.length > 0 ? null : JSON.stringify(doc.toJS())
  }
  const a = read(before)
  return a !== null && a === read(after)
}
