import { isMap, isSeq, LineCounter, parseDocument } from 'yaml'
import { autoColor, isHexColor } from './colors'
import { candidatesFor, emptyGraph, inputKey, type Graph } from './model'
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

interface PendingSource {
  node: string
  type: string
  from: string
  at: unknown
}

const SECTIONS = ['types', 'nodes', 'layout']
const MAX_SYNTAX_ERRORS = 3

/**
 * Reads a spec and checks it.
 *
 * Errors mark things that are wrong in the text. The only warning about the
 * graph itself is an input without a confirmed producer.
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
    else report('warning', 'Unknown section. Expected `types`, `nodes` or `layout`.', entry.keyNode)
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
  const pending: PendingSource[] = []
  /** Where each input is written, for diagnostics. */
  const inputAt = new Map<string, unknown>()
  /** Inputs whose written source is wrong; they already carry an error. */
  const rejected = new Set<string>()

  const readNames = (value: unknown, node: string, key: string): { name: string; at: unknown }[] => {
    if (isNullish(value)) return []
    if (!isSeq(value)) {
      report('error', `\`${key}\` must be a list of type names.`, value, { node })
      return []
    }
    const names: { name: string; at: unknown }[] = []
    for (const item of value.items) {
      const name = nameOf(item)
      if (name === null) report('error', 'A type name must be plain text.', item ?? value, { node })
      else if (names.some((n) => n.name === name)) report('warning', `\`${name}\` is listed twice.`, item, { node })
      else names.push({ name, at: item })
    }
    return names
  }

  const nodes = sections.get('nodes')
  if (isMap(nodes)) {
    for (const entry of entriesOf(nodes)) {
      const node = entry.name
      if (node === null) {
        report('error', 'A node name must be plain text.', entry.keyNode)
        continue
      }
      const def = { requires: [] as string[], produces: [] as string[] }
      graph.nodes.set(node, def)

      if (isNullish(entry.value)) continue
      if (!isMap(entry.value)) {
        report('error', 'A node is a mapping with `requires` and/or `produces`.', entry.value, { node })
        continue
      }

      for (const part of entriesOf(entry.value)) {
        if (part.name === 'produces') {
          def.produces = readNames(part.value, node, 'produces').map((n) => n.name)
        } else if (part.name === 'requires' && isMap(part.value)) {
          for (const input of entriesOf(part.value)) {
            const type = input.name
            if (type === null) {
              report('error', 'A type name must be plain text.', input.keyNode, { node })
              continue
            }
            def.requires.push(type)
            inputAt.set(inputKey(node, type), input.keyNode)
            if (isNullish(input.value)) continue
            const from = nameOf(input.value)
            if (from !== null) {
              pending.push({ node, type, from, at: input.value })
              continue
            }
            rejected.add(inputKey(node, type))
            report(
              'error',
              isSeq(input.value)
                ? `\`${type}\` lists several producers. An input takes exactly one.`
                : `The source of \`${type}\` must be a single node name.`,
              input.value,
              { node },
            )
          }
        } else if (part.name === 'requires') {
          for (const { name, at } of readNames(part.value, node, 'requires')) {
            def.requires.push(name)
            inputAt.set(inputKey(node, name), at)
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
    for (const type of [...def.requires, ...def.produces]) {
      if (!graph.types.has(type)) graph.types.set(type, { color: autoColor(type) })
    }
  }

  // --- written sources must name a node that produces the type ---------------
  for (const { node, type, from, at } of pending) {
    const producer = graph.nodes.get(from)
    let problem: string | null = null
    if (!producer) problem = `\`${from}\` is not a node.`
    else if (from === node) problem = `\`${node}\` cannot be its own source for \`${type}\`.`
    else if (!producer.produces.includes(type)) problem = `\`${from}\` does not produce \`${type}\`.`

    if (problem === null) {
      graph.sources.set(inputKey(node, type), from)
    } else {
      rejected.add(inputKey(node, type))
      report('error', problem, at, { node, detail: candidateDetail(graph, node, type) })
    }
  }

  // --- the one graph warning: an input nobody feeds --------------------------
  for (const [node, def] of graph.nodes) {
    for (const type of def.requires) {
      const key = inputKey(node, type)
      if (graph.sources.has(key) || rejected.has(key)) continue
      report('warning', `\`${node}\` has no source for \`${type}\`.`, inputAt.get(key), {
        node,
        detail: candidateDetail(graph, node, type),
      })
    }
  }

  // --- layout: written by the editor ----------------------------------------
  const layout = sections.get('layout')
  if (isMap(layout)) {
    for (const entry of entriesOf(layout)) {
      const position = readPosition(entry.value)
      if (entry.name === null || position === null) {
        report('warning', 'Expected a position such as `{ x: 0, y: 40 }`.', entry.value ?? entry.keyNode)
      } else if (graph.nodes.has(entry.name)) {
        graph.positions.set(entry.name, position)
      }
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
    : `Candidates: ${candidates.join(', ')}`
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
