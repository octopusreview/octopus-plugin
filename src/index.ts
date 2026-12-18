#!/usr/bin/env node
/**
 * Octopus MCP server — lets an in-editor agent (Cursor, Claude Code, etc.) use
 * Octopus (octopus-review.ai) code review from the editor.
 *
 * Config (env):
 *   OCTOPUS_TOKEN     required — an org API token ("oct_..."), created via the
 *                     Octopus CLI (`octp login`) or the dashboard.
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
      return "Unauthorized — check that OCTOPUS_TOKEN is a valid org API token (oct_...). Create one with `octp login` (Octopus CLI).";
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
      "OCTOPUS_TOKEN is not set. Add your Octopus org API token (oct_...) to the plugin config. Create one with `octp login` (install the Octopus CLI: `curl -fsSL https://octopus-review.ai/install.sh | bash`) or from octopus-review.ai settings.",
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

// ── octopus_review_pr ───────────────────────────────────────────────────────
/** Parse a PR argument that is either a bare number or a full PR/MR URL. */
function parsePrRef(pr: string): { prNumber: number; remoteUrl?: string } {
  const trimmed = pr.trim();
  if (/^#?\d+$/.test(trimmed)) return { prNumber: Number(trimmed.replace(/^#/, "")) };
  // github: /owner/repo/pull/N · bitbucket: /owner/repo/pull-requests/N · gitlab: /owner/repo/-/merge_requests/N
  const m = /^(https?:\/\/[^/]+\/.+?)\/(?:pull|pull-requests|-\/merge_requests)\/(\d+)/.exec(trimmed);
  if (m) return { prNumber: Number(m[2]), remoteUrl: m[1] };
  throw new Error(`Could not read "${pr}" as a PR number or PR URL.`);
}

/** Read the `origin` remote URL of a local git repo. */
async function originUrl(cwd: string): Promise<string> {
  const out = (await execFileAsync("git", ["-C", cwd, "remote", "get-url", "origin"])).stdout.trim();
  if (!out) throw new Error(`no "origin" remote in ${cwd}`);
  return out;
}

server.registerTool(
  "octopus_review_pr",
  {
    title: "Review a pull request with Octopus",
    description:
      "Trigger a full Octopus review of an open pull/merge request. Octopus reviews it server-side and posts findings as comments on the PR. This is asynchronous — it returns once the review has started, not with the findings. Pass `pr` as a number (with `repoPath` or `repoId` to locate the repo) or as a full PR URL (GitHub/GitLab/Bitbucket). The repository must already be connected to Octopus.",
    inputSchema: {
      pr: z.string().describe('PR/MR number (e.g. "42") or a full PR URL (GitHub/GitLab/Bitbucket).'),
      repoPath: z
        .string()
        .optional()
        .describe(
          "Path to the local git repo whose `origin` remote resolves the Octopus repo. Defaults to the current directory. Ignored when `repoId` or a PR URL is given.",
        ),
      repoId: z.string().optional().describe("Octopus repository id, to skip remote-based resolution."),
    },
  },
  async ({ pr, repoPath, repoId }): Promise<ToolResult> => {
    const missing = requireToken();
    if (missing) return missing;

    let prNumber: number;
    let remoteUrl: string | undefined;
    try {
      ({ prNumber, remoteUrl } = parsePrRef(pr));
    } catch (e) {
      return err(e instanceof Error ? e.message : String(e));
    }

    // Resolve the Octopus repository id (explicit id > PR-URL remote > local origin remote).
    let id = repoId;
    if (!id) {
      try {
        const url = remoteUrl ?? (await originUrl(repoPath || process.cwd()));
        const res = await octopus(`/api/cli/repos/by-remote?url=${encodeURIComponent(url)}`);
        if (!res.ok) return err(await errorFor(res));
        id = ((await res.json()) as { id?: string }).id;
      } catch (e) {
        return err(`Could not resolve the Octopus repo: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    if (!id) return err("Could not determine the Octopus repository id — pass `repoId` or a `repoPath` inside a connected repo.");

    try {
      const res = await octopus(`/api/cli/repos/${id}/review`, {
        method: "POST",
        body: JSON.stringify({ prNumber }),
      });
      if (!res.ok) return err(await errorFor(res));
      return ok(
        `🐙 Review started for PR #${prNumber}. Octopus is reviewing it now and will post its findings as comments on the pull request.`,
      );
    } catch (e) {
      return err(`Could not start the review: ${e instanceof Error ? e.message : String(e)}`);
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
