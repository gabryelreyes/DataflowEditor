/** Class of a canvas node that has no position yet. It stays invisible until the layout has placed it. */
export const UNPLACED = 'is-unplaced'

// Port ids as React Flow sees them: one handle per port, named after it, per direction.
export const inHandle = (port: string) => `in:${port}`
export const outHandle = (port: string) => `out:${port}`
/** The port name a handle id stands for. */
export const handlePort = (handleId: string | null | undefined) =>
  handleId ? handleId.slice(handleId.indexOf(':') + 1) : null
