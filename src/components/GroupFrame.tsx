import type { NodeProps } from '@xyflow/react'
import { frameGroup } from '../frames'
import { useGraph } from '../graph-context'
import { EditableName } from './EditableName'

/**
 * The frame around the nodes of a group. The canvas works out where it is and
 * how large; only its title takes the pointer, so that the nodes and wires
 * inside can be reached through it.
 */
export function GroupFrame({ id, data, selected }: NodeProps) {
  const { readOnly, ungroup, renameGroup } = useGraph()
  const group = frameGroup(id) ?? ''
  const size = { width: Number(data.width), height: Number(data.height) }

  return (
    <div className={`gframe${selected ? ' is-selected' : ''}`} style={size}>
      {selected && !readOnly && (
        <button
          type="button"
          className="gframe__action wire-label wire-label--action nodrag nopan"
          title="Dissolve the group; its nodes stay"
          onClick={() => ungroup(group)}
        >
          ✕ Ungroup
        </button>
      )}
      <header className="gframe__title" title="Drag to move the group">
        <EditableName
          className="gframe__name"
          value={group}
          onRename={readOnly ? undefined : (name) => renameGroup(group, name)}
        />
      </header>
    </div>
  )
}
