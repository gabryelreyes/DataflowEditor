// Draws a diagram as a standalone SVG: plain shapes and text with presentation
// attributes only. No stylesheet, script or foreignObject, so it renders the
// same in a browser, in an <img> on a Markdown page and in a vector editor.
//
// The colours and metrics below mirror the node and wire styles in app.css.

export interface XY {
  x: number
  y: number
}

export interface Box extends XY {
  width: number
  height: number
}

/** A piece of text and the box it occupies on the canvas. */
export interface SceneText extends Box {
  text: string
}

export interface ScenePort {
  side: 'in' | 'out'
  /** `open`: not wired yet, has candidates. `orphan`: nothing produces the type. */
  state: 'connected' | 'open' | 'orphan'
  color: string
  /** Centre of the port dot. */
  dot: XY
  label: SceneText
  /** The type, shown next to the name when the two differ. */
  type?: SceneText
  /** The note next to an input that is not wired, such as "2 options". */
  tag?: SceneText
}

export interface SceneNode {
  box: Box
  /** Where the title bar ends. */
  titleBottom: number
  name: SceneText
  /** Number of inputs without a source. */
  badge?: SceneText
  ports: ScenePort[]
}

export interface SceneWire {
  /** Output port it leaves from, on the right of a node. */
  from: XY
  /** Input port it arrives at, on the left of a node. */
  to: XY
  color: string
  kind: 'confirmed' | 'suggestion'
}

/** The frame of a group, behind its nodes. */
export interface SceneFrame {
  box: Box
  /** Where the title bar ends. */
  titleBottom: number
  name: SceneText
}

/** Everything in the picture, in canvas coordinates. */
export interface Scene {
  title: string
  nodes: SceneNode[]
  wires: SceneWire[]
  frames: SceneFrame[]
}

export interface RenderedSvg {
  svg: string
  width: number
  height: number
}

const PADDING = 24
const BACKGROUND = '#171a20'
const NODE_FILL = '#252a34'
const NODE_HEAD = '#303746'
const NODE_BORDER = '#3b4252'
const NODE_RADIUS = 7
const FRAME_RADIUS = 11
const FRAME_LINE = '#2b303b'
const TEXT = '#d9dde5'
const LABEL = '#c3c9d6'
const MUTED = '#8f97a8'
const WARN = '#f2b544'
const DANGER = '#ff7272'
const DOT_RADIUS = 5.5
const DOT_BORDER = '#15171c'
const TAG_PADDING_X = 5
const FONT_UI = "system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', sans-serif"
const FONT_MONO =
  "ui-monospace, 'JetBrains Mono', 'Cascadia Code', 'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace"

export function renderSvg(scene: Scene): RenderedSvg {
  const view = viewOf(scene)
  const suggestions = scene.wires.filter((wire) => wire.kind === 'suggestion')
  const confirmed = scene.wires.filter((wire) => wire.kind === 'confirmed')

  // Same stacking as the canvas: frames at the back, suggestions under the nodes, confirmed wires over them.
  const frames =
    scene.frames.length === 0
      ? []
      : [`<g font-family="${FONT_MONO}" font-size="12">`, ...scene.frames.map(drawFrame), `</g>`]
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${view.width}" height="${view.height}" ` +
      `viewBox="${view.x} ${view.y} ${view.width} ${view.height}" role="img">`,
    `<title>${escapeXml(scene.title)}</title>`,
    `<rect x="${view.x}" y="${view.y}" width="${view.width}" height="${view.height}" fill="${BACKGROUND}"/>`,
    ...frames,
    `<g fill="none" stroke-width="2" stroke-linecap="round">`,
    ...suggestions.map(drawWire),
    `</g>`,
    `<g font-family="${FONT_MONO}" font-size="12">`,
    ...scene.nodes.map(drawNode),
    `</g>`,
    `<g fill="none" stroke-width="2" stroke-linecap="round">`,
    ...confirmed.map(drawWire),
    `</g>`,
    `</svg>`,
  ].join('\n')

  return { svg, width: view.width, height: view.height }
}

// --- drawing ----------------------------------------------------------------

function drawWire(wire: SceneWire): string {
  const dashed = wire.kind === 'suggestion' ? ' stroke-dasharray="5 7" stroke-opacity="0.5"' : ''
  const [p0, p1, p2, p3] = bezier(wire)
  const d = `M${n(p0.x)},${n(p0.y)} C${n(p1.x)},${n(p1.y)} ${n(p2.x)},${n(p2.y)} ${n(p3.x)},${n(p3.y)}`
  return `<path d="${d}" stroke="${escapeXml(wire.color)}"${dashed}/>`
}

/** A frame as on the canvas: a faint panel with a title bar, through which the background shows. */
function drawFrame(frame: SceneFrame): string {
  const { x, y, width, height } = frame.box
  const right = x + width
  const r = FRAME_RADIUS - 1
  const bottom = frame.titleBottom
  return [
    `<g>`,
    `<rect x="${n(x + 0.5)}" y="${n(y + 0.5)}" width="${n(width - 1)}" height="${n(height - 1)}" ` +
      `rx="${FRAME_RADIUS - 0.5}" fill="#fff" fill-opacity="0.028" stroke="${NODE_BORDER}"/>`,
    `<path d="M${n(x + 1)},${n(bottom)} V${n(y + 1 + r)} a${r},${r} 0 0 1 ${r},${-r} ` +
      `H${n(right - 1 - r)} a${r},${r} 0 0 1 ${r},${r} V${n(bottom)} Z" fill="#fff" fill-opacity="0.045"/>`,
    `<path d="M${n(x + 1)},${n(bottom - 0.5)} H${n(right - 1)}" stroke="${FRAME_LINE}"/>`,
    drawText(frame.name, 'start', `font-weight="600" fill="${MUTED}"`),
    `</g>`,
  ].join('\n')
}

function drawNode(node: SceneNode): string {
  const { x, y, width, height } = node.box
  const right = x + width
  const hasPorts = node.ports.length > 0
  const parts: string[] = []

  parts.push(
    `<rect x="${n(x + 0.5)}" y="${n(y + 0.5)}" width="${n(width - 1)}" height="${n(height - 1)}" ` +
      `rx="${NODE_RADIUS - 0.5}" fill="${hasPorts ? NODE_FILL : NODE_HEAD}" stroke="${NODE_BORDER}"/>`,
  )
  if (hasPorts) {
    // Title bar: rounded at the top to follow the border, square where it meets the ports.
    const r = NODE_RADIUS - 1
    const bottom = node.titleBottom
    parts.push(
      `<path d="M${n(x + 1)},${n(bottom)} V${n(y + 1 + r)} a${r},${r} 0 0 1 ${r},${-r} ` +
        `H${n(right - 1 - r)} a${r},${r} 0 0 1 ${r},${r} V${n(bottom)} Z" fill="${NODE_HEAD}"/>`,
      `<path d="M${n(x + 1)},${n(bottom - 0.5)} H${n(right - 1)}" stroke="#000" stroke-opacity="0.28"/>`,
    )
  }

  parts.push(drawText(node.name, 'start', `font-weight="600" fill="${TEXT}"`))
  if (node.badge) {
    const badge = node.badge
    parts.push(
      `<rect x="${n(badge.x)}" y="${n(badge.y)}" width="${n(badge.width)}" height="${n(badge.height)}" ` +
        `rx="${n(badge.height / 2)}" fill="${WARN}"/>`,
      drawText(
        badge,
        'middle',
        `font-family="${FONT_UI}" font-size="10" font-weight="700" fill="#201700"`,
        false,
      ),
    )
  }
  for (const port of node.ports) parts.push(drawPort(port))

  return `<g>\n${parts.join('\n')}\n</g>`
}

function drawPort(port: ScenePort): string {
  const anchor = port.side === 'in' ? 'start' : 'end'
  const parts = [drawText(port.label, anchor, `fill="${LABEL}"`)]
  if (port.type) parts.push(drawText(port.type, anchor, `fill="${MUTED}"`))

  if (port.tag) {
    const tag = port.tag
    const color = port.state === 'orphan' ? DANGER : WARN
    parts.push(
      `<rect x="${n(tag.x)}" y="${n(tag.y)}" width="${n(tag.width)}" height="${n(tag.height)}" ` +
        `rx="3" fill="${color}" fill-opacity="0.14"/>`,
      drawText(
        {
          ...tag,
          x: tag.x + TAG_PADDING_X,
          width: tag.width - 2 * TAG_PADDING_X,
          text: tag.text.toUpperCase(),
        },
        'middle',
        `font-family="${FONT_UI}" font-size="9.5" font-weight="600" fill="${color}"`,
      ),
    )
  }

  // A wired port is a filled dot; one that still needs a source is a ring.
  const color = escapeXml(port.color)
  const [fill, stroke] = port.state === 'connected' ? [color, DOT_BORDER] : [NODE_FILL, color]
  parts.push(
    `<circle cx="${n(port.dot.x)}" cy="${n(port.dot.y)}" r="${DOT_RADIUS - 1}" ` +
      `fill="${fill}" stroke="${stroke}" stroke-width="2"/>`,
  )
  return parts.join('\n')
}

/**
 * Text centred vertically in its box. `fit` pins the text to the width it had
 * on the canvas, so a viewer with other fonts cannot make it spill out of its node.
 */
function drawText(
  text: SceneText,
  anchor: 'start' | 'middle' | 'end',
  attributes: string,
  fit = true,
): string {
  const x = anchor === 'start' ? text.x : anchor === 'end' ? text.x + text.width : text.x + text.width / 2
  const length =
    fit && text.width >= 1 && text.text.length > 1
      ? ` textLength="${n(text.width)}" lengthAdjust="spacingAndGlyphs"`
      : ''
  const align = anchor === 'start' ? '' : ` text-anchor="${anchor}"`
  return (
    `<text x="${n(x)}" y="${n(text.y + text.height / 2)}" dy="0.35em"${align}${length} ${attributes}>` +
    `${escapeXml(text.text)}</text>`
  )
}

// --- geometry ---------------------------------------------------------------

/** The curve React Flow draws from an output on the right to an input on the left. */
function bezier({ from, to }: SceneWire): [XY, XY, XY, XY] {
  const distance = to.x - from.x
  const offset = distance >= 0 ? 0.5 * distance : 0.25 * 25 * Math.sqrt(-distance)
  return [from, { x: from.x + offset, y: from.y }, { x: to.x - offset, y: to.y }, to]
}

function pointOn([p0, p1, p2, p3]: [XY, XY, XY, XY], t: number): XY {
  const u = 1 - t
  const a = u * u * u
  const b = 3 * u * u * t
  const c = 3 * u * t * t
  const d = t * t * t
  return {
    x: a * p0.x + b * p1.x + c * p2.x + d * p3.x,
    y: a * p0.y + b * p1.y + c * p2.y + d * p3.y,
  }
}

/** The area to show: everything drawn plus a margin, on whole pixels. */
function viewOf(scene: Scene): Box {
  let left = Infinity
  let top = Infinity
  let right = -Infinity
  let bottom = -Infinity
  const include = (x: number, y: number, margin = 0) => {
    left = Math.min(left, x - margin)
    top = Math.min(top, y - margin)
    right = Math.max(right, x + margin)
    bottom = Math.max(bottom, y + margin)
  }

  for (const frame of scene.frames) {
    include(frame.box.x, frame.box.y)
    include(frame.box.x + frame.box.width, frame.box.y + frame.box.height)
  }
  for (const node of scene.nodes) {
    include(node.box.x, node.box.y)
    include(node.box.x + node.box.width, node.box.y + node.box.height)
    for (const port of node.ports) include(port.dot.x, port.dot.y, DOT_RADIUS)
  }
  // A wire that runs backwards swings out past the nodes it joins.
  const STEPS = 24
  for (const wire of scene.wires) {
    const curve = bezier(wire)
    for (let step = 0; step <= STEPS; step++) {
      const point = pointOn(curve, step / STEPS)
      include(point.x, point.y, 1)
    }
  }
  if (left > right) return { x: 0, y: 0, width: 2 * PADDING, height: 2 * PADDING }

  const x = Math.floor(left - PADDING)
  const y = Math.floor(top - PADDING)
  return {
    x,
    y,
    width: Math.ceil(right + PADDING) - x,
    height: Math.ceil(bottom + PADDING) - y,
  }
}

// --- output -----------------------------------------------------------------

/** At most two decimals, without trailing zeros. */
const n = (value: number) => String(Math.round(value * 100) / 100)

const XML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
}

/** Safe for XML text and double-quoted attributes. Drops characters XML cannot carry. */
export function escapeXml(text: string): string {
  return text
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, '')
    .replace(/[&<>"]/g, (char) => XML_ESCAPES[char] ?? char)
}
