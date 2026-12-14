import {
  BaseEdge,
  EdgeLabelRenderer,
  getBezierPath,
  useConnection,
  type ConnectionLineComponentProps,
  type Edge,
  type EdgeProps,
} from '@xyflow/react'
import { useState } from 'react'
import { FALLBACK_COLOR } from '../core/colors'
import { findPort, refText, type Wire } from '../core/model'
import { useGraph } from '../graph-context'
import { handlePort } from '../handles'

export type WireEdgeData = { wire: Wire; color: string }
export type WireEdgeType = Edge<WireEdgeData, 'wire'>

export function WireEdge(props: EdgeProps<WireEdgeType>) {
  const { id, data, selected, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition } =
    props
  const { disconnect } = useGraph()
  const [hovered, setHovered] = useState(false)
  const dragging = useConnection((c) => c.inProgress)
  const [path, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
  })
  if (!data) return null

  const { wire, color } = data
  // Sits just above the middle of the wire, so the wire itself stays visible.
  const labelStyle = {
    transform: `translate(-50%, -100%) translate(${labelX}px, ${labelY - 10}px)`,
  }

  return (
    <>
      <g onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)}>
        <BaseEdge id={id} path={path} interactionWidth={18} style={{ stroke: color }} />
      </g>

      <EdgeLabelRenderer>
        {wire.kind === 'suggestion' && hovered && !dragging && (
          <div className="wire-label wire-label--hint" style={labelStyle}>
            Click to use <b>{refText(wire.from)}</b> as source of <b>{refText(wire.to)}</b>
          </div>
        )}
        {wire.kind === 'confirmed' && selected && (
          <button
            type="button"
            className="wire-label wire-label--action nodrag nopan"
            style={labelStyle}
            onClick={() => disconnect(wire.to)}
          >
            ✕ Disconnect
          </button>
        )}
      </EdgeLabelRenderer>
    </>
  )
}

/** The wire that follows the pointer while dragging, in the colour of its type. */
export function DragWire({
  fromX,
  fromY,
  toX,
  toY,
  fromPosition,
  toPosition,
  fromNode,
  fromHandle,
  connectionStatus,
}: ConnectionLineComponentProps) {
  const { graph } = useGraph()
  const [path] = getBezierPath({
    sourceX: fromX,
    sourceY: fromY,
    sourcePosition: fromPosition,
    targetX: toX,
    targetY: toY,
    targetPosition: toPosition,
  })
  const port = handlePort(fromHandle.id)
  const side = fromHandle.type === 'target' ? 'requires' : 'produces'
  const type = port === null ? undefined : findPort(graph, { node: fromNode.id, port }, side)?.type
  return (
    <path
      className={`drag-wire${connectionStatus === 'invalid' ? ' is-invalid' : ''}`}
      d={path}
      fill="none"
      stroke={(type !== undefined && graph.types.get(type)?.color) || FALLBACK_COLOR}
    />
  )
}
