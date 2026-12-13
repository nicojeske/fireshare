#!/usr/bin/env python3
"""PreToolUse guard: Claude works only on the fork nicojeske/fireshare.

Nothing may be read from or written to upstream fireshare-app/fireshare through
gh or the web. Blocks (exit 2, reason on stderr):
  - any gh command (read or write, including gh api GETs, gh search, gh repo
    view/set-default) that names fireshare-app/fireshare
  - repo-scoped gh commands (pr, issue, label, release, run, workflow, ...)
    without --repo nicojeske/fireshare (or GH_REPO=nicojeske/fireshare): gh's
    default repo may resolve to upstream, so reads must be pinned too
  - gh api paths with {owner}/{repo} placeholders; gh api writes to anything
    but repos/nicojeske/fireshare
  - git push to the upstream remote or a fireshare-app URL; pointing origin
    at upstream
  - WebFetch of fireshare-app/fireshare URLs (github.com, api, raw, ...)

Still allowed, because the resolve-upstream-conflicts skill needs them:
git fetch/merge/log/diff/show against the `upstream` remote.

Heredoc bodies are skipped and quotes are respected, so text inside a heredoc
or a quoted argument is never mistaken for a command.
"""
import json
import re
import shlex
import sys

FORK = "nicojeske/fireshare"
UPSTREAM_RE = re.compile(r"fireshare-app/fireshare", re.I)

# gh groups whose commands act on one repository (default: gh's default repo)
REPO_GROUPS = {"pr", "issue", "label", "release", "run", "workflow", "secret",
               "variable", "cache", "browse", "ruleset", "attestation"}
# gh repo subcommands that act on a repo, defaulting to gh's default repo
REPO_TARGET_SUBS = {"view", "edit", "delete", "archive", "unarchive", "rename",
                    "sync", "deploy-key", "autolink"}
REPO_WRITE_SUBS = REPO_TARGET_SUBS - {"view"}
WRAPPERS = {"env", "command", "exec", "sudo", "time", "nohup", "xargs"}
SHELLS = {"bash", "sh", "zsh", "fish"}
OPERATORS = set(";&|()<>`")


def strip_heredocs(command):
    """Drop heredoc bodies: their text is data, not commands."""
    out, pending = [], []
    for line in command.split("\n"):
        if pending:
            term, dash = pending[0]
            if (line.strip() if dash else line) == term:
                pending.pop(0)
            continue
        out.append(line)
        for m in re.finditer(r"<<(-?)\s*(['\"]?)([A-Za-z_][\w.-]*)\2", line):
            pending.append((m.group(3), m.group(1) == "-"))
    return "\n".join(out)


def fallback_segments(command):
    for part in re.split(r"\|\||&&|[;|\n&]|\$\(|`|\)", command):
        try:
            tokens = shlex.split(part, comments=True)
        except ValueError:
            tokens = part.split()
        if tokens:
            yield tokens


def raw_segments(command):
    command = strip_heredocs(command).replace("\\\n", " ").replace("\n", " ; ")
    lex = shlex.shlex(command, posix=True, punctuation_chars="".join(OPERATORS))
    lex.whitespace_split = True
    try:
        tokens = list(lex)
    except ValueError:
        yield from fallback_segments(command)
        return
    seg = []
    for tok in tokens:
        if tok and set(tok) <= OPERATORS:
            if seg:
                yield seg
            seg = []
        else:
            seg.append(tok)
    if seg:
        yield seg


def segments(command, depth=0):
    """Yield (env, tokens) for each simple command, recursing into sh -c."""
    for tokens in raw_segments(command):
        env = {}
        while tokens and (re.match(r"^\w+=", tokens[0]) or tokens[0] in WRAPPERS or tokens[0] == "$"):
            t = tokens.pop(0)
            if "=" in t and re.match(r"^\w+=", t):
                k, v = t.split("=", 1)
                env[k] = v
        if not tokens:
            continue
        name = tokens[0].rsplit("/", 1)[-1]
        if name in SHELLS and depth < 3 and "-c" in tokens:
            i = tokens.index("-c")
            if i + 1 < len(tokens):
                yield from segments(tokens[i + 1], depth + 1)
                continue
        yield env, tokens


def repo_flag(tokens):
    for i, t in enumerate(tokens):
        if t in ("--repo", "-R") and i + 1 < len(tokens):
            return tokens[i + 1]
        if t.startswith("--repo="):
            return t.split("=", 1)[1]
        if t.startswith("-R") and len(t) > 2:
            return t[2:]
    return None


def norm(repo):
    repo = repo.strip().lower().rstrip("/")
    for prefix in ("https://github.com/", "http://github.com/", "github.com/", "git@github.com:"):
        repo = repo.removeprefix(prefix)
    return repo.removesuffix(".git")


def check_gh(env, tokens):
    args = tokens[1:]
    if not args:
        return None
    joined = " ".join(args)
    if UPSTREAM_RE.search(joined) or UPSTREAM_RE.search(env.get("GH_REPO", "")):
        return "gh command references upstream fireshare-app/fireshare (reads included)"
    if any(a in ("--help", "-h") for a in args) or args[0] in ("help", "--version", "version"):
        return None
    group = args[0]
    sub = args[1] if len(args) > 1 else ""

    if group == "api":
        if "{owner}" in joined or "{repo}" in joined:
            return f"gh api {{owner}}/{{repo}} resolves via gh's default repo; write repos/{FORK} explicitly"
        method = None
        for i, t in enumerate(args):
            if t in ("-X", "--method") and i + 1 < len(args):
                method = args[i + 1].upper()
            elif t.startswith("--method="):
                method = t.split("=", 1)[1].upper()
            elif t.startswith("-X") and len(t) > 2:
                method = t[2:].upper()
        has_fields = any(t in ("-f", "-F", "--field", "--raw-field", "--input")
                         or t.startswith(("--field=", "--raw-field=", "--input=")) for t in args)
        writes = (method and method != "GET") or (method is None and has_fields)
        if writes and f"repos/{FORK}" not in joined.lower():
            return f"gh api write must target repos/{FORK} explicitly"
        return None

    if group in REPO_GROUPS:
        repo = repo_flag(args) or env.get("GH_REPO")
        if repo is None:
            return f"`gh {group} {sub}` needs --repo {FORK} (reads too: gh's default repo may be upstream)"
        if norm(repo) != FORK:
            return f"`gh {group} {sub}` targets {repo}; only {FORK} is allowed"
        return None

    if group == "repo" and sub in REPO_TARGET_SUBS:
        repo = repo_flag(args)
        if repo is None:
            positional = [a for a in args[2:] if not a.startswith("-")]
            repo = positional[0] if positional else env.get("GH_REPO")
        if repo is None:
            return f"`gh repo {sub}` without a repo uses gh's default repo; name {FORK} explicitly"
        if sub in REPO_WRITE_SUBS and norm(repo) != FORK:
            return f"`gh repo {sub}` targets {repo}; only {FORK} is allowed"
    return None


def check_git(tokens):
    args = tokens[1:]
    while args and args[0].startswith("-"):
        args = args[2:] if args[0] in ("-C", "-c") else args[1:]
    if not args:
        return None
    rest = [a for a in args[1:] if not a.startswith("-")]
    if args[0] == "push":
        if rest and (rest[0] == "upstream" or UPSTREAM_RE.search(rest[0])):
            return "git push to upstream fireshare-app/fireshare is forbidden; push to origin (the fork)"
    if args[0] == "remote" and rest:
        if rest[0] in ("set-url", "add") and "origin" in rest[1:2] and UPSTREAM_RE.search(" ".join(rest)):
            return "origin must stay the fork; never point it at upstream"
        if rest[0] == "rename" and rest[1:3] == ["upstream", "origin"]:
            return "origin must stay the fork; never rename upstream to origin"
    return None


def block(reason):
    print(f"BLOCKED by fork-only guard: {reason}. Claude works only on {FORK}: "
          f"never read or write upstream fireshare-app/fireshare via gh or the web "
          f"(git fetch/merge from the upstream remote is fine).", file=sys.stderr)
    return 2


def main():
    try:
        data = json.load(sys.stdin)
    except Exception:
        return 0
    tool = data.get("tool_name") or ""
    tool_input = data.get("tool_input") or {}

    if tool == "WebFetch":
        if UPSTREAM_RE.search(tool_input.get("url") or ""):
            return block("WebFetch of an upstream fireshare-app/fireshare URL")
        return 0

    command = tool_input.get("command") or ""
    if not command:
        return 0
    for env, tokens in segments(command):
        name = tokens[0].rsplit("/", 1)[-1]
        reason = None
        if name == "gh":
            reason = check_gh(env, tokens)
        elif name == "git":
            reason = check_git(tokens)
        if reason:
            return block(reason)
    return 0


if __name__ == "__main__":
    sys.exit(main())
