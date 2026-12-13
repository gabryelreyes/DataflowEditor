import {
  Handle,
  Position,
  useConnection,
  useUpdateNodeInternals,
  type NodeProps,
} from '@xyflow/react'
import { useEffect, type CSSProperties } from 'react'
import { FALLBACK_COLOR } from '../core/colors'
import { candidatesFor, inputKey, type Graph } from '../core/model'
import { useGraph } from '../graph-context'
import { handleType, inHandle, outHandle } from '../handles'

interface DragOrigin {
  node: string
  direction: 'source' | 'target'
  type: string | null
}

/** Classes for a port while a wire is being dragged from some other port. */
function dragClass(
  origin: DragOrigin | null,
  node: string,
  direction: 'source' | 'target',
  type: string,
): string {
  if (!origin) return ''
  if (origin.node === node && origin.direction === direction && origin.type === type) return ''
  const compatible =
    origin.node !== node && origin.direction !== direction && origin.type === type
  return compatible ? ' is-compatible' : ' is-incompatible'
}

const portStyle = (graph: Graph, type: string) =>
  ({ '--port-color': graph.types.get(type)?.color ?? FALLBACK_COLOR }) as CSSProperties

export function PortNode({ id, selected }: NodeProps) {
  const { graph, focusType } = useGraph()
  const def = graph.nodes.get(id)

  // A string, so nodes re-render when a drag starts or ends, not on every pointer move.
  const originKey = useConnection((c) =>
    c.inProgress ? `${c.fromHandle.type}\n${c.fromHandle.id ?? ''}\n${c.fromNode.id}` : null,
  )
  let origin: DragOrigin | null = null
  if (originKey) {
    const [direction, handleId, node = ''] = originKey.split('\n')
    origin = {
      node,
      direction: direction === 'target' ? 'target' : 'source',
      type: handleType(handleId),
    }
  }

  // React Flow only re-reads port positions when a node changes size, which a
  // renamed or reordered port does not always cause. Tell it explicitly.
  const updateNodeInternals = useUpdateNodeInternals()
  const portsKey = def ? JSON.stringify([def.requires, def.produces]) : ''
  useEffect(() => updateNodeInternals(id), [id, portsKey, updateNodeInternals])

  if (!def) return null

  const inputs = def.requires.map((type) => {
    const connected = graph.sources.has(inputKey(id, type))
    const candidates = connected ? 0 : candidatesFor(graph, id, type).length
    return { type, connected, candidates }
  })
  const openCount = inputs.filter((input) => !input.connected).length
  const dim = (type: string) => (focusType && focusType !== type ? ' is-dimmed' : '')

  return (
    <div className={`pnode${selected ? ' is-selected' : ''}`}>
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
            {inputs.map(({ type, connected, candidates }) => {
              const state = connected ? 'connected' : candidates > 0 ? 'open' : 'orphan'
              return (
                <li
                  key={type}
                  className={`port port--in port--${state}${dim(type)}${dragClass(origin, id, 'target', type)}`}
                  style={portStyle(graph, type)}
                >
                  <Handle type="target" position={Position.Left} id={inHandle(type)} />
                  <span className="port__label">{type}</span>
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
            {def.produces.map((type) => (
              <li
                key={type}
                className={`port port--out port--connected${dim(type)}${dragClass(origin, id, 'source', type)}`}
                style={portStyle(graph, type)}
              >
                <span className="port__label">{type}</span>
                <Handle type="source" position={Position.Right} id={outHandle(type)} />
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
