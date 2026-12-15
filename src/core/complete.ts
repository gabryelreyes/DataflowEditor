import { candidatesFor, findPort, groupOf, inputKey, parseRef, refText, type Graph } from './model'
import { formatName } from './yaml-util'

export interface Suggestion {
  label: string
  /** Short note shown next to the label. */
  detail?: string
  /** Text to insert. `${}` marks where the cursor goes; a tab is one indent level. */
  insert: string
  /** Offer the next completion right away (after inserting `input: `, the outputs follow). */
  chain?: boolean
}

export interface SuggestionList {
  /** Start of the word being completed. */
  from: number
  options: Suggestion[]
  /** Worth showing without being asked, even before a letter is typed. */
  eager: boolean
}

type Slot = 'key' | 'value' | 'item'

interface Cursor {
  /** Keys leading to the cursor, outermost first, e.g. `nodes`, `planner`, `requires`. */
  path: string[]
  slot: Slot
  /** Inside `{ }` or `[ ]` on the current line. */
  inline: boolean
  word: string
}

const KEY_LINE = /^(\s*)(?:- )?(?:"([^"]*)"|'([^']*)'|([^\s:#"'][^:#]*?))\s*:(?:\s|$)/

/**
 * What can be written at `offset`, given the nodes and types the spec already
 * has: section and key names, type names for ports, under `wires` the inputs
 * that have no wire yet and the outputs that fit each of them, and in a group
 * the nodes that are in none.
 */
export function completeAt(text: string, offset: number, graph: Graph): SuggestionList | null {
  const cursor = locate(text, offset)
  if (!cursor) return null
  const { path, slot, inline, word } = cursor
  const [section, name, part] = path
  const from = offset - word.length
  const list = (options: Suggestion[], eager = false): SuggestionList | null =>
    options.length > 0 ? { from, options, eager } : null

  if (path.length === 0 && slot === 'key' && !inline) {
    return list(
      [
        { label: 'nodes', detail: 'section', insert: 'nodes:\n\t${}' },
        { label: 'types', detail: 'section', insert: 'types:\n\t${}' },
        { label: 'wires', detail: 'section', insert: 'wires:\n\t${}' },
        { label: 'groups', detail: 'section', insert: 'groups:\n\t${}' },
      ].filter((option) => !new RegExp(`^${option.label}\\s*:`, 'm').test(text)),
    )
  }

  if (section === 'types') {
    if (path.length === 1 && slot === 'key') {
      const declared = writtenKeys(text, 'types')
      return list(
        [...graph.types.keys()]
          .filter((type) => !declared.has(type))
          .map((type) => ({ label: type, detail: 'type', insert: `${formatName(type)}: { color: "#\${}" }` })),
      )
    }
    if (path.length === 2 && slot === 'key' && inline) {
      return list([{ label: 'color', insert: 'color: "#${}"' }])
    }
    return null
  }

  if (section === 'wires') {
    if (path.length === 1 && slot === 'key') {
      // An input that already has a line must not get a second one: a
      // duplicate key stops the whole spec from being read.
      const written = writtenKeys(text, 'wires')
      const open: Suggestion[] = []
      for (const [node, def] of graph.nodes) {
        for (const input of def.requires) {
          const ref = refText({ node, port: input.name })
          if (graph.sources.has(inputKey(node, input.name)) || written.has(ref)) continue
          open.push({ label: ref, detail: input.type, insert: `${formatName(ref)}: `, chain: true })
        }
      }
      return list(open)
    }
    if (path.length === 2 && slot === 'value' && name !== undefined) {
      const to = parseRef(name)
      const input = to ? findPort(graph, to, 'requires') : undefined
      if (!to || !input) return null
      return list(
        candidatesFor(graph, to.node, input.type).map((from) => ({
          label: refText(from),
          detail: input.type,
          insert: formatName(refText(from)),
        })),
        true,
      )
    }
    return null
  }

  if (section === 'groups') {
    // The members of a group, as `[a, b]` or one to a line. Its name is the user's to invent.
    if (path.length !== 2 || slot !== 'item') return null
    const taken = new Set([...groupOf(graph).keys(), ...listedBeside(text, offset)])
    return list(
      [...graph.nodes.keys()]
        .filter((node) => !taken.has(node))
        .map((node) => ({ label: node, detail: 'node', insert: formatName(node) })),
      true,
    )
  }

  if (section !== 'nodes' || name === undefined) return null

  if (path.length === 2 && slot === 'key') {
    return list([
      { label: 'requires', detail: 'inputs', insert: inline ? 'requires: { ${} }' : 'requires:\n\t${}' },
      { label: 'produces', detail: 'outputs', insert: inline ? 'produces: { ${} }' : 'produces:\n\t${}' },
    ])
  }

  if (part !== 'requires' && part !== 'produces') return null
  const asTypes = (): Suggestion[] =>
    [...graph.types.keys()].map((type) => ({ label: type, detail: 'type', insert: formatName(type) }))

  // `name: type`. The name before it is the user's to invent.
  if (path.length === 4 && slot === 'value') return list(asTypes(), true)

  return null
}

/** The other items of the `[ ]` list the cursor is in, on its line. The item being typed is not one of them. */
function listedBeside(text: string, offset: number): string[] {
  const lineStart = text.lastIndexOf('\n', offset - 1) + 1
  const lineEnd = text.indexOf('\n', offset)
  const before = text.slice(lineStart, offset)
  const after = text.slice(offset, lineEnd === -1 ? text.length : lineEnd)
  const open = before.lastIndexOf('[')
  if (open === -1) return []
  const close = after.indexOf(']')
  const items = [
    ...before.slice(open + 1).split(',').slice(0, -1),
    ...(close === -1 ? after : after.slice(0, close)).split(',').slice(1),
  ]
  return items.map((item) => item.trim().replace(/^(["'])(.*)\1$/, '$2')).filter((item) => item !== '')
}

/** The keys written under a top-level section. Read from the text, which may not parse right now. */
function writtenKeys(text: string, section: string): Set<string> {
  const declared = new Set<string>()
  let inside = false
  for (const line of text.split('\n')) {
    if (/^\S/.test(line)) inside = line.startsWith(section) && /^\s*:/.test(line.slice(section.length))
    else if (inside) {
      const match = KEY_LINE.exec(line)
      const key = match?.[2] ?? match?.[3] ?? match?.[4]
      if (key !== undefined) declared.add(key.trim())
    }
  }
  return declared
}

/** Works out where in the structure the cursor is, from indentation and the current line. */
function locate(text: string, offset: number): Cursor | null {
  const lineStart = text.lastIndexOf('\n', offset - 1) + 1
  const before = text.slice(lineStart, offset)
  if (/(^|\s)#/.test(before)) return null // in a comment

  const indent = before.length - before.trimStart().length
  let rest = before.slice(indent)
  const dashed = rest.startsWith('-')
  if (dashed) rest = rest.slice(1).trimStart()

  // Enclosing keys: walk up through lines that are indented less. A list item
  // may sit at the same indentation as the key it belongs to.
  const path: string[] = []
  let limit = dashed ? indent + 1 : indent
  const above = text.slice(0, Math.max(0, lineStart - 1)).split('\n')
  for (let i = above.length - 1; i >= 0 && limit > 0; i--) {
    const line = above[i] ?? ''
    if (line.trim() === '' || line.trimStart().startsWith('#')) continue
    const lineIndent = line.length - line.trimStart().length
    if (lineIndent >= limit) continue
    const match = KEY_LINE.exec(line)
    const key = match?.[2] ?? match?.[3] ?? match?.[4]
    if (key === undefined) return null // not a place this understands
    path.unshift(key.trim())
    limit = lineIndent
  }

  // The current line: follow `key:`, `{`, `[` and `,` up to the cursor.
  let slot: Slot = dashed ? 'item' : 'key'
  let word = ''
  const frames: { kind: 'block' | 'map' | 'list'; keyed: boolean }[] = [{ kind: 'block', keyed: false }]
  for (let i = 0; i < rest.length; i++) {
    const char = rest[i] as string
    const frame = frames[frames.length - 1]
    if (!frame) return null // more closing than opening brackets

    if (char === '"' || char === "'") {
      const close = rest.indexOf(char, i + 1)
      if (close === -1) return null // inside a quoted name
      word = rest.slice(i + 1, close)
      i = close
    } else if (char === ':' && slot === 'key' && /^(\s|,|\}|$)/.test(rest.slice(i + 1))) {
      path.push(word.trim())
      frame.keyed = true
      slot = 'value'
      word = ''
    } else if (char === '{' || char === '[') {
      frames.push({ kind: char === '{' ? 'map' : 'list', keyed: false })
      slot = char === '{' ? 'key' : 'item'
      word = ''
    } else if (char === ',') {
      if (frame.keyed) path.pop()
      frame.keyed = false
      slot = frame.kind === 'list' ? 'item' : 'key'
      word = ''
    } else if (char === '}' || char === ']') {
      if (frame.keyed) path.pop()
      frames.pop()
      slot = 'value'
      word = ''
    } else if (char === ' ' && word === '') {
      // leading space before a word
    } else {
      word += char
    }
  }

  return { path, slot, inline: frames.length > 1, word }
}
