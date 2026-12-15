import {
  acceptCompletion,
  autocompletion,
  insertCompletionText,
  pickedCompletion,
  snippet,
  startCompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
} from '@codemirror/autocomplete'
import { indentWithTab, redo, undo } from '@codemirror/commands'
import { yaml } from '@codemirror/lang-yaml'
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { lintGutter, setDiagnostics, type Diagnostic as EditorDiagnostic } from '@codemirror/lint'
import { Annotation, Transaction } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import { tags } from '@lezer/highlight'
import { basicSetup } from 'codemirror'
import { useEffect, useImperativeHandle, useRef, type Ref } from 'react'
import { completeAt, type Suggestion } from '../core/complete'
import type { Graph } from '../core/model'
import type { Diagnostic } from '../core/parse'

const theme = EditorView.theme(
  {
    '&': { height: '100%', fontSize: '13px', backgroundColor: 'transparent', color: 'var(--text)' },
    '&.cm-focused': { outline: 'none' },
    '.cm-scroller': { fontFamily: 'var(--font-mono)', lineHeight: '1.6' },
    '.cm-content': { padding: '10px 0', caretColor: 'var(--accent)' },
    '.cm-cursor': { borderLeftColor: 'var(--accent)' },
    '.cm-gutters': {
      backgroundColor: 'transparent',
      color: 'var(--text-faint)',
      border: 'none',
      paddingLeft: '2px',
    },
    '.cm-activeLine': { backgroundColor: 'rgba(255, 255, 255, 0.03)' },
    '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--text-muted)' },
    '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground':
      { backgroundColor: 'rgba(110, 168, 255, 0.22)' },
    '.cm-selectionMatch': { backgroundColor: 'rgba(110, 168, 255, 0.14)' },
    '.cm-matchingBracket': { backgroundColor: 'rgba(110, 168, 255, 0.25)', outline: 'none' },
    '.cm-foldPlaceholder': {
      backgroundColor: 'var(--surface-2)',
      border: 'none',
      color: 'var(--text-muted)',
    },
    '.cm-tooltip': {
      backgroundColor: '#11131a',
      border: '1px solid var(--border-strong)',
      borderRadius: '6px',
      color: 'var(--text)',
    },
    '.cm-tooltip-lint': { fontFamily: 'var(--font-ui)', fontSize: '12px' },
    '.cm-diagnostic': { padding: '5px 9px', whiteSpace: 'pre-wrap' },
    '.cm-diagnostic-error': { borderLeft: '3px solid var(--danger)' },
    '.cm-diagnostic-warning': { borderLeft: '3px solid var(--warn)' },
    '.cm-lint-marker': { width: '0.8em', height: '0.8em' },
    '.cm-tooltip-autocomplete > ul': { fontFamily: 'var(--font-mono)', fontSize: '12.5px' },
    '.cm-tooltip-autocomplete > ul > li': { padding: '2px 8px' },
    '.cm-tooltip-autocomplete > ul > li[aria-selected]': {
      backgroundColor: 'rgba(110, 168, 255, 0.24)',
      color: 'var(--text)',
    },
    '.cm-completionDetail': { color: 'var(--text-muted)', fontFamily: 'var(--font-ui)', fontStyle: 'normal' },
    '.cm-completionMatchedText': { textDecoration: 'none', color: 'var(--accent)' },
    '.cm-snippetField': { backgroundColor: 'rgba(110, 168, 255, 0.14)' },
  },
  { dark: true },
)

const highlight = HighlightStyle.define([
  { tag: tags.comment, color: '#6b7385', fontStyle: 'italic' },
  { tag: [tags.propertyName, tags.definition(tags.propertyName)], color: '#8fb8ff' },
  { tag: [tags.string, tags.special(tags.string)], color: '#c3e88d' },
  { tag: [tags.number, tags.bool, tags.null, tags.atom], color: '#f7a56c' },
  { tag: [tags.punctuation, tags.separator, tags.bracket], color: '#7d8698' },
  { tag: tags.keyword, color: '#c792ea' },
  { tag: tags.content, color: '#d7dbe3' },
])

/** Turns a suggestion from the spec logic into what CodeMirror inserts. */
function toCompletion(suggestion: Suggestion): Completion {
  const { label, detail, insert, chain } = suggestion
  if (insert.includes('${')) return { label, detail, apply: snippet(insert) }
  if (!chain) return { label, detail, apply: insert }
  return {
    label,
    detail,
    apply(view, completion, from, to) {
      view.dispatch({
        ...insertCompletionText(view.state, insert, from, to),
        annotations: pickedCompletion.of(completion),
      })
      startCompletion(view)
    },
  }
}

/** Marks a change that came from outside the editor, so it is not reported back as typing. */
const external = Annotation.define<boolean>()

export interface CodeEditorHandle {
  /** Selects a range of the text and scrolls it into view. */
  reveal: (from: number, to: number) => void
  /** Takes back the last change to the text, wherever it was made; the focus stays where it is. */
  undo: () => void
  redo: () => void
}

interface CodeEditorProps {
  value: string
  onChange: (value: string) => void
  onFormat: () => void
  diagnostics: Diagnostic[]
  /** The last valid graph: where auto-complete gets its node and type names. */
  graph: Graph
  ref?: Ref<CodeEditorHandle>
}

/** YAML editor. `value` may change from outside (canvas edits); only the changed part is replaced, so the cursor, scroll position and undo history survive. */
export function CodeEditor({ value, onChange, onFormat, diagnostics, graph, ref }: CodeEditorProps) {
  const host = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const graphRef = useRef(graph)
  useEffect(() => {
    graphRef.current = graph
  }, [graph])

  useEffect(() => {
    if (!host.current) return
    const complete = (context: CompletionContext): CompletionResult | null => {
      const found = completeAt(context.state.doc.toString(), context.pos, graphRef.current)
      if (!found) return null
      // Before a letter is typed, only speak up when asked or when it clearly helps.
      if (found.from === context.pos && !context.explicit && !found.eager) return null
      return { from: found.from, options: found.options.map(toCompletion), validFor: /^[\w.-]*$/ }
    }
    const view = new EditorView({
      parent: host.current,
      extensions: [
        keymap.of([
          {
            key: 'Shift-Alt-f',
            run: () => {
              onFormat()
              return true
            },
          },
          // Tab picks the highlighted suggestion while the list is open, and
          // otherwise indents; Shift+Tab outdents. Keyboard users can still
          // leave the editor: Escape, then Tab, moves the focus on.
          { key: 'Tab', run: acceptCompletion },
          indentWithTab,
        ]),
        basicSetup,
        yaml(),
        autocompletion({ override: [complete] }),
        lintGutter(),
        theme,
        syntaxHighlighting(highlight),
        EditorView.updateListener.of((update) => {
          if (!update.docChanged) return
          if (update.transactions.some((tr) => tr.annotation(external))) return
          onChange(update.state.doc.toString())
        }),
      ],
    })
    viewRef.current = view
    return () => {
      view.destroy()
      viewRef.current = null
    }
  }, [onChange, onFormat])

  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    const current = view.state.doc.toString()
    if (current === value) return

    // Replace only what differs between the two texts.
    let start = 0
    const shortest = Math.min(current.length, value.length)
    while (start < shortest && current[start] === value[start]) start++
    let endCurrent = current.length
    let endValue = value.length
    while (endCurrent > start && endValue > start && current[endCurrent - 1] === value[endValue - 1]) {
      endCurrent--
      endValue--
    }
    view.dispatch({
      changes: { from: start, to: endCurrent, insert: value.slice(start, endValue) },
      // Loading the document is not something to undo; edits from the canvas are.
      annotations: [external.of(true), Transaction.addToHistory.of(current !== '')],
    })
  }, [value])

  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    const length = view.state.doc.length
    const marks: EditorDiagnostic[] = []
    for (const diagnostic of diagnostics) {
      if (!diagnostic.range || length === 0) continue
      const from = Math.min(diagnostic.range[0], length - 1)
      const to = Math.min(Math.max(diagnostic.range[1], from + 1), length)
      const message = [diagnostic.message, diagnostic.detail].filter(Boolean).join('\n')
      marks.push({ from, to, severity: diagnostic.severity, message: message.replaceAll('`', '') })
    }
    view.dispatch(setDiagnostics(view.state, marks))
  }, [diagnostics, value])

  useImperativeHandle(
    ref,
    () => ({
      reveal(from, to) {
        const view = viewRef.current
        if (!view) return
        const length = view.state.doc.length
        const anchor = Math.min(from, length)
        view.dispatch({
          selection: { anchor, head: Math.min(to, length) },
          effects: EditorView.scrollIntoView(anchor, { y: 'center' }),
        })
        view.focus()
      },
      undo() {
        if (viewRef.current) undo(viewRef.current)
      },
      redo() {
        if (viewRef.current) redo(viewRef.current)
      },
    }),
    [],
  )

  return <div className="code-editor" ref={host} />
}
