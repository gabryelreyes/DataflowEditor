import {
  Handle,
  Position,
  useConnection,
  useUpdateNodeInternals,
  type NodeProps,
} from '@xyflow/react'
import { useContext, useEffect, type CSSProperties } from 'react'
import { FALLBACK_COLOR } from '../core/colors'
import { candidatesFor, findPort, inputKey, type Graph, type Port } from '../core/model'
import { HighlightContext, useGraph } from '../graph-context'
import { handlePort, inHandle, outHandle } from '../handles'

/** The port a wire is being dragged from. */
interface DragOrigin {
  node: string
  direction: 'source' | 'target'
  port: string | null
  type: string | null
}

/** Classes for a port while a wire is being dragged from some other port. */
function dragClass(
  origin: DragOrigin | null,
  node: string,
  direction: 'source' | 'target',
  port: Port,
): string {
  if (!origin) return ''
  if (origin.node === node && origin.direction === direction && origin.port === port.name) return ''
  const compatible =
    origin.node !== node && origin.direction !== direction && origin.type === port.type
  return compatible ? ' is-compatible' : ' is-incompatible'
}

const portStyle = (graph: Graph, type: string) =>
  ({ '--port-color': graph.types.get(type)?.color ?? FALLBACK_COLOR }) as CSSProperties

/** The name of a port, and its type next to it when the two differ. */
function PortLabel({ port }: { port: Port }) {
  const name = <span className="port__label">{port.name}</span>
  return port.name === port.type ? name : (
    <>
      {name}
      <span className="port__type">{port.type}</span>
    </>
  )
}

export function PortNode({ id, selected }: NodeProps) {
  const { graph, focusType } = useGraph()
  const highlight = useContext(HighlightContext)
  const def = graph.nodes.get(id)

  // A string, so nodes re-render when a drag starts or ends, not on every pointer move.
  const originKey = useConnection((c) =>
    c.inProgress ? `${c.fromHandle.type}\n${c.fromHandle.id ?? ''}\n${c.fromNode.id}` : null,
  )
  let origin: DragOrigin | null = null
  if (originKey) {
    const [kind, handleId, node = ''] = originKey.split('\n')
    const direction = kind === 'target' ? 'target' : 'source'
    const port = handlePort(handleId)
    const side = direction === 'target' ? 'requires' : 'produces'
    const type = port === null ? null : (findPort(graph, { node, port }, side)?.type ?? null)
    origin = { node, direction, port, type }
  }

  // React Flow only re-reads port positions when a node changes size, which a
  // renamed or reordered port does not always cause. Tell it explicitly.
  const updateNodeInternals = useUpdateNodeInternals()
  const portsKey = def ? JSON.stringify([def.requires, def.produces]) : ''
  useEffect(() => updateNodeInternals(id), [id, portsKey, updateNodeInternals])

  if (!def) return null

  const inputs = def.requires.map((port) => {
    const connected = graph.sources.has(inputKey(id, port.name))
    const candidates = connected ? 0 : candidatesFor(graph, id, port.type).length
    return { port, connected, candidates }
  })
  const openCount = inputs.filter((input) => !input.connected).length
  const dim = (type: string) => (focusType && focusType !== type ? ' is-dimmed' : '')

  // While nodes are selected: nodes they have no wire to fade, and on the nodes
  // they do have one to, the ports at the end of those wires stand out.
  const faded = highlight !== null && !highlight.nodes.has(id)
  const related = highlight !== null && !faded && !selected
  const link = (ports: ReadonlySet<string> | undefined, port: Port) => {
    if (!ports || faded) return ''
    if (ports.has(inputKey(id, port.name))) return ' is-linked'
    return related ? ' is-unlinked' : ''
  }

  return (
    <div
      className={`pnode${selected ? ' is-selected' : ''}${faded ? ' is-faded' : ''}${related ? ' is-related' : ''}`}
    >
      <header className="pnode__title">
        <span className="pnode__name">{id}</span>
        {openCount > 0 && (
          <span
            className="pnode__badge"
            title={`${openCount} input${openCount > 1 ? 's' : ''} without a source`}
          >
            {openCount}
          </span>
        )}
      </header>

      {inputs.length + def.produces.length > 0 && (
        <div className="pnode__ports">
          <ul className="pnode__col pnode__col--in">
            {inputs.map(({ port, connected, candidates }) => {
              const state = connected ? 'connected' : candidates > 0 ? 'open' : 'orphan'
              return (
                <li
                  key={port.name}
                  className={`port port--in port--${state}${dim(port.type)}${link(highlight?.inputs, port)}${dragClass(origin, id, 'target', port)}`}
                  style={portStyle(graph, port.type)}
                >
                  <Handle type="target" position={Position.Left} id={inHandle(port.name)} />
                  <PortLabel port={port} />
                  {state === 'open' && (
                    <span className="port__tag port__tag--open">
                      {candidates === 1 ? 'confirm' : `${candidates} options`}
                    </span>
                  )}
                  {state === 'orphan' && (
                    <span className="port__tag port__tag--orphan">no producer</span>
                  )}
                </li>
              )
            })}
          </ul>

          <ul className="pnode__col pnode__col--out">
            {def.produces.map((port) => (
              <li
                key={port.name}
                className={`port port--out port--connected${dim(port.type)}${link(highlight?.outputs, port)}${dragClass(origin, id, 'source', port)}`}
                style={portStyle(graph, port.type)}
              >
                <PortLabel port={port} />
                <Handle type="source" position={Position.Right} id={outHandle(port.name)} />
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
