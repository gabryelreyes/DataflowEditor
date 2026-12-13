import { useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'

const MIN_LEFT = 260
const MIN_RIGHT = 360
const DEFAULT_LEFT = 430

interface SplitPaneProps {
  left: ReactNode
  right: ReactNode
  showLeft: boolean
}

/** Two panes with a draggable divider. Double-click the divider to reset it. */
export function SplitPane({ left, right, showLeft }: SplitPaneProps) {
  const container = useRef<HTMLDivElement>(null)
  const [leftWidth, setLeftWidth] = useState(DEFAULT_LEFT)
  const [dragging, setDragging] = useState(false)

  const clamp = (width: number) => {
    const total = container.current?.clientWidth ?? window.innerWidth
    return Math.round(Math.min(Math.max(width, MIN_LEFT), Math.max(MIN_LEFT, total - MIN_RIGHT)))
  }

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId)
    setDragging(true)
  }
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!dragging || !container.current) return
    setLeftWidth(clamp(event.clientX - container.current.getBoundingClientRect().left))
  }
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowLeft') setLeftWidth((w) => clamp(w - 24))
    if (event.key === 'ArrowRight') setLeftWidth((w) => clamp(w + 24))
  }

  return (
    <div className={`split${dragging ? ' is-dragging' : ''}`} ref={container}>
      {/* Hidden rather than unmounted, so the editor keeps its undo history. */}
      <div className="split__left" style={{ width: leftWidth, display: showLeft ? undefined : 'none' }}>
        {left}
      </div>
      {showLeft && (
        <div
          className="split__divider"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize text panel"
          tabIndex={0}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={() => setDragging(false)}
          onPointerCancel={() => setDragging(false)}
          onDoubleClick={() => setLeftWidth(DEFAULT_LEFT)}
          onKeyDown={onKeyDown}
        />
      )}
      <div className="split__right">{right}</div>
    </div>
  )
}
