import { useReactFlow } from '@xyflow/react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Canvas } from './components/Canvas'
import type { CodeEditorHandle } from './components/CodeEditor'
import { SplitPane } from './components/SplitPane'
import { TextPane } from './components/TextPane'
import {
  clearLayout,
  clearSource,
  deleteSelection,
  renameNode as renameNodeIn,
  renamePort as renamePortIn,
  setSource,
  writeLayout,
  type PortSide,
  type Selection,
} from './core/edit'
import { formatSpec } from './core/format'
import {
  groupNodes as groupNodesIn,
  joinGroup as joinGroupIn,
  leaveGroup as leaveGroupIn,
  renameGroup as renameGroupIn,
  ungroup as ungroupIn,
} from './core/group-edit'
import { findPort, type PortRef, type WireRef, type XY } from './core/model'
import type { Diagnostic } from './core/parse'
import { exportImage, type ImageFormat } from './export/export'
import { GraphContext, type GraphContextValue } from './graph-context'
import { useDocument } from './useDocument'

/** True for anything the user types text into, which then has an undo of its own. */
const isTextField = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || target.matches('input, textarea, select'))

export function App() {
  const flow = useReactFlow()
  const {
    state,
    dirty,
    notice,
    showNotice,
    dismissNotice,
    setText,
    edit,
    newDocument,
    openSample,
    open,
    save,
  } = useDocument()
  const [focusType, setFocusType] = useState<string | null>(null)
  const [showText, setShowText] = useState(true)
  const [showLegend, setShowLegend] = useState(true)
  // Kept here, so the panel stays minimized when another document is opened.
  const [panelMinimized, setPanelMinimized] = useState(false)
  const editor = useRef<CodeEditorHandle>(null)

  const connect = useCallback(
    (wire: Pick<WireRef, 'from' | 'to'>) => edit((text) => setSource(text, wire)),
    [edit],
  )
  const disconnect = useCallback((input: PortRef) => edit((text) => clearSource(text, input)), [edit])
  const remove = useCallback(
    (selection: Selection) => edit((text) => deleteSelection(text, selection)),
    [edit],
  )
  const renameNode = useCallback(
    (from: string, to: string) => {
      if (to.includes('.')) showNotice('A node name cannot contain a dot.')
      else if (state.graph.nodes.has(to)) showNotice(`There is already a node named "${to}".`)
      else if (state.graph.groups.has(to)) showNotice(`"${to}" is the name of a group.`)
      else edit((text) => renameNodeIn(text, from, to))
    },
    [edit, showNotice, state.graph],
  )
  const renamePort = useCallback(
    (port: PortRef, side: PortSide, to: string) => {
      if (findPort(state.graph, { node: port.node, port: to }, side)) {
        showNotice(`"${port.node}" already has an ${side === 'requires' ? 'input' : 'output'} named "${to}".`)
      } else edit((text) => renamePortIn(text, port, side, to))
    },
    [edit, showNotice, state.graph],
  )
  const groupNodes = useCallback((nodes: string[]) => edit((text) => groupNodesIn(text, nodes)), [edit])
  const leaveGroup = useCallback((nodes: string[]) => edit((text) => leaveGroupIn(text, nodes)), [edit])
  const joinGroup = useCallback(
    (group: string, nodes: string[], positions: Map<string, XY>) =>
      edit((text) => joinGroupIn(text, group, nodes, positions)),
    [edit],
  )
  const ungroup = useCallback((group: string) => edit((text) => ungroupIn(text, group)), [edit])
  const renameGroup = useCallback(
    (from: string, to: string) => {
      if (state.graph.groups.has(to)) showNotice(`There is already a group named "${to}".`)
      else if (state.graph.nodes.has(to)) showNotice(`"${to}" is the name of a node.`)
      else edit((text) => renameGroupIn(text, from, to))
    },
    [edit, showNotice, state.graph],
  )
  const savePositions = useCallback(
    (positions: Map<string, XY>) => edit((text) => writeLayout(text, positions)),
    [edit],
  )
  const discardLayout = useCallback(() => edit(clearLayout), [edit])
  const format = useCallback(
    () => edit(formatSpec, 'The spec has syntax errors. Fix them, then format again.'),
    [edit],
  )

  const graph = useMemo<GraphContextValue>(
    () => ({
      graph: state.graph,
      focusType,
      setFocusType,
      connect,
      disconnect,
      remove,
      readOnly: !state.valid,
      renameNode,
      renamePort,
      groupNodes,
      leaveGroup,
      joinGroup,
      ungroup,
      renameGroup,
    }),
    [
      state.graph,
      state.valid,
      focusType,
      connect,
      disconnect,
      remove,
      renameNode,
      renamePort,
      groupNodes,
      leaveGroup,
      joinGroup,
      ungroup,
      renameGroup,
    ],
  )

  const openDiagnostic = useCallback(
    (diagnostic: Diagnostic) => {
      if (diagnostic.range) editor.current?.reveal(diagnostic.range[0], diagnostic.range[1])
      const id = diagnostic.node
      if (id === undefined || !flow.getNode(id)) return
      flow.setNodes((nodes) => nodes.map((node) => ({ ...node, selected: node.id === id })))
      void flow.fitView({ nodes: [{ id }], duration: 350, maxZoom: 1.15, padding: '25%' })
    },
    [flow],
  )

  const exportAs = useCallback(
    (format: ImageFormat) => {
      const canvas = document.querySelector<HTMLElement>('.react-flow.canvas')
      if (!canvas) return
      exportImage(format, canvas, flow, state.graph, state.fileName).catch((error: unknown) =>
        showNotice(`Could not export the image: ${error instanceof Error ? error.message : String(error)}`),
      )
    },
    [flow, state.graph, state.fileName, showNotice],
  )
  const nothingToExport = state.graph.nodes.size === 0

  useEffect(() => {
    document.title = `${dirty ? '● ' : ''}${state.fileName} · Dataflow Editor`
  }, [dirty, state.fileName])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!event.ctrlKey && !event.metaKey) return
      const key = event.key.toLowerCase()
      if (key === 's') {
        event.preventDefault()
        void save()
      } else if ((key === 'z' || key === 'y') && !isTextField(event.target)) {
        // The history is the text editor's. It answers these keys itself while
        // it has the focus; anywhere else, such as on the canvas, they are passed on.
        event.preventDefault()
        if (key === 'y' || event.shiftKey) editor.current?.redo()
        else editor.current?.undo()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [save])

  return (
    <GraphContext.Provider value={graph}>
      <div className="app">
        <header className="toolbar">
          <div className="toolbar__brand">
            <svg viewBox="0 0 32 32" width="20" height="20" aria-hidden>
              <path
                d="M8 9 C17 9 15 23 24 23"
                fill="none"
                stroke="#4fc3f7"
                strokeWidth="2.6"
                strokeLinecap="round"
              />
              <circle cx="8" cy="9" r="4" fill="#ffb74d" />
              <circle cx="24" cy="23" r="4" fill="#ba68c8" />
            </svg>
            <span>Dataflow Editor</span>
          </div>
          <span
            className="toolbar__file"
            title={dirty ? 'Changes not saved to a file yet (they are kept in this browser)' : undefined}
          >
            {state.fileName}
            {dirty && <span className="toolbar__dirty" aria-label="unsaved changes" />}
          </span>

          <div className="toolbar__actions">
            <button type="button" className="btn btn--ghost" onClick={newDocument}>
              New
            </button>
            <button type="button" className="btn btn--ghost" onClick={() => void open()}>
              Open…
            </button>
            <button
              type="button"
              className="btn btn--ghost"
              onClick={openSample}
              title="Open the built-in sample diagram"
            >
              Sample
            </button>
            <button type="button" className="btn btn--ghost" onClick={() => void save()} title="Ctrl+S">
              Save
            </button>
            <span className="toolbar__sep" />
            <button
              type="button"
              className="btn btn--ghost"
              disabled={nothingToExport}
              title="Download the diagram as a vector image"
              onClick={() => exportAs('svg')}
            >
              Export SVG
            </button>
            <button
              type="button"
              className="btn btn--ghost"
              disabled={nothingToExport}
              title="Download the diagram as a PNG image"
              onClick={() => exportAs('png')}
            >
              Export PNG
            </button>
            <span className="toolbar__sep" />
            <button
              type="button"
              className={`btn btn--ghost${showLegend ? ' is-on' : ''}`}
              aria-pressed={showLegend}
              title="Show or hide the list of types on the canvas"
              onClick={() => setShowLegend((visible) => !visible)}
            >
              Legend
            </button>
            <button
              type="button"
              className={`btn btn--ghost${showText ? ' is-on' : ''}`}
              aria-pressed={showText}
              onClick={() => setShowText((visible) => !visible)}
            >
              Text panel
            </button>
          </div>
        </header>

        {notice !== null && (
          <div className="notice" role="alert">
            <span>{notice}</span>
            <button type="button" className="btn btn--ghost" onClick={dismissNotice}>
              Dismiss
            </button>
          </div>
        )}

        <SplitPane
          showLeft={showText}
          left={
            <TextPane
              key={state.revision}
              editorRef={editor}
              text={state.text}
              onChange={setText}
              onFormat={format}
              diagnostics={state.diagnostics}
              onOpenDiagnostic={openDiagnostic}
              panelMinimized={panelMinimized}
              onMinimizePanel={setPanelMinimized}
            />
          }
          right={
            <Canvas
              key={state.revision}
              readOnly={!state.valid}
              showLegend={showLegend}
              onSavePositions={savePositions}
              onClearLayout={discardLayout}
            />
          }
        />
      </div>
    </GraphContext.Provider>
  )
}
