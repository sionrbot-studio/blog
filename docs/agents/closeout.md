# Delivery closeout

Use this process for PR delivery, local branch synchronization, and task branch cleanup.
A clean working tree, a merged PR, a published release, and a synchronized local branch are separate conditions.

## 1. Verify delivery and authorized release state

1. **Before merging**: record PR number, repository, target branch, and latest head SHA. Confirm review and required checks (`verify`, `title`) cover that exact SHA; if head moves, repeat affected checks. Merge only within user authorization, using an expected-head check when supported.
2. **After merging**: record both final PR head SHA and actual merge SHA. Inspect PR-triggered `verify` and `title` runs for failures, cancellations, or missing required jobs (workflow completion alone is not success). Ordinary pushes to `main` do not re-trigger CI.
3. **Classify release state** per [Releasing Sionrbot blog](../releasing.md): awaiting promotion, awaiting software version PR, fixed software candidate, or approved content candidate.
   - **Software version PR (`release`)**: record head and merge SHAs separately; confirm the release tag resolves to the merge SHA.
   - **Content dispatch (`release`)**: record full input SHA, execution ref, software tag baseline, run ID, and attempt (no new software Release is created).
4. **Inspect delivery targets independently**: verify `prepare` (validation + both builds from the current attempt), software publication (when applicable), Pages deploy/smoke, personal mirror eligibility/push/target-SHA, and Workers deploy/smoke as separate results. Verify fixed candidates against live `release` HEAD, mark superseded candidates skipped, and report single-target deployments separately. Back-merge completion does not certify deployment.
5. **Respect authorization boundaries**: ordinary feature/promotion merges and open version PRs do not authorize production deployment. Wait for authorized work to reach its endpoint before syncing; report pending cutover, approval, recovery, or back-merge work separately.

**Done when**: every authorized merge, check, publication, and deployment step has reached its endpoint and its exact SHAs/outcomes are recorded. If anything fails or remains pending, stop and report that state instead of claiming delivery complete.

## 2. Synchronize local branch and clean task branches

1. Inspect `git status --short --branch`, `git branch -vv`, and `git worktree list --porcelain`. Preserve unrelated changes and branches. Require a clean working tree before switching or syncing; if local changes or divergence block syncing, preserve them and report the blocker (never reset, discard, or auto-stash user work).
2. Fetch, review incoming commits, and fast-forward the target branch (default `origin`/`main`):

   ```sh
   git fetch origin
   git log --oneline main..origin/main
   git switch main
   git merge --ff-only origin/main
   ```

3. **Clean only proven task branches**: before deleting a branch, confirm (a) its PR is `MERGED` into the intended repo and target branch (a closed unmerged PR is not evidence), (b) the merge commit is in the synchronized target, (c) the branch tip matches the recorded PR head SHA, and (d) no worktree uses it. Preserve branches with unverified or newer commits.
   - **Local delete**: `git branch -D` is permitted for squash-merged branches only after (a)–(d) pass.
   - **Remote delete**: verify the live remote tip still matches the recorded head SHA and delete with a lease tied to that SHA; if the remote branch is already gone, prune its stale tracking ref.

**Done when**: the local target branch is fast-forwarded to the remote tip and only proven task branches have been removed.

## 3. Final read-only verification and report

Run from the repository root (requires Git, authenticated `gh`, and remote read access):

```sh
node scripts/check-closeout.ts --pr <PR_NUMBER>               # add --base release for software version PRs
node scripts/check-closeout.ts --run <RUN_ID> --base release  # for content deployment runs
```

- `--pr` and `--run` are mutually exclusive. Optional flags: `--remote <name>` (default `origin`), `--base <branch>` (default `main`), `--expect-ancestor <40-char SHA>` (e.g., published tag commit during back-merge).
- The script is strictly read-only and emits JSON covering repository state, `main`/`release` divergence, live remote state, PR metadata, and workflow/job snapshots (`prepare`, `pages`, `mirror`, `workers`).

| Exit | Meaning                                                                                      |
| ---- | -------------------------------------------------------------------------------------------- |
| `0`  | Working tree clean/synced and candidate is in base history (PR mode also requires `MERGED`). |
| `1`  | One or more of those repository/PR conditions is incomplete.                                 |
| `2`  | Check could not run (invalid args, auth, or network failure).                                |

- Exit `0` is **not** branch-deletion approval and does **not** certify CI, browser tests, release publication, deployment, or smoke checks—evaluate those independently from the recorded SHAs and jobs.
- Compare the local target SHA against the **live remote** SHA (not just a cached tracking ref). If the remote advanced during closeout, inspect the new commits and repeat affected sync/verification steps; unrelated commits do not authorize new merges or publication.

**Done when**: exit `0` is verified against the live remote SHA and the final report states observation time, local and live remote SHAs, separate outcomes for PR merge, candidate checks, software publication, both deployments/smoke, back-merge, synchronization, branch cleanup, preserved branches, and any pending work or blockers. (Synchronization holds as of the recorded observation time.)
