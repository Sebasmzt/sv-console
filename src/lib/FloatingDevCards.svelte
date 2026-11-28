<script lang="ts">
    import { onMount, onDestroy, tick } from "svelte";
    import { flip } from "svelte/animate";
    import { slide, fly } from "svelte/transition";
    import { quintOut, cubicOut, backOut } from "svelte/easing";
    import { Terminal, Minus, Move, ChevronRight, Copy, Check } from "#lib/icons/index.js";
    import { forwardLog } from "./bridge.js";

    interface Props {
        startMinimized?: boolean;
    }

    let { startMinimized = false }: Props = $props();

    interface LogEntry {
        id: string;
        timestamp: Date;
        level: "log" | "info" | "warn" | "error";
        args: Array<{
            type: "json" | "text";
            content: string;
            raw?: any;
            expanded: boolean;
        }>;
        message: string;
        source: "console" | "uncaught" | "unhandledrejection";
    }

    let isDev = $state(false);
    let isVisible = $state(false);
    let isBrowser = $state(false);
    let logs = $state<LogEntry[]>([]);
    let activeTab = $state<"console">("console");
    let logFilter = $state<"all" | "log" | "info" | "warn" | "error">("all");
    let cleanupInterval: ReturnType<typeof setInterval>;
    let isIntercepting = false;
    let lastLogContent = $state({
        log: "",
        info: "",
        warn: "",
        error: ""
    });
    let position = $state<
        | "top-left"
        | "top-right"
        | "top-center"
        | "bottom-left"
        | "bottom-right"
        | "bottom-center"
    >("bottom-center");
    let showPositionMenu = $state(false);
    let justOpenedMenu = false;

    // Drag state
    let isDragging = $state(false);
    let dragStartX = $state(0);
    let dragStartY = $state(0);
    let dragCurrentX = $state(0);
    let dragCurrentY = $state(0);
    let pillElement: HTMLDivElement | null = $state(null);
    let logsElement: HTMLDivElement | null = $state(null);
    let suppressNextClick = false;

    const filters = ["all", "log", "info", "warn", "error"] as const;
    const positions = [
        "top-left",
        "top-center",
        "top-right",
        "bottom-left",
        "bottom-center",
        "bottom-right",
    ] as const;

    const originalConsole = {
        log: console.log,
        info: console.info,
        warn: console.warn,
        error: console.error
    };

    onMount(() => {
        isBrowser = typeof window !== "undefined";

        if (isBrowser) {
            reduceMotion = window.matchMedia(
                "(prefers-reduced-motion: reduce)",
            ).matches;

            const savedPosition = localStorage.getItem(
                "floating-dev-cards-position",
            );
            if (
                savedPosition &&
                [
                    "top-left",
                    "top-right",
                    "top-center",
                    "bottom-left",
                    "bottom-right",
                    "bottom-center",
                ].includes(savedPosition)
            ) {
                position = savedPosition as typeof position;
            }

            const isProduction =
                (typeof process !== "undefined" &&
                    process.env?.NODE_ENV === "production") ||
                (typeof process !== "undefined" &&
                    process.env?.NODE_ENV === "prod") ||
                (window.location.hostname !== "localhost" &&
                    window.location.hostname !== "127.0.0.1" &&
                    !window.location.hostname.includes("localhost") &&
                    window.location.protocol === "https:") ||
                !window.location.port ||
                window.location.port === "80" ||
                window.location.port === "443";

            isDev =
                !isProduction &&
                ((typeof process !== "undefined" &&
                    process.env?.NODE_ENV === "development") ||
                    window.location.hostname === "localhost" ||
                    window.location.hostname === "127.0.0.1" ||
                    window.location.hostname.includes("localhost") ||
                    window.location.hostname.startsWith("192.168.") ||
                    [
                        "5173",
                        "5174",
                        "3000",
                        "8080",
                        "4000",
                        "8000",
                        "9000",
                    ].includes(window.location.port) ||
                    window.location.search.includes("dev") ||
                    window.location.search.includes("debug") ||
                    window.location.search.includes("local"));

            if (isDev) {
                isVisible = startMinimized ? false : true;
                interceptConsole();
                cleanupInterval = setInterval(cleanupOldLogs, 10000);
                document.addEventListener("click", handleClickOutside);
                document.addEventListener("keydown", handleKeydown);
                window.addEventListener("error", handleUncaughtError);
                window.addEventListener("unhandledrejection", handleRejection);
            }
        }
    });

    onDestroy(() => {
        if (cleanupInterval) {
            clearInterval(cleanupInterval);
        }
        clearTimeout(staggerTimer);
        clearTimeout(copiedTimer);
        if (isBrowser) {
            document.removeEventListener("click", handleClickOutside);
            document.removeEventListener("keydown", handleKeydown);
            window.removeEventListener("error", handleUncaughtError);
            window.removeEventListener("unhandledrejection", handleRejection);
        }
    });

    function handleUncaughtError(event: ErrorEvent) {
        addLogEntry("error", [event.error ?? event.message], "uncaught");
    }

    function handleRejection(event: PromiseRejectionEvent) {
        addLogEntry(
            "error",
            ["Unhandled promise rejection:", event.reason],
            "unhandledrejection",
        );
    }

    function handleKeydown(event: KeyboardEvent) {
        if (event.key === "Escape" && showPositionMenu) {
            showPositionMenu = false;
        }
    }

    function handlePositionClick(event: MouseEvent) {
        if (suppressNextClick) {
            suppressNextClick = false;
            return;
        }
        togglePositionMenu(event);
    }

    function toggleVisibility() {
        isVisible = !isVisible;
    }

    function togglePositionMenu(event: Event) {
        if (event) {
            event.stopPropagation();
        }
        showPositionMenu = !showPositionMenu;

        if (showPositionMenu) {
            justOpenedMenu = true;
            setTimeout(() => {
                justOpenedMenu = false;
            }, 100);
        }
    }

    function selectPosition(newPosition: typeof position) {
        position = newPosition;
        showPositionMenu = false;

        if (isBrowser) {
            localStorage.setItem("floating-dev-cards-position", position);
        }
    }

    function handleClickOutside(event: MouseEvent) {
        const target = event.target as Element;

        if (justOpenedMenu) {
            return;
        }

        if (showPositionMenu && !target.closest(".position-menu-container")) {
            showPositionMenu = false;
        }
    }

    // Drag handlers for minimized pill - only from Move button
    let isPotentialDrag = false;
    const DRAG_THRESHOLD = 8; // pixels to move before starting drag

    function handleMoveButtonDragStart(event: MouseEvent | TouchEvent) {
        if (isVisible) return; // Only drag when minimized

        event.preventDefault();
        event.stopPropagation();

        const clientX = 'touches' in event ? event.touches[0].clientX : event.clientX;
        const clientY = 'touches' in event ? event.touches[0].clientY : event.clientY;

        dragStartX = clientX;
        dragStartY = clientY;
        dragCurrentX = clientX;
        dragCurrentY = clientY;
        isPotentialDrag = true;
        isDragging = false;

        document.addEventListener('mousemove', handleDragMove);
        document.addEventListener('mouseup', handleDragEnd);
        document.addEventListener('touchmove', handleDragMove, { passive: false });
        document.addEventListener('touchend', handleDragEnd);
    }

    function handleDragMove(event: MouseEvent | TouchEvent) {
        if (!isPotentialDrag) return;

        const clientX = 'touches' in event ? event.touches[0].clientX : event.clientX;
        const clientY = 'touches' in event ? event.touches[0].clientY : event.clientY;

        const distance = Math.sqrt(
            Math.pow(clientX - dragStartX, 2) +
            Math.pow(clientY - dragStartY, 2)
        );

        // Only start visual dragging after threshold
        if (distance > DRAG_THRESHOLD) {
            isDragging = true;
            if ('touches' in event) {
                event.preventDefault(); // Prevent scrolling on touch
            }
        }

        if (isDragging) {
            dragCurrentX = clientX;
            dragCurrentY = clientY;
        }
    }

    function handleDragEnd() {
        document.removeEventListener('mousemove', handleDragMove);
        document.removeEventListener('mouseup', handleDragEnd);
        document.removeEventListener('touchmove', handleDragMove);
        document.removeEventListener('touchend', handleDragEnd);

        if (!isDragging) {
            // It was a click, not a drag - reset state
            isPotentialDrag = false;
            return;
        }

        // Determine the nearest snap position based on drag end coordinates
        const viewportWidth = window.innerWidth;
        const viewportHeight = window.innerHeight;

        // Determine horizontal position (left, center, right)
        let horizontal: 'left' | 'center' | 'right';
        if (dragCurrentX < viewportWidth / 3) {
            horizontal = 'left';
        } else if (dragCurrentX > (viewportWidth * 2) / 3) {
            horizontal = 'right';
        } else {
            horizontal = 'center';
        }

        // Determine vertical position (top, bottom)
        const vertical = dragCurrentY < viewportHeight / 2 ? 'top' : 'bottom';

        // Map to position
        let newPosition: typeof position;
        if (vertical === 'top') {
            if (horizontal === 'left') newPosition = 'top-left';
            else if (horizontal === 'right') newPosition = 'top-right';
            else newPosition = 'top-center';
        } else {
            if (horizontal === 'left') newPosition = 'bottom-left';
            else if (horizontal === 'right') newPosition = 'bottom-right';
            else newPosition = 'bottom-center';
        }

        selectPosition(newPosition);

        // The pointer release also fires a click on the handle; ignore it
        suppressNextClick = true;
        setTimeout(() => {
            suppressNextClick = false;
        }, 0);
        isDragging = false;
        isPotentialDrag = false;
        dragCurrentX = 0;
        dragCurrentY = 0;
    }

    function interceptConsole() {
        console.log = (...args: any[]) => {
            const currentLogContent = args.map((arg) => String(arg)).join(" ");
            if (currentLogContent !== lastLogContent.log) {
                originalConsole.log(...args);
                if (!isIntercepting) {
                    lastLogContent.log = currentLogContent;
                    addLogEntry("log", args);
                }
            }
        };

        console.info = (...args: any[]) => {
            const currentLogContent = args.map((arg) => String(arg)).join(" ");
            if (currentLogContent !== lastLogContent.info) {
                originalConsole.info(...args);
                if (!isIntercepting) {
                    lastLogContent.info = currentLogContent;
                    addLogEntry("info", args);
                }
            }
        };

        console.warn = (...args: any[]) => {
            const currentLogContent = args.map((arg) => String(arg)).join(" ");
            if (currentLogContent !== lastLogContent.warn) {
                originalConsole.warn(...args);
                if (!isIntercepting) {
                    lastLogContent.warn = currentLogContent;
                    addLogEntry("warn", args);
                }
            }
        };

        console.error = (...args: any[]) => {
            const currentLogContent = args.map((arg) => String(arg)).join(" ");
            if (currentLogContent !== lastLogContent.error) {
                originalConsole.error(...args);
                if (!isIntercepting) {
                    lastLogContent.error = currentLogContent;
                    addLogEntry("error", args);
                }
            }
        };
    }

    function addLogEntry(
        level: LogEntry["level"],
        args: any[],
        source: LogEntry["source"] = "console",
    ) {
        if (isIntercepting) {
            return;
        }

        const message = args.map((arg) => String(arg)).join(" ");

        if (
            message.includes("FloatingDevCards:") ||
            message.includes("svelte-dev-floating") ||
            message.includes("floating-console")
        ) {
            return;
        }

        const now = new Date();
        const lastLog = logs[logs.length - 1];
        if (lastLog && lastLog.message === message && lastLog.level === level) {
            return;
        }

        isIntercepting = true;

        try {
            const processedArgs = args.map((arg) => {
                // JSON.stringify(Error) is "{}"; the stack is what matters.
                if (arg instanceof Error) {
                    return {
                        type: "text" as const,
                        content: arg.stack ?? String(arg),
                        expanded: false,
                    };
                }
                if (typeof arg === "object" && arg !== null) {
                    try {
                        const jsonContent = JSON.stringify(arg, null, 2);
                        if (
                            jsonContent.length > 10 &&
                            (jsonContent.includes("{") ||
                                jsonContent.includes("["))
                        ) {
                            const lineCount = jsonContent.split("\n").length;
                            return {
                                type: "json" as const,
                                content: jsonContent,
                                raw: arg,
                                expanded: lineCount <= 6,
                            };
                        }
                    } catch {
                        // If JSON.stringify fails, treat as text
                    }
                }

                return {
                    type: "text" as const,
                    content: String(arg),
                    expanded: false,
                };
            });

            const entry: LogEntry = {
                id: crypto.randomUUID(),
                timestamp: now,
                level,
                args: processedArgs,
                message,
                source,
            };

            logs = [...logs, entry];
            forwardLog({
                id: entry.id,
                level,
                timestamp: now.toISOString(),
                message,
                args: processedArgs.map(({ type, content }) => ({ type, content })),
                url: window.location.pathname + window.location.search,
                source,
            });
            cleanupOldLogs();

            requestAnimationFrame(() => {
                scrollToBottom();
            });
        } catch (error) {
            console.info("error", error);
        } finally {
            isIntercepting = false;
        }
    }

    function cleanupOldLogs() {
        const now = new Date().getTime();
        const sixSecondsAgo = now - 6000;

        if (logs.length > 20) {
            const last20 = logs.slice(-20);
            const older = logs.slice(0, -20);
            const validOlder = older.filter(
                (log) => log.timestamp.getTime() > sixSecondsAgo,
            );
            logs = [...validOlder, ...last20];
        }
    }

    function scrollToBottom() {
        if (logsElement) {
            logsElement.scrollTop = logsElement.scrollHeight;
        }
    }

    function clearLogs() {
        logs = [];
    }

    let levelCounts = $derived({
        all: logs.length,
        log: logs.filter((l) => l.level === "log").length,
        info: logs.filter((l) => l.level === "info").length,
        warn: logs.filter((l) => l.level === "warn").length,
        error: logs.filter((l) => l.level === "error").length,
    });

    let filteredLogs = $derived(
        logFilter === "all"
            ? logs
            : logs.filter((log) => log.level === logFilter),
    );

    function formatTime(date: Date) {
        return date.toLocaleTimeString("en-US", {
            hour12: false,
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
            fractionalSecondDigits: 3,
        });
    }

    function toggleExpansion(logId: string, argIndex: number) {
        logs = logs.map((log) => {
            if (log.id === logId) {
                return {
                    ...log,
                    args: log.args.map((arg, index) => {
                        if (index === argIndex) {
                            return { ...arg, expanded: !arg.expanded };
                        }
                        return arg;
                    }),
                };
            }
            return log;
        });
    }

    function describeJSON(content: string): string {
        try {
            const parsed = JSON.parse(content);
            if (Array.isArray(parsed)) return `Array(${parsed.length})`;
            if (parsed && typeof parsed === "object") {
                const n = Object.keys(parsed).length;
                return `Object, ${n} ${n === 1 ? "key" : "keys"}`;
            }
        } catch {
            // Not parseable, fall through
        }
        return "JSON";
    }

    function getCollapsedPreview(content: string, maxLength = 80): string {
        try {
            const parsed = JSON.parse(content);
            if (Array.isArray(parsed)) {
                return `Array(${parsed.length}) [${parsed
                    .slice(0, 2)
                    .map((v) =>
                        typeof v === "object" ? "{...}" : JSON.stringify(v),
                    )
                    .join(", ")}${parsed.length > 2 ? ", ..." : ""}]`;
            } else if (typeof parsed === "object" && parsed !== null) {
                const keys = Object.keys(parsed);
                const preview = keys
                    .slice(0, 3)
                    .map((key) => {
                        const value = parsed[key];
                        const valueStr =
                            typeof value === "object"
                                ? Array.isArray(value)
                                    ? `[${value.length}]`
                                    : "{...}"
                                : JSON.stringify(value);
                        return `${key}: ${valueStr}`;
                    })
                    .join(", ");
                return `{${preview}${keys.length > 3 ? ", ..." : ""}}`;
            }
        } catch {
            // Fallback to string truncation
        }

        const compactContent = content
            .replace(/\s+/g, " ")
            .replace(/\n/g, " ")
            .trim();

        if (compactContent.length <= maxLength) return compactContent;

        const truncated = compactContent.substring(0, maxLength);
        const lastComma = truncated.lastIndexOf(",");
        const lastColon = truncated.lastIndexOf(":");

        if (lastColon > lastComma && lastColon > maxLength - 20) {
            return truncated.substring(0, lastColon + 1) + " ...";
        } else if (lastComma > maxLength - 20) {
            return truncated.substring(0, lastComma) + ", ...";
        }

        return truncated + "...";
    }

    const escapeHTML = (value: string) =>
        value
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;");

    // One pass over the source: strings (and quoted keys), bare keys from the
    // collapsed preview, literals, numbers, punctuation. Everything is escaped.
    const JSON_TOKEN =
        /("(?:[^"\\]|\\.)*")(\s*:)?|([A-Za-z_$][\w$]*)(?=\s*:)|\b(true|false)\b|\b(null|undefined)\b|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|([{}[\]])|([,:])|(\.\.\.)/g;

    function highlightJSON(source: string): string {
        let out = "";
        let last = 0;
        for (const m of source.matchAll(JSON_TOKEN)) {
            const index = m.index ?? 0;
            out += escapeHTML(source.slice(last, index));
            last = index + m[0].length;
            const [, str, colon, bareKey, bool, nil, num, bracket, punct, dots] = m;
            if (str !== undefined) {
                out += colon
                    ? `<span class="json-key">${escapeHTML(str)}</span><span class="json-colon">${colon}</span>`
                    : `<span class="json-string">${escapeHTML(str)}</span>`;
            } else if (bareKey !== undefined) {
                out += `<span class="json-key">${escapeHTML(bareKey)}</span>`;
            } else if (bool !== undefined) {
                out += `<span class="json-boolean">${bool}</span>`;
            } else if (nil !== undefined) {
                out += `<span class="json-null">${nil}</span>`;
            } else if (num !== undefined) {
                out += `<span class="json-number">${num}</span>`;
            } else if (bracket !== undefined) {
                out += `<span class="json-bracket">${bracket}</span>`;
            } else if (punct !== undefined) {
                out += `<span class="json-${punct === "," ? "comma" : "colon"}">${punct}</span>`;
            } else if (dots !== undefined) {
                out += `<span class="json-null">${dots}</span>`;
            }
        }
        return out + escapeHTML(source.slice(last));
    }

    /* ----------------------------------------
       Copy to clipboard
       ---------------------------------------- */

    let copiedKey = $state<string | null>(null);
    let copiedTimer: ReturnType<typeof setTimeout> | undefined;

    function logToText(log: LogEntry) {
        return log.args.map((arg) => arg.content).join(" ");
    }

    async function copyText(text: string, key: string) {
        try {
            await navigator.clipboard.writeText(text);
        } catch {
            // Clipboard API needs a secure context; plain-http LAN dev falls back.
            const area = document.createElement("textarea");
            area.value = text;
            area.setAttribute("readonly", "");
            area.style.cssText = "position:fixed;opacity:0;pointer-events:none";
            document.body.appendChild(area);
            area.select();
            document.execCommand("copy");
            area.remove();
        }
        copiedKey = key;
        clearTimeout(copiedTimer);
        copiedTimer = setTimeout(() => (copiedKey = null), 1400);
    }

    /* ----------------------------------------
       Motion
       ---------------------------------------- */

    type Filter = (typeof filters)[number];

    let reduceMotion = $state(false);
    let filterDir = $state(1);
    let staggering = $state(false);
    let staggerTimer: ReturnType<typeof setTimeout> | undefined;

    let tabEls = $state<HTMLButtonElement[]>([]);
    let indicator = $state({ x: 0, w: 0, ready: false });

    const ms = (value: number) => (reduceMotion ? 0 : value);
    const vDir = () => (position.startsWith("top") ? -1 : 1);

    const filterLabels: Record<Filter, string> = {
        all: "All",
        log: "Log",
        info: "Info",
        warn: "Warn",
        error: "Error",
    };

    function setFilter(next: Filter) {
        if (next === logFilter) return;
        filterDir =
            filters.indexOf(next) > filters.indexOf(logFilter) ? 1 : -1;
        staggering = true;
        clearTimeout(staggerTimer);
        staggerTimer = setTimeout(() => (staggering = false), 450);
        logFilter = next;
    }

    function handleTabKeydown(event: KeyboardEvent) {
        if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
        event.preventDefault();
        const step = event.key === "ArrowRight" ? 1 : -1;
        const index =
            (filters.indexOf(logFilter) + step + filters.length) %
            filters.length;
        setFilter(filters[index]);
        tabEls[index]?.focus();
    }

    function updateIndicator() {
        const el = tabEls[filters.indexOf(logFilter)];
        if (!el) return;
        const wasReady = indicator.ready;
        indicator = { x: el.offsetLeft, w: el.offsetWidth, ready: wasReady };
        if (!wasReady) {
            requestAnimationFrame(() => (indicator.ready = true));
        }
    }

    // Re-measure the sliding indicator whenever the active tab or the
    // counts (which change tab widths) change, or the panel reopens.
    $effect(() => {
        void logFilter;
        void isVisible;
        void levelCounts.all;
        void levelCounts.log;
        void levelCounts.info;
        void levelCounts.warn;
        void levelCounts.error;
        if (!isVisible) {
            indicator.ready = false;
            return;
        }
        tick().then(updateIndicator);
    });

    /** Panel / pill morph: scale from the anchored corner. */
    function morph(
        node: Element,
        { duration = 420, delay = 0, from = 0.92 }: {
            duration?: number;
            delay?: number;
            from?: number;
        } = {},
    ) {
        const dir = vDir();
        return {
            delay: ms(delay),
            duration: ms(duration),
            easing: quintOut,
            css: (t: number, u: number) => `
                opacity: ${Math.min(1, t * 1.6)};
                transform: translateY(${u * 14 * dir}px) scale(${from + (1 - from) * t});
            `,
        };
    }

    /** Rows slide in from the side the user navigated towards. */
    function rowIn(node: Element, { index = 0 }: { index?: number } = {}) {
        const dx = staggering ? filterDir * 18 : 0;
        const dy = staggering ? 0 : 10;
        return {
            delay: staggering ? ms(Math.min(index, 12) * 22) : 0,
            duration: ms(staggering ? 360 : 420),
            easing: cubicOut,
            css: (t: number, u: number) => `
                opacity: ${t};
                transform: translate(${u * dx}px, ${u * dy}px);
            `,
        };
    }

    function rowOut(_node: Element) {
        const dx = -filterDir * 14;
        return {
            duration: ms(170),
            easing: cubicOut,
            css: (t: number, u: number) => `
                opacity: ${t * t};
                transform: translateX(${u * dx}px) scale(${0.98 + 0.02 * t});
            `,
        };
    }

    function pop(node: Element) {
        return {
            duration: ms(320),
            easing: backOut,
            css: (t: number, u: number) => `
                opacity: ${t};
                transform: translateY(${u * -5}px) scale(${0.7 + 0.3 * t});
            `,
        };
    }
</script>

{#snippet copyButton(text: string, key: string, variant: string, label: string)}
    <button
        type="button"
        class="copy-btn {variant}"
        class:copied={copiedKey === key}
        aria-label={copiedKey === key ? "Copied" : label}
        title={label}
        onclick={(event) => {
            event.stopPropagation();
            copyText(text, key);
        }}
    >
        <span class="copy-icon copy-icon-idle"><Copy size={13} /></span>
        <span class="copy-icon copy-icon-done"><Check size={13} /></span>
        <span class="copy-tip" aria-hidden="true">Copied</span>
    </button>
{/snippet}

{#if isDev}
    <div
        class="sv-console {position}"
        class:is-top={position.startsWith("top")}
    >
        {#if isVisible}
            <section
                class="shell panel"
                aria-label="Console"
                in:morph={{ duration: 520 }}
                out:morph={{ duration: 220, from: 0.96 }}
            >
                <header class="toolbar">
                    <div class="brand">
                        <span class="brand-icon"><Terminal size={14} /></span>
                        <span class="brand-name">Console</span>
                        <span
                            class="live"
                            class:has-errors={levelCounts.error > 0}
                            aria-hidden="true"
                        ></span>
                    </div>

                    <div class="actions">
                        <button
                            type="button"
                            class="text-btn"
                            onclick={clearLogs}
                            disabled={logs.length === 0}
                        >
                            Clear
                        </button>
                        <button
                            type="button"
                            class="icon-btn"
                            aria-label="Minimize console"
                            title="Minimize"
                            onclick={toggleVisibility}
                        >
                            <Minus size={16} />
                        </button>
                    </div>
                </header>

                <div
                    class="tabs"
                    role="tablist"
                    aria-label="Filter logs"
                    tabindex="-1"
                    onkeydown={handleTabKeydown}
                >
                    <span
                        class="indicator"
                        class:ready={indicator.ready}
                        data-level={logFilter}
                        style="transform: translateX({indicator.x}px); width: {indicator.w}px;"
                        aria-hidden="true"
                    ></span>
                    {#each filters as filter, i}
                        <button
                            type="button"
                            role="tab"
                            class="tab"
                            class:active={logFilter === filter}
                            aria-selected={logFilter === filter}
                            tabindex={logFilter === filter ? 0 : -1}
                            data-level={filter}
                            bind:this={tabEls[i]}
                            onclick={() => setFilter(filter)}
                        >
                            {#if filter !== "all"}
                                <span class="tab-dot" aria-hidden="true"></span>
                            {/if}
                            <span class="tab-label">{filterLabels[filter]}</span>
                            <span
                                class="tab-count"
                                class:has-items={levelCounts[filter] > 0}
                            >
                                {#key levelCounts[filter]}
                                    <span class="tab-count-num" in:pop>
                                        {levelCounts[filter]}
                                    </span>
                                {/key}
                            </span>
                        </button>
                    {/each}
                </div>

                <div class="logs" bind:this={logsElement}>
                    {#each filteredLogs as log, index (log.id)}
                        <article
                            class="row"
                            data-level={log.level}
                            animate:flip={{ duration: ms(420), easing: quintOut }}
                            in:rowIn={{ index }}
                            out:rowOut
                        >
                            <span class="row-bar" aria-hidden="true"></span>
                            <time
                                class="time"
                                datetime={log.timestamp.toISOString()}
                            >
                                {formatTime(log.timestamp)}
                            </time>
                            <span class="badge" aria-hidden="true">
                                {log.source === "console"
                                    ? log.level
                                    : log.source === "uncaught"
                                      ? "uncaught"
                                      : "rejected"}
                            </span>
                            <div class="body">
                                <span class="sr-only">{log.level}:</span>
                                {#each log.args as arg, argIndex}
                                    {#if arg.type === "json"}
                                        <div class="json" class:open={arg.expanded}>
                                            <button
                                                type="button"
                                                class="json-toggle"
                                                aria-expanded={arg.expanded}
                                                onclick={() => toggleExpansion(log.id, argIndex)}
                                            >
                                                <span class="chevron">
                                                    <ChevronRight size={12} />
                                                </span>
                                                <span class="json-kind">
                                                    {describeJSON(arg.content)}
                                                </span>
                                                {#if !arg.expanded}
                                                    <span class="json-preview" in:fly={{ x: -6, duration: ms(260), easing: cubicOut }}>
                                                        {@html highlightJSON(getCollapsedPreview(arg.content))}
                                                    </span>
                                                {/if}
                                            </button>
                                            {@render copyButton(arg.content, `${log.id}:${argIndex}`, "json-copy", "Copy JSON")}
                                            {#if arg.expanded}
                                                <pre
                                                    class="json-content"
                                                    transition:slide={{ duration: ms(320), easing: quintOut }}>{@html highlightJSON(arg.content)}</pre>
                                            {/if}
                                        </div>
                                    {:else}
                                        <span class="text">{arg.content}</span>{#if argIndex < log.args.length - 1}{" "}{/if}
                                    {/if}
                                {/each}
                            </div>
                            {@render copyButton(logToText(log), log.id, "row-copy", "Copy log")}
                        </article>
                    {:else}
                        <div
                            class="empty"
                            in:fly={{ y: 8, duration: ms(420), delay: ms(140), easing: quintOut }}
                        >
                            <span class="empty-icon" data-level={logFilter}>
                                <Terminal size={18} />
                            </span>
                            <p class="empty-title">
                                {logFilter === "all"
                                    ? "No logs yet"
                                    : `No ${logFilter} messages`}
                            </p>
                            <p class="empty-hint">
                                Calls to console.log, info, warn and error show up here.
                            </p>
                        </div>
                    {/each}
                </div>

                <footer class="status">
                    <span>
                        Showing
                        <strong>{filteredLogs.length}</strong>
                        of {logs.length}
                    </span>
                    <span class="status-hint">
                        <kbd>←</kbd><kbd>→</kbd> switch filter
                    </span>
                </footer>
            </section>
        {:else}
            <div
                class="shell pill position-menu-container"
                class:dragging={isDragging}
                class:has-errors={levelCounts.error > 0}
                bind:this={pillElement}
                in:morph={{ duration: 460, delay: 60, from: 0.6 }}
                out:morph={{ duration: 160, from: 0.8 }}
                style={isDragging
                    ? `transform: translate(${dragCurrentX - dragStartX}px, ${dragCurrentY - dragStartY}px) scale(1.06);`
                    : ""}
            >
                <button
                    type="button"
                    class="pill-btn main"
                    onclick={toggleVisibility}
                    aria-label="Open console ({logs.length} logs)"
                    title="Open console"
                >
                    <span class="pill-icon">
                        <Terminal size={17} />
                        {#if levelCounts.error > 0}
                            <span class="pill-alert" transition:pop></span>
                        {/if}
                    </span>
                    {#if logs.length > 0}
                        <span
                            class="pill-count"
                            class:has-errors={levelCounts.error > 0}
                            transition:slide={{ axis: "x", duration: ms(300), easing: quintOut }}
                        >
                            {#key logs.length}
                                <span class="pill-count-num" in:pop>{logs.length}</span>
                            {/key}
                        </span>
                    {/if}
                </button>
                <span class="pill-divider" aria-hidden="true"></span>
                <button
                    type="button"
                    class="pill-btn handle"
                    aria-label="Move console"
                    aria-haspopup="menu"
                    aria-expanded={showPositionMenu}
                    title="Drag to move, click to pick a corner"
                    onmousedown={handleMoveButtonDragStart}
                    ontouchstart={handleMoveButtonDragStart}
                    onclick={handlePositionClick}
                >
                    <Move size={15} />
                </button>

                {#if showPositionMenu}
                    <div
                        class="shell menu"
                        role="menu"
                        aria-label="Console position"
                        in:morph={{ duration: 380, from: 0.85 }}
                        out:morph={{ duration: 160, from: 0.92 }}
                    >
                        <p class="menu-title">Dock position</p>
                        <div class="pos-grid">
                            {#each positions as option, i}
                                <button
                                    type="button"
                                    role="menuitemradio"
                                    class="pos"
                                    class:active={position === option}
                                    aria-checked={position === option}
                                    aria-label={option.replace("-", " ")}
                                    title={option.replace("-", " ")}
                                    style="--i: {i}"
                                    onclick={() => selectPosition(option)}
                                >
                                    <span class="pos-screen">
                                        <span class="pos-mark {option}"></span>
                                    </span>
                                </button>
                            {/each}
                        </div>
                    </div>
                {/if}
            </div>
        {/if}
    </div>
{/if}

<style>
    /* ----------------------------------------
       Tokens: flat surface, soft neumorphic depth
       ---------------------------------------- */

    .sv-console {
        --sv-spring: cubic-bezier(0.34, 1.4, 0.64, 1);
        --sv-ease: cubic-bezier(0.22, 1, 0.36, 1);
        --sv-font: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont,
            "Segoe UI", sans-serif;
        --sv-mono: ui-monospace, "SF Mono", "JetBrains Mono", Menlo, Consolas,
            monospace;

        --sv-surface: #29292b;
        --sv-sunken: #252527;
        --sv-light: rgb(255 255 255 / 0.03);
        --sv-dark: rgb(0 0 0 / 0.32);
        --sv-edge: rgb(0 0 0 / 0.35);

        /* raised: lit from top-left; inset: pressed into the surface */
        --sv-raised: -2px -2px 5px var(--sv-light), 2px 2px 6px var(--sv-dark);
        --sv-raised-sm: -1px -1px 2px var(--sv-light),
            1px 1px 3px var(--sv-dark);
        --sv-inset: inset 1px 1px 3px var(--sv-dark),
            inset -1px -1px 2px var(--sv-light);
        --sv-float: 0 1px 0 rgb(255 255 255 / 0.04) inset,
            0 0 0 1px var(--sv-edge), 0 12px 32px -12px rgb(0 0 0 / 0.55),
            0 2px 6px rgb(0 0 0 / 0.25);

        --sv-text: #dcd9d3;
        --sv-muted: #a19d95;
        --sv-faint: #75726c;
        --sv-line: rgb(255 255 255 / 0.045);

        --sv-log: #8f8b84;
        --sv-info: #8aa0b8;
        --sv-warn: #c4a26a;
        --sv-error: #c88a80;
        --sv-tint-warn: rgb(196 162 106 / 0.05);
        --sv-tint-error: rgb(200 138 128 / 0.05);

        --sv-json-key: #c3b8d9;
        --sv-json-string: #a5bf8f;
        --sv-json-number: #d2a17a;
        --sv-json-boolean: #8fb3c4;
        --sv-json-punct: #6f6c66;
        --sv-ok: #a5bf8f;

        position: fixed;
        z-index: 2000000010;
        display: grid;
        font-family: var(--sv-font);
        font-size: 12px;
        line-height: 1.5;
        color: var(--sv-text);
        color-scheme: dark;
        -webkit-font-smoothing: antialiased;
    }

    /* Pill and panel share one grid cell so they cross-fade in place. */
    .sv-console > :global(*) { grid-area: 1 / 1; }

    .sv-console button {
        font: inherit;
        color: inherit;
        background: none;
        border: 0;
        margin: 0;
        padding: 0;
        cursor: pointer;
        -webkit-tap-highlight-color: transparent;
    }

    .sv-console button:focus-visible {
        outline: 2px solid var(--sv-muted);
        outline-offset: 2px;
    }

    .sr-only {
        position: absolute;
        width: 1px;
        height: 1px;
        overflow: hidden;
        clip: rect(0 0 0 0);
        white-space: nowrap;
    }

    /* ----------------------------------------
       Placement
       ---------------------------------------- */

    .sv-console.top-left { top: 16px; left: 16px; place-items: start start; }
    .sv-console.top-right { top: 16px; right: 16px; place-items: start end; }
    .sv-console.top-center { top: 16px; place-items: start center; }
    .sv-console.bottom-left { bottom: 16px; left: 16px; place-items: end start; }
    .sv-console.bottom-right { bottom: 16px; right: 16px; place-items: end end; }
    .sv-console.bottom-center { bottom: 16px; place-items: end center; }

    .sv-console.top-center,
    .sv-console.bottom-center {
        left: 50%;
        transform: translateX(-50%);
    }

    .shell {
        background: var(--sv-surface);
        box-shadow: var(--sv-float);
    }

    /* ----------------------------------------
       Minimized pill
       ---------------------------------------- */

    .pill {
        position: relative;
        display: flex;
        align-items: center;
        gap: 4px;
        height: 44px;
        padding: 5px;
        box-sizing: border-box;
        border-radius: 999px;
        user-select: none;
        transition: transform 0.5s var(--sv-spring);
    }

    .pill.dragging {
        transition: none;
        cursor: grabbing;
    }

    .pill-btn {
        position: relative;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 4px;
        height: 34px;
        min-width: 34px;
        padding: 0 11px !important;
        border-radius: 999px;
        color: var(--sv-muted) !important;
        background: var(--sv-surface) !important;
        box-shadow: var(--sv-raised-sm);
        transition:
            box-shadow 0.2s var(--sv-ease),
            color 0.2s var(--sv-ease);
    }

    .pill-btn:hover { color: var(--sv-text) !important; }
    .pill-btn:active { box-shadow: var(--sv-inset); }

    .pill-btn.handle {
        padding: 0 !important;
        cursor: grab;
        touch-action: none;
    }

    .pill-icon {
        position: relative;
        display: grid;
        place-items: center;
    }

    .pill-alert {
        position: absolute;
        top: -2px;
        right: -3px;
        width: 6px;
        height: 6px;
        border-radius: 999px;
        background: var(--sv-error);
        box-shadow: 0 0 0 2px var(--sv-surface);
    }

    .pill-count {
        display: inline-flex;
        overflow: hidden;
        padding-left: 3px;
        font-family: var(--sv-mono);
        font-size: 11px;
        font-weight: 500;
        font-variant-numeric: tabular-nums;
        color: var(--sv-text);
    }

    .pill-count.has-errors { color: var(--sv-error); }
    .pill-count-num { display: inline-block; }

    .pill-divider { display: none; }

    /* ----------------------------------------
       Position menu
       ---------------------------------------- */

    .menu {
        position: absolute;
        left: 50%;
        width: max-content;
        padding: 10px;
        border-radius: 14px;
        z-index: 1;
        translate: -50% 0;
        transform-origin: bottom center;
    }

    .sv-console:not(.is-top) .menu { bottom: calc(100% + 10px); }
    .sv-console.is-top .menu {
        top: calc(100% + 10px);
        transform-origin: top center;
    }

    .sv-console.top-left .menu,
    .sv-console.bottom-left .menu { left: 0; translate: 0 0; transform-origin: bottom left; }
    .sv-console.top-right .menu,
    .sv-console.bottom-right .menu { left: auto; right: 0; translate: 0 0; transform-origin: bottom right; }
    .sv-console.top-left .menu { transform-origin: top left; }
    .sv-console.top-right .menu { transform-origin: top right; }

    .menu-title {
        margin: 0 2px 8px;
        font-size: 10.5px;
        font-weight: 500;
        letter-spacing: 0.04em;
        text-transform: uppercase;
        color: var(--sv-faint);
    }

    .pos-grid {
        display: grid;
        grid-template-columns: repeat(3, auto);
        gap: 6px;
    }

    .pos {
        display: grid;
        place-items: center;
        width: 44px;
        height: 34px;
        border-radius: 9px;
        background: var(--sv-surface) !important;
        box-shadow: var(--sv-raised-sm);
        animation: sv-pos-in 0.4s var(--sv-ease) both;
        animation-delay: calc(var(--i) * 25ms + 40ms);
        transition: box-shadow 0.2s var(--sv-ease);
    }

    .pos:active,
    .pos.active { box-shadow: var(--sv-inset); }

    .pos-screen {
        position: relative;
        width: 26px;
        height: 16px;
        border-radius: 3px;
        box-shadow: inset 0 0 0 1px var(--sv-faint);
    }

    .pos-mark {
        position: absolute;
        width: 8px;
        height: 3px;
        border-radius: 1px;
        background: var(--sv-faint);
        transition: background-color 0.2s var(--sv-ease);
    }

    .pos:hover .pos-mark { background: var(--sv-muted); }
    .pos.active .pos-mark { background: var(--sv-text); }

    .pos-mark.top-left { top: 3px; left: 3px; }
    .pos-mark.top-center { top: 3px; left: 50%; translate: -50% 0; }
    .pos-mark.top-right { top: 3px; right: 3px; }
    .pos-mark.bottom-left { bottom: 3px; left: 3px; }
    .pos-mark.bottom-center { bottom: 3px; left: 50%; translate: -50% 0; }
    .pos-mark.bottom-right { bottom: 3px; right: 3px; }

    /* ----------------------------------------
       Expanded panel
       ---------------------------------------- */

    .panel {
        position: relative;
        display: flex;
        flex-direction: column;
        width: 560px;
        max-width: calc(100vw - 32px);
        border-radius: 16px;
        overflow: hidden;
        transform-origin: bottom center;
    }

    .sv-console.is-top .panel { transform-origin: top center; }
    .sv-console.bottom-left .panel { transform-origin: bottom left; }
    .sv-console.bottom-right .panel { transform-origin: bottom right; }
    .sv-console.top-left .panel { transform-origin: top left; }
    .sv-console.top-right .panel { transform-origin: top right; }

    .toolbar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        padding: 12px 12px 10px 14px;
    }

    .brand {
        display: flex;
        align-items: center;
        gap: 9px;
        font-weight: 600;
        font-size: 12.5px;
        color: var(--sv-text);
    }

    .brand-icon {
        display: grid;
        place-items: center;
        width: 24px;
        height: 24px;
        border-radius: 7px;
        color: var(--sv-muted);
        box-shadow: var(--sv-raised-sm);
    }

    /* A recessed status lamp, not a glowing dot */
    .live {
        width: 7px;
        height: 7px;
        border-radius: 999px;
        background: #7f9877;
        box-shadow: inset 0 1px 1px rgb(0 0 0 / 0.35);
        transition: background-color 0.3s var(--sv-ease);
    }

    .live.has-errors { background: var(--sv-error); }

    .actions {
        display: flex;
        align-items: center;
        gap: 8px;
        flex-shrink: 0;
    }

    .text-btn,
    .icon-btn {
        height: 28px;
        border-radius: 8px;
        color: var(--sv-muted) !important;
        background: var(--sv-surface) !important;
        box-shadow: var(--sv-raised-sm);
        transition: box-shadow 0.2s var(--sv-ease), color 0.2s var(--sv-ease),
            opacity 0.2s var(--sv-ease);
    }

    .text-btn {
        padding: 0 12px !important;
        font-weight: 500;
    }

    .icon-btn {
        display: grid;
        place-items: center;
        width: 28px;
    }

    .text-btn:hover:not(:disabled),
    .icon-btn:hover { color: var(--sv-text) !important; }

    .text-btn:active:not(:disabled),
    .icon-btn:active { box-shadow: var(--sv-inset); }

    .text-btn:disabled {
        opacity: 0.45;
        box-shadow: none;
        cursor: default;
    }

    /* ----------------------------------------
       Filter tabs: sunken track, raised knob
       ---------------------------------------- */

    .tabs {
        position: relative;
        display: flex;
        gap: 2px;
        margin: 0 12px 12px;
        padding: 4px;
        border-radius: 11px;
        background: var(--sv-sunken);
        box-shadow: var(--sv-inset);
        overflow-x: auto;
        scrollbar-width: none;
        outline: none;
    }

    .tabs::-webkit-scrollbar { display: none; }

    .indicator {
        position: absolute;
        top: 4px;
        bottom: 4px;
        left: 0;
        border-radius: 8px;
        background: var(--sv-surface);
        box-shadow: var(--sv-raised-sm);
        pointer-events: none;
    }

    .indicator.ready {
        transition:
            transform 0.45s var(--sv-spring),
            width 0.45s var(--sv-spring);
    }

    .tab {
        --lvl: var(--sv-muted);
        position: relative;
        z-index: 1;
        display: inline-flex;
        flex: 1 0 auto;
        align-items: center;
        justify-content: center;
        gap: 6px;
        padding: 5px 10px !important;
        border-radius: 8px;
        color: var(--sv-faint) !important;
        white-space: nowrap;
        transition: color 0.25s var(--sv-ease);
    }

    .tab[data-level="log"] { --lvl: var(--sv-log); }
    .tab[data-level="info"] { --lvl: var(--sv-info); }
    .tab[data-level="warn"] { --lvl: var(--sv-warn); }
    .tab[data-level="error"] { --lvl: var(--sv-error); }

    .tab:hover { color: var(--sv-muted) !important; }
    .tab.active { color: var(--sv-text) !important; }

    .tab-label { font-weight: 500; }

    .tab-dot {
        width: 5px;
        height: 5px;
        border-radius: 999px;
        background: var(--lvl);
        opacity: 0.55;
        transition: opacity 0.25s var(--sv-ease);
    }

    .tab.active .tab-dot { opacity: 1; }

    .tab-count {
        display: inline-grid;
        font-family: var(--sv-mono);
        font-size: 10.5px;
        text-align: center;
        font-variant-numeric: tabular-nums;
        color: var(--sv-faint);
    }

    .tab-count-num { display: inline-block; }

    .tab[data-level="error"] .tab-count.has-items,
    .tab[data-level="warn"] .tab-count.has-items { color: var(--lvl); }

    /* ----------------------------------------
       Log rows: recessed well
       ---------------------------------------- */

    .logs {
        position: relative;
        height: min(380px, 52vh);
        margin: 0 12px;
        border-radius: 10px;
        overflow-x: hidden;
        overflow-y: auto;
        overscroll-behavior: contain;
        background: var(--sv-sunken);
        box-shadow: var(--sv-inset);
        font-family: var(--sv-mono);
        font-size: 11.5px;
        line-height: 1.6;
        scrollbar-width: thin;
        scrollbar-color: var(--sv-faint) transparent;
    }

    .row {
        --lvl: var(--sv-log);
        position: relative;
        display: grid;
        grid-template-columns: auto auto minmax(0, 1fr);
        align-items: start;
        gap: 10px;
        width: 100%;
        box-sizing: border-box;
        padding: 7px 40px 7px 14px;
        border-bottom: 1px solid var(--sv-line);
        transition: background-color 0.2s var(--sv-ease);
    }

    .row:hover { background-color: rgb(255 255 255 / 0.018); }

    .row:last-child { border-bottom: 0; }

    .row[data-level="info"] { --lvl: var(--sv-info); }
    .row[data-level="warn"] { --lvl: var(--sv-warn); background: var(--sv-tint-warn); }
    .row[data-level="error"] { --lvl: var(--sv-error); background: var(--sv-tint-error); }

    .row-bar {
        position: absolute;
        top: 0;
        bottom: 0;
        left: 0;
        width: 2px;
        background: var(--lvl);
        opacity: 0;
    }

    .row[data-level="warn"] .row-bar,
    .row[data-level="error"] .row-bar { opacity: 0.7; }

    .time {
        color: var(--sv-faint);
        font-size: 10.5px;
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
    }

    .badge {
        min-width: 34px;
        font-family: var(--sv-font);
        font-size: 10px;
        font-weight: 600;
        line-height: 18px;
        letter-spacing: 0.03em;
        text-transform: uppercase;
        color: var(--lvl);
    }

    .body {
        min-width: 0;
        color: var(--sv-text);
    }

    .row[data-level="warn"] .text,
    .row[data-level="error"] .text { color: var(--lvl); }

    .text {
        white-space: pre-wrap;
        word-break: break-word;
    }

    /* ----------------------------------------
       JSON: small raised card inside the well
       ---------------------------------------- */

    .json {
        position: relative;
        margin: 5px 0 2px;
        border-radius: 8px;
        background: var(--sv-surface);
        box-shadow: var(--sv-raised-sm);
        overflow: hidden;
    }

    .json-toggle {
        display: flex;
        align-items: center;
        gap: 8px;
        width: 100%;
        padding: 5px 36px 5px 10px !important;
        text-align: left;
        color: var(--sv-muted) !important;
    }

    .json-toggle:hover { color: var(--sv-text) !important; }

    .chevron {
        display: grid;
        place-items: center;
        flex-shrink: 0;
        transition: transform 0.35s var(--sv-spring);
    }

    .json.open .chevron { transform: rotate(90deg); }

    .json-kind {
        flex-shrink: 0;
        font-family: var(--sv-font);
        font-size: 11px;
        font-weight: 500;
    }

    .json-preview {
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        color: var(--sv-text);
    }

    .json-content {
        margin: 0;
        padding: 8px 12px 10px;
        max-height: 280px;
        overflow: auto;
        border-top: 1px solid var(--sv-line);
        font: inherit;
        white-space: pre;
        color: var(--sv-text);
    }

    .sv-console :global(.json-key) { color: var(--sv-json-key); font-weight: 500; }
    .sv-console :global(.json-string) { color: var(--sv-json-string); }
    .sv-console :global(.json-number) { color: var(--sv-json-number); }
    .sv-console :global(.json-boolean) { color: var(--sv-json-boolean); }
    .sv-console :global(.json-null) {
        color: var(--sv-faint);
        font-style: italic;
    }
    .sv-console :global(.json-bracket),
    .sv-console :global(.json-comma),
    .sv-console :global(.json-colon) { color: var(--sv-json-punct); }

    /* ----------------------------------------
       Empty state
       ---------------------------------------- */

    .empty {
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 4px;
        height: 100%;
        box-sizing: border-box;
        padding: 24px;
        text-align: center;
        font-family: var(--sv-font);
    }

    .empty-icon {
        display: grid;
        place-items: center;
        width: 42px;
        height: 42px;
        margin-bottom: 10px;
        border-radius: 999px;
        color: var(--sv-faint);
        background: var(--sv-surface);
        box-shadow: var(--sv-raised);
    }

    .empty-title {
        margin: 0;
        font-size: 13px;
        font-weight: 500;
        color: var(--sv-muted);
    }

    .empty-hint {
        margin: 0;
        max-width: 32ch;
        color: var(--sv-faint);
    }

    /* ----------------------------------------
       Status bar
       ---------------------------------------- */

    .status {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        padding: 10px 14px 12px;
        font-size: 11px;
        color: var(--sv-faint);
    }

    .status strong {
        font-family: var(--sv-mono);
        font-weight: 500;
        color: var(--sv-muted);
    }

    .status-hint {
        display: inline-flex;
        align-items: center;
        gap: 4px;
    }

    /* Physical keycaps */
    .status kbd {
        display: inline-grid;
        place-items: center;
        min-width: 17px;
        height: 17px;
        padding: 0 3px;
        border-radius: 4px;
        font-family: var(--sv-font);
        font-size: 10px;
        color: var(--sv-muted);
        background: var(--sv-surface);
        box-shadow: var(--sv-raised-sm);
    }

    .status kbd:last-of-type { margin-right: 4px; }

    /* ----------------------------------------
       Copy buttons: hidden until hover, raised key that presses on click
       ---------------------------------------- */

    .copy-btn {
        position: absolute;
        z-index: 2;
        display: grid;
        place-items: center;
        width: 24px;
        height: 24px;
        border-radius: 7px;
        color: var(--sv-faint) !important;
        background: var(--sv-surface) !important;
        box-shadow: var(--sv-raised-sm);
        opacity: 0;
        transform: translateX(4px) scale(0.85);
        pointer-events: none;
        transition:
            opacity 0.2s var(--sv-ease),
            transform 0.35s var(--sv-spring),
            box-shadow 0.2s var(--sv-ease),
            color 0.2s var(--sv-ease);
    }

    .row-copy { top: 5px; right: 8px; }
    .json-copy { top: 3px; right: 4px; width: 22px; height: 22px; }

    .row:hover > .row-copy,
    .row:focus-within > .row-copy,
    .json:hover > .json-copy,
    .json:focus-within > .json-copy,
    .copy-btn.copied {
        opacity: 1;
        transform: none;
        pointer-events: auto;
    }

    /* Hovering a JSON card hands the copy affordance to the card. */
    .row:has(.json:hover) > .row-copy:not(.copied) {
        opacity: 0;
        transform: translateX(4px) scale(0.85);
    }

    .copy-btn:hover { color: var(--sv-text) !important; }
    .copy-btn:active { box-shadow: var(--sv-inset); transform: scale(0.94); }

    .copy-btn.copied {
        color: var(--sv-ok) !important;
        box-shadow: var(--sv-inset);
    }

    .copy-icon {
        grid-area: 1 / 1;
        display: grid;
        place-items: center;
        transition:
            opacity 0.2s var(--sv-ease),
            transform 0.4s var(--sv-spring);
    }

    .copy-icon :global(svg) { width: 13px; height: 13px; }

    .copy-icon-done {
        opacity: 0;
        transform: scale(0.4) rotate(-25deg);
    }

    .copy-btn.copied .copy-icon-idle {
        opacity: 0;
        transform: scale(0.5);
    }

    .copy-btn.copied .copy-icon-done {
        opacity: 1;
        transform: none;
    }

    .copy-tip {
        position: absolute;
        right: calc(100% + 6px);
        padding: 2px 7px;
        border-radius: 6px;
        font-family: var(--sv-font);
        font-size: 10.5px;
        font-weight: 500;
        white-space: nowrap;
        color: var(--sv-ok);
        background: var(--sv-surface);
        box-shadow: var(--sv-raised-sm);
        opacity: 0;
        transform: translateX(6px);
        pointer-events: none;
        transition:
            opacity 0.2s var(--sv-ease),
            transform 0.35s var(--sv-spring);
    }

    .copy-btn.copied .copy-tip {
        opacity: 1;
        transform: none;
    }

    @keyframes sv-pos-in {
        from { opacity: 0; transform: translateY(3px); }
    }

    @media (prefers-reduced-motion: reduce) {
        .sv-console *,
        .sv-console *::before,
        .sv-console *::after {
            animation: none !important;
            transition: none !important;
        }
    }

    @media (forced-colors: active) {
        .shell { background: Canvas; border: 1px solid CanvasText; }
        .indicator { background: Highlight; }
    }

    /* ----------------------------------------
       Small screens
       ---------------------------------------- */

    @media (max-width: 600px) {
        .sv-console.top-left,
        .sv-console.bottom-left { left: 12px; }
        .sv-console.top-right,
        .sv-console.bottom-right { right: 12px; }
        .sv-console.top-left,
        .sv-console.top-right,
        .sv-console.top-center { top: 12px; }
        .sv-console.bottom-left,
        .sv-console.bottom-right,
        .sv-console.bottom-center { bottom: 12px; }

        .panel { max-width: calc(100vw - 24px); }
        .row { grid-template-columns: auto minmax(0, 1fr); padding: 7px 36px 7px 12px; gap: 8px; }
        .badge { display: none; }
        .status-hint { display: none; }
    }
</style>
