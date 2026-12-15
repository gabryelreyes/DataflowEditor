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
    produces: { frame: image }
  detector:
    requires: { frame: image }
    produces: { found: objects }`,
    notes: [
      'A node lists the ports it produces and the ports it requires, each as `name: type`.',
      'A node may have only one of the two, or neither.',
    ],
  },
  {
    tab: 'Ports',
    example: `nodes:
  camera:
    produces: { left: image, right: image }
  fusion:
    requires: { pose_gps: pose, pose_odom: pose }
    produces: { pose: }`,
    notes: [
      'A node can have several ports of one type. The type decides what a port can be wired to; the name only tells the ports apart.',
      'A name is unique among the inputs of its node, and among its outputs.',
      'Leave the type out, as in `pose:`, for a port named after its type.',
    ],
  },
  {
    tab: 'Wiring',
    example: `nodes:
  camera: { produces: { image: image } }
  settings: { produces: { config: config } }
  detector: { requires: { config: config, image: image } }
wires:
  detector.image: camera.image # input: output`,
    notes: [
      'A wire is written `input: output`, each side as `node.port`. It joins two ports of the same type, whatever their names.',
      'An input takes exactly one output. An output can feed any number of inputs.',
      'An input without a wire is open: the canvas suggests every output of its type.',
    ],
  },
  {
    tab: 'Groups',
    example: `nodes:
  camera: { produces: { frame: image } }
  detector: { requires: { frame: image } }
groups:
  vision: [camera, detector]`,
    notes: [
      'A group is a frame around nodes that moves as one. It changes nothing about the nodes or the wires.',
      'A node is in one group at most. A group cannot have the name of a node.',
      'In `layout`, a group has a position on the canvas and its nodes have positions inside the group.',
    ],
  },
  {
    tab: 'One-line',
    example: `nodes:
  camera: { produces: { frame: image } }
  detector: { requires: { frame: image }, produces: { found: objects } }`,
    notes: ['Any node can be written on one line with `{ }`.'],
  },
  {
    tab: 'Colours',
    example: `types:
  image: { color: "#4fc3f7" }
  objects: { color: "#ffb74d" }
nodes:
  camera: { produces: { frame: image } }`,
    notes: [
      'Optional. Types that are not listed get an automatic colour.',
      'Colours are hex values in quotes.',
    ],
  },
  {
    tab: 'Layout',
    example: `nodes:
  camera: { produces: { frame: image } }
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
  "front camera": { produces: { image: image } } # text after a hash is a comment
  detector: { requires: { image: image } }
wires:
  detector.image: "front camera.image"`,
    notes: [
      'Put names with spaces or special characters in quotes. A reference is quoted as a whole.',
      'A reference is split at its first dot, so a node name cannot contain one. Port and type names can.',
    ],
  },
  {
    tab: 'Keys',
    notes: [
      'Suggestions appear while you type: section and key names, known types for ports, under `wires` the open inputs and the outputs that fit each of them, and in a group the nodes that are in none.',
    ],
    keys: [
      ['Tab', 'Indent the line or selection; pick a suggestion'],
      ['Shift+Tab', 'Outdent'],
      ['Esc, then Tab', 'Move the focus out of the editor'],
      ['Ctrl+Space', 'Show suggestions'],
      ['Shift+Alt+F', 'Format the spec: tidy the spacing, sort the ports of each node'],
      ['Ctrl+S', 'Save to a file'],
      ['Ctrl+Z', 'Undo, also on the canvas and including changes made there'],
      ['Ctrl+Shift+Z', 'Redo'],
      ['Ctrl+F', 'Find and replace'],
    ],
  },
]
