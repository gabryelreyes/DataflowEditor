import type { RenderedSvg } from './svg'

/** Twice the canvas size, so the picture stays sharp on high-density screens. */
const SCALE = 2
// Browsers refuse canvases beyond roughly these sizes; large diagrams get a smaller scale.
const MAX_SIDE = 8192
const MAX_AREA = 32_000_000

/** Rasterises an SVG in the browser. The fonts are those of this machine, as on the canvas. */
export async function svgToPng({ svg, width, height }: RenderedSvg): Promise<Blob> {
  const scale = Math.min(
    SCALE,
    MAX_SIDE / width,
    MAX_SIDE / height,
    Math.sqrt(MAX_AREA / (width * height)),
  )
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(width * scale))
  canvas.height = Math.max(1, Math.round(height * scale))
  const context = canvas.getContext('2d')
  if (!context) throw new Error('this browser cannot draw images.')

  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
  } finally {
    URL.revokeObjectURL(url)
  }

  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('this browser could not encode the PNG.'))),
      'image/png',
    )
  })
}
