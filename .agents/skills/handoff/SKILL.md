---
name: handoff
description: >-
  Write or resume a staged handoff file in .agents/handoffs/ between workflow
  phases or sessions instead of compacting context mid-task. Use when finishing
  a stage (investigation, plan, implementation, verification), handing off to a
  fresh session, or resuming from an existing handoff note.
argument-hint: 'What will the next session focus on?'
---

# Staged handoff

Keep long-running work sharp across phases and sessions by writing a compact,
verifiable state file in `.agents/handoffs/<YYYY-MM-DD>-<slug>.md` (gitignored).

## Write a handoff

1. Gather exact repository state before writing:
   - `git status --short --branch` and `git rev-parse HEAD`
   - Exact file paths touched or inspected, plus any ignored report paths (`.e2e/runs/latest/...`, `test/test-results/...`)
2. If the user states what the next session will focus on, tailor the note to that focus.
3. Reference existing artifacts (specs, plans, ADRs, issues, PRs, commits, diffs) by path or URL instead of duplicating their contents, and redact any secrets, tokens, passwords, or PII.
4. Write `.agents/handoffs/<YYYY-MM-DD>-<slug>.md` with only load-bearing state:

   ```markdown
   # Handoff: <short goal>

   - **Updated**: <ISO timestamp>
   - **Branch / HEAD**: `<branch>` @ `<40-char SHA>` (`clean` | `dirty`)
   - **Goal**: <one-sentence target outcome>

   ## Suggested skills & docs

   - `<skill or doc path>` — <why the next session needs it>

   ## Decisions & constraints

   - <resolved decisions that must not be reopened>

   ## Verified facts & checks

   - `<command>` -> `<pass/fail + key count>` (at `<SHA or working tree>`)

   ## Key files & artifacts

   - `path/to/file` — <what changed or why it matters>

   ## Next step

   1. <concrete first action for the next session>

   ## Open questions / blockers

   - <none, or exact blocker>
   ```

5. Confirm `git status --short` shows no untracked handoff file (`.agents/handoffs/` is ignored).

**Done when**: a fresh session reading only the handoff file and the referenced paths can resume the next step immediately without re-investigating prior phases.

## Verify a merge and production deployment

1. Run `gh pr view <pr> --json state,baseRefName,mergeCommit,url`. Require `MERGED` into `main` and record `mergeCommit.oid`.
2. Run `gh run list --workflow deploy-site.yml --json databaseId,displayTitle,createdAt,url` to locate the candidate deployment.
3. Run `gh run view <id> --json conclusion,jobs`. Require `success` for the run, `build_site`, `deploy_workers`, and both the deploy and smoke steps. A skipped step does not count.
4. Run `gh run view <id> --web` and record the full **Code baseline** SHA from the deployment summary. The workflow's `headSha` can differ.
5. Run `curl -fsS https://sionrbot.xyz/.well-known/deploy.json` and confirm `codeSha` matches the deployed SHA. Run `git fetch origin main` and require `git merge-base --is-ancestor <merge-sha> <deployed-sha>` to succeed before reporting the PR live.

## Resume from a handoff

1. Read the named file in `.agents/handoffs/` (or list `.agents/handoffs/` to find the latest).
2. Re-verify `git status --short --branch` and `git rev-parse HEAD` against the handoff's recorded branch and SHA; if either drifted, inspect `git log --oneline <recorded>..HEAD` before acting.
3. Load only the suggested skills/docs and files under **Key files & artifacts** that bear on the next step, then execute **Next step**.

**Done when**: recorded state is verified against live Git state and work continues from the handoff's next step.
