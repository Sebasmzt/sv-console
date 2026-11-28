# SV Console Astro Toolbar Features Design

Date: 2026-11-27
Status: Draft for user review

## Goal

Add Astro-style settings UI plus robust development-console features while preserving the public sv-console API and current Astro Dev Toolbar visual style.

## Scope

Implement as architectural work in small phases. No new runtime dependency is required. Public API stays backward-compatible: existing FloatingDevCards, startMinimized, AutoInit, initFloatingConsole, sv-console/auto, and VERSION remain valid.

Selected features:

1. Astro-style Settings UI.
2. Cleanup and restore all patched globals on destroy.
3. Text search + filters.
4. Grouped filters + repeated-log grouping.
5. Network request logging.
6. Runtime error logging.
7. Export logs.
8. Copy-for-AI button.
9. Log persistence.

## Current Context

- Main implementation: src/lib/FloatingDevCards.svelte.
- Auto-init: src/lib/auto.ts, src/lib/auto-simple.ts, src/lib/AutoInit.svelte.
- No unit tests currently; CI uses npm test --if-present plus build.
- onDestroy currently clears interval + document listeners but does not restore patched console methods.
- Only floating-dev-cards-position is persisted; logs are not persisted.
- Current log levels are log | info | warn | error; filtering is level-only.
- Current cleanup suppresses consecutive duplicate messages but does not create repeated-log groups.
- @tailwindcss/typography@0.5.20 has a pending moderate audit issue; not part of this feature scope unless separately approved.

## Architecture

### Pure log model

New src/lib/console-log.ts:

- LogLevel = log | info | warn | error | debug.
- LogSource = console | network | error.
- LogEntry preserves current fields id, timestamp, level, args, message and adds optional source, stack, network, groupCount, firstSeen, lastSeen, tags, requestId.
- Normalize unknown console args safely; JSON stringify fallback to String.
- Keep raw in-memory entry separate from display grouping so export can include raw events.
- Filter by query, level, source, and grouped state.
- Group repeated events by stable key: source + level + message + serializedArgs + network key.
- Grouping updates groupCount and lastSeen; first occurrence remains stable.
- Serialization is versioned and SSR-safe.

### Interceptors

New src/lib/interceptors.ts:

- installConsoleInterceptors wraps console.log, console.info, console.warn, console.error, and console.debug.
- Original methods still called; own logs are ignored; recursion guard retained.
- Return cleanup that restores exact original functions.
- installRuntimeErrorInterceptors adds window error, window unhandledrejection, and resource error listeners; returns cleanup.
- installNetworkInterceptors wraps window.fetch and XMLHttpRequest.prototype.open/send/setRequestHeader; returns cleanup restoring originals.
- Network records include method, url, status, duration, ok, error, requestId, kind=network, and initiator.
- Auth/cookie/token/password/secret/API-key data is redacted. Request/response bodies are not captured unless captureNetworkBodies is explicitly enabled; body capture remains redacted and size-capped.
- All install functions are no-ops outside browser and idempotent.

### Settings

New src/lib/settings.ts:

- ConsoleSettings with defaults.
- placement, startMinimized, disableNotifications, verbose, persistLogs, persistence=local|session|none, captureNetwork, captureRuntimeErrors, captureNetworkBodies, groupRepeated, maxLogs, retentionMs, jsonDefaultExpanded, notificationLevels.
- maxLogs default preserves current last-20 behavior; user can change.
- retentionMs default preserves current 6-second cleanup for non-last entries; user can change.
- Validate persisted settings; unknown values fall back.
- Persist floating-dev-cards-settings-v1; migrate legacy floating-dev-cards-position.
- Optional props on FloatingDevCards seed defaults but do not override user-persisted settings unless explicitly passed.

### Settings UI

New src/lib/components/SettingsPanel.svelte, Astro-style:

- Gear button in toolbar opens settings panel; dark panel same tokens as Astro astro-dev-toolbar-window.
- Controls use native checkbox, select, number input, and labels.
- placement, startMinimized, disableNotifications, persistLogs, persistence, captureNetwork, captureRuntimeErrors, captureNetworkBodies, groupRepeated, maxLogs, retention, jsonDefaultExpanded.
- Clear logs; clear persisted logs; reset settings.
- Escape closes; outside click closes; reduced-motion respected.

### Filters + Grouping UI

New src/lib/components/LogFilters.svelte:

- Search input, regex toggle, level chips, source chips, clear filters.
- Grouped filter chips; counts reflect current query/source filters.
- Grouped log row shows xN, first/last time; expanding shows raw occurrences.
- Keep current all/log/info/warn/error filters working; debug added.

### Persistence

- Key floating-dev-cards-logs-v1; schema version 1.
- localStorage default when persistLogs=true; sessionStorage optional.
- On mount, restore safely; malformed data is discarded.
- On update, write bounded serialized entries; on storage event, optionally reload.
- clearLogs clears memory + persisted logs.
- Persistence failure never throws.
- No secrets are intentionally added; redaction applies before persist/export/copy.

### Export + Copy for AI

- Copy button copies AI-ready Markdown to clipboard; Export downloads JSON.
- AI bundle format:
  - # SV Console Export
  - Generated, URL, Title, UserAgent, SV Console version.
  - Active filters and grouping state.
  - Summary counts by level/source.
  - Grouped logs table + raw JSON appendix.
  - Network summary.
  - Runtime error stack traces.
- Redact sensitive keys and URL query values for token, key, secret, password, auth, session, code.
- Clipboard uses navigator.clipboard.writeText; fallback uses temporary textarea + document.execCommand(copy); no permission failure blocks log viewing.
- JSON export uses versioned sv-console-logs@1.

### Cleanup

onDestroy order:

1. clear interval + timeouts.
2. remove document/window listeners.
3. close menus/settings.
4. restore patched console methods, fetch, XHR methods.
5. flush pending persistence write.
6. reset local state safely.

## Components and Files

- src/lib/FloatingDevCards.svelte: template wiring + styles; no behavior removed.
- src/lib/console-log.ts.
- src/lib/interceptors.ts.
- src/lib/settings.ts.
- src/lib/export.ts.
- src/lib/components/SettingsPanel.svelte.
- src/lib/components/LogFilters.svelte.
- src/lib/components/LogRow.svelte.
- src/lib/index.ts: optionally export types; no breaking changes.
- Tests under src/lib/**/*.test.ts.
- README update after implementation.

## Error Handling

- Interceptor failures never break host app; original console/network calls always proceed.
- Logging itself is recursion-guarded.
- JSON serialization failures fall back to String.
- Clipboard/export/persistence failures show inline status, not throw.
- onDestroy cleanup is idempotent.

## Testing

Unit:

- restore original console methods.
- restore fetch + XHR methods.
- no duplicate runtime error + console.error duplicate where avoidable.
- filter query/level/source.
- grouping count + first/last.
- regex invalid fallback.
- persistence round-trip + malformed data + quota failure.
- redaction.
- export AI format + JSON.
- clipboard fallback.

Integration/browser:

- Astro styling preserved.
- Settings persist.
- Network fetch + XHR captured.
- Runtime errors captured.
- Copy-for-AI works.
- SSR safe.

Commands: bun run check, bun run lint, bun run format:check, bun run build, bun test if test script added.

## Phases

1. Cleanup + pure log model + tests.
2. Settings panel + persistence + filters/grouping.
3. Network + runtime error interception.
4. Export + Copy-for-AI + log persistence.
5. README + e2e + release hygiene.

## Open Questions

None blocking. Defaults are intentionally conservative: network body capture off, persistence off until enabled, sensitive data redacted.

## Spec Self-Review

- Placeholder scan: no TBD/TODO; no unresolved placeholders.
- Internal consistency: settings match interceptor options; persistence keys match model; export uses same redaction.
- Scope: one existing component + small pure modules; no restructuring of public exports.
- Ambiguity check: agrupao de filtros is interpreted as grouped filter UI plus repeated-log grouping; both are covered. persistencia applies to logs and settings; optional levels are explicit.
