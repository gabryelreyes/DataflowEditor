import { Fragment } from 'react'

/** Renders `code` spans for the parts of a text written between backticks. */
export function Rich({ text }: { text: string }) {
  return text
    .split('`')
    .map((part, index) =>
      index % 2 === 1 ? <code key={index}>{part}</code> : <Fragment key={index}>{part}</Fragment>,
    )
}
