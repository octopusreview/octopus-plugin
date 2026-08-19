#!/usr/bin/env node
/**
 * Octopus MCP server — lets an in-editor agent (Cursor, Claude Code, etc.) use
 * Octopus (octopus-review.ai) code review from the editor.
 *
 * Config (env):
 *   OCTOPUS_TOKEN     required — an org API token ("oct_..."), created via the
 *                     Octopus CLI (`npx @octp/cli login`) or the dashboard.
 *   OCTOPUS_API_URL   optional — defaults to https://octopus-review.ai.
 *
 * All logging goes to stderr; stdout is reserved for the MCP protocol.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const API_URL = (process.env.OCTOPUS_API_URL || "https://octopus-review.ai").replace(/\/+$/, "");
const TOKEN = process.env.OCTOPUS_TOKEN || "";
const MAX_DIFF_BYTES = 512 * 1024; // matches the server's cli-limits

type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean };
const ok = (text: string): ToolResult => ({ content: [{ type: "text", text }] });
const err = (text: string): ToolResult => ({ content: [{ type: "text", text }], isError: true });

/** Authenticated fetch against the Octopus API. Never logs the token. */
async function octopus(path: string, init?: RequestInit): Promise<Response> {
  return fetch(`${API_URL}${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${TOKEN}`,
      "content-type": "application/json",
      ...(init?.headers as Record<string, string> | undefined),
    },
  });
}

/** Map the common Octopus error statuses to a human message. */
async function errorFor(res: Response): Promise<string> {
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    /* non-JSON */
  }
  const msg =
    body && typeof body === "object" && "message" in body
      ? String((body as { message?: unknown }).message)
      : body && typeof body === "object" && "error" in body
        ? String((body as { error?: unknown }).error)
        : res.statusText;
  switch (res.status) {
    case 401:
      return "Unauthorized — check that OCTOPUS_TOKEN is a valid org API token (oct_...). Create one with `npx @octp/cli login`.";
    case 402:
      return `Blocked: ${msg} (add credits or your own provider key in Octopus settings).`;
    case 409:
      return `${msg || "A review is already running for this pull request."}`;
    case 413:
      return "The diff is too large for a single review (max 512KB). Review a smaller change set.";
    default:
      return `Octopus API error (${res.status}): ${msg}`;
  }
}

function requireToken(): ToolResult | null {
  if (!TOKEN) {
    return err(
      "OCTOPUS_TOKEN is not set. Add your Octopus org API token (oct_...) to the plugin config. Create one with `npx @octp/cli login` or from octopus-review.ai settings.",
    );
  }
  return null;
}

const server = new McpServer({ name: "octopus", version: "0.1.0" });

// ── octopus_status ──────────────────────────────────────────────────────────
server.registerTool(
  "octopus_status",
  {
    title: "Octopus status",
    description:
      "Check the Octopus connection and show which organization the current API token belongs to. Use this to verify setup.",
    inputSchema: {},
  },
  async (): Promise<ToolResult> => {
    const missing = requireToken();
    if (missing) return missing;
    try {
      const res = await octopus("/api/cli/me");
      if (!res.ok) return err(await errorFor(res));
      const data = (await res.json()) as {
        user?: { name?: string; email?: string };
        organization?: { name?: string; slug?: string; repoCount?: number; memberCount?: number };
      };
      const o = data.organization;
      return ok(
        `Connected to Octopus as ${data.user?.email ?? "unknown"}.\n` +
          `Organization: ${o?.name ?? "?"} (${o?.slug ?? "?"}) — ${o?.repoCount ?? 0} repos, ${o?.memberCount ?? 0} members.`,
      );
    } catch (e) {
      return err(`Could not reach Octopus at ${API_URL}: ${e instanceof Error ? e.message : String(e)}`);
    }
  },
);

// ── octopus_review_changes ──────────────────────────────────────────────────
server.registerTool(
  "octopus_review_changes",
  {
    title: "Review current changes with Octopus",
    description:
      "Run an Octopus code review on a unified diff (uncommitted/working changes). Pass `diff` directly, or pass `repoPath` and Octopus will run `git diff` for you. Returns findings and a summary.",
    inputSchema: {
      diff: z.string().optional().describe("A unified diff to review. If omitted, repoPath is used to run git diff."),
      repoPath: z
        .string()
        .optional()
        .describe("Path to a git repo. Used only when `diff` is omitted; runs `git diff HEAD` (falls back to staged)."),
      title: z.string().optional().describe("Optional title/context for the change set."),
      model: z.string().optional().describe("Optional Octopus model id to review with (defaults to the org's default)."),
    },
  },
  async ({ diff, repoPath, title, model }): Promise<ToolResult> => {
    const missing = requireToken();
    if (missing) return missing;

    let unified = diff;
    if (!unified) {
      const cwd = repoPath || process.cwd();
      try {
        let out = (await execFileAsync("git", ["-C", cwd, "diff", "HEAD"], { maxBuffer: MAX_DIFF_BYTES * 2 })).stdout;
        if (!out.trim()) {
          out = (await execFileAsync("git", ["-C", cwd, "diff", "--staged"], { maxBuffer: MAX_DIFF_BYTES * 2 })).stdout;
        }
        unified = out;
      } catch (e) {
        return err(`Could not run git diff in "${cwd}": ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    if (!unified || !unified.trim()) {
      return err("No changes to review — the diff is empty (nothing uncommitted or staged).");
    }
    if (Buffer.byteLength(unified, "utf8") > MAX_DIFF_BYTES) {
      return err("The diff is too large for a single review (max 512KB). Review a smaller change set.");
    }

    try {
      const res = await octopus("/api/cli/review-local", {
        method: "POST",
        body: JSON.stringify({ diff: unified, ...(title ? { title } : {}), ...(model ? { model } : {}) }),
      });
      if (!res.ok) return err(await errorFor(res));
      const data = (await res.json()) as {
        summary?: string;
        model?: string;
        findings?: Array<Record<string, unknown>>;
      };
      const findings = data.findings ?? [];
      const lines: string[] = [];
      lines.push(data.summary?.trim() || "Review complete.");
      lines.push("");
      if (findings.length === 0) {
        lines.push("No findings.");
      } else {
        lines.push(`Findings (${findings.length}):`);
        for (const f of findings) {
          const sev = String(f.severity ?? f.level ?? "").toUpperCase();
          const file = f.filePath ?? f.file ?? "";
          const line = f.lineNumber ?? f.line ?? "";
          const loc = file ? ` ${file}${line ? `:${line}` : ""}` : "";
          const msg = f.title ?? f.message ?? f.description ?? "";
          lines.push(`- ${sev ? `[${sev}]` : ""}${loc} ${msg}`.replace(/\s+/g, " ").trim());
        }
      }
      if (data.model) lines.push(`\n(model: ${data.model})`);
      return ok(lines.join("\n"));
    } catch (e) {
      return err(`Review failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  },
);

// ── octopus_ask ─────────────────────────────────────────────────────────────
server.registerTool(
  "octopus_ask",
  {
    title: "Ask Octopus",
    description:
      "Ask Octopus a question about your code or a past review. Octopus answers with context from your indexed repositories and review history.",
    inputSchema: {
      question: z.string().describe("The question to ask."),
      conversationId: z.string().optional().describe("Continue a previous conversation by passing its id."),
      repoId: z.string().optional().describe("Optional Octopus repository id to scope the answer to."),
    },
  },
  async ({ question, conversationId, repoId }): Promise<ToolResult> => {
    const missing = requireToken();
    if (missing) return missing;
    try {
      const res = await octopus("/api/cli/chat", {
        method: "POST",
        body: JSON.stringify({ message: question, ...(conversationId ? { conversationId } : {}), ...(repoId ? { repoId } : {}) }),
      });
      if (!res.ok) return err(await errorFor(res));

      // A blocked response comes back as JSON, not a stream.
      const ctype = res.headers.get("content-type") || "";
      if (ctype.includes("application/json")) {
        const body = (await res.json()) as { blocked?: boolean; message?: string };
        return body?.message ? err(body.message) : err("Request was blocked.");
      }

      // Otherwise it's an SSE stream of delta events — buffer them.
      const text = await res.text();
      let answer = "";
      let convId = conversationId;
      for (const block of text.split("\n\n")) {
        const dataLine = block.split("\n").find((l) => l.startsWith("data:"));
        if (!dataLine) continue;
        try {
          const evt = JSON.parse(dataLine.slice(5).trim()) as { type?: string; text?: string; id?: string };
          if (evt.type === "delta" && evt.text) answer += evt.text;
          else if (evt.type === "conversation_id" && evt.id) convId = evt.id;
        } catch {
          /* skip non-JSON keepalives */
        }
      }
      if (!answer.trim()) return err("Octopus returned an empty answer.");
      return ok(`${answer.trim()}${convId ? `\n\n(conversationId: ${convId})` : ""}`);
    } catch (e) {
      return err(`Ask failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  },
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(`Octopus MCP server running (api: ${API_URL})`);
}

main().catch((e) => {
  console.error("Fatal:", e);
  process.exit(1);
});
