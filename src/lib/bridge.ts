// Forwards captured logs to the sv-console Vite plugin (sv-console/vite), which
// keeps them in memory and serves them to AI agents over MCP. When the plugin
// isn't installed the health probe fails once and forwarding turns itself off.

export const BRIDGE_BASE = "/__sv-console";

export interface LogPayload {
    id: string;
    level: "log" | "info" | "warn" | "error";
    timestamp: string;
    message: string;
    args: Array<{ type: "json" | "text"; content: string }>;
    url: string;
    source?: "console" | "uncaught" | "unhandledrejection";
}

type BridgeState = "unknown" | "probing" | "on" | "off";

const MAX_QUEUE = 200;
const FLUSH_DELAY = 250;

// Captured at module load so a future fetch interceptor never sees our traffic.
const nativeFetch: typeof fetch | undefined =
    typeof fetch === "function" ? fetch.bind(globalThis) : undefined;

let state: BridgeState = "unknown";
let queue: LogPayload[] = [];
let timer: ReturnType<typeof setTimeout> | undefined;

export function forwardLog(payload: LogPayload) {
    if (state === "off" || !nativeFetch) return;
    queue.push(payload);
    if (queue.length > MAX_QUEUE) queue = queue.slice(-MAX_QUEUE);
    clearTimeout(timer);
    timer = setTimeout(flush, FLUSH_DELAY);
}

async function probe(): Promise<boolean> {
    state = "probing";
    try {
        const res = await nativeFetch!(`${BRIDGE_BASE}/health`, {
            cache: "no-store",
        });
        const ok = res.ok && (await res.json())?.name === "sv-console";
        state = ok ? "on" : "off";
    } catch {
        state = "off";
    }
    if (state === "off") queue = [];
    return state === "on";
}

async function flush() {
    if (state === "probing") {
        timer = setTimeout(flush, FLUSH_DELAY);
        return;
    }
    if (state === "unknown" && !(await probe())) return;
    if (state !== "on" || queue.length === 0) return;

    const batch = queue;
    queue = [];
    try {
        await nativeFetch!(`${BRIDGE_BASE}/logs`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(batch),
            keepalive: true,
        });
    } catch {
        // Dev server restarting; drop this batch rather than retry forever.
    }
}
