---
name: octopus-review
description: Use Mergwell to review the user's code changes and answer questions about their code or past reviews. Use when the user asks for a review, is about to open a PR, or asks what Mergwell found.
---

# Mergwell code review

Mergwell (octopus-review.ai) is an AI code reviewer that catches security issues, real bugs, and design problems. This skill drives the Mergwell MCP tools.

## When to use

- The user asks to "review my changes", "review this", or "have Mergwell look at this" (or the older "have Octopus look at this").
- Before opening a pull request.
- The user asks a question about their code or a previous Mergwell review.

## Setup (first run)

The tools need a Mergwell org API token in the plugin config (`OCTOPUS_TOKEN`, an `oct_...` value). If a tool reports the token is missing, tell the user to create one with `npx @octp/cli login` (or from their octopus-review.ai settings) and add it to the plugin's config. Run `octopus_status` to confirm the connection and which organization it points at.

## Reviewing changes

Prefer letting Mergwell read the diff itself: call `octopus_review_changes` with `repoPath` set to the repository root, and it runs `git diff` for you (working changes, then staged). If you already have a specific unified diff, pass it as `diff` instead. Present the findings grouped by severity and offer to fix the highest-severity ones.

## Answering questions

Use `octopus_ask` for questions about the codebase or past reviews. Pass the returned `conversationId` back on follow-ups to keep context.
