// sv-console Vite plugin: collects the logs that the floating console captures
// in the browser and exposes them to AI agents through an MCP endpoint on the
// dev server (Streamable HTTP transport, JSON responses, no dependencies).
//
//   // vite.config.ts
//   import { svConsole } from "sv-console/vite";
//   export default defineConfig({ plugins: [sveltekit(), svConsole()] });
//
// Then point an MCP client at http://localhost:5173/__sv-console/mcp

import type { IncomingMessage, ServerResponse } from "node:http";
import type { Plugin, ViteDevServer } from "vite";
import { BRIDGE_BASE, type LogPayload } from "./bridge.js";
import { VERSION } from "./version.js";

export interface SvConsoleOptions {
    /** Max logs kept in memory. Oldest are dropped first. Default 500. */
    maxLogs?: number;
    /** Print the MCP URL when the dev server starts. Default true. */
    announce?: boolean;
}

const SUPPORTED_PROTOCOLS = ["2025-11-25", "2025-06-18", "2025-03-26"];
const MAX_BODY = 1024 * 1024;

type JsonRpcId = string | number | null;
interface JsonRpcRequest {
    jsonrpc: "2.0";
    id?: JsonRpcId;
    method: string;
    params?: Record<string, unknown>;
}

const LEVELS = ["log", "info", "warn", "error"] as const;

const TOOLS = [
    {
        name: "get_logs",
        description:
            "Read console logs captured from the app running in the browser (newest last). Includes console.log/info/warn/error plus uncaught errors and unhandled promise rejections.",
        inputSchema: {
            type: "object",
            properties: {
                level: {
                    type: "string",
                    enum: [...LEVELS],
                    description: "Only return logs of this level.",
                },
                search: {
                    type: "string",
                    description: "Case-insensitive text the log message must contain.",
                },
                since: {
                    type: "string",
                    description: "ISO timestamp; only logs after it.",
                },
                limit: {
                    type: "number",
                    description: "Max logs to return (default 50, max 500).",
                },
            },
        },
        annotations: { readOnlyHint: true },
    },
    {
        name: "get_errors",
        description:
            "Shortcut for the most recent errors: console.error calls, uncaught exceptions (with stack) and unhandled promise rejections.",
        inputSchema: {
            type: "object",
            properties: {
                limit: {
                    type: "number",
                    description: "Max errors to return (default 20).",
                },
            },
        },
        annotations: { readOnlyHint: true },
    },
    {
        name: "clear_logs",
        description:
            "Clear the logs stored on the dev server, e.g. before reproducing a bug so only fresh output is returned.",
        inputSchema: { type: "object", properties: {} },
        annotations: { destructiveHint: false, idempotentHint: true },
    },
];

export function svConsole(options: SvConsoleOptions = {}): Plugin {
    const maxLogs = options.maxLogs ?? 500;
    let logs: LogPayload[] = [];

    function store(batch: unknown) {
        if (!Array.isArray(batch)) return;
        for (const item of batch) {
            if (
                item &&
                typeof item === "object" &&
                typeof item.message === "string" &&
                LEVELS.includes(item.level)
            ) {
                logs.push(item as LogPayload);
            }
        }
        if (logs.length > maxLogs) logs = logs.slice(-maxLogs);
    }

    function formatLogs(list: LogPayload[]) {
        if (list.length === 0) return "No logs captured.";
        return list
            .map((log) => {
                const head = `[${log.timestamp}] ${log.level.toUpperCase()}${
                    log.source && log.source !== "console" ? ` (${log.source})` : ""
                } ${log.url}`;
                const body = log.args.map((a) => a.content).join(" ");
                return `${head}\n${body}`;
            })
            .join("\n\n");
    }

    function clampLimit(value: unknown, fallback: number) {
        const n = typeof value === "number" && Number.isFinite(value) ? value : fallback;
        return Math.max(1, Math.min(500, Math.floor(n)));
    }

    function callTool(name: string, args: Record<string, unknown>) {
        if (name === "get_logs") {
            let list = logs;
            if (typeof args.level === "string") {
                list = list.filter((l) => l.level === args.level);
            }
            if (typeof args.search === "string" && args.search) {
                const q = args.search.toLowerCase();
                list = list.filter((l) =>
                    l.args.some((a) => a.content.toLowerCase().includes(q)),
                );
            }
            if (typeof args.since === "string") {
                const since = Date.parse(args.since);
                if (!Number.isNaN(since)) {
                    list = list.filter((l) => Date.parse(l.timestamp) > since);
                }
            }
            const limit = clampLimit(args.limit, 50);
            const page = list.slice(-limit);
            return {
                content: [{ type: "text", text: formatLogs(page) }],
                structuredContent: { total: list.length, returned: page.length, logs: page },
            };
        }
        if (name === "get_errors") {
            const list = logs.filter((l) => l.level === "error");
            const page = list.slice(-clampLimit(args.limit, 20));
            return {
                content: [{ type: "text", text: formatLogs(page) }],
                structuredContent: { total: list.length, returned: page.length, logs: page },
            };
        }
        if (name === "clear_logs") {
            const cleared = logs.length;
            logs = [];
            return {
                content: [{ type: "text", text: `Cleared ${cleared} logs.` }],
                structuredContent: { cleared },
            };
        }
        return null;
    }

    function handleRpc(msg: JsonRpcRequest): object | null {
        const id = msg.id ?? null;
        const ok = (result: object) => ({ jsonrpc: "2.0", id, result });
        const fail = (code: number, message: string) => ({
            jsonrpc: "2.0",
            id,
            error: { code, message },
        });

        // Notifications (no id) never get a response.
        if (msg.id === undefined) return null;

        switch (msg.method) {
            case "initialize": {
                const requested = msg.params?.protocolVersion;
                const protocolVersion =
                    typeof requested === "string" && SUPPORTED_PROTOCOLS.includes(requested)
                        ? requested
                        : SUPPORTED_PROTOCOLS[0];
                return ok({
                    protocolVersion,
                    capabilities: { tools: { listChanged: false } },
                    serverInfo: { name: "sv-console", version: VERSION },
                    instructions:
                        "Logs come from the app open in the developer's browser. Call clear_logs, ask the user to reproduce the issue, then get_errors / get_logs.",
                });
            }
            case "ping":
                return ok({});
            case "tools/list":
                return ok({ tools: TOOLS });
            case "tools/call": {
                const name = String(msg.params?.name ?? "");
                const args = (msg.params?.arguments ?? {}) as Record<string, unknown>;
                const result = callTool(name, args);
                return result ? ok(result) : fail(-32602, `Unknown tool: ${name}`);
            }
            default:
                return fail(-32601, `Method not found: ${msg.method}`);
        }
    }

    function readBody(req: IncomingMessage): Promise<string> {
        return new Promise((resolve, reject) => {
            let size = 0;
            const chunks: Buffer[] = [];
            req.on("data", (chunk: Buffer) => {
                size += chunk.length;
                if (size > MAX_BODY) {
                    reject(new Error("Body too large"));
                    req.destroy();
                    return;
                }
                chunks.push(chunk);
            });
            req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
            req.on("error", reject);
        });
    }

    // Block DNS-rebinding: browsers always send Origin, so a foreign one is rejected.
    function isAllowedOrigin(req: IncomingMessage) {
        const origin = req.headers.origin;
        if (!origin) return true;
        try {
            const { hostname } = new URL(origin);
            return (
                hostname === "localhost" ||
                hostname === "127.0.0.1" ||
                hostname === "[::1]" ||
                hostname === req.headers.host?.split(":")[0]
            );
        } catch {
            return false;
        }
    }

    function send(res: ServerResponse, status: number, body?: unknown) {
        res.statusCode = status;
        if (body === undefined) {
            res.end();
            return;
        }
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify(body));
    }

    async function middleware(
        req: IncomingMessage,
        res: ServerResponse,
        next: () => void,
    ) {
        const path = req.url?.split("?")[0];
        if (!path?.startsWith(BRIDGE_BASE)) return next();
        if (!isAllowedOrigin(req)) return send(res, 403, { error: "Forbidden origin" });

        try {
            if (path === `${BRIDGE_BASE}/health` && req.method === "GET") {
                return send(res, 200, { name: "sv-console", version: VERSION, logs: logs.length });
            }

            if (path === `${BRIDGE_BASE}/logs` && req.method === "POST") {
                store(JSON.parse(await readBody(req)));
                return send(res, 204);
            }

            if (path === `${BRIDGE_BASE}/mcp`) {
                if (req.method === "GET") return send(res, 405); // no server-initiated SSE stream
                if (req.method === "DELETE") return send(res, 200);
                if (req.method !== "POST") return send(res, 405);

                const parsed = JSON.parse(await readBody(req));
                const messages: JsonRpcRequest[] = Array.isArray(parsed) ? parsed : [parsed];
                const replies = messages.map(handleRpc).filter(Boolean);
                if (replies.length === 0) return send(res, 202);
                return send(res, 200, Array.isArray(parsed) ? replies : replies[0]);
            }
        } catch {
            return send(res, 400, {
                jsonrpc: "2.0",
                id: null,
                error: { code: -32700, message: "Parse error" },
            });
        }

        return send(res, 404);
    }

    return {
        name: "sv-console",
        apply: "serve",
        configureServer(server: ViteDevServer) {
            server.middlewares.use(middleware);

            if (options.announce === false) return;
            server.httpServer?.once("listening", () => {
                setTimeout(() => {
                    const base = server.resolvedUrls?.local[0]?.replace(/\/$/, "");
                    if (!base) return;
                    server.config.logger.info(
                        `  \x1b[32m➜\x1b[0m  \x1b[1msv-console MCP\x1b[0m: \x1b[36m${base}${BRIDGE_BASE}/mcp\x1b[0m`,
                    );
                }, 50);
            });
        },
    };
}

export default svConsole;
