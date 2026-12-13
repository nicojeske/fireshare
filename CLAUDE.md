# Fireshare (fork)

This is the `nicojeske/fireshare` fork of `fireshare-app/fireshare`. Claude works only on the fork: issues, PRs, comments and pushes go to `nicojeske/fireshare`, and upstream is never read or written through `gh` or the web. Every `gh` call passes `--repo nicojeske/fireshare`. The only upstream access is `git fetch`/`merge` from the `upstream` remote, for the upstream sync (see the `resolve-upstream-conflicts` skill). `.claude/hooks/guard-fork-only.py` enforces this.

## Agent skills

### Asking the user

When a skill needs an answer from the user (grilling sessions, `/grill-me`, `/grill-with-docs`, `/triage`, `/to-spec`, and the mattpocock skills generally), ask with the `AskUserQuestion` tool, not in plain text. Lead with the recommended option, marked "(Recommended)". Fall back to plain text only for open-ended answers that no set of options can capture.

This overrides any text format a skill prescribes. The `grilling` skill's ❓/➡️ round format, for example, is never written out as text: each question in a round goes through `AskUserQuestion` (at most 4 per call; split bigger rounds over several calls). Put the facts the questions depend on in a short message first.

### Issue tracker

Issues live in GitHub Issues on the fork `nicojeske/fireshare`, never upstream. See `docs/agents/issue-tracker.md`.

### Triage labels

Default vocabulary: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` and `docs/adr/` at the repo root, created lazily. See `docs/agents/domain.md`.
