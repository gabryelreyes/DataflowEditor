/** Content of the "Syntax" tab. Every example is a complete, formatted spec; unit tests keep it that way. */
export interface HelpTopic {
  /** Short label for the topic's tab. */
  tab: string
  example?: string
  /** Text between backticks is shown as code. */
  notes: string[]
  /** Key combinations and what they do. */
  keys?: [combo: string, action: string][]
}

export const HELP_TOPICS: HelpTopic[] = [
  {
    tab: 'Nodes',
    example: `nodes:
  camera:
    produces: [image]
  detector:
    requires: [image]
    produces: [objects]`,
    notes: [
      'A node lists the types it produces and the types it requires. Each type becomes a port.',
      'A node may have only one of the two, or neither.',
    ],
  },
  {
    tab: 'Wiring',
    example: `nodes:
  camera: { produces: [image] }
  settings: { produces: [config] }
  detector:
    requires:
      image: camera # wired: type, then producer
      config: # open: suggested on the canvas`,
    notes: [
      'Name the producer after the type to wire an input. Leave it empty and the canvas suggests every node that produces the type.',
      'An input takes exactly one producer. An output can feed any number of inputs.',
      '`requires: [image, config]` is the short form for inputs that are all open.',
    ],
  },
  {
    tab: 'One-line',
    example: `nodes:
  camera: { produces: [image] }
  detector: { requires: { image: camera }, produces: [objects] }`,
    notes: ['Any node can be written on one line with `{ }`.'],
  },
  {
    tab: 'Colours',
    example: `types:
  image: { color: "#4fc3f7" }
  objects: { color: "#ffb74d" }
nodes:
  camera: { produces: [image] }`,
    notes: [
      'Optional. Types that are not listed get an automatic colour.',
      'Colours are hex values in quotes.',
    ],
  },
  {
    tab: 'Layout',
    example: `nodes:
  camera: { produces: [image] }
layout:
  camera: { x: 0, y: 40 }`,
    notes: [
      'Written by the editor when you drag a node. From then on only new nodes are placed automatically.',
      'Delete the section, or press Auto-layout, to have everything arranged automatically again.',
    ],
  },
  {
    tab: 'Names',
    example: `nodes:
  "front camera": { produces: [image] } # text after a hash is a comment
  detector:
    requires:
      image: "front camera"`,
    notes: ['Put names with spaces or special characters in quotes.'],
  },
  {
    tab: 'Keys',
    notes: [
      'Suggestions appear while you type: section and key names, known types, and after `type:` under `requires` the nodes that produce that type.',
    ],
    keys: [
      ['Tab', 'Indent the line or selection; pick a suggestion'],
      ['Shift+Tab', 'Outdent'],
      ['Esc, then Tab', 'Move the focus out of the editor'],
      ['Ctrl+Space', 'Show suggestions'],
      ['Shift+Alt+F', 'Format the spec'],
      ['Ctrl+S', 'Save to a file'],
      ['Ctrl+Z', 'Undo, including changes made on the canvas'],
      ['Ctrl+F', 'Find and replace'],
    ],
  },
]
