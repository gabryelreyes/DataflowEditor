import { useState } from 'react'
import { HELP_TOPICS } from '../syntax-help'
import { Rich } from './Rich'

/** One example line, with the comment part dimmed. */
function ExampleLine({ line }: { line: string }) {
  const hash = line.search(/(^|\s)#/)
  if (hash === -1) return <>{line}</>
  const start = line[hash] === '#' ? hash : hash + 1
  return (
    <>
      {line.slice(0, start)}
      <span className="help__comment">{line.slice(start)}</span>
    </>
  )
}

/** Syntax reference: one topic at a time, picked from a row of tabs, so nothing needs scrolling. */
export function SyntaxHelp() {
  const [active, setActive] = useState(0)
  const topic = HELP_TOPICS[active] ?? HELP_TOPICS[0]
  if (!topic) return null

  return (
    <div className="help">
      <div className="help__tabs" role="tablist" aria-label="Syntax topics">
        {HELP_TOPICS.map((item, index) => (
          <button
            key={item.tab}
            type="button"
            role="tab"
            aria-selected={index === active}
            className={`help__tab${index === active ? ' is-active' : ''}`}
            onClick={() => setActive(index)}
          >
            {item.tab}
          </button>
        ))}
      </div>

      <div role="tabpanel" className="help__topic">
        {topic.example && (
          <pre className="help__example">
            {topic.example.split('\n').map((line, index) => (
              <div key={index}>
                <ExampleLine line={line} />
              </div>
            ))}
          </pre>
        )}
        {topic.notes.map((note) => (
          <p key={note} className="help__note">
            <Rich text={note} />
          </p>
        ))}
        {topic.keys && (
          <dl className="help__keys">
            {topic.keys.map(([combo, action]) => (
              <div key={combo}>
                <dt>
                  <kbd>{combo}</kbd>
                </dt>
                <dd>{action}</dd>
              </div>
            ))}
          </dl>
        )}
      </div>
    </div>
  )
}
