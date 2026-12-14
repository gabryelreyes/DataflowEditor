import { createContext, useContext } from 'react'
import type { Selection } from './core/edit'
import type { Graph, PortRef, WireRef } from './core/model'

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
}

export const GraphContext = createContext<GraphContextValue | null>(null)

export function useGraph(): GraphContextValue {
  const value = useContext(GraphContext)
  if (!value) throw new Error('useGraph must be used inside GraphContext')
  return value
}
