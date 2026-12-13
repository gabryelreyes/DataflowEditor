const PALETTE = [
  '#4fc3f7',
  '#ffb74d',
  '#ba68c8',
  '#81c784',
  '#f06292',
  '#fff176',
  '#4db6ac',
  '#e57373',
  '#9fa8da',
  '#bcaaa4',
  '#aed581',
  '#f48fb1',
]

export const FALLBACK_COLOR = '#9aa3b2'

const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i
export const isHexColor = (value: unknown): value is string =>
  typeof value === 'string' && HEX_COLOR.test(value)

/** Colour for a type without a declared one. Depends only on the name, so it never shifts. */
export function autoColor(name: string): string {
  let hash = 0
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) >>> 0
  return PALETTE[hash % PALETTE.length] ?? FALLBACK_COLOR
}
