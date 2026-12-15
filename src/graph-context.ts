import { createContext, useContext } from 'react'
import type { PortSide, Selection } from './core/edit'
import type { Graph, Highlight, PortRef, WireRef, XY } from './core/model'

export interface GraphContextValue {
  graph: Graph
  /** Type highlighted from the legend; everything else is dimmed. */
  focusType: string | null
  setFocusType: (type: string | null) => void
  /** Wires the output `wire.from` to the input `wire.to`, replacing whatever fed it before. */
  connect: (wire: Pick<WireRef, 'from' | 'to'>) => void
  /** Removes the wire of the input. */
  disconnect: (input: PortRef) => void
  /** Deletes nodes and wires from the spec, as one change. */
  remove: (selection: Selection) => void
  /** The text has errors: the canvas shows the last valid version and takes no edits. */
  readOnly: boolean
  /** Renames a node in the spec, with its wires and its position. */
  renameNode: (from: string, to: string) => void
  /** Renames an input (`requires`) or output (`produces`) of a node in the spec, with its wires. */
  renamePort: (port: PortRef, side: PortSide, to: string) => void
  /** Puts the nodes in a new group in the spec. They stay where they are. */
  groupNodes: (nodes: string[]) => void
  /** Takes the nodes out of their groups in the spec. They stay where they are. */
  leaveGroup: (nodes: string[]) => void
  /** Adds the nodes to a group in the spec, and saves where every node is on the canvas. */
  joinGroup: (group: string, nodes: string[], positions: Map<string, XY>) => void
  /** Dissolves a group in the spec. Its nodes stay where they are. */
  ungroup: (group: string) => void
  /** Renames a group in the spec, with its position. */
  renameGroup: (from: string, to: string) => void
}

export const GraphContext = createContext<GraphContextValue | null>(null)

/** Set by the canvas while nodes are selected: what to show at full strength. Everything else is dimmed. */
export const HighlightContext = createContext<Highlight | null>(null)

export function useGraph(): GraphContextValue {
  const value = useContext(GraphContext)
  if (!value) throw new Error('useGraph must be used inside GraphContext')
  return value
}
