# Issue tracker: GitHub (fork `nicojeske/fireshare`)

Issues and specs for this repo live as GitHub issues on the fork **`nicojeske/fireshare`**. Use the `gh` CLI for all operations.

**Always pass `--repo nicojeske/fireshare`** (or use `repos/nicojeske/fireshare` in `gh api` paths), reads included. This checkout also has an `upstream` remote (`fireshare-app/fireshare`): never read its issues or PRs and never write to it. `.claude/hooks/guard-fork-only.py` blocks any `gh` command without the fork's `--repo` and anything that names upstream.

## Conventions

- **Create an issue**: `gh issue create --repo nicojeske/fireshare --title "..." --body "..."`. Use a heredoc for multi-line bodies.
- **Read an issue**: `gh issue view <number> --repo nicojeske/fireshare --json number,title,body,labels,comments`.
- **List issues**: `gh issue list --repo nicojeske/fireshare --state open --json number,title,body,labels,comments --jq '[.[] | {number, title, body, labels: [.labels[].name], comments: [.comments[].body]}]'` with appropriate `--label` and `--state` filters.
- **Make an issue a sub-issue of a parent**: `gh issue create --repo nicojeske/fireshare --parent <parent> ...`, or `gh issue edit <parent> --repo nicojeske/fireshare --add-sub-issue <child>` afterwards. Fallback: `gh api --method POST repos/nicojeske/fireshare/issues/<parent>/sub_issues -F sub_issue_id=<child-db-id>` (database id, as in **Blocking** below). Without sub-issues, put `Part of #<parent>` at the top of the child body.
- **Comment on an issue**: `gh issue comment <number> --repo nicojeske/fireshare --body "..."`
- **Apply / remove labels**: `gh issue edit <number> --repo nicojeske/fireshare --add-label "..."` / `--remove-label "..."`
- **Close**: `gh issue close <number> --repo nicojeske/fireshare --comment "..."`

## Pull requests as a triage surface

**PRs as a request surface: no.** _(Set to `yes` if this repo treats external PRs as feature requests; `/triage` reads this flag.)_

When set to `yes`, PRs run through the same labels and states as issues, using the `gh pr` equivalents (always with `--repo nicojeske/fireshare`):

- **Read a PR**: `gh pr view <number> --repo nicojeske/fireshare --comments` and `gh pr diff <number> --repo nicojeske/fireshare` for the diff.
- **List external PRs for triage**: `gh api --paginate 'repos/nicojeske/fireshare/pulls?state=open' --jq '.[] | select(.author_association | IN("OWNER","MEMBER","COLLABORATOR") | not) | {number, title, author: .user.login, author_association, labels: [.labels[].name]}'`.
- **Comment / label / close**: `gh pr comment`, `gh pr edit --add-label`/`--remove-label`, `gh pr close`, each with `--repo nicojeske/fireshare`.

GitHub shares one number space across issues and PRs, so a bare `#42` may be either: resolve with `gh pr view 42 --repo nicojeske/fireshare` and fall back to `gh issue view 42 --repo nicojeske/fireshare`.

## When a skill says "publish to the issue tracker"

Create a GitHub issue on `nicojeske/fireshare`.

## When a skill says "fetch the relevant ticket"

Read it as in **Read an issue** above.

## Wayfinding operations

Used by `/wayfinder`. The **map** is a single issue with **child** issues as tickets.

- **Map**: a single issue labelled `wayfinder:map`, holding the Notes / Decisions-so-far / Fog body. `gh issue create --repo nicojeske/fireshare --label wayfinder:map`.
- **Child ticket**: an issue linked to the map as a GitHub sub-issue (see **Make an issue a sub-issue of a parent**). Where sub-issues aren't enabled, add the child to a task list in the map body and put `Part of #<map>` at the top of the child body. Labels: `wayfinder:<type>` (`research`/`prototype`/`grilling`/`task`). Once claimed, the ticket is assigned to the driving dev.
- **Blocking**: GitHub's **native issue dependencies**, the canonical, UI-visible representation. Add an edge with `gh api --method POST repos/nicojeske/fireshare/issues/<child>/dependencies/blocked_by -F issue_id=<blocker-db-id>`, where `<blocker-db-id>` is the blocker's numeric **database id** (`gh api repos/nicojeske/fireshare/issues/<n> --jq .id`, _not_ the `#number` or `node_id`). GitHub reports `issue_dependencies_summary.blocked_by` (open blockers only, the live gate). Where dependencies aren't available, fall back to a `Blocked by: #<n>, #<n>` line at the top of the child body. A ticket is unblocked when every blocker is closed.
- **Downstream query**: the tickets a ticket blocks, in one call: `gh api repos/nicojeske/fireshare/issues/<n>/dependencies/blocking --jq '.[] | "\(.number) \(.title)"'`.
- **Frontier query**: list the map's open children (`gh issue list --repo nicojeske/fireshare --state open`, scoped to the map's sub-issues / task list), drop any with an open blocker (`issue_dependencies_summary.blocked_by > 0`, or an open issue in the `Blocked by` line) or an assignee; first in map order wins.
- **Claim**: `gh issue edit <n> --repo nicojeske/fireshare --add-assignee @me`, the session's first write.
- **Resolve**: `gh issue comment <n> --repo nicojeske/fireshare --body "<answer>"`, then `gh issue close <n> --repo nicojeske/fireshare`, then append a context pointer (gist + link) to the map's Decisions-so-far. Then run the **Downstream query** and read the body of every ticket it returns: correct anything in it that the decision contradicts, and hand it any inputs the decision produced.
