# @holodeck/cli

The `holodeck` command. Published privately as `@hyperdrive-technology/holodeck-cli`:

```json
"devDependencies": { "@holodeck/cli": "npm:@hyperdrive-technology/holodeck-cli@^0.1.0" }
```

```bash
holodeck generate --input export.json --output scene.json [--preset clean] [--scale 0.02] [--no-center]
holodeck validate export.json        # importer input, scene file or .holodeck.json document
holodeck info export.json
holodeck dev --input export.json --port 3000
holodeck edit plant.holodeck.json --new --ops '[{"op":"add","part":"tank","at":{"x":2,"y":2}}]'
```

**Importers** are dependencies of the current project whose package name contains `importer`
and that export an SDK `Importer`. `--preset` reads the package's `presets` or `DEFAULT_CONFIGS` export.

**dev** serves a read-only 2D preview on localhost and reloads when the input changes. It shows
scene files and importer inputs, not `.holodeck.json` documents.

**edit** applies operations through the editor's reducer, using the same code as the MCP server.
Operations: `add {part, at?, to?}`, `move {id, to, detach?}`, `rotate {id, degrees}`,
`params {id, params}`, `fields {id, fields}`, `connect {from, to}` (a point `{x, y}` or a port
`{id, port}`), `remove {ids}`, `bind {id, param, binding}`. One refused operation and nothing is written.
