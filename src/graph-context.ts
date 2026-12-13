import { createContext, useContext } from 'react'
import type { Graph, WireRef } from './core/model'

export interface GraphContextValue {
  graph: Graph
  /** Type highlighted from the legend; everything else is dimmed. */
  focusType: string | null
  setFocusType: (type: string | null) => void
  /** Makes `wire.from` the producer of the input, replacing any previous one. */
  connect: (wire: WireRef) => void
  disconnect: (wire: WireRef) => void
}

export const GraphContext = createContext<GraphContextValue | null>(null)

export function useGraph(): GraphContextValue {
  const value = useContext(GraphContext)
  if (!value) throw new Error('useGraph must be used inside GraphContext')
  return value
}
