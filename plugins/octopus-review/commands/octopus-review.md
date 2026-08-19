---
name: octopus-review
description: Review your current working changes with Octopus.
---

Run an Octopus code review on the current working changes.

Call the `octopus_review_changes` tool with `repoPath` set to the current repository root, so Octopus reviews the uncommitted (then staged) diff. Present the findings grouped by severity, then offer to fix the highest-severity items.
