# Mergwell — editor plugin

Bring [Mergwell](https://octopus-review.ai) AI code review into your editor. This repo is both:

- an **MCP server** (`@octp/mcp`) that exposes Mergwell as tools, and
- a **plugin** for the **Cursor** and **Claude** marketplaces that wires the server in.

## Tools

| Tool | What it does |
|---|---|
| `octopus_status` | Verify the connection and show which Mergwell org your token belongs to. |
| `octopus_review_changes` | Review your working changes. Pass a `diff`, or a `repoPath` and it runs `git diff` for you. Returns findings + a summary. |
| `octopus_review_pr` | Trigger a full server-side review of an open pull/merge request; Mergwell posts findings as comments on the PR. Pass a PR number or URL. |
| `octopus_ask` | Ask Mergwell about your code or a past review (answers use your indexed repos + review history). |

## Skills & commands

- **`/octopus-review`** — review your working changes, or pass a PR number/URL to review a pull request.
- **autofix** skill — say "mergwell autofix" to scan your open PRs for Mergwell review-bot comments, apply the fixes, push, and re-trigger review.

## Get a token

The tools authenticate with a Mergwell **org API token** (`oct_...`):

```bash
npx @octp/cli login
```

or create one in your [octopus-review.ai](https://octopus-review.ai) settings. Put it in the plugin's config (never in a repo).

## Install

**Cursor** — install "Mergwell Code Review" from the marketplace, then set your `OCTOPUS_TOKEN` in the plugin config.

**Claude** — add this marketplace and install the plugin:

```bash
claude plugin marketplace add octopusreview/octopus-plugin
claude plugin install octopus-review
```

then set your token when prompted (stored as a sensitive user config value).

**Any MCP client** — run the server directly:

```bash
OCTOPUS_TOKEN=oct_... npx -y github:octopusreview/octopus-plugin
```

## Config

| Variable | Required | Default |
|---|---|---|
| `OCTOPUS_TOKEN` | yes | — |
| `OCTOPUS_API_URL` | no | `https://octopus-review.ai` (set this for self-hosted Mergwell) |

## Develop

```bash
npm install
npm run build
OCTOPUS_TOKEN=oct_... node build/index.js   # a stdio MCP server
```

MIT licensed. Mergwell itself is a separate product; this plugin only calls its public API on your behalf.
