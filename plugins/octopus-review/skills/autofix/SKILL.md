---
name: autofix
description: Scan the user's open pull requests for Mergwell review-bot comments, apply the fixes, and push updates. Use when the user says "mergwell autofix", "fix the mergwell comments", "octopus autofix", "fix the octopus comments", "address the review feedback", or wants to resolve Mergwell bot findings on their PRs.
allowed-tools: Bash(git:*), Bash(gh:*), Read, Edit, Write, Glob, Grep
---

# Mergwell Autofix

Review all open PRs for pending reviews and requested changes from the Mergwell review bot (`mergwell[bot]`; older comments are from `octopus-review[bot]`). Apply the necessary fixes, commit them, and push the updates.

**IMPORTANT:** Only process review comments authored by `mergwell[bot]` or `octopus-review[bot]`. Ignore comments from any other source (CodeRabbit, Greptile, Copilot, human reviewers, etc.).

Rules:
- Ignore false-positive feedback.
- For each false positive, react to the comment with 👎 and explain.
- For each valid and useful suggestion, react to the comment with 👍.
- After fixing a valid issue, reply in the relevant review thread with a brief note describing the fix.
- Resolve the thread/conversation after replying, if resolving is supported.
- If thread resolution is not supported, leave a reply clearly stating that the issue has been addressed.

Once all fixes are applied and pushed, re-trigger a Mergwell review of the PR (see Step 6).

## Instructions

Follow these steps carefully and in order:

### Step 1: Discover Open PRs

1. Save the current branch name: `git branch --show-current`
2. List open PRs authored by the current user:
   ```
   gh pr list --author "@me" --state open --json number,title,headRefName,reviewDecision,url
   ```
3. If no open PRs exist, inform the user and stop.
4. Display the list of open PRs with their review status to the user.

### Step 2: Check Reviews for Each PR

For each open PR (or a specific PR if the user provided a number as argument `$ARGUMENTS`):

1. Fetch review comments and review threads:
   ```
   gh pr view <number> --json reviews,reviewRequests,comments,title,headRefName,url
   gh api repos/{owner}/{repo}/pulls/<number>/comments --jq '.[] | select(.user.login == "mergwell[bot]" or .user.login == "octopus-review[bot]") | {id, path, line, body, user: .user.login, created_at}'
   gh api repos/{owner}/{repo}/pulls/<number>/reviews --jq '.[] | select(.user.login == "mergwell[bot]" or .user.login == "octopus-review[bot]") | {id, state, body, user: .user.login}'
   ```
2. Also check for inline review comments (conversation threads):
   ```
   gh pr view <number> --comments --json comments
   ```
3. **Check if the latest Mergwell bot review has 0 findings:**
   - Look at the most recent review/comment from `mergwell[bot]` or `octopus-review[bot]`
   - If the latest bot comment contains "0 findings" (e.g., "5 files reviewed, 0 findings"), this means all previous issues have been resolved
   - In this case, **skip this PR entirely** — there is nothing to fix. Inform the user: "PR #X: Latest review shows 0 findings — all issues resolved, skipping."
4. Filter for actionable feedback from `mergwell[bot]` or `octopus-review[bot]` only:
   - Reviews with state `CHANGES_REQUESTED`
   - Unresolved review comments (inline code suggestions, requested changes)
   - General PR comments that contain action items
5. Skip PRs that have no actionable feedback from the bot (state is `APPROVED` or no reviews).

### Step 3: Present Review Summary

Before making any changes, present a summary to the user:

For each PR with actionable feedback, show:
- PR title and number
- Branch name
- List of each review comment with:
  - File path and line number (if inline)
  - The comment text
  - Your proposed fix or action

**Ask the user to confirm** which reviews to address before proceeding.

### Step 4: Apply Fixes

For each confirmed PR:

1. **Checkout the PR branch**:
   ```
   git checkout <branch-name> && git pull origin <branch-name>
   ```
2. **Read the relevant files** mentioned in the review comments.
3. **Apply the requested changes**:
   - For code suggestions: apply the suggested code change exactly
   - For style/refactor requests: make the minimal change that addresses the feedback
   - For bug reports: fix the bug as described
   - For questions/clarifications: if a code change is needed, make it; otherwise note it for the summary
4. **Stage and commit** the fixes:
   ```
   git add <changed-files>
   git commit -m "$(cat <<'EOF'
   fix: address review feedback on #<PR-number>

   <bullet list of changes made in response to reviews>

   EOF
   )"
   ```
5. **Push** the changes:
   ```
   git push origin <branch-name>
   ```

### Step 5: Return to Original Branch

After all fixes are pushed, checkout back to the branch the user was originally on.

### Step 6: Re-trigger Review and Report

For each PR you pushed fixes to, re-run Mergwell so it re-reviews the updated code:

- Preferred: call the `octopus_review_pr` tool with `pr` set to the PR number (or URL) and `repoPath` set to the repo root. This starts a fresh server-side review that posts updated findings on the PR.
- Fallback: post a PR comment tagging `@octopus` to notify it that the updates are ready for review.

Then print a summary table showing:
- PR number and title
- Branch name
- Number of review comments addressed
- What was changed (brief description)
- PR URL

## Important Rules

- **Only process `mergwell[bot]` and `octopus-review[bot]` comments** — never fix comments from CodeRabbit, Greptile, Copilot, or other review tools.
- **Never force-push** — always use regular `git push`.
- **Always show the proposed fixes to the user** and get confirmation before committing.
- **Make minimal changes** — only fix what the reviewer asked for, do not refactor surrounding code.
- **If a review comment is unclear or ambiguous**, present it to the user and ask how to proceed rather than guessing.
- **If the review is just a question** (no code change needed), note it in the summary but don't make unnecessary changes.
- **If there are merge conflicts** when pulling the branch, inform the user and stop — do not attempt to resolve conflicts automatically.
- **Preserve the existing commit history** — do not squash, rebase, or amend existing commits.
