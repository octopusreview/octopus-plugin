# Octopus Code Review

AI code review from [Octopus](https://octopus-review.ai), in your editor.

- **Review your changes** — `octopus_review_changes` runs an Octopus review on your working diff and returns findings + a summary. It can run `git diff` for you (pass `repoPath`) or take a `diff` directly.
- **Ask Octopus** — `octopus_ask` answers questions about your code and past reviews.
- **Check setup** — `octopus_status` shows which org your token belongs to.

Or run `/octopus-review` to review the current working changes.

## Setup

Add your Octopus org API token (`oct_...`) to the plugin config. Create one with `octp login` (install the CLI: `curl -fsSL https://octopus-review.ai/install.sh | bash`) or in your octopus-review.ai settings. Then run `octopus_status` to confirm.

The token is passed to a local process as an environment variable and is never stored in this repo.
