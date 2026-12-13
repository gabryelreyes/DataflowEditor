/** Class of a canvas node that has no position yet. It stays invisible until the layout has placed it. */
export const UNPLACED = 'is-unplaced'

// Port ids as React Flow sees them: one handle per type, per direction.
export const inHandle = (type: string) => `in:${type}`
export const outHandle = (type: string) => `out:${type}`
export const handleType = (handleId: string | null | undefined) =>
  handleId ? handleId.slice(handleId.indexOf(':') + 1) : null
