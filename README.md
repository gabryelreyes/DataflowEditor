# Typed-port dataflow editor

Web editor for dataflow diagrams between nodes. Each node declares the types it
**produces** and **requires**. The editor suggests wires by matching types, and
you confirm which producer feeds each input. The diagram is a YAML text; the
canvas and the text edit the same document.

## Spec

```yaml
types:                       # optional: only needed to choose a colour
  pose: { color: "#ba68c8" }

nodes:
  odometry:      { produces: [pose] }
  gps_localizer: { produces: [pose] }

  planner:
    requires:
      pose: odometry         # confirmed: `type: producer`
      map:                   # open: the canvas suggests every producer of `map`
    produces: [path]

  logger:
    requires: [path]         # short form, all inputs open

layout:                      # written by the editor when you drag nodes
  planner: { x: 320, y: 40 }
```

Rules:

- An input takes exactly one producer. An output can feed any number of inputs.
- Nothing is wired automatically. Matching producers appear as dashed
  suggestions until you confirm one.
- The only warning about the graph is an input without a confirmed producer.
  Errors are for text that is wrong: YAML syntax, a source that is not a node or
  does not produce the type, several producers on one input.
- Types that are used but not listed under `types` get an automatic colour.

## Using the editor

| To | Do |
|---|---|
| Confirm a suggestion | Click the dashed wire |
| Connect or re-route | Drag from one port to another of the same type; dropping on a connected input replaces its wire |
| Remove a wire | Select it, then `Del` or the "Disconnect" button |
| Jump to a problem | Click it in the Problems list |
| Highlight one type | Hover it in the Types legend |
| Undo a canvas change | `Ctrl+Z` in the text editor |
| Look up the spec syntax | "Syntax" tab next to Problems |
| Get a picture of the diagram | "Export SVG" or "Export PNG" in the toolbar |

Canvas changes are written into the text in place: comments and formatting are
kept. A `requires: [a, b]` list becomes a mapping the first time one of its
inputs is wired.

**Layout.** Without a `layout` section the nodes are arranged automatically,
again whenever nodes or ports change. Dragging a node saves the position of
every node, and from then on only new nodes are placed automatically.
"Auto-layout" removes the saved positions.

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
| `src/layout.ts` | Automatic layout (ELK). |
| `src/export/` | SVG and PNG export: reads the diagram off the canvas and draws it as a standalone SVG. |
