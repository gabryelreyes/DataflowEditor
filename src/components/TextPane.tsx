import { useState, type Ref } from 'react'
import type { Diagnostic } from '../core/parse'
import { useGraph } from '../graph-context'
import { CodeEditor, type CodeEditorHandle } from './CodeEditor'
import { Rich } from './Rich'
import { SyntaxHelp } from './SyntaxHelp'

interface TextPaneProps {
  text: string
  onChange: (text: string) => void
  onFormat: () => void
  diagnostics: Diagnostic[]
  onOpenDiagnostic: (diagnostic: Diagnostic) => void
  editorRef: Ref<CodeEditorHandle>
}

type Tab = 'problems' | 'syntax'

export function TextPane({
  text,
  onChange,
  onFormat,
  diagnostics,
  onOpenDiagnostic,
  editorRef,
}: TextPaneProps) {
  const { graph } = useGraph()
  const [tab, setTab] = useState<Tab>('problems')
  const errors = diagnostics.filter((d) => d.severity === 'error')
  const warnings = diagnostics.filter((d) => d.severity === 'warning')

  return (
    <section className="text-pane">
      <header className="pane-header">
        <span className="pane-header__title">Spec</span>
        <button
          type="button"
          className="btn btn--small pane-header__action"
          title="Tidy indentation and spacing (Shift+Alt+F)"
          onClick={onFormat}
        >
          Format
        </button>
      </header>

      <CodeEditor
        ref={editorRef}
        value={text}
        onChange={onChange}
        onFormat={onFormat}
        diagnostics={diagnostics}
        graph={graph}
      />

      <div className={`problems problems--${tab}`}>
        <header className="pane-header tabs" role="tablist">
          <button
            type="button"
            role="tab"
            id="tab-problems"
            aria-selected={tab === 'problems'}
            aria-controls="panel-problems"
            className={`tab${tab === 'problems' ? ' is-active' : ''}`}
            onClick={() => setTab('problems')}
          >
            Problems
            {errors.length > 0 && <span className="count count--error">{errors.length}</span>}
            {warnings.length > 0 && <span className="count count--warn">{warnings.length}</span>}
            {diagnostics.length === 0 && <span className="count">0</span>}
          </button>
          <button
            type="button"
            role="tab"
            id="tab-syntax"
            aria-selected={tab === 'syntax'}
            aria-controls="panel-syntax"
            className={`tab${tab === 'syntax' ? ' is-active' : ''}`}
            onClick={() => setTab('syntax')}
          >
            Syntax
          </button>
        </header>

        {tab === 'syntax' ? (
          <div role="tabpanel" id="panel-syntax" aria-labelledby="tab-syntax">
            <SyntaxHelp />
          </div>
        ) : (
          <div role="tabpanel" id="panel-problems" aria-labelledby="tab-problems">
            {diagnostics.length === 0 ? (
              <p className="problems__empty">Every input has a source.</p>
            ) : (
              <ul className="problems__list">
                {[...errors, ...warnings].map((diagnostic, index) => (
                  <li key={index}>
                    <button type="button" className="problem" onClick={() => onOpenDiagnostic(diagnostic)}>
                      <span className={`problem__icon problem__icon--${diagnostic.severity}`} aria-hidden>
                        {diagnostic.severity === 'error' ? '●' : '▲'}
                      </span>
                      <span className="problem__text">
                        <Rich text={diagnostic.message} />
                        {diagnostic.detail && <span className="problem__detail">{diagnostic.detail}</span>}
                      </span>
                      {diagnostic.line !== undefined && (
                        <span className="problem__line">line {diagnostic.line}</span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </section>
  )
}
