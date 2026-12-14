import { useCallback, useEffect, useRef, useState } from 'react'
import { emptyGraph, type Graph } from './core/model'
import { parseSpec, type Diagnostic } from './core/parse'
import { openFile, saveFile } from './files'
import { SAMPLE_NAME, SAMPLE_YAML, STARTER_NAME, STARTER_YAML } from './sample'

const STORAGE_KEY = 'dataflow-editor.document.v1'

export interface DocumentState {
  text: string
  fileName: string
  /** Text as last opened or saved to a file; differs from `text` while there are unsaved edits. */
  savedText: string
  /** The graph of the last version of the text that could be read. */
  graph: Graph
  /** False while `text` has errors that keep it from being read; `graph` is then out of date. */
  valid: boolean
  diagnostics: Diagnostic[]
  /** Goes up when a different document is loaded, as opposed to edited. */
  revision: number
}

function load(text: string, fileName: string, savedText: string, revision: number): DocumentState {
  const parsed = parseSpec(text)
  return {
    text,
    fileName,
    savedText,
    graph: parsed.graph ?? emptyGraph(),
    valid: parsed.graph !== null,
    diagnostics: parsed.diagnostics,
    revision,
  }
}

function withText(state: DocumentState, text: string): DocumentState {
  if (text === state.text) return state
  const parsed = parseSpec(text)
  return {
    ...state,
    text,
    graph: parsed.graph ?? state.graph,
    valid: parsed.graph !== null,
    diagnostics: parsed.diagnostics,
  }
}

function restore(): DocumentState {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null')
    if (stored && typeof stored === 'object') {
      const { text, fileName, savedText } = stored as Record<string, unknown>
      if (typeof text === 'string' && typeof fileName === 'string' && typeof savedText === 'string') {
        return load(text, fileName, savedText, 0)
      }
    }
  } catch {
    // Unreadable or blocked storage: start from the sample.
  }
  return load(SAMPLE_YAML, SAMPLE_NAME, SAMPLE_YAML, 0)
}

const confirmDiscard = (state: DocumentState) =>
  state.text === state.savedText ||
  window.confirm('Discard the changes that have not been saved to a file?')

const CANNOT_WRITE = 'That change could not be written to the spec. Fix the errors in the text first.'

const describe = (error: unknown) => (error instanceof Error ? error.message : String(error))

/**
 * The open document: its text, what the text means, and where it is stored.
 * Kept in the browser between visits; files are read and written on request.
 */
export function useDocument() {
  const [state, setState] = useState(restore)
  const [notice, setNotice] = useState<string | null>(null)
  // Always the newest state, so several edits in one event build on each other.
  const latest = useRef(state)
  const fileHandle = useRef<FileSystemFileHandle | null>(null)

  const commit = useCallback((next: DocumentState) => {
    latest.current = next
    setState(next)
  }, [])

  useEffect(() => {
    try {
      const { text, fileName, savedText } = state
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ text, fileName, savedText }))
    } catch {
      // Storage full or blocked: the document still lives in memory.
    }
  }, [state])

  const setText = useCallback((text: string) => commit(withText(latest.current, text)), [commit])

  /**
   * Applies a change computed from the text, such as an edit made on the canvas.
   * `change` returns null when it cannot be done; `failure` is then shown.
   */
  const edit = useCallback(
    (change: (text: string) => string | null, failure = CANNOT_WRITE) => {
      const next = change(latest.current.text)
      if (next === null) setNotice(failure)
      else commit(withText(latest.current, next))
    },
    [commit],
  )

  /** Replaces the document with a built-in one, after asking about unsaved changes. */
  const openBuiltIn = useCallback(
    (text: string, fileName: string) => {
      if (!confirmDiscard(latest.current)) return
      fileHandle.current = null
      commit(load(text, fileName, text, latest.current.revision + 1))
    },
    [commit],
  )
  const newDocument = useCallback(() => openBuiltIn(STARTER_YAML, STARTER_NAME), [openBuiltIn])
  const openSample = useCallback(() => openBuiltIn(SAMPLE_YAML, SAMPLE_NAME), [openBuiltIn])

  const open = useCallback(async () => {
    if (!confirmDiscard(latest.current)) return
    try {
      const file = await openFile()
      if (!file) return
      fileHandle.current = file.handle
      commit(load(file.text, file.name, file.text, latest.current.revision + 1))
    } catch (error) {
      setNotice(`Could not open the file: ${describe(error)}`)
    }
  }, [commit])

  const save = useCallback(async () => {
    const { text, fileName } = latest.current
    try {
      const saved = await saveFile(fileName, text, fileHandle.current)
      if (!saved) return
      fileHandle.current = saved.handle
      commit({ ...latest.current, fileName: saved.name, savedText: text })
    } catch (error) {
      setNotice(`Could not save the file: ${describe(error)}`)
    }
  }, [commit])

  return {
    state,
    dirty: state.text !== state.savedText,
    notice,
    showNotice: setNotice,
    dismissNotice: useCallback(() => setNotice(null), []),
    setText,
    edit,
    newDocument,
    openSample,
    open,
    save,
  }
}
