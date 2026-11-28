# sv-console

A floating developer console for Svelte 5 that only shows up in development. See
your logs, JSON and uncaught errors without opening DevTools, and let AI agents
read them too through an MCP endpoint on your Vite dev server.

<a href="https://www.npmjs.com/package/sv-console">
	<picture>
		<source media="(prefers-color-scheme: dark)" srcset="public/readme.png">
		<img src="public/readme.png" alt="sv-console" />
	</picture>
</a>

## Features

- **Dev only**: detects development automatically and renders nothing in production
- **Log filters**: all, log, info, warn and error, with live counts and keyboard switching (`←` `→`)
- **Uncaught errors**: catches exceptions and unhandled promise rejections, with stack traces
- **JSON viewer**: objects are pretty-printed, syntax highlighted and collapsible
- **Copy buttons**: copy a whole log or a single JSON block on hover
- **MCP server**: optional Vite plugin so agents (Claude Code, Cursor, …) can read browser logs
- **Dockable**: drag the pill to any of six positions; the choice is saved in `localStorage`
- **Soft dark UI**: flat, quiet, neumorphic styling with smooth transitions; respects `prefers-reduced-motion`
- **Zero dependencies**: icons are inline SVG; only `svelte` is a peer dependency

## Installation

```bash
npm install sv-console
# or
pnpm add sv-console
# or
bun add sv-console
```

## Usage

### Option 1: Auto-initialization (recommended)

Import it once and the console mounts itself:

```js
// +layout.svelte, main.ts or app.js
import "sv-console/auto";
```

### Option 2: Component

```svelte
<script>
  import { FloatingDevCards } from "sv-console";
</script>

<FloatingDevCards />
```

| Prop | Type | Default | Description |
|---|---|---|---|
| `startMinimized` | `boolean` | `false` | Start as the small pill instead of the open panel |

## MCP: let AI agents read your logs

`sv-console/vite` is an optional Vite plugin. The console forwards every log it
captures (including uncaught errors and unhandled rejections) to the dev server,
and the plugin serves them over MCP. The agent sees what happened in the browser
without any browser automation.

```ts
// vite.config.ts
import { sveltekit } from "@sveltejs/kit/vite";
import { defineConfig } from "vite";
import { svConsole } from "sv-console/vite";

export default defineConfig({
  plugins: [sveltekit(), svConsole()],
});
```

When the dev server starts it prints the endpoint:

```
➜  sv-console MCP: http://localhost:5173/__sv-console/mcp
```

Connect an agent, for example Claude Code:

```bash
claude mcp add --transport http sv-console http://localhost:5173/__sv-console/mcp
```

| Tool | What it does |
|---|---|
| `get_logs` | Captured logs, filterable by `level`, `search`, `since` (ISO date) and `limit` |
| `get_errors` | Latest errors with stack traces: `console.error`, uncaught exceptions, rejections |
| `clear_logs` | Empties the server buffer, handy before reproducing a bug |

Options:

```ts
svConsole({
  maxLogs: 500,   // logs kept in memory, oldest dropped first
  announce: true, // print the MCP URL on startup
});
```

The plugin only runs on `vite dev`, keeps logs in memory, and rejects requests
from foreign origins. Without the plugin the console works the same and
forwards nothing.

## How it works

### Development detection

The console stays hidden when any production signal is present:

- `process.env.NODE_ENV` is `production` or `prod`
- HTTPS on a non-localhost hostname
- Standard ports (80, 443) or no port

It shows when a development signal is present:

- `process.env.NODE_ENV === "development"`
- `localhost`, `127.0.0.1`, `*.localhost` or a `192.168.x.x` address
- A common dev port: 5173, 5174, 3000, 4000, 8000, 8080, 9000
- A `dev`, `debug` or `local` URL parameter

```bash
# Shown
http://localhost:5173
http://127.0.0.1:8080
http://192.168.1.100:3000
http://myapp.localhost:5173

# Hidden
https://myapp.com
https://myapp.vercel.app
http://myapp.com:80
```

### Log management

- The last 20 logs are always kept
- Older logs are removed after 6 seconds
- Consecutive duplicate messages are collapsed
- The list auto-scrolls to the newest entry

## Exports

| Import | What you get |
|---|---|
| `sv-console` | `FloatingDevCards`, `AutoInit`, `initFloatingConsole`, `VERSION` |
| `sv-console/auto` | Side-effect import that mounts the console |
| `sv-console/vite` | `svConsole()` Vite plugin (MCP endpoint) |

## Troubleshooting

### The console doesn't appear

- Check that you're on a development URL (see [Development detection](#development-detection))
- Make sure the import runs in a file that loads on every page, such as the root layout
- Mount it only once: either `sv-console/auto` or `<FloatingDevCards />`, not both

### `component_api_invalid_new` error

Older auto-init versions used the Svelte 4 API. Update the package, or use the
`<FloatingDevCards />` component directly.

### The MCP endpoint returns 404

- The plugin must be added to `vite.config.ts` and the dev server restarted
- The endpoint exists only on `vite dev`, not on `vite preview` or production builds

## Development

```bash
bun install
bun run dev      # demo page at http://localhost:5173
bun run check    # svelte-check
bun run build    # build + package + publint
```

Releases are automated: pushing to `main` bumps the version from the commit
message (`feat:` → minor, `fix:`/others → patch, `!` → major) and publishes to npm.

## Roadmap

- [x] Log filters with counts
- [x] Uncaught errors and unhandled rejections
- [x] Copy to clipboard
- [x] MCP endpoint for AI agents
- [ ] Network tab (fetch / XHR)
- [ ] Search and export
- [ ] Open log source in the editor
- [ ] Persist logs across reloads
- [ ] Keyboard shortcut to toggle the panel

## Contributing

Issues and pull requests are welcome.

## License

MIT
