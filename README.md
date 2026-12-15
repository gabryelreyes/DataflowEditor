# DataflowEditor

Web editor for dataflow diagrams between nodes. Each node declares the ports it
**produces** and **requires**; a port has a name and a type. The editor suggests
wires by matching types, and you confirm which output feeds each input. The
diagram is a YAML text; the canvas and the text edit the same document.

## Spec

```yaml
types:                       # optional: only needed to choose a colour
  pose: { color: "#ba68c8" }

nodes:
  camera:        { produces: { left: image, right: image } }   # name: type
  odometry:      { produces: { pose: pose } }
  gps_localizer: { produces: { pose: } }                       # no type: named after it

  fusion:
    requires: { left_img: image, pose_gps: pose, pose_odom: pose }
    produces: { pose: pose }

wires:                       # input: output, both `node.port`
  fusion.pose_odom: odometry.pose
  fusion.left_img: camera.left
                             # fusion.pose_gps is open: the canvas suggests
                             # every output of type `pose`

groups:                      # optional: frames around nodes
  sources: [camera, odometry]

layout:                      # written by the editor when you drag nodes
  sources: { x: 0, y: 0 }    # a group: where it is on the canvas
  camera: { x: 0, y: 0 }     # a node in a group: its place inside the group
  odometry: { x: 0, y: 90 }
  fusion: { x: 320, y: 40 }  # any other node: where it is on the canvas
```

Rules:

- A port is a name and a type. The type decides what it can be wired to and its
  colour; the name only tells ports apart, so a node can have several ports of
  one type. Inputs and outputs are both written `name: type`; a port without a
  type is named after its type.
- A wire joins an output and an input of the same type, whatever their names.
  An input takes exactly one output. An output can feed any number of inputs.
- A reference is `node.port`, split at the first dot: a node name cannot
  contain a dot, port and type names can.
- Nothing is wired automatically. Matching outputs appear as dashed suggestions
  until you confirm one.
- The only warning about the graph is an input without a wire. Errors are for
  text that is wrong: YAML syntax, a wire that names a port that does not exist
  or joins two types, two wires on one input.
- Types that are used but not listed under `types` get an automatic colour.
- A group is a frame around nodes that moves as one unit. It changes nothing
  about the nodes or the wires. A node is in one group at most, groups do not
  hold groups, and a group cannot have the name of a node.

## Using the editor

| To | Do |
|---|---|
| Confirm a suggestion | Click the dashed wire |
| Connect or re-route | Drag from one port to another of the same type; dropping on a connected input replaces its wire |
| Remove a wire | Select it, then `Del` or the "Disconnect" button |
| Remove every wire of a node | Select the node, then "Disconnect all" above it |
| Remove a node | Select it, then `Del`; its wires and its saved position go with it |
| Rename a node or a port | Double-click its name on the canvas, then `Enter`; `Esc` cancels. The name changes under `nodes:` and in every wire and position that uses it |
| Group nodes | Select them (`Ctrl`+click for more than one), then "Group", top right. The group is named `group1`; double-click its title to rename it |
| Move a group | Drag its title: its nodes move with it |
| Add a node to a group | Drop it on the group's frame |
| Take a node out of a group | Select it, then "Remove from group" |
| Dissolve a group | Click its title, then "Ungroup" above it or `Del`; its nodes stay |
| Jump to a problem | Click it in the Problems list |
| Make room for the text | `▾` at the right of the Problems header minimizes the panel, also while there are problems; the counts stay visible |
| Highlight one type | Hover it in the Types legend |
| Hide the Types legend | "Legend" in the toolbar |
| See the whole diagram | The fit button, bottom left. Nodes are kept out from under the legend |
| See what a node is wired to | Select it: its wires, the nodes they lead to and the ports they end at stand out, the rest is dimmed |
| Tidy the text | "Format" (`Shift+Alt+F`): uniform spacing, and the ports of each node in alphabetical order |
| Undo or redo any change | `Ctrl+Z` / `Ctrl+Shift+Z`, on the canvas or in the text editor |
| Look up the spec syntax | "Syntax" tab next to Problems |
| See a worked example | "Sample" in the toolbar opens the built-in robot diagram |
| Get a picture of the diagram | "Export SVG" or "Export PNG" in the toolbar |

Canvas changes are written into the text in place: comments and formatting are
kept. Wiring only adds, changes or removes a line under `wires:` and never
touches a node definition. Deleting or renaming a node changes it in `nodes:`,
`wires:`, `groups:` and `layout:` in one step; renaming a port changes it in
its node and in its wires. Grouping only touches `groups:` and `layout:`.

**Layout.** Without a `layout` section the nodes are arranged automatically,
again whenever nodes or ports change. Dragging a node saves the position of
every node, and from then on only new nodes are placed automatically.
"Auto-layout" removes the saved positions. A node placed automatically is kept
off the wires of other nodes where that is possible, including the dashed
suggestions; wires may cross each other. Columns are moved apart where several
wires between the same nodes would otherwise run too steep to tell apart. Nodes
you drag go where you put them.

**Groups.** A group's frame is always the box around its nodes; only its title
takes the pointer. Saved positions of grouped nodes are relative to their
group, so moving a group changes one line of `layout`. The automatic layout
keeps the nodes of a group together and everything else out of its frame; a
wire may still cross a frame. Grouping, joining and leaving keep every node
where it is once positions are saved; before that the diagram is arranged
again.

**Storage.** The document is kept in the browser between visits. "Open…" and
"Save" (`Ctrl+S`) read and write `.yaml` files: in Chromium over https or
localhost, Save writes back to the opened file; in other browsers it downloads
the file. A dot next to the file name marks changes not yet saved to a file.

**Images.** "Export SVG" and "Export PNG" download the whole diagram as the
canvas shows it, whatever the zoom: confirmed wires solid, suggestions dashed,
open inputs marked. The file is named after the spec (`robot.yaml` gives
`robot.svg`). To show it in Markdown, commit the file next to the document and
link it by path:

```markdown
![Robot navigation data flow](docs/robot.svg)
```

The SVG is plain shapes and text, so it stays sharp at any size and can be
edited in a vector editor; it uses the fonts of whoever views it. The PNG is
rendered at twice the canvas size with the fonts of your machine. The images
are made in the browser; export again after changing the diagram.

While the text has errors that stop it from being read, the canvas shows the
last valid version and is read-only.

## Run

Everything runs in containers; nothing is installed on the host.

| Task | Command | URL |
|---|---|---|
| Production | `docker compose up -d --build app` | http://localhost:8080 |
| Development (hot reload) | `docker compose up dev` | http://localhost:5173 |
| Type-check, lint, unit tests | `docker compose run --rm check` | |

Ports can be changed with `APP_PORT` and `DEV_PORT`. The production container
is a static site on unprivileged nginx. It serves plain HTTP and is meant to
sit behind a reverse proxy; `/healthz` answers `ok`. There is no backend and no
authentication.

### GitHub Pages

The build uses relative asset paths, so it also runs under a sub-path such as
`https://<user>.github.io/<repo>/`. `.github/workflows/pages.yml` runs the
checks and the build in the same image as above and publishes the result on
every push to `main`.

One-time setup in the GitHub repository: **Settings → Pages → Source: GitHub
Actions**.

The published site is public. Diagrams are not: they stay in the browser and in
the files you open and save.

### Changing dependencies

`node_modules` lives in a named volume, so install through the container and
rebuild:

```sh
docker compose run --rm dev npm install <package>
docker compose build dev
```

If the volume gets out of step with `package-lock.json`, reset it with
`docker compose down -v`.

## Code map

| Path | What |
|---|---|
| `src/core/` | Spec parsing, checks, wire derivation and text edits. No UI code; covered by unit tests. |
| `src/components/` | Canvas, node, wire, text editor, problems list. |
| `src/useDocument.ts` | The open document: text, parsed graph, browser storage, file open/save. |
| `src/layout.ts` | Automatic layout (ELK), then passes that give bundles of wires room and move nodes off wires. Groups are laid out as blocks. |
| `src/frames.ts` | The frames of groups: their geometry, and how moving one moves its nodes. |
| `src/export/` | SVG and PNG export: reads the diagram off the canvas and draws it as a standalone SVG. |
