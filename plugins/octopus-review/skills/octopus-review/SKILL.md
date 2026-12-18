---
name: octopus-review
description: Use Octopus to review the user's code changes and answer questions about their code or past reviews. Use when the user asks for a review, is about to open a PR, or asks what Octopus found.
---

# Octopus code review

Octopus (octopus-review.ai) is an AI code reviewer that catches security issues, real bugs, and design problems. This skill drives the Octopus MCP tools.

## When to use

- The user asks to "review my changes", "review this", or "have Octopus look at this".
- Before opening a pull request.
- The user asks a question about their code or a previous Octopus review.

## Setup (first run)

The tools need an Octopus org API token in the plugin config (`OCTOPUS_TOKEN`, an `oct_...` value). If a tool reports the token is missing, tell the user to create one with `octp login` — installing the Octopus CLI first if needed (`curl -fsSL https://octopus-review.ai/install.sh | bash`) — or from their octopus-review.ai settings and add it to the plugin's config. Run `octopus_status` to confirm the connection and which organization it points at.

## Reviewing changes

Prefer letting Octopus read the diff itself: call `octopus_review_changes` with `repoPath` set to the repository root, and it runs `git diff` for you (working changes, then staged). If you already have a specific unified diff, pass it as `diff` instead. Present the findings grouped by severity and offer to fix the highest-severity ones.

## Answering questions

Use `octopus_ask` for questions about the codebase or past reviews. Pass the returned `conversationId` back on follow-ups to keep context.
