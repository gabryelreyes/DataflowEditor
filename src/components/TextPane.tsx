import { Fragment, type Ref } from 'react'
import type { Diagnostic } from '../core/parse'
import { CodeEditor, type CodeEditorHandle } from './CodeEditor'

interface TextPaneProps {
  text: string
  onChange: (text: string) => void
  diagnostics: Diagnostic[]
  onOpenDiagnostic: (diagnostic: Diagnostic) => void
  editorRef: Ref<CodeEditorHandle>
}

/** Renders `code` spans for the parts of a message written between backticks. */
function Rich({ text }: { text: string }) {
  return text
    .split('`')
    .map((part, index) =>
      index % 2 === 1 ? <code key={index}>{part}</code> : <Fragment key={index}>{part}</Fragment>,
    )
}

export function TextPane({ text, onChange, diagnostics, onOpenDiagnostic, editorRef }: TextPaneProps) {
  const errors = diagnostics.filter((d) => d.severity === 'error')
  const warnings = diagnostics.filter((d) => d.severity === 'warning')

  return (
    <section className="text-pane">
      <header className="pane-header">
        <span className="pane-header__title">Spec</span>
        <span className="pane-header__note">YAML</span>
      </header>

      <CodeEditor ref={editorRef} value={text} onChange={onChange} diagnostics={diagnostics} />

      <div className="problems">
        <header className="pane-header">
          <span className="pane-header__title">Problems</span>
          {errors.length > 0 && <span className="count count--error">{errors.length}</span>}
          {warnings.length > 0 && <span className="count count--warn">{warnings.length}</span>}
          {diagnostics.length === 0 && <span className="count">0</span>}
        </header>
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
    </section>
  )
}
