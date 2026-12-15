import { useRef, useState } from 'react'

/**
 * A name that becomes a text field on double-click. Enter, or leaving the
 * field, renames; Esc leaves the name as it was.
 */
export function EditableName({
  className,
  value,
  onRename,
}: {
  className: string
  value: string
  /** Called with a name that is not empty and differs from `value`. Left out when the name cannot be changed. */
  onRename?: (name: string) => void
}) {
  const [draft, setDraft] = useState<string | null>(null)
  // Removing the field can make it report that it lost the focus; the name is settled only once.
  const settled = useRef(false)

  if (draft === null || !onRename) {
    return (
      <span
        className={className}
        title={onRename ? 'Double-click to rename' : undefined}
        onDoubleClick={
          onRename &&
          (() => {
            settled.current = false
            setDraft(value)
          })
        }
      >
        {value}
      </span>
    )
  }

  const settle = (keep: boolean) => {
    if (settled.current) return
    settled.current = true
    const name = draft.trim()
    setDraft(null)
    if (keep && name !== '' && name !== value) onRename(name)
  }
  return (
    <input
      className={`${className} rename nodrag nopan`}
      aria-label={`New name for ${value}`}
      autoFocus
      spellCheck={false}
      size={Math.max(draft.length, 1)}
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onFocus={(event) => event.target.select()}
      onBlur={() => settle(true)}
      onKeyDown={(event) => {
        // Keys typed into the name are not for the canvas.
        event.stopPropagation()
        if (event.key === 'Enter') settle(true)
        else if (event.key === 'Escape') settle(false)
      }}
    />
  )
}
