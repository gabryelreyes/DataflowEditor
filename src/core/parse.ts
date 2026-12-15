import { isMap, isSeq, LineCounter, parseDocument } from 'yaml'
import { autoColor, isHexColor } from './colors'
import {
  candidatesFor,
  emptyGraph,
  findPort,
  inputKey,
  parseRef,
  refText,
  type Graph,
  type GraphNode,
  type Port,
} from './model'
import { entriesOf, isNullish, nameOf, rangeOf, type Range } from './yaml-util'

export interface Diagnostic {
  severity: 'error' | 'warning'
  message: string
  /** Second line with supporting detail, such as the candidates for an open input. */
  detail?: string
  /** Offsets into the spec text. */
  range?: Range
  /** 1-based line of `range`. */
  line?: number
  /** Node the diagnostic belongs to, when there is one. */
  node?: string
}

export interface ParseResult {
  /** Null when the text cannot be read as a spec at all (syntax error, wrong top-level shape). */
  graph: Graph | null
  diagnostics: Diagnostic[]
}

const SECTIONS = ['types', 'nodes', 'wires', 'groups', 'layout']
const MAX_SYNTAX_ERRORS = 3

/**
 * Reads a spec and checks it.
 *
 * Errors mark things that are wrong in the text. The only warning about the
 * graph itself is an input without a wire.
 */
export function parseSpec(text: string): ParseResult {
  const lineCounter = new LineCounter()
  const doc = parseDocument(text, { prettyErrors: false, lineCounter })
  const diagnostics: Diagnostic[] = []

  const report = (
    severity: Diagnostic['severity'],
    message: string,
    at: unknown,
    extra: { detail?: string; node?: string } = {},
  ) => {
    const range = isRange(at) ? at : rangeOf(at)
    diagnostics.push({
      severity,
      message,
      ...extra,
      ...(range ? { range, line: lineCounter.linePos(range[0]).line } : {}),
    })
  }
  const finish = (graph: Graph | null): ParseResult => ({
    graph,
    diagnostics: diagnostics.sort((a, b) => (a.range?.[0] ?? 0) - (b.range?.[0] ?? 0)),
  })

  // One mistake often makes the YAML parser trip over every line after it, so
  // only the first few syntax errors are worth showing.
  for (const error of doc.errors.slice(0, MAX_SYNTAX_ERRORS)) {
    report('error', error.message, [error.pos[0], error.pos[1]])
  }
  if (doc.errors.length > 0) return finish(null)

  const graph = emptyGraph()
  const root = doc.contents
  if (root === null) return finish(graph)
  if (!isMap(root)) {
    report('error', 'A spec is a mapping with a `nodes` section.', root)
    return finish(null)
  }

  const sections = new Map<string, unknown>()
  for (const entry of entriesOf(root)) {
    if (entry.name !== null && SECTIONS.includes(entry.name)) sections.set(entry.name, entry.value)
    else report('warning', 'Unknown section. Expected `types`, `nodes`, `wires`, `groups` or `layout`.', entry.keyNode)
  }

  // --- types: optional, only needed to pick a colour -------------------------
  const types = sections.get('types')
  if (isMap(types)) {
    for (const entry of entriesOf(types)) {
      if (entry.name === null) {
        report('error', 'A type name must be plain text.', entry.keyNode)
        continue
      }
      let color = autoColor(entry.name)
      if (isMap(entry.value)) {
        for (const option of entriesOf(entry.value)) {
          if (option.name !== 'color') {
            report('warning', 'Unknown key. A type only takes `color`.', option.keyNode)
          } else if (isHexColor(nameOf(option.value))) {
            color = nameOf(option.value) as string
          } else {
            report('warning', 'A colour must be a hex value such as "#4fc3f7".', option.value ?? option.keyNode)
          }
        }
      } else if (!isNullish(entry.value)) {
        report('error', 'Expected `{ color: "#rrggbb" }` or nothing.', entry.value)
      }
      graph.types.set(entry.name, { color })
    }
  } else if (!isNullish(types)) {
    report('error', '`types` must be a mapping of type names.', types)
  }

  // --- nodes ----------------------------------------------------------------
  /** Where each input is written, for diagnostics. */
  const inputAt = new Map<string, unknown>()

  /** Ports from a mapping `name: type`. A port without a type is named after its type. */
  const readPorts = (value: unknown, node: string, key: string): { port: Port; at: unknown }[] => {
    const ports: { port: Port; at: unknown }[] = []
    if (isNullish(value)) return ports
    if (!isMap(value)) {
      report('error', `\`${key}\` must be a mapping of \`name: type\`.`, value, { node })
      return ports
    }
    for (const entry of entriesOf(value)) {
      if (entry.name === null) {
        report('error', 'A port name must be plain text.', entry.keyNode, { node })
        continue
      }
      const type = isNullish(entry.value) ? entry.name : nameOf(entry.value)
      if (type === null) report('error', 'A port is written `name: type`.', entry.value, { node })
      else ports.push({ port: { name: entry.name, type }, at: entry.keyNode })
    }
    return ports
  }

  const nodes = sections.get('nodes')
  if (isMap(nodes)) {
    for (const entry of entriesOf(nodes)) {
      const node = entry.name
      if (node === null) {
        report('error', 'A node name must be plain text.', entry.keyNode)
        continue
      }
      // A reference is `node.port`, split at the first dot.
      if (node.includes('.')) {
        report('error', 'A node name must not contain `.`.', entry.keyNode)
        continue
      }
      const def: GraphNode = { requires: [], produces: [] }
      graph.nodes.set(node, def)

      if (isNullish(entry.value)) continue
      if (!isMap(entry.value)) {
        report('error', 'A node is a mapping with `requires` and/or `produces`.', entry.value, { node })
        continue
      }

      for (const part of entriesOf(entry.value)) {
        if (part.name === 'produces') {
          def.produces = readPorts(part.value, node, 'produces').map(({ port }) => port)
        } else if (part.name === 'requires') {
          for (const { port, at } of readPorts(part.value, node, 'requires')) {
            def.requires.push(port)
            inputAt.set(inputKey(node, port.name), at)
          }
        } else {
          report('warning', 'Unknown key. A node takes `requires` and `produces`.', part.keyNode, { node })
        }
      }
    }
  } else if (!isNullish(nodes)) {
    report('error', '`nodes` must be a mapping of node names.', nodes)
  }

  // Types that are used but not declared still get a colour.
  for (const def of graph.nodes.values()) {
    for (const { type } of [...def.requires, ...def.produces]) {
      if (!graph.types.has(type)) graph.types.set(type, { color: autoColor(type) })
    }
  }

  // --- wires: `input: output`, both written `node.port` ----------------------
  /** Inputs whose written wire is wrong; they already carry an error. */
  const rejected = new Set<string>()

  const wires = sections.get('wires')
  if (isMap(wires)) {
    for (const entry of entriesOf(wires)) {
      const to = entry.name === null ? null : parseRef(entry.name)
      const input = to ? findPort(graph, to, 'requires') : undefined
      if (!to || !input) {
        report(
          'error',
          entry.name === null ? 'An input is written `node.port`.' : `\`${entry.name}\` is not an input.`,
          entry.keyNode,
          to && graph.nodes.has(to.node) ? { node: to.node } : {},
        )
        continue
      }
      // `input:` with nothing after it is a wire still being written.
      if (isNullish(entry.value)) continue

      const key = inputKey(to.node, to.port)
      const written = nameOf(entry.value)
      const from = written === null ? null : parseRef(written)
      const output = from ? findPort(graph, from, 'produces') : undefined
      let problem: string | null = null
      if (written === null) problem = `The source of \`${refText(to)}\` must be a single \`node.port\`.`
      else if (!from || !output) problem = `\`${written}\` is not an output.`
      else if (from.node === to.node) problem = `\`${to.node}\` cannot feed itself.`
      else if (output.type !== input.type) {
        problem = `\`${written}\` is \`${output.type}\`, but \`${refText(to)}\` takes \`${input.type}\`.`
      }

      if (problem === null && from) {
        graph.sources.set(key, from)
      } else if (problem !== null) {
        rejected.add(key)
        report('error', problem, entry.value, {
          node: to.node,
          detail: candidateDetail(graph, to.node, input.type),
        })
      }
    }
  } else if (!isNullish(wires)) {
    report('error', '`wires` must be a mapping of `input: output`.', wires)
  }

  // --- the one graph warning: an input nobody feeds --------------------------
  for (const [node, def] of graph.nodes) {
    for (const input of def.requires) {
      const key = inputKey(node, input.name)
      if (graph.sources.has(key) || rejected.has(key)) continue
      report('warning', `\`${node}\` has no source for \`${input.name}\`.`, inputAt.get(key), {
        node,
        detail: candidateDetail(graph, node, input.type),
      })
    }
  }

  // --- groups: frames around nodes ---------------------------------------------
  // What is wrong is reported and left out, so that one bad line does not take
  // the other groups, or the canvas, with it.
  /** The group each node is in so far. */
  const grouped = new Map<string, string>()

  const groups = sections.get('groups')
  if (isMap(groups)) {
    for (const entry of entriesOf(groups)) {
      const group = entry.name
      if (group === null) {
        report('error', 'A group name must be plain text.', entry.keyNode)
        continue
      }
      // Groups and nodes share the keys of `layout`.
      if (graph.nodes.has(group)) {
        report('error', `\`${group}\` is also a node. A group needs a name of its own.`, entry.keyNode, { node: group })
        continue
      }
      if (!isNullish(entry.value) && !isSeq(entry.value)) {
        report('error', 'A group is a list of node names, such as `[a, b]`.', entry.value)
        continue
      }
      const members: string[] = []
      graph.groups.set(group, members)
      for (const item of isSeq(entry.value) ? entry.value.items : []) {
        const node = nameOf(item)
        const taken = node === null ? undefined : grouped.get(node)
        if (node === null || !graph.nodes.has(node)) {
          report('error', node === null ? 'A group lists node names.' : `\`${node}\` is not a node.`, item)
        } else if (taken !== undefined) {
          report('error', `\`${node}\` is already in group \`${taken}\`.`, item, { node })
        } else {
          members.push(node)
          grouped.set(node, group)
        }
      }
    }
  } else if (!isNullish(groups)) {
    report('error', '`groups` must be a mapping of group names.', groups)
  }

  // --- layout: written by the editor ----------------------------------------
  // A group's position is where it is on the canvas; the position of a node in
  // a group is its offset from there.
  const layout = sections.get('layout')
  if (isMap(layout)) {
    const groupAt = new Map<string, { x: number; y: number }>()
    const written = new Map<string, { x: number; y: number }>()
    for (const entry of entriesOf(layout)) {
      const position = readPosition(entry.value)
      if (entry.name === null || position === null) {
        report('warning', 'Expected a position such as `{ x: 0, y: 40 }`.', entry.value ?? entry.keyNode)
      } else if (graph.groups.has(entry.name)) {
        groupAt.set(entry.name, position)
      } else if (graph.nodes.has(entry.name)) {
        written.set(entry.name, position)
      }
    }
    for (const [node, position] of written) {
      const origin = groupAt.get(grouped.get(node) ?? '') ?? { x: 0, y: 0 }
      graph.positions.set(node, { x: origin.x + position.x, y: origin.y + position.y })
    }
  } else if (!isNullish(layout)) {
    report('warning', '`layout` must be a mapping of node positions.', layout)
  }

  return finish(graph)
}

function candidateDetail(graph: Graph, node: string, type: string): string {
  const candidates = candidatesFor(graph, node, type)
  return candidates.length === 0
    ? 'No node produces this type.'
    : `Candidates: ${candidates.map(refText).join(', ')}`
}

function readPosition(value: unknown): { x: number; y: number } | null {
  if (!isMap(value)) return null
  const x = value.get('x')
  const y = value.get('y')
  return typeof x === 'number' && typeof y === 'number' && Number.isFinite(x) && Number.isFinite(y)
    ? { x, y }
    : null
}

const isRange = (value: unknown): value is Range =>
  Array.isArray(value) && value.length === 2 && typeof value[0] === 'number'
