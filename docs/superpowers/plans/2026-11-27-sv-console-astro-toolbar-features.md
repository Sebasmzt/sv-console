# SV Console Astro Toolbar Features Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox syntax for tracking.

**Goal:** Implement Astro-style settings, robust cleanup, filtering/grouping, network/runtime capture, export/copy-for-AI, and persistence while preserving sv-console API.

**Architecture:** Keep existing FloatingDevCards component; extract pure log/settings/export modules; install idempotent browser interceptors with full cleanup; add small Svelte components for settings/filters/rows.

**Tech Stack:** Svelte 5, TypeScript 6, Bun, Vite, oxlint, oxfmt, Bun test; no new runtime dependency.

**Spec:** docs/superpowers/specs/2026-11-27-sv-console-astro-toolbar-features-design.md

**Execution:** Inline in this session; no subagents.

## Global Constraints

- Preserve public FloatingDevCards, startMinimized, AutoInit, initFloatingConsole, sv-console/auto, VERSION.
- No new runtime dependency.
- SSR-safe; browser-only interception.
- No public API breaking changes; new props optional.
- maxLogs default last 20.
- retentionMs default 6000.
- Persistence off until enabled; settings key floating-dev-cards-settings-v1; logs key floating-dev-cards-logs-v1; schema version 1.
- Migrate legacy floating-dev-cards-position.
- Network body capture off by default; captureNetworkBodies explicit opt-in.
- Redact Authorization, Cookie, Set-Cookie, token, password, secret, apiKey; redact URL query token/key/secret/password/auth/session/code.
- Original console/network calls always proceed; interceptor failures never break host app.
- Cleanup idempotent; restore exact originals; remove listeners; clear intervals/timeouts; flush persistence.
- TypeScript peer stays svelte ^5.0.0; TypeScript stays typescript@6.0.3.
- No unresolved placeholders in delivered code/docs.

## Review Focus

- Cleanup order restores console/fetch/XHR after network wrappers finish; pending persistence flushed; no duplicate listener installs.
- Invalid persisted JSON/settings/logs are discarded safely; storage quota failure never throws; malformed regex falls back to literal search.
- Sensitive data in args, URL query, headers, network body, persisted logs, exported JSON, and Copy-for-AI is redacted; body capture remains off unless opted in.
- Console recursion guard prevents logging loop; own sv-console messages are ignored; original console methods still called.
- Runtime error duplicates with console.error are de-duplicated by stable key; unhandledrejection handles non-Error reasons safely.
- Grouping preserves raw occurrences for export; grouped view count/firstSeen/lastSeen remain accurate after retention and filtering.
- Network XHR/fetch wrappers preserve return value, async behavior, headers, body, this, and abort/error semantics; status/duration recorded without blocking.
- Clipboard fallback works when navigator.clipboard rejects; export/copy failure shows inline status; no screenshot or secret env included.
- Persistence restoring on mount does not re-emit console noise or re-trigger capture; clear clears memory + storage; maxLogs applied after restore.
- SSR/hydration safe; no window/document access outside onMount; onDestroy safe if onMount did not run.

---

## File Structure

- Modify package.json: add test script.
- Modify src/lib/FloatingDevCards.svelte: wire settings/filters/grouping/interceptors/export/persistence; styles only.
- Create src/lib/console-log.ts: types, normalize, filter, group, redact, serialize.
- Create src/lib/interceptors.ts: console/fetch/XHR/runtime-error install + cleanup.
- Create src/lib/settings.ts: defaults, validation, persistence, legacy migration.
- Create src/lib/export.ts: AI Markdown + JSON export, clipboard fallback.
- Create src/lib/components/SettingsPanel.svelte.
- Create src/lib/components/LogFilters.svelte.
- Create src/lib/components/LogRow.svelte.
- Modify src/lib/index.ts: optional type exports only.
- Create src/lib/console-log.test.ts.
- Create src/lib/interceptors.test.ts.
- Create src/lib/settings.test.ts.
- Create src/lib/export.test.ts.
- Modify README.md after feature behavior is green.
- Track checkboxes in this plan file.

---

## Task 1: Pure log model

**Files:**
- Create src/lib/console-log.ts
- Create src/lib/console-log.test.ts

**Interfaces:**
- Consumes existing LogEntry shape from FloatingDevCards; current fields id/timestamp/level/args/message remain.
- Produces type LogLevel = log|info|warn|error|debug.
- Produces type LogSource = console|network|error.
- Produces type ConsoleArg = json|text with content/raw/expanded.
- Produces type NetworkLog = kind=network, method, url, status, duration, ok, error, requestId, initiator, requestBody?, responseBody?.
- Produces normalizeConsoleArg(arg: unknown): ConsoleArg.
- Produces makeLogEntry(level, args, source='console', now=new Date()): LogEntry.
- Produces serializeUnknown(value: unknown): string.
- Produces redactValue(value: unknown): unknown.
- Produces redactUrl(url: string): string.
- Produces filterLogs(logs, { query, level='all', source='all', grouped=false, regex=false }): LogEntry[].
- Produces groupLogs(logs: LogEntry[]): LogEntry[].
- Produces groupingKey(entry: LogEntry): string.
- Produces serializeLogs(logs, version): string.
- Produces parseLogs(text): LogEntry[].

- [ ] Step 1: Write failing tests for JSON fallback, unknown args, filtering, regex fallback, grouping counts, raw preservation, redaction, malformed parse.
- [ ] Step 2: Run bun test src/lib/console-log.test.ts; expected FAIL module not found.
- [ ] Step 3: Implement console-log.ts with pure functions; no window/document.
- [ ] Step 4: Run bun test src/lib/console-log.test.ts; expected PASS.
- [ ] Step 5: Commit test + module.

## Task 2: Console interception + restore

**Files:**
- Create src/lib/interceptors.ts
- Create src/lib/interceptors.test.ts
- Modify src/lib/FloatingDevCards.svelte

**Interfaces:**
- Consumes makeLogEntry/redactValue from console-log.ts.
- Produces installConsoleInterceptors(options: { onLog(entry: LogEntry): void; verbose?: boolean; enabledLevels?: LogLevel[] }): () => void.
- Produces type ConsoleInterceptorOptions.
- Restores original console.log/info/warn/error/debug exactly.
- Keeps current own-message filters svelte-dev-floating/floating-console/FloatingDevCards.
- Preserves this/args; always calls original; recursion guard.

- [ ] Step 1: Write failing tests replacing console methods, call original, capture levels, own logs ignored, cleanup restores exact originals, double cleanup no-op.
- [ ] Step 2: Run test; expected FAIL.
- [ ] Step 3: Implement console interceptor.
- [ ] Step 4: In FloatingDevCards replace local originalConsole/interceptConsole with installConsoleInterceptors; store consoleCleanup; onDestroy calls cleanup.
- [ ] Step 5: Run bun test src/lib/interceptors.test.ts + bun run check; expected PASS.
- [ ] Step 6: Commit.

## Task 3: Settings model + persistence

**Files:**
- Create src/lib/settings.ts
- Create src/lib/settings.test.ts
- Modify src/lib/FloatingDevCards.svelte

**Interfaces:**
- Produces type ConsolePlacement current six + Astro bottom three supported; current six preserved.
- Produces ConsoleSettings exact fields listed in Global Constraints.
- Produces DEFAULT_SETTINGS.
- Produces normalizeSettings(input: unknown): ConsoleSettings.
- Produces loadSettings(storage: Storage | null, key='floating-dev-cards-settings-v1', legacyPositionKey='floating-dev-cards-position'): ConsoleSettings.
- Produces saveSettings(storage: Storage | null, settings: ConsoleSettings, key='floating-dev-cards-settings-v1'): boolean.
- Validate numbers finite; clamp maxLogs 1..1000; retentionMs 0..86400000.
- Legacy floating-dev-cards-position maps to placement.

- [ ] Step 1: Write failing tests defaults, invalid values, persisted round-trip, legacy migration, quota no throw, unknown placement.
- [ ] Step 2: Run test; expected FAIL.
- [ ] Step 3: Implement settings.ts.
- [ ] Step 4: Replace localStorage position logic; load settings onMount; save on changes; keep startMinimized prop as seed; selectPosition writes settings.
- [ ] Step 5: Run tests + check; expected PASS.
- [ ] Step 6: Commit.

## Task 4: Astro-style SettingsPanel

**Files:**
- Create src/lib/components/SettingsPanel.svelte
- Modify src/lib/FloatingDevCards.svelte
- Modify package.json test script if not done in Task 1.

**Interfaces:**
- Consumes ConsoleSettings + normalized updates.
- Produces onChange(partial: Partial<ConsoleSettings>): void.
- Produces onClearLogs(): void; onClearPersistedLogs(): void; onResetSettings(): void; onClose(): void.
- No external UI library required; native controls; Astro dark tokens.

- [ ] Step 1: Add checks in browser smoke script/test for gear button opens panel, labels render, Escape closes, changes call onChange.
- [ ] Step 2: Implement SettingsPanel.svelte.
- [ ] Step 3: Add settings gear button in toolbar; close outside; keyboard Escape; menu aria.
- [ ] Step 4: Run check + lint + browser smoke; expected PASS.
- [ ] Step 5: Commit.

## Task 5: Search + filters + grouped filter UI

**Files:**
- Create src/lib/components/LogFilters.svelte
- Create src/lib/components/LogRow.svelte
- Modify src/lib/FloatingDevCards.svelte

**Interfaces:**
- Consumes filterLogs/groupLogs from console-log.ts.
- Produces bindable query/regex/level/source/grouped props.
- Current all/log/info/warn/error filters keep working; add debug + console/network/error source.
- Grouped row xN/firstSeen/lastSeen; expand raw occurrences.

- [ ] Step 1: Add pure tests already cover filter/group; add component smoke for chips/counts/search.
- [ ] Step 2: Implement LogFilters.svelte + LogRow.svelte.
- [ ] Step 3: Replace current filteredLogs derived with filtered+grouped derived; keep logFilter binding compatibility.
- [ ] Step 4: Run check + tests + browser smoke; expected PASS.
- [ ] Step 5: Commit.

## Task 6: Network request logging

**Files:**
- Modify src/lib/interceptors.ts
- Modify src/lib/interceptors.test.ts
- Modify src/lib/FloatingDevCards.svelte

**Interfaces:**
- Produces installNetworkInterceptors(options: { onLog(entry: LogEntry): void; captureBodies?: boolean; maxBodyLength?: number; redact?: boolean }): () => void.
- source='network'; level='log' unless status>=400 or network error -> 'error'; warn for status>=300.
- fetch preserves returned Response; XHR preserves original send return; methods restored.
- no request/response body unless captureBodies=true; redact + cap body; no headers captured by default.

- [ ] Step 1: Write failing tests with mocked fetch + XHR: success/error/abort, duration, method/url/status, no body default, body opt-in redacted, cleanup restores exact originals, original called once, no recursion.
- [ ] Step 2: Run test; expected FAIL.
- [ ] Step 3: Implement fetch + XHR wrappers; guard own sv-console requests if any; never block host.
- [ ] Step 4: In component install only when settings.captureNetwork; store networkCleanup; reinstall on setting change; cleanup onDestroy.
- [ ] Step 5: Run tests + browser smoke real fetch/XHR; expected PASS.
- [ ] Step 6: Commit.

## Task 7: Runtime error logging

**Files:**
- Modify src/lib/interceptors.ts
- Modify src/lib/interceptors.test.ts
- Modify src/lib/FloatingDevCards.svelte

**Interfaces:**
- Produces installRuntimeErrorInterceptors(options: { onLog(entry: LogEntry): void }): () => void.
- source='error'; level='error'; message; stack; filename/lineno/colno; reason normalized; resource error support.
- Deduplicate same stable key + message + stack within 50ms where safe; do not swallow errors; cleanup removes listeners.

- [ ] Step 1: Write failing tests for window error, unhandledrejection Error + string + object, resource error, cleanup, no duplicate console.error duplicate.
- [ ] Step 2: Run test; expected FAIL.
- [ ] Step 3: Implement listeners.
- [ ] Step 4: Install when settings.captureRuntimeErrors; cleanup onDestroy + setting toggle.
- [ ] Step 5: Run tests + browser smoke thrown error + rejected promise; expected PASS.
- [ ] Step 6: Commit.

## Task 8: Export + Copy-for-AI

**Files:**
- Create src/lib/export.ts
- Create src/lib/export.test.ts
- Modify src/lib/FloatingDevCards.svelte

**Interfaces:**
- Produces buildAiExport(logs, options: { filters, grouped, url, title, version, generatedAt }): string.
- Produces buildJsonExport(logs, metadata): string; version sv-console-logs@1.
- Produces copyToClipboard(text: string): Promise<boolean>.
- Produces downloadJson(filename, text): boolean.
- Uses grouped + raw logs; redacts before output; no secrets; no page HTML; no environment dump.

- [ ] Step 1: Write failing tests exact headings, summary counts, filters, grouped raw, stack, network, redaction, JSON schema, clipboard success/fallback/failure.
- [ ] Step 2: Run test; expected FAIL.
- [ ] Step 3: Implement export.ts.
- [ ] Step 4: Add Copy-for-AI + Export buttons; inline status; current filtered view + raw; clipboard fallback.
- [ ] Step 5: Run tests + browser clipboard smoke; expected PASS.
- [ ] Step 6: Commit.

## Task 9: Log persistence

**Files:**
- Modify src/lib/console-log.ts
- Modify src/lib/FloatingDevCards.svelte
- Modify src/lib/console-log.test.ts

**Interfaces:**
- Uses key floating-dev-cards-logs-v1 schema 1.
- Persist only bounded redacted serializable entries; restore on mount; clear removes memory + storage; quota/malformed no throw; session vs local vs none.
- Do not persist transient expanded state; expanded restored false.
- Writes are batched/debounced; pending flushed in cleanup.

- [ ] Step 1: Add failing persistence round-trip tests + malformed + quota + clear + session/local.
- [ ] Step 2: Run test; expected FAIL.
- [ ] Step 3: Implement persistence helpers in console-log.ts or settings-backed storage module.
- [ ] Step 4: Restore before enabling interceptors to avoid capture noise; save after updates; flush onDestroy; listen storage optional.
- [ ] Step 5: Run tests + browser reload smoke; expected PASS.
- [ ] Step 6: Commit.

## Task 10: Component split + cleanup hardening

**Files:**
- Modify src/lib/FloatingDevCards.svelte
- Modify src/lib/interceptors.ts
- Modify src/lib/index.ts

**Interfaces:**
- No behavior removed; no public API breaking.
- onDestroy order per spec.
- Optional type exports only.

- [ ] Step 1: Add cleanup idempotence test + SSR test + onDestroy-without-onMount test.
- [ ] Step 2: Extract filters/settings/log row only where needed; do not restructure public exports.
- [ ] Step 3: Verify originalConsole no longer needed; no patched globals remain after destroy.
- [ ] Step 4: Run full verification: bun run check, lint, format:check, build, bun test.
- [ ] Step 5: Commit.

## Task 11: README + release hygiene

**Files:**
- Modify README.md
- Modify package.json optional sideEffects/repository only if verified.
- Update this plan tracking.

**Interfaces:** none.

- [ ] Step 1: Update roadmap checked items; document settings, filters/grouping, network, errors, export/copy-for-AI, persistence, cleanup, redaction, no body default.
- [ ] Step 2: Fix stale README claims discovered: dark-only wording, JSON colors, bottom-right 20px, no props, @lucide/svelte, TS roadmap if addressed.
- [ ] Step 3: Add publint hygiene sideEffects=false only after verifying auto side-effect imports still work; repository.url git+https.
- [ ] Step 4: Run full verification + git diff review.
- [ ] Step 5: Commit.

## Verification

Full commands:
- bun run check
- bun run lint
- bun run format:check
- bun run build
- bun test
- bun audit (report pending @tailwindcss/typography moderate if still present)

Browser smoke:
- Astro style preserved.
- Settings persists.
- Search/filter/group works.
- Network fetch + XHR.
- Runtime error + unhandledrejection.
- Copy-for-AI + JSON.
- Reload persistence when enabled.
- Destroy restores globals.

## Self-Review

- Spec coverage: every selected feature has tasks; cleanup; Astro settings; filters; grouped; network; runtime; export; copy; persistence; docs; tests.
- Type consistency: same LogEntry/LogLevel/LogSource/ConsoleSettings names across tasks; no later renamed function.
- Review focus: ten listed risks each assigned to owning tests.
- Step scan: each step one action with checkable result; no unresolved placeholder; no subagents.
- Proportion: plan is procedural, not code transcript.
