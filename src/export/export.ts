import type { ReactFlowInstance } from '@xyflow/react'
import type { Graph } from '../core/model'
import { downloadFile } from '../files'
import { captureScene } from './capture'
import { svgToPng } from './png'
import { renderSvg } from './svg'

export type ImageFormat = 'svg' | 'png'

/** `robot.yaml` becomes `robot.svg`. */
export const imageName = (fileName: string, format: ImageFormat) =>
  `${fileName.replace(/\.ya?ml$/i, '') || 'diagram'}.${format}`

/** Downloads the diagram as the canvas shows it: all nodes and wires, whatever the zoom. */
export async function exportImage(
  format: ImageFormat,
  canvas: HTMLElement,
  flow: ReactFlowInstance,
  graph: Graph,
  fileName: string,
): Promise<void> {
  const scene = captureScene(canvas, flow, graph, imageName(fileName, format).slice(0, -4))
  if (scene.nodes.length === 0) throw new Error('the canvas is empty.')

  const rendered = renderSvg(scene)
  const content =
    format === 'svg'
      ? new Blob([rendered.svg], { type: 'image/svg+xml' })
      : await svgToPng(rendered)
  downloadFile(imageName(fileName, format), content)
}
