---
name: octopus-review
description: Review your working changes, or a pull request, with Mergwell.
---

Run a Mergwell code review. What to review depends on `$ARGUMENTS`:

## A pull request — when `$ARGUMENTS` is a PR number or PR URL

Call the `octopus_review_pr` tool with `pr` set to `$ARGUMENTS` and `repoPath` set to the current repository root. Mergwell reviews the PR server-side and posts its findings as comments on the pull request. This is asynchronous, so tell the user the review has started and that findings will appear on the PR. The repository must already be connected to Mergwell.

## Working changes — when `$ARGUMENTS` is empty

Call the `octopus_review_changes` tool with `repoPath` set to the current repository root, so Mergwell reviews the uncommitted (then staged) diff. Present the findings grouped by severity, then offer to fix the highest-severity items.

If the token is missing, run `octopus_status` and tell the user to add an `oct_` token to the plugin config.
